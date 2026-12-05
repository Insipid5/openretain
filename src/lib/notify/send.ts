import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lt, lte, max, notLike, or, sql } from "drizzle-orm";
import { brand } from "@/config/brand";
import { getDb } from "@/db";
import { alertRules, cancelSessions, customers, events, failedPayments, flows, memberships, notifications, retentionSettings, stripeEvents, users, workspaces, type Delivery } from "@/db/schema";
import { connectionSecrets } from "@/lib/connections";
import { env } from "@/lib/env";
import { convert } from "@/lib/fx";
import { getMailer, type Mailer } from "@/lib/mail";
import { safeFetch } from "@/lib/outbound";
import { fxTable, paymentRows, riskInputs, sessionRef, sessionRows } from "@/lib/retention/facts";
import * as M from "@/lib/retention/metrics";
import { riskScore } from "@/lib/retention/risk";
import { evaluateAlerts, rulesWithDefaults, type AlertFacts, type CancelFact, type FiredAlert } from "./alerts";
import { buildDigest, lastWeek, type DigestInput, type DigestWeek } from "./digest";
import { slackEscape } from "./slack";

/*
 * Sending the weekly digest and alerts, called from /api/cron (hourly). Every message is claimed first by inserting its
 * dedup key (notifications_ws_key_idx), so overlapping runs and conditions that stay true send it once. Never sends in
 * the demo; tests inject a mailer and a Slack sender and get the production path otherwise.
 */

const DAY = 86_400_000;
/** The digest goes out in the first three days of a week; after that last week's numbers are stale. */
export const DIGEST_WINDOW_DAYS = 3;
/** Tries of a message with failed deliveries (mail provider down), one per cron run. */
const MAX_ATTEMPTS = 3;
/** A message still `sending` this long after its claim was left by a crashed run: it is handed out again. */
const STUCK_MS = 10 * 60_000;

export interface NotifyDeps {
  mailer?: Mailer | null;
  slack?: (url: string, text: string) => Promise<void>;
  publicUrl?: string | null;
}

async function slackPost(url: string, text: string) {
  const res = await safeFetch({ allowHosts: ["hooks.slack.com"] })(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) throw new Error(`Slack answered HTTP ${res.status}. Check the webhook URL under Connections.`);
}

function resolveDeps(deps: NotifyDeps) {
  let mailer: Mailer | null = null;
  let mailProblem: string | null = null;
  if (deps.mailer !== undefined) mailer = deps.mailer;
  else {
    try {
      mailer = getMailer();
    } catch (err) {
      mailProblem = err instanceof Error ? err.message : String(err);
    }
  }
  return {
    mailer,
    mailProblem: mailer ? null : (mailProblem ?? "No mail provider: set BREVO_API_KEY, RESEND_API_KEY or SMTP_URL with MAIL_FROM."),
    slack: deps.slack ?? slackPost,
    publicUrl: deps.publicUrl === undefined ? (env.publicUrl ?? null) : deps.publicUrl,
  };
}
type Resolved = ReturnType<typeof resolveDeps>;

/* ------------------------------------------------------------------------------------------------ recipients */

/** Members of the workspace who opted in, by email. */
export async function optedIn(workspaceId: number, what: "weeklyDigest" | "alertEmails"): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .select({ email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships[what], true)))
    .orderBy(asc(users.id));
  return rows.map((r) => r.email);
}

async function slackUrl(workspaceId: number): Promise<string | null> {
  if (env.demo) return null;
  return (await connectionSecrets(workspaceId, "slack")).webhookUrl ?? null;
}

/* ------------------------------------------------------------------------------------------------ claim and deliver */

interface Message {
  kind: "digest" | "alert" | "test";
  alertKind?: string;
  key: string;
  subject: string;
  body: string;
}

export interface Claim {
  id: number;
  /** Deliveries that already went out on an earlier try: not sent again. */
  done: Delivery[];
}

/**
 * Claims a message by its dedup key: the row is inserted BEFORE anything is sent. Returns it, or null when another
 * run already has it. Handed out again, at most MAX_ATTEMPTS times in all: a message whose deliveries all failed or
 * partly failed (only the failed ones are retried), and one left `sending` for ten minutes by a run that crashed
 * between the claim and the delivery.
 */
export async function claimMessage(workspaceId: number, m: Message, now = new Date()): Promise<Claim | null> {
  const db = await getDb();
  const [row] = await db
    .insert(notifications)
    .values({ workspaceId, kind: m.kind, alertKind: m.alertKind ?? null, dedupKey: m.key, subject: m.subject, body: m.body, createdAt: now, claimedAt: now })
    .onConflictDoNothing()
    .returning({ id: notifications.id });
  if (row) return { id: row.id, done: [] };
  const [again] = await db
    .update(notifications)
    .set({ status: "sending", attempts: sql`${notifications.attempts} + 1`, subject: m.subject, body: m.body, claimedAt: now })
    .where(
      and(
        eq(notifications.workspaceId, workspaceId),
        eq(notifications.dedupKey, m.key),
        lt(notifications.attempts, MAX_ATTEMPTS),
        or(
          inArray(notifications.status, ["failed", "partial"]),
          and(eq(notifications.status, "sending"), or(lt(notifications.claimedAt, new Date(now.getTime() - STUCK_MS)), and(sql`${notifications.claimedAt} is null`, lt(notifications.createdAt, new Date(now.getTime() - STUCK_MS))))),
        ),
      ),
    )
    .returning({ id: notifications.id, deliveries: notifications.deliveries });
  return again ? { id: again.id, done: again.deliveries.filter((x) => x.ok) } : null;
}

async function deliver(claim: Claim, m: Message, to: { emails: string[]; slack: string | null }, d: Resolved): Promise<Delivery[]> {
  const { id, done } = claim;
  const out: Delivery[] = [...done];
  const sent = (channel: Delivery["channel"], who: string) => done.some((x) => x.channel === channel && x.to === who);
  for (const email of to.emails) {
    if (sent("email", email)) continue;
    if (!d.mailer) {
      out.push({ channel: "email", to: email, ok: false, error: d.mailProblem ?? "No mail key." });
      continue;
    }
    try {
      await d.mailer.send({ to: email, subject: m.subject, text: m.body });
      out.push({ channel: "email", to: email, ok: true });
    } catch (err) {
      out.push({ channel: "email", to: email, ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) });
    }
  }
  if (to.slack && !sent("slack", "Slack")) {
    // Digests keep their columns in a code block; alerts read as a bold line and a sentence. Subject and body carry
    // customer names, survey labels and error text: escaped, so nothing in them is read as a Slack command or link.
    const text = m.kind === "alert" ? `*${slackEscape(m.subject)}*\n${slackEscape(m.body)}` : `*${slackEscape(m.subject)}*\n\`\`\`${slackEscape(m.body)}\`\`\``;
    try {
      await d.slack(to.slack, text);
      out.push({ channel: "slack", to: "Slack", ok: true });
    } catch (err) {
      out.push({ channel: "slack", to: "Slack", ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) });
    }
  }
  const ok = out.filter((x) => x.ok).length;
  const status = out.length === 0 ? "skipped" : ok === out.length ? "sent" : ok ? "partial" : "failed";
  const db = await getDb();
  await db.update(notifications).set({ status, deliveries: out }).where(eq(notifications.id, id));
  return out;
}

/* ------------------------------------------------------------------------------------------------ weekly digest */

/** Everything the digest says about one workspace for one week. */
export async function digestInput(workspaceId: number, week: DigestWeek, now: Date, url: string | null): Promise<DigestInput> {
  const db = await getDb();
  const prevFrom = new Date(week.from.getTime() - 7 * DAY);
  const [fx, cur, prev, pays, prevPays, [ws], flowList, scored] = await Promise.all([
    fxTable(),
    sessionRows(workspaceId, week.from, week.to),
    sessionRows(workspaceId, prevFrom, week.from),
    paymentRows(workspaceId, week.from, week.to),
    paymentRows(workspaceId, prevFrom, week.from),
    db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId)),
    db.select({ reasons: flows.reasons }).from(flows).where(eq(flows.workspaceId, workspaceId)),
    riskInputs(workspaceId),
  ]);
  const labels = new Map(flowList.flatMap((f) => f.reasons.map((r) => [r.id, r.label] as const)));
  const risks = scored.map((x) => ({ c: x.customer, r: riskScore(x.input, now) })).filter((x) => x.r.score > 0);
  const high = risks.filter((x) => x.r.level === "high");
  const highMrr = high.reduce((s, x) => s + Math.round((convert(x.c.mrrCents / 100, x.c.currency, fx.reporting, fx.table) ?? 0) * 100), 0);
  return {
    appName: brand.name,
    workspace: ws?.name ?? "Workspace",
    currency: fx.reporting,
    week,
    current: M.overview(
      cur,
      pays.map((p) => p.fp),
      fx,
      now,
    ),
    previous: M.overview(
      prev,
      prevPays.map((p) => p.fp),
      fx,
      now,
    ),
    topReasons: M.reasons(cur, now)
      .slice(0, 3)
      .map((r) => ({ label: labels.get(r.id) ?? r.id, count: r.count, saved: r.saved, share: r.share })),
    // Same definition as the At risk page: high and medium; the watch list (one weak signal) is not counted.
    atRisk: { total: risks.filter((x) => x.r.level === "high" || x.r.level === "medium").length, high: high.length, highMrrCents: highMrr },
    url,
  };
}

/** The digest the next run would send for this workspace (the in-app preview). */
export async function previewDigest(workspaceId: number, now = new Date(), url: string | null = env.publicUrl ?? null) {
  const week = lastWeek(now);
  return { week, ...buildDigest(await digestInput(workspaceId, week, now, url)) };
}

export interface DigestRunResult {
  sent: number;
  skipped: string[];
}

/** Sends last week's digest to each workspace's opted-in members (and Slack when turned on), once per week. */
export async function runDigests(now = new Date(), deps: NotifyDeps = {}): Promise<DigestRunResult> {
  const result: DigestRunResult = { sent: 0, skipped: [] };
  if (env.demo && deps.mailer === undefined && !deps.slack) return { ...result, skipped: ["demo mode"] };
  const week = lastWeek(now);
  if (now.getTime() - week.to.getTime() >= DIGEST_WINDOW_DAYS * DAY) return { ...result, skipped: [`outside the send window (the first ${DIGEST_WINDOW_DAYS} days of a week)`] };
  const d = resolveDeps(deps);
  const db = await getDb();
  const list = await db
    .select({ id: workspaces.id, digestSlack: retentionSettings.digestSlack })
    .from(workspaces)
    .leftJoin(retentionSettings, eq(retentionSettings.workspaceId, workspaces.id))
    .orderBy(asc(workspaces.id));
  for (const ws of list) {
    const emails = await optedIn(ws.id, "weeklyDigest");
    const slack = ws.digestSlack ? await slackUrl(ws.id) : null;
    if (!emails.length && !slack) {
      result.skipped.push(`workspace ${ws.id}: nobody opted in`);
      continue;
    }
    const { subject, text } = buildDigest(await digestInput(ws.id, week, now, d.publicUrl));
    const msg: Message = { kind: "digest", key: `digest:${week.key}`, subject, body: text };
    const claim = await claimMessage(ws.id, msg, now);
    if (!claim) continue;
    const out = await deliver(claim, msg, { emails, slack }, d);
    if (out.some((x) => x.ok)) result.sent++;
    for (const x of out) if (!x.ok) result.skipped.push(`workspace ${ws.id}: ${x.to}: ${x.error}`);
  }
  return result;
}

/* ------------------------------------------------------------------------------------------------ alerts */

/** Timeline events that only a Stripe webhook writes. */
export const WEBHOOK_EVENTS = ["payment_failed", "payment_recovered", "payment_lost", "card_updated", "subscription_ended"];

/** When the last signed Stripe event arrived (the webhook log, else the timeline of installs from before the log). */
export async function lastWebhookAt(workspaceId: number, now = new Date()): Promise<Date | null> {
  const db = await getDb();
  const [[logged], [timeline]] = await Promise.all([
    db
      .select({ at: max(stripeEvents.receivedAt) })
      .from(stripeEvents)
      .where(and(eq(stripeEvents.workspaceId, workspaceId), lte(stripeEvents.receivedAt, now))),
    db
      .select({ at: max(events.at) })
      .from(events)
      .where(and(eq(events.workspaceId, workspaceId), inArray(events.type, WEBHOOK_EVENTS), lte(events.at, now))),
  ]);
  const a = logged?.at ? new Date(logged.at) : null;
  const b = timeline?.at ? new Date(timeline.at) : null;
  return a && b ? (a > b ? a : b) : (a ?? b);
}

export async function alertFacts(workspaceId: number, now = new Date()): Promise<AlertFacts> {
  const db = await getDb();
  const since48 = new Date(now.getTime() - 2 * DAY);
  const fx = await fxTable();
  const toReporting = (cents: number, currency: string) => {
    const v = convert(cents / 100, currency, fx.reporting, fx.table);
    return v === null ? null : Math.round(v * 100);
  };
  const [[ws], flowCancels, stripeEnded, week, prevWeek, [f24], [f28], anyEvent, stripeConn, failedEvents, flowList, last] = await Promise.all([
    db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId)),
    db
      .select({
        id: cancelSessions.id,
        customerId: cancelSessions.customerId,
        mrrCents: cancelSessions.mrrCents,
        currency: cancelSessions.currency,
        at: cancelSessions.completedAt,
        reasonId: cancelSessions.reasonId,
        name: customers.name,
        email: customers.email,
      })
      .from(cancelSessions)
      .leftJoin(customers, eq(customers.id, cancelSessions.customerId))
      .where(
        and(
          eq(cancelSessions.workspaceId, workspaceId),
          eq(cancelSessions.outcome, "canceled"),
          eq(cancelSessions.test, false),
          notLike(cancelSessions.id, "pv_%"),
          gte(cancelSessions.completedAt, since48),
          lte(cancelSessions.completedAt, now),
        ),
      ),
    db
      .select()
      .from(customers)
      .where(and(eq(customers.workspaceId, workspaceId), gte(customers.canceledAt, since48), lte(customers.canceledAt, now))),
    sessionRows(workspaceId, new Date(now.getTime() - 7 * DAY), now),
    sessionRows(workspaceId, new Date(now.getTime() - 14 * DAY), new Date(now.getTime() - 7 * DAY)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(failedPayments)
      .where(and(eq(failedPayments.workspaceId, workspaceId), gte(failedPayments.failedAt, new Date(now.getTime() - DAY)), lte(failedPayments.failedAt, now))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(failedPayments)
      .where(and(eq(failedPayments.workspaceId, workspaceId), gte(failedPayments.failedAt, new Date(now.getTime() - 29 * DAY)), lt(failedPayments.failedAt, new Date(now.getTime() - DAY)))),
    db.select({ id: stripeEvents.id }).from(stripeEvents).where(eq(stripeEvents.workspaceId, workspaceId)).limit(1),
    env.demo ? Promise.resolve({} as Record<string, string>) : connectionSecrets(workspaceId, "stripe"),
    db
      .select({ eventId: stripeEvents.eventId, type: stripeEvents.type, error: stripeEvents.error, receivedAt: stripeEvents.receivedAt })
      .from(stripeEvents)
      .where(and(eq(stripeEvents.workspaceId, workspaceId), eq(stripeEvents.status, "failed"), gte(stripeEvents.receivedAt, since48), lte(stripeEvents.receivedAt, now)))
      .orderBy(desc(stripeEvents.receivedAt)),
    db.select({ reasons: flows.reasons }).from(flows).where(eq(flows.workspaceId, workspaceId)),
    lastWebhookAt(workspaceId, now),
  ]);
  const labels = new Map(flowList.flatMap((f) => f.reasons.map((r) => [r.id, r.label] as const)));
  const cancels: CancelFact[] = flowCancels.map((c) => ({
    // The public reference, never the session id (the flow page's credential): this key is in the /api/cron answer.
    ref: `s${sessionRef(c.id)}`,
    customerId: c.customerId,
    name: c.name || c.email || "A customer",
    mrrCents: toReporting(c.mrrCents, c.currency),
    at: c.at!,
    via: "flow",
    reason: c.reasonId ? (labels.get(c.reasonId) ?? c.reasonId) : null,
  }));
  // Subscriptions that ended in Stripe without a cancel-flow decision (failed payments, the portal). A decision counts
  // when it was about the subscription that ended, however long before (an annual plan ends up to a year later), or,
  // when the subscription is not known, in the two months before.
  const decided = new Set(
    stripeEnded.length
      ? (
          await db
            .select({ id: cancelSessions.customerId })
            .from(cancelSessions)
            .innerJoin(customers, eq(customers.id, cancelSessions.customerId))
            .where(
              and(
                eq(cancelSessions.workspaceId, workspaceId),
                eq(cancelSessions.outcome, "canceled"),
                inArray(
                  cancelSessions.customerId,
                  stripeEnded.map((c) => c.id),
                ),
                or(eq(cancelSessions.subscriptionId, customers.endedSubscriptionId), gte(cancelSessions.startedAt, new Date(now.getTime() - 62 * DAY))),
              ),
            )
        ).map((r) => r.id)
      : [],
  );
  for (const c of stripeEnded) {
    if (decided.has(c.id)) continue;
    cancels.push({ ref: `e${c.id}:${c.canceledAt!.getTime()}`, customerId: c.id, name: c.name || c.email || c.stripeId, mrrCents: toReporting(c.mrrCents, c.currency), at: c.canceledAt!, via: "stripe" });
  }
  const tally = (rows: { outcome: string | null }[]) => ({ saved: rows.filter((r) => r.outcome === "saved").length, canceled: rows.filter((r) => r.outcome === "canceled").length });
  return {
    now,
    currency: fx.reporting,
    workspace: ws?.name ?? "Workspace",
    cancels: cancels.sort((a, b) => a.at.getTime() - b.at.getTime()),
    week: tally(week),
    prevWeek: tally(prevWeek),
    failed24h: f24?.n ?? 0,
    failedPrev28d: f28?.n ?? 0,
    lastWebhookAt: last,
    webhookExpected: Boolean(stripeConn.webhookSecret) || anyEvent.length > 0,
    failedEvents,
  };
}

export interface AlertRunResult {
  fired: number;
  sent: number;
  skipped: string[];
}

/** Evaluates every workspace's rules and sends what fired and was not sent before. */
export async function runAlerts(now = new Date(), deps: NotifyDeps = {}): Promise<AlertRunResult> {
  const result: AlertRunResult = { fired: 0, sent: 0, skipped: [] };
  if (env.demo && deps.mailer === undefined && !deps.slack) return { ...result, skipped: ["demo mode"] };
  const d = resolveDeps(deps);
  const db = await getDb();
  const list = await db.select({ id: workspaces.id }).from(workspaces).orderBy(asc(workspaces.id));
  for (const ws of list) {
    const rules = rulesWithDefaults(await db.select().from(alertRules).where(eq(alertRules.workspaceId, ws.id)));
    if (!rules.some((r) => r.enabled)) continue;
    const fired: FiredAlert[] = evaluateAlerts(rules, await alertFacts(ws.id, now));
    if (!fired.length) continue;
    const [emails, slack] = await Promise.all([optedIn(ws.id, "alertEmails"), slackUrl(ws.id)]);
    for (const a of fired) {
      const rule = rules.find((r) => r.kind === a.kind)!;
      const msg: Message = { kind: "alert", alertKind: a.kind, key: a.key, subject: a.subject, body: a.text };
      const claim = await claimMessage(ws.id, msg, now);
      if (!claim) continue;
      result.fired++;
      const out = await deliver(claim, msg, { emails: rule.email ? emails : [], slack: rule.slack ? slack : null }, d);
      if (out.some((x) => x.ok)) result.sent++;
      else result.skipped.push(`workspace ${ws.id}: ${a.key}: ${out.length ? out.map((x) => x.error).join("; ") : "no destination (connect Slack or turn on alert emails)"}`);
    }
  }
  return result;
}

/* ------------------------------------------------------------------------------------------------ test and upkeep */

/** Sends the current digest preview to one destination now (Digest & alerts › Send test). Callers check admin rights. */
export async function sendTestDigest(workspaceId: number, to: { email?: string; slack?: boolean }, deps: NotifyDeps = {}, now = new Date()) {
  const d = resolveDeps(deps);
  const preview = await previewDigest(workspaceId, now, d.publicUrl);
  const slack = to.slack ? await slackUrl(workspaceId) : null;
  if (to.slack && !slack) throw new Error("Connect Slack under Connections first.");
  if (to.email && !d.mailer) throw new Error(d.mailProblem ?? "No mail key.");
  const msg: Message = { kind: "test", key: `test:${randomUUID()}`, subject: `Test: ${preview.subject}`, body: preview.text };
  const claim = (await claimMessage(workspaceId, msg, now))!;
  const out = await deliver(claim, msg, { emails: to.email ? [to.email] : [], slack }, d);
  const failed = out.find((x) => !x.ok);
  if (failed) throw new Error(failed.error ?? "The test was not delivered.");
}

/** Keeps the logs small: webhook events for 90 days, messages for a year. */
export async function pruneLogs(now = new Date()) {
  const db = await getDb();
  await db.delete(stripeEvents).where(lt(stripeEvents.receivedAt, new Date(now.getTime() - 90 * DAY)));
  await db.delete(notifications).where(lt(notifications.createdAt, new Date(now.getTime() - 365 * DAY)));
}
