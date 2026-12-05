import { createHash } from "node:crypto";
import type { Db } from "@/db";
import { apiTokens, notifications, stripeEvents, type Delivery } from "@/db/schema";
import { ALERT_DEFAULTS, isoWeek } from "@/lib/notify/alerts";
import { buildDigest } from "@/lib/notify/digest";
import * as M from "@/lib/retention/metrics";
import { formatMoney } from "@/lib/retention/mrr";
import { DEFAULT_REASONS } from "@/lib/retention/texts";

/*
 * Demo rows for the platform pages, so API & MCP, Digest & alerts and Data health look like a running install:
 * sample API tokens, two weeks of Stripe webhook events (mostly processed, a few failed with a replayable payload),
 * eight weekly digests and the alerts the rules would have sent. Deterministic, like the rest of the demo.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;

type SessionLike = M.SessionRow & { id: string; customerId: number; completedAt: Date | null };
type PaymentLike = M.PaymentRow & { invoiceId: string; customerId: number; resolvedAt: Date | null };
interface EventLike {
  type: string;
  at: Date;
  customerId: number;
  detail?: string | null;
}
interface CustomerLike {
  id: number;
  stripeId: string;
  name: string;
  email: string;
  mrrCents: number;
  currency: string;
}

const evtId = (s: string) => `evt_${createHash("sha256").update(s).digest("base64url").replace(/[-_]/g, "").slice(0, 24)}`;
const randomHash = (s: string) => createHash("sha256").update(`demo-token-never-valid:${s}`).digest("hex");

const STRIPE_TYPE: Record<string, { type: string; result: string }> = {
  payment_failed: { type: "invoice.payment_failed", result: "failed payment recorded" },
  payment_recovered: { type: "invoice.paid", result: "recovered" },
  subscription_ended: { type: "customer.subscription.deleted", result: "subscription ended" },
  card_updated: { type: "payment_method.attached", result: "retried 1, paid 1" },
  downgraded: { type: "customer.subscription.updated", result: "downgrade recorded" },
};

export async function seedPlatform(
  db: Db,
  workspaceId: number,
  today: Date,
  data: { sessions: SessionLike[]; payments: PaymentLike[]; events: EventLike[]; customers: CustomerLike[]; rnd: () => number },
) {
  const { rnd } = data;
  const byId = new Map(data.customers.map((c) => [c.id, c]));
  const fx: M.Fx = { reporting: "USD", table: { base: "USD", rates: { EUR: 1.08 } } };
  const usd = (cents: number, currency: string) => (currency === "EUR" ? Math.round(cents * 1.08) : cents);

  /* API tokens: what a team's list looks like (hashes of nothing anyone knows, so none of them works). */
  await db.insert(apiTokens).values([
    { workspaceId, name: "Claude Desktop", tokenHash: randomHash("claude"), prefix: "or_Q7c2xK", scopes: "metrics:read,customers:read", createdAt: new Date(today.getTime() - 41 * DAY), lastUsedAt: new Date(today.getTime() - 2 * HOUR - 13 * 60_000) },
    { workspaceId, name: "Metabase weekly board", tokenHash: randomHash("metabase"), prefix: "or_mB91tZ", scopes: "metrics:read", createdAt: new Date(today.getTime() - 96 * DAY), lastUsedAt: new Date(today.getTime() - 26 * HOUR) },
    { workspaceId, name: "Churn notebook (Jonas)", tokenHash: randomHash("notebook"), prefix: "or_Jn4wPe", scopes: "metrics:read,customers:read", createdAt: new Date(today.getTime() - 12 * DAY), lastUsedAt: null },
    { workspaceId, name: "Old reporting script", tokenHash: randomHash("old"), prefix: "or_x0LdR3", createdAt: new Date(today.getTime() - 220 * DAY), lastUsedAt: new Date(today.getTime() - 31 * DAY), revokedAt: new Date(today.getTime() - 30 * DAY) },
  ]);

  /* Stripe webhook log: the last 14 days of events the handler would have seen. */
  const since = today.getTime() - 14 * DAY;
  const rows: (typeof stripeEvents.$inferInsert)[] = [];
  for (const e of data.events) {
    const m = STRIPE_TYPE[e.type];
    if (!m || e.at.getTime() < since) continue;
    rows.push({ workspaceId, eventId: evtId(`${e.type}:${e.customerId}:${e.at.getTime()}`), type: m.type, status: "processed", result: m.result, receivedAt: new Date(Math.min(today.getTime() - 60_000, e.at.getTime() + 2000 + Math.floor(rnd() * 50) * 60_000)) });
  }
  // Renewals (invoice.paid for an invoice that never failed) and plan or status changes: processed, nothing to record.
  for (let d = 0; d < 14; d++) {
    const n = 18 + Math.floor(rnd() * 10);
    for (let i = 0; i < n; i++) {
      const at = new Date(today.getTime() - d * DAY - Math.floor(rnd() * DAY));
      if (at > today) continue;
      const r = rnd();
      const [type, status, result] =
        r < 0.62
          ? (["invoice.paid", "processed", "paid invoice (not a tracked failure)"] as const)
          : r < 0.86
            ? (["customer.subscription.updated", "processed", "status updated"] as const)
            : r < 0.94
              ? (["payment_method.updated", "processed", "card expiry updated"] as const)
              : (["invoice.voided", "ignored", "ignored: not a tracked failure"] as const);
      rows.push({ workspaceId, eventId: evtId(`fill:${d}:${i}`), type, status, result, receivedAt: at });
    }
  }
  // The newest event a few minutes ago, so the sidebar shows a live webhook.
  rows.push({ workspaceId, eventId: evtId("latest"), type: "invoice.paid", status: "processed", result: "paid invoice (not a tracked failure)", receivedAt: new Date(today.getTime() - 4 * 60_000) });
  // A few failures with their payload kept for replay, and one that was replayed after the fix.
  const someone = data.customers.filter((c) => c.mrrCents > 0).slice(40, 43);
  const failures = [
    {
      key: "fail-1",
      type: "payment_method.attached",
      ago: 5 * HOUR + 12 * 60_000,
      error: "Stripe did not answer in 10 s (POST /v1/invoices/in_1QdemoA7/pay). The card was saved; the open invoice was not retried.",
      object: { id: "pm_1QdemoCard7", object: "payment_method", customer: someone[0]?.stripeId, card: { brand: "visa", last4: "4242", exp_month: 9, exp_year: today.getUTCFullYear() + 3 } },
    },
    {
      key: "fail-2",
      type: "invoice.payment_failed",
      ago: 2 * DAY + 3 * HOUR,
      error: "Connection terminated unexpectedly (the database restarted during a deploy).",
      object: { id: "in_1QdemoFail2", object: "invoice", customer: someone[1]?.stripeId, customer_email: someone[1]?.email, amount_due: someone[1]?.mrrCents, currency: (someone[1]?.currency ?? "usd").toLowerCase(), parent: { subscription_details: { subscription: "sub_demo_failed2" } } },
    },
    {
      key: "fail-3",
      type: "customer.subscription.updated",
      ago: 6 * DAY + 7 * HOUR,
      error: "Connection terminated unexpectedly (the database restarted during a deploy).",
      object: { id: "sub_demo_failed3", object: "subscription", customer: someone[2]?.stripeId, status: "active", items: { data: [] } },
    },
  ];
  for (const f of failures) {
    const at = new Date(today.getTime() - f.ago);
    rows.push({
      workspaceId,
      eventId: evtId(f.key),
      type: f.type,
      status: "failed",
      error: f.error,
      attempts: f.key === "fail-3" ? 4 : 2,
      payload: { id: evtId(f.key), object: "event", type: f.type, created: Math.floor(at.getTime() / 1000), livemode: true, data: { object: f.object } },
      receivedAt: at,
    });
  }
  rows.push({
    workspaceId,
    eventId: evtId("replayed"),
    type: "invoice.payment_failed",
    status: "processed",
    result: "failed payment recorded",
    attempts: 3,
    receivedAt: new Date(today.getTime() - 9 * DAY - 2 * HOUR),
    replayedAt: new Date(today.getTime() - 9 * DAY + HOUR),
    replayStatus: "ok",
  });
  for (let i = 0; i < rows.length; i += 500) await db.insert(stripeEvents).values(rows.slice(i, i + 500));

  /* Weekly digests: the last eight Mondays, with the real numbers of each week. */
  const msgs: (typeof notifications.$inferInsert)[] = [];
  const team: Delivery[] = [
    { channel: "email", to: "maya@acme-analytics.example", ok: true },
    { channel: "email", to: "jonas@acme-analytics.example", ok: true },
    { channel: "slack", to: "Slack", ok: true },
  ];
  const monday = (() => {
    const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    return t - ((new Date(t).getUTCDay() || 7) - 1) * DAY;
  })();
  const label = new Map(DEFAULT_REASONS.map((r) => [r.id, r.label]));
  for (let w = 0; w < 8; w++) {
    const to = new Date(monday - w * 7 * DAY);
    const from = new Date(to.getTime() - 7 * DAY);
    const sentAt = new Date(to.getTime() + 7 * HOUR + 2 * 60_000);
    if (sentAt > today) continue;
    const inWeek = <T extends { startedAt?: Date; failedAt?: Date }>(rows: T[], a: Date, b: Date) => rows.filter((r) => {
      const t = (r.startedAt ?? r.failedAt)!.getTime();
      return t >= a.getTime() && t < b.getTime();
    });
    const prevFrom = new Date(from.getTime() - 7 * DAY);
    const cur = inWeek(data.sessions, from, to);
    const prev = inWeek(data.sessions, prevFrom, from);
    const { subject, text } = buildDigest({
      appName: "OpenRetain",
      workspace: "Acme Analytics",
      currency: "USD",
      week: { key: isoWeek(from), from, to },
      current: M.overview(cur, inWeek(data.payments, from, to), fx, to),
      previous: M.overview(prev, inWeek(data.payments, prevFrom, from), fx, from),
      topReasons: M.reasons(cur, to)
        .slice(0, 3)
        .map((r) => ({ label: label.get(r.id) ?? r.id, count: r.count, saved: r.saved, share: r.share })),
      atRisk: { total: 205 + Math.floor(rnd() * 40), high: 6 + Math.floor(rnd() * 8), highMrrCents: 90_000 + Math.floor(rnd() * 60_000) },
      url: "https://demo.openretain.example",
    });
    const slackDown = w === 5;
    msgs.push({
      workspaceId,
      kind: "digest",
      dedupKey: `digest:${isoWeek(from)}`,
      subject,
      body: text,
      status: slackDown ? "partial" : "sent",
      deliveries: slackDown ? [team[0]!, team[1]!, { channel: "slack", to: "Slack", ok: false, error: "Slack answered HTTP 404. Check the webhook URL under Connections." }] : team,
      createdAt: sentAt,
    });
  }

  /* Alerts of the last 30 days: big cancellations, a failed-payment spike and the failed events above. */
  const alertTo: Delivery[] = [team[0]!, team[2]!];
  const min = (ALERT_DEFAULTS.high_mrr_cancel.threshold ?? 250) * 100;
  for (const s of data.sessions) {
    if (s.outcome !== "canceled" || !s.completedAt || s.completedAt.getTime() < today.getTime() - 30 * DAY || s.completedAt > today) continue;
    const mrr = usd(s.mrrCents, s.currency);
    if (mrr < min) continue;
    const c = byId.get(s.customerId);
    const name = c?.name ?? "A customer";
    const money = formatMoney(mrr, "USD", { compact: true });
    msgs.push({
      workspaceId,
      kind: "alert",
      alertKind: "high_mrr_cancel",
      dedupKey: `high_mrr_cancel:s${s.id}`,
      subject: `${name} cancelled (${money}/mo)`,
      body: `${name} cancelled in a cancel flow, losing ${money} of MRR a month${s.reasonId ? `. Answer: ${label.get(s.reasonId) ?? s.reasonId}` : ""}.`,
      status: "sent",
      deliveries: alertTo,
      createdAt: new Date(s.completedAt.getTime() + 41 * 60_000),
    });
  }
  // The day with the most failed payments in the last month, if it was a spike.
  const perDay = new Map<string, number>();
  for (const p of data.payments) if (p.failedAt.getTime() > today.getTime() - 30 * DAY) perDay.set(p.failedAt.toISOString().slice(0, 10), (perDay.get(p.failedAt.toISOString().slice(0, 10)) ?? 0) + 1);
  const [peakDay, peak] = [...perDay.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  if (peak >= 5) {
    const avg = Math.round(([...perDay.values()].reduce((a, b) => a + b, 0) / 30) * 10) / 10;
    msgs.push({
      workspaceId,
      kind: "alert",
      alertKind: "failed_payment_spike",
      dedupKey: `failed_payment_spike:${peakDay}`,
      subject: `${peak} failed payments in 24 hours`,
      body: `${peak} payments failed in the last 24 hours, against ${avg} a day over the 4 weeks before. Check Stripe for a card network or pricing problem.`,
      status: "sent",
      deliveries: alertTo,
      createdAt: new Date(`${peakDay}T21:05:00Z`),
    });
  }
  for (const f of failures) {
    msgs.push({
      workspaceId,
      kind: "alert",
      alertKind: "webhook_failed",
      dedupKey: `webhook_failed:${evtId(f.key)}`,
      subject: `Stripe event ${f.type} failed`,
      body: `${f.type} (${evtId(f.key)}) could not be processed: ${f.error} Replay it from Data health once the cause is fixed.`,
      status: "sent",
      deliveries: [team[2]!],
      createdAt: new Date(today.getTime() - f.ago + 55 * 60_000),
    });
  }
  const past = msgs.filter((m) => (m.createdAt as Date) <= today);
  for (let i = 0; i < past.length; i += 200) await db.insert(notifications).values(past.slice(i, i + 200));
}
