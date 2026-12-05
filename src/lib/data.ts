import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, notLike, or, sql } from "drizzle-orm";
import { cache } from "react";
import { requireViewer } from "@/lib/auth";
import { getDb } from "@/db";
import { ADAPTIVE, alertRules, apiTokens, auditLog, cancelSessions, connections, customerPayments, customers, events, failedPayments, flows, instance, invites, memberships, notifications, stripeEvents, users, workspaces } from "@/db/schema";
import { brand } from "@/config/brand";
import { relativeTime } from "@/lib/format";
import { rulesWithDefaults } from "@/lib/notify/alerts";
import { presetRange, type Range } from "@/lib/range";
import { paymentRows, publicSession, riskInputs, saveFacts, sessionRows, stayFactors } from "@/lib/retention/facts";
import { durability, stayFactor, type Durability } from "@/lib/retention/durability";
import { PROVIDERS } from "@/config/providers";
import { connectionView, type ConnectionView } from "@/lib/connections";
import { convert, missingRates, type FxTable } from "@/lib/fx";
import * as M from "@/lib/retention/metrics";
import type { Fx } from "@/lib/retention/metrics";
import { abGroups } from "@/lib/retention/segment";
import { realized } from "@/lib/retention/realized";
import { deliverability } from "@/lib/suppressions";
import { getSettings, holdoutReport, legacyHashesAllowed, lifecycleDueCounts, secretFor } from "@/lib/retention/service";
import { RESYNC_AFTER_MS, stripeSyncState } from "@/lib/retention/sync";
import { horizonOf, probabilityBest, seeded, sessionValue } from "@/lib/retention/bandit";
import { riskScore, type Risk } from "@/lib/retention/risk";
import { explainChange } from "@/lib/retention/why";
import { lifecycleOf } from "@/lib/retention/texts";
import { formatMoney } from "@/lib/retention/mrr";
import { env } from "@/lib/env";
import { getMailer, mailerLabel } from "@/lib/mail";
import { deliveryLog } from "@/lib/notify/webhooks";
import { digestInput, lastWebhookAt } from "@/lib/notify/send";
import { buildDigest, lastWeek } from "@/lib/notify/digest";
import { keyAccess, missingEventTypes, WEBHOOK_EVENT_TYPES } from "@/lib/stripe-requirements";
import { CRON_JOBS, JOB_LABELS, scheduledJobs, staleHours, type JobHealth } from "@/lib/jobs";

/*
 * EVERY exported loader starts with `await requireViewer()` and filters by the viewer's workspace.
 * Round-1 review fix 1: the check lived only in the layout, and Next can render a page segment WITHOUT its
 * layout for an RSC request, so data was readable with no login. forge_check's auth-guard gate and
 * e2e/auth.spec.ts enforce it.
 */

/** What keeps emails from going out, for the setup lists; a mail key without MAIL_FROM is named, not thrown. */
function mailProblem(): string | null {
  try {
    return getMailer() ? null : "a mail provider: BREVO_API_KEY, RESEND_API_KEY or SMTP_URL, with MAIL_FROM";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Install-wide settings (theme default, reporting currency, rates). Not secret. */
export const getInstance = cache(async () => {
  await requireViewer();
  const db = await getDb();
  const [row] = await db.select().from(instance).where(eq(instance.id, 1));
  if (row) return row;
  await db.insert(instance).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(instance).where(eq(instance.id, 1)))[0]!;
});

/** Currencies in use in this workspace and which of them have no rate into the reporting currency. */
export const currencyStatus = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const inst = await getInstance();
  const rows = await db.selectDistinct({ c: customers.currency }).from(customers).where(eq(customers.workspaceId, v.workspaceId));
  const conn = await db.selectDistinct({ c: connections.currency }).from(connections).where(eq(connections.workspaceId, v.workspaceId));
  const used = [...rows.map((r) => r.c), ...conn.map((r) => r.c).filter((c): c is string => Boolean(c))];
  const table: FxTable = { base: inst.fxBase ?? inst.reportingCurrency, rates: inst.fxRates };
  return { reporting: inst.reportingCurrency, table, used: [...new Set(used)].sort(), missing: missingRates(table, inst.reportingCurrency, used) };
});

/** Connection status for every provider: values and NAMES of saved secrets only. */
/** The public demo looks like a connected install: Stripe and Slack saved (masked), the generic webhook left for you. */
const DEMO_CONNECTIONS: Record<string, Pick<ConnectionView, "savedSecrets" | "masks">> = {
  stripe: { savedSecrets: ["readKey", "secretKey", "webhookSecret"], masks: { secretKey: "rk_live_••••4f2a", readKey: "rk_live_••••7b30", webhookSecret: "whsec_••••9c1d" } },
  slack: { savedSecrets: ["webhookUrl"], masks: { webhookUrl: "https://hooks.slack.com/services/T0••••/B0••••" } },
};

export const listConnectionViews = cache(async () => {
  const v = await requireViewer();
  if (v.kind === "demo") {
    const at = new Date(Date.now() - 2 * 86_400_000);
    return PROVIDERS.map((p): ConnectionView => {
      const d = DEMO_CONNECTIONS[p.id];
      return d ? { provider: p.id, values: {}, currency: "USD", status: "saved", updatedAt: at, ...d } : { provider: p.id, values: {}, savedSecrets: [], currency: null, status: "none", updatedAt: null };
    });
  }
  return Promise.all(PROVIDERS.map((p) => connectionView(v.workspaceId, p.id)));
});

/** The demo has no accounts; it shows what a team looks like. */
const DEMO_MEMBERS = [
  { id: -1, email: "maya@acme-analytics.example", name: "Maya Fischer", role: "owner" as const, totp: true, lastSignInAt: null },
  { id: -2, email: "jonas@acme-analytics.example", name: "Jonas Weber", role: "admin" as const, totp: true, lastSignInAt: null },
  { id: -3, email: "priya@acme-analytics.example", name: "Priya Patel", role: "viewer" as const, totp: false, lastSignInAt: null },
];

export const listTeam = cache(async () => {
  const v = await requireViewer();
  if (v.kind === "demo") return { members: DEMO_MEMBERS, invites: [] };
  const db = await getDb();
  const members = await db
    .select({ id: users.id, email: users.email, name: users.name, role: memberships.role, totp: users.totpEnabled, lastSignInAt: users.lastSignInAt })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.workspaceId, v.workspaceId))
    .orderBy(asc(users.id));
  const open = v.isOwner
    ? await db
        .select({ id: invites.id, email: invites.email, role: invites.role, expiresAt: invites.expiresAt })
        .from(invites)
        .where(and(eq(invites.workspaceId, v.workspaceId), isNull(invites.usedAt), isNull(invites.revokedAt)))
    : [];
  return { members, invites: open };
});

export const recentAudit = cache(async () => {
  const v = await requireViewer();
  if (!v.isOwner) return [];
  const db = await getDb();
  return db.select().from(auditLog).where(eq(auditLog.workspaceId, v.workspaceId)).orderBy(desc(auditLog.at)).limit(20);
});

/* ------------------------------------------------------------------------------------------- OpenRetain */

export const RANGES = [7, 30, 90, 365] as const;
export function parseRange(v: string | string[] | undefined): number {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return (RANGES as readonly number[]).includes(n) ? n : 30;
}

/** A loader's range: days back from now (the old form, still used by the CSV export) or a resolved Range. */
export type RangeArg = number | Range;
const asRange = (r: RangeArg): Range => (typeof r === "number" ? presetRange(r) : r);

const since = (days: number) => new Date(Date.now() - days * 86_400_000);

async function fxNow(): Promise<Fx> {
  const inst = await getInstance();
  return { reporting: inst.reportingCurrency, table: { base: inst.fxBase ?? inst.reportingCurrency, rates: inst.fxRates } };
}

/** Median days from a failed payment to its recovery, over recovered payments (null when there are none). */
function medianRecoverDays(rows: { status: string; failedAt: Date; resolvedAt: Date | null }[]): number | null {
  const d = rows
    .filter((p) => p.status === "recovered" && p.resolvedAt)
    .map((p) => (p.resolvedAt!.getTime() - p.failedAt.getTime()) / 86_400_000)
    .sort((a, b) => a - b);
  if (!d.length) return null;
  const mid = Math.floor(d.length / 2);
  return d.length % 2 ? d[mid]! : (d[mid - 1]! + d[mid]!) / 2;
}

/** Change of a figure vs the previous period (null without a previous value). */
export const relChange = (cur: number, prev: number) => (prev ? (cur - prev) / Math.abs(prev) : null);
/** Change of a rate in points (null when either side has no rate). */
export const ptsChange = (cur: number | null, prev: number | null) => (cur === null || prev === null ? null : cur - prev);

export const retentionOverview = cache(async (rangeArg: RangeArg) => {
  const v = await requireViewer();
  const range = asRange(rangeArg);
  const db = await getDb();
  const [sessions, pays, prevSessions, prevPays, fx, flowList] = await Promise.all([
    sessionRows(v.workspaceId, range.from, range.to),
    paymentRows(v.workspaceId, range.from, range.to),
    sessionRows(v.workspaceId, range.prevFrom, range.prevTo),
    paymentRows(v.workspaceId, range.prevFrom, range.prevTo),
    fxNow(),
    db.select({ id: flows.id, name: flows.name, reasons: flows.reasons }).from(flows).where(eq(flows.workspaceId, v.workspaceId)),
  ]);
  // A brand-new workspace (nothing ever happened) gets a welcome card instead of an empty dashboard.
  const started =
    sessions.length + pays.length + prevSessions.length + prevPays.length > 0 ||
    Boolean((await db.select({ id: cancelSessions.id }).from(cancelSessions).where(and(eq(cancelSessions.workspaceId, v.workspaceId), notLike(cancelSessions.id, "pv_%"))).limit(1))[0]) ||
    Boolean((await db.select({ id: failedPayments.id }).from(failedPayments).where(eq(failedPayments.workspaceId, v.workspaceId)).limit(1))[0]);
  const payments = pays.map((p) => p.fp);
  const now = new Date();
  const reasonLabels = new Map(flowList.flatMap((f) => f.reasons.map((r) => [r.id, r.label] as const)));
  const offers = M.offers(sessions, fx, now);
  const prevOffers = M.offers(prevSessions, fx, now);
  const recent = sessions.slice(0, 8);
  const ids = [...new Set(recent.map((s) => s.customerId).filter((x): x is number => x != null))];
  const names = new Map(
    ids.length
      ? (
          await db
            .select({ id: customers.id, name: customers.name, email: customers.email })
            .from(customers)
            .where(and(eq(customers.workspaceId, v.workspaceId), inArray(customers.id, ids)))
        ).map((c) => [c.id, c.name || c.email] as const)
      : [],
  );
  return {
    fx,
    range,
    started,
    totals: M.overview(sessions, payments, fx, now),
    previous: M.overview(
      prevSessions,
      prevPays.map((p) => p.fp),
      fx,
      now,
    ),
    accepted: offers.reduce((n, o) => n + o.accepted, 0),
    prevShown: prevOffers.reduce((n, o) => n + o.shown, 0),
    recoverDays: medianRecoverDays(payments),
    prevRecoverDays: medianRecoverDays(prevPays.map((p) => p.fp)),
    prevAccepted: prevSessions.length ? prevOffers.reduce((n, o) => n + o.accepted, 0) : null,
    weeks: M.weekly(sessions, payments, range.from, range.to, now),
    daily: M.daily(sessions, payments, range.from, range.to, now, range.days > 120 ? "week" : "day"),
    reasons: M.reasons(sessions, now).map((r) => ({ ...r, label: reasonLabels.get(r.id) ?? r.id })),
    offers,
    recent: recent.map((s) => ({ ...s, reasonLabel: reasonLabels.get(s.reasonId ?? "") ?? null, customerName: s.customerId ? (names.get(s.customerId) ?? null) : null })),
  };
});

/** Sidebar: the workspace's currency and when the last Stripe webhook event arrived. */
export const shellData = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const [[ws], at] = await Promise.all([db.select({ currency: workspaces.currency }).from(workspaces).where(eq(workspaces.id, v.workspaceId)), lastWebhookAt(v.workspaceId)]);
  // "Fresh" = an event in the last three days; older means the webhook may be broken (or the shop is quiet).
  return { currency: ws?.currency ?? "USD", lastWebhookAt: at, fresh: Boolean(at && Date.now() - at.getTime() < 3 * 86_400_000) };
});

export const listFlowsWithStats = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const [list, sessions, saves] = await Promise.all([
    db.select().from(flows).where(eq(flows.workspaceId, v.workspaceId)).orderBy(asc(flows.id)),
    sessionRows(v.workspaceId, since(90)),
    saveFacts(v.workspaceId),
  ]);
  const stats = M.byFlow(sessions);
  const now = new Date();
  const durable = (id: number) => durability(saves.filter((s) => s.flowId === id), now)[90];
  return { flows: list.map((f) => ({ ...f, stats: stats.get(f.id) ?? null, durable90: durable(f.id) })), groups: abGroups(list).map((g) => g.map((f) => f.id)), stats };
});

/**
 * Realized revenue of saves (realized.ts): what Stripe collected from saved customers after the save, less refunds,
 * until they cancelled. Counts saves made since OpenRetain began recording payments (the first one it recorded).
 */
export const realizedData = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const fx = await fxNow();
  const [first] = await db.select({ at: sql<Date | string | null>`min(${customerPayments.at})` }).from(customerPayments).where(eq(customerPayments.workspaceId, v.workspaceId));
  const since = first?.at ? new Date(first.at) : null;
  if (!since) return { since: null, fx, result: null };
  const [saves, money, gone] = await Promise.all([
    db
      .select({ customerId: cancelSessions.customerId, at: sql<Date | string>`coalesce(${cancelSessions.completedAt}, ${cancelSessions.startedAt})`, currency: cancelSessions.currency })
      .from(cancelSessions)
      .where(and(eq(cancelSessions.workspaceId, v.workspaceId), eq(cancelSessions.outcome, "saved"), eq(cancelSessions.shadow, false), notLike(cancelSessions.id, "pv_%"), gte(cancelSessions.startedAt, since))),
    db.select().from(customerPayments).where(and(eq(customerPayments.workspaceId, v.workspaceId), gte(customerPayments.at, since))),
    db.select({ id: customers.id, canceledAt: customers.canceledAt }).from(customers).where(and(eq(customers.workspaceId, v.workspaceId), sql`${customers.canceledAt} is not null`)),
  ]);
  const result = realized(
    saves.filter((x) => x.customerId !== null).map((x) => ({ customerId: x.customerId!, at: new Date(x.at), currency: x.currency })),
    money.filter((m) => m.customerId !== null).map((m) => ({ customerId: m.customerId!, kind: m.kind, amountCents: m.amountCents, currency: m.currency, at: m.at })),
    new Map(gone.map((g) => [g.id, g.canceledAt])),
    new Date(),
    (cents, currency) => {
      const x = convert(cents / 100, currency, fx.reporting, fx.table);
      return x === null ? null : Math.round(x * 100);
    },
  );
  return { since, fx, result };
});

/** Bounces, complaints and the suppression list (Emails page): reports are install-wide, sends are this workspace's. */
export const deliverabilityData = cache(async () => {
  const v = await requireViewer();
  return { ...(await deliverability(v.workspaceId)), webhookReady: Boolean(env.resendWebhookSecret || env.mailWebhookSecret) };
});

/** Holdout groups: cancel sessions shown no offer and failed payments left to Stripe, against the rest. */
export const holdoutData = cache(async () => {
  const v = await requireViewer();
  return holdoutReport(v.workspaceId);
});

export const getFlow = cache(async (id: number) => {
  const v = await requireViewer();
  const db = await getDb();
  const [f] = await db.select().from(flows).where(and(eq(flows.id, id), eq(flows.workspaceId, v.workspaceId)));
  return f ?? null;
});

export interface ArmView {
  offerId: string;
  label: string;
  shown: number;
  accepted: number;
  declined: number;
  rate: number | null;
  /** Share of a year's MRR kept per showing (a cancel 0, 30% off for 3 months 0.925): what the sampler rewards. */
  keptRate: number | null;
  /** Probability that this offer keeps the most MRR per showing, from the same Beta beliefs the sampler uses. */
  pBest: number;
}

/** Per adaptive answer of a flow: how each candidate did (all past decided sessions of this flow). */
export const adaptiveStats = cache(async (flowId: number) => {
  const v = await requireViewer();
  const db = await getDb();
  const [flow] = await db.select().from(flows).where(and(eq(flows.id, flowId), eq(flows.workspaceId, v.workspaceId)));
  if (!flow) return [];
  const adaptive = flow.reasons.filter((r) => r.offerId === ADAPTIVE);
  if (!adaptive.length) return [];
  // The same reward the sampler uses: a save's share of a year, times the observed durability of its kind of offer.
  const stay = await stayFactors(v.workspaceId, new Date(), horizonOf((await getSettings(v.workspaceId)).safety));
  // Grouped by what the reward depends on, so a big flow stays a few hundred rows.
  const rows = await db
    .select({
      reasonId: cancelSessions.reasonId,
      offerId: cancelSessions.offerId,
      outcome: cancelSessions.outcome,
      keptShare: cancelSessions.keptShare,
      mrrCents: cancelSessions.mrrCents,
      keptMrrCents: cancelSessions.keptMrrCents,
      n: sql<number>`count(*)::int`,
    })
    .from(cancelSessions)
    .where(and(eq(cancelSessions.workspaceId, v.workspaceId), eq(cancelSessions.flowId, flowId), eq(cancelSessions.offerShown, true), notLike(cancelSessions.id, "pv_%")))
    .groupBy(cancelSessions.reasonId, cancelSessions.offerId, cancelSessions.outcome, cancelSessions.keptShare, cancelSessions.mrrCents, cancelSessions.keptMrrCents);
  return adaptive.map((r) => {
    const arms = (r.candidates ?? []).map((id) => {
      const offer = flow.offers.find((o) => o.id === id);
      const mine = rows.filter((x) => x.reasonId === r.id && x.offerId === id);
      const count = (o: string | null) => mine.filter((x) => x.outcome === o).reduce((n, x) => n + x.n, 0);
      const accepted = count("saved");
      const declined = count("canceled");
      const value = mine.reduce((s, x) => s + x.n * sessionValue(x, offer), 0) * (stay.get(offer?.kind ?? "") ?? 1);
      const decided = accepted + declined;
      return { offerId: id, label: offer?.title ?? id, shown: mine.reduce((n, x) => n + x.n, 0), accepted, declined, value, rate: decided ? accepted / decided : null, keptRate: decided ? value / decided : null };
    });
    const p = probabilityBest(arms.map((a) => ({ id: a.offerId, accepted: a.accepted, declined: a.declined, value: a.value })), seeded(flowId * 31 + r.id.length));
    return { reasonId: r.id, label: r.label, arms: arms.map((a): ArmView => ({ offerId: a.offerId, label: a.label, shown: a.shown, accepted: a.accepted, declined: a.declined, rate: a.rate, keptRate: a.keptRate, pBest: p.get(a.offerId) ?? 0 })) };
  });
});

export interface DurabilityView {
  overall: Durability;
  /** The factor the sampler multiplies saves by, the observed stay over the horizon and how many saves it rests on. */
  stay: { factor: number; observed: number | null; saves: number; horizon: number };
  byOffer: { offerId: string; label: string; kind: string; d: Durability }[];
}

/**
 * Save durability (durability.ts): of the customers who took an offer, how many still pay 30, 90 and 180 days later.
 * For one flow (per offer of that flow) or for the whole workspace.
 */
export const saveDurability = cache(async (flowId?: number): Promise<DurabilityView> => {
  const v = await requireViewer();
  const db = await getDb();
  const now = new Date();
  const [rows, flowList, settings] = await Promise.all([
    saveFacts(v.workspaceId, undefined, flowId),
    db.select({ id: flows.id, offers: flows.offers }).from(flows).where(eq(flows.workspaceId, v.workspaceId)),
    getSettings(v.workspaceId),
  ]);
  const overall = durability(rows, now);
  const offers = new Map<string, { title: string }>(flowList.flatMap((f) => f.offers.map((o) => [`${f.id}:${o.id}`, o] as const)));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) if (r.offerId && r.flowId) groups.set(`${r.flowId}:${r.offerId}`, [...(groups.get(`${r.flowId}:${r.offerId}`) ?? []), r]);
  const byOffer = [...groups]
    .map(([key, list]) => ({ offerId: key.split(":")[1]!, label: offers.get(key)?.title ?? key.split(":")[1]!, kind: list[0]!.offerKind ?? "", d: durability(list, now) }))
    .sort((a, b) => b.d[30].eligible - a.d[30].eligible);
  return { overall, stay: stayFactor(overall, horizonOf(settings.safety)), byOffer };
});

/** Why churn changed: this range against the previous one, ranked drivers in sentences. */
export const whyData = cache(async (rangeArg: RangeArg) => {
  const v = await requireViewer();
  const range = asRange(rangeArg);
  const db = await getDb();
  const withPlan = (from: Date, to: Date) =>
    db
      .select({ s: cancelSessions, plan: customers.plan, interval: customers.interval })
      .from(cancelSessions)
      .leftJoin(customers, eq(customers.id, cancelSessions.customerId))
      .where(and(eq(cancelSessions.workspaceId, v.workspaceId), gte(cancelSessions.startedAt, from), lt(cancelSessions.startedAt, to), notLike(cancelSessions.id, "pv_%")));
  const [cur, prev, pays, prevPays, fx, flowList] = await Promise.all([
    withPlan(range.from, range.to),
    withPlan(range.prevFrom, range.prevTo),
    paymentRows(v.workspaceId, range.from, range.to),
    paymentRows(v.workspaceId, range.prevFrom, range.prevTo),
    fxNow(),
    db.select({ id: flows.id, name: flows.name, reasons: flows.reasons, offers: flows.offers }).from(flows).where(eq(flows.workspaceId, v.workspaceId)),
  ]);
  const reasonLabels = new Map(flowList.flatMap((f) => f.reasons.map((r) => [r.id, r.label] as const)));
  const offerLabels = new Map<string, string>(flowList.flatMap((f) => f.offers.map((o) => [`${f.id}:${o.id}`, `“${o.title}” in ${f.name}`] as const)));
  const toWhy = (rows: typeof cur) => rows.map((r) => ({ ...publicSession(r.s), plan: r.plan, interval: r.interval }));
  const toPay = (rows: typeof pays) => rows.map((p) => ({ ...p.fp, interval: p.interval }));
  const result = explainChange(
    { sessions: toWhy(cur), payments: toPay(pays) },
    { sessions: toWhy(prev), payments: toPay(prevPays) },
    fx,
    {
      reason: (id) => reasonLabels.get(id) ?? id,
      offer: (flowId, id) => offerLabels.get(`${flowId}:${id}`) ?? `“${id}”`,
      money: (c) => formatMoney(c, fx.reporting, { compact: Math.abs(c) >= 10_000 }),
    },
  );
  return { ...result, fx, range };
});

export type RiskView = "risk" | "high" | "medium" | "watch";

/**
 * Customers most likely to churn next, 50 a page, with the reasons and counts per level. The default view is
 * everyone at risk (high and medium); "watch" lists those with only a weak signal.
 */
export const atRiskCustomers = cache(async (page = 1, view: RiskView = "risk", pageSize = 50) => {
  const v = await requireViewer();
  const now = new Date();
  const inputs = await riskInputs(v.workspaceId);
  const scored = inputs.map((x) => ({ customer: x.customer, risk: riskScore(x.input, now) })).filter((x) => x.risk.score > 0);
  scored.sort((a, b) => b.risk.score - a.risk.score || b.customer.mrrCents - a.customer.mrrCents || a.customer.id - b.customer.id);
  const fx = await fxNow();
  const mrr = (rows: typeof scored) => rows.reduce((s, x) => s + (convertCents(x.customer.mrrCents, x.customer.currency, fx) ?? 0), 0);
  const high = scored.filter((x) => x.risk.level === "high");
  const medium = scored.filter((x) => x.risk.level === "medium");
  const shown = scored.filter((x) => (view === "risk" ? x.risk.level === "high" || x.risk.level === "medium" : view === "watch" ? x.risk.level === "low" : x.risk.level === view));
  const at = Math.min(Math.max(1, Math.floor(page) || 1), Math.max(1, Math.ceil(shown.length / pageSize)));
  return {
    top: shown.slice((at - 1) * pageSize, at * pageSize),
    total: shown.length,
    page: at,
    pageSize,
    view,
    active: inputs.length,
    high: high.length,
    medium: medium.length,
    low: scored.length - high.length - medium.length,
    highMrrCents: mrr(high),
    mediumMrrCents: mrr(medium),
    currency: fx.reporting,
  };
});

function convertCents(cents: number, currency: string, fx: Fx): number | null {
  const v = convert(cents / 100, currency, fx.reporting, fx.table);
  return v === null ? null : Math.round(v * 100);
}

export const customerRisk = cache(async (id: number): Promise<Risk | null> => {
  const v = await requireViewer();
  const [x] = await riskInputs(v.workspaceId, id);
  return x ? riskScore(x.input, new Date()) : null;
});

/** The Emails page: lifecycle settings and what was sent recently. */
export const lifecycleData = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const settings = await getSettings(v.workspaceId);
  const types = ["card_expiry_email", "pause_reminder_email", "winback_email"];
  const [recent, counts] = await Promise.all([
    db
      .select({ e: events, name: customers.name, email: customers.email })
      .from(events)
      .leftJoin(customers, eq(customers.id, events.customerId))
      .where(and(eq(events.workspaceId, v.workspaceId), inArray(events.type, types), lte(events.at, new Date())))
      .orderBy(desc(events.at))
      .limit(40),
    db
      .select({ type: events.type, n: sql<number>`count(*)::int` })
      .from(events)
      .where(and(eq(events.workspaceId, v.workspaceId), inArray(events.type, types), gte(events.at, since(30)), lte(events.at, new Date())))
      .groupBy(events.type),
  ]);
  const setup = env.demo
    ? []
    : [
        !env.publicUrl && "PUBLIC_URL (for the update-card and comeback links)",
        mailProblem(),
        !env.cronSecret && "CRON_SECRET, and a job that calls POST /api/cron every hour",
      ].filter((x): x is string => Boolean(x));
  // How many customers each email would reach on the next run (on or off), and whether the first import is still running:
  // until it finishes, more customers can still arrive (without an email for what was already due when they did).
  const [due, sync] = await Promise.all([lifecycleDueCounts(v.workspaceId), env.demo ? Promise.resolve(null) : stripeSyncState(v.workspaceId)]);
  const importing = Boolean(sync && !sync.lastFullAt);
  return { lifecycle: lifecycleOf(settings.lifecycle), brand: settings.brandName, recent, counts: Object.fromEntries(counts.map((c) => [c.type, c.n])) as Record<string, number>, setup, due, importing };
});

/** Customers, most recently changed first, one page at a time (50 on the page, everything for the CSV export). */
export const listCustomers = cache(async (q: string, status: string, page = 1, pageSize = 50) => {
  const v = await requireViewer();
  const db = await getDb();
  const conds = [eq(customers.workspaceId, v.workspaceId)];
  if (q) conds.push(or(ilike(customers.name, `%${q}%`), ilike(customers.email, `%${q}%`), ilike(customers.stripeId, `%${q}%`))!);
  if (["active", "canceled", "past_due"].includes(status)) conds.push(eq(customers.status, status));
  const [counted] = await db.select({ total: sql<number>`count(*)::int` }).from(customers).where(and(...conds));
  const total = counted?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const at = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const list = await db
    .select()
    .from(customers)
    .where(and(...conds))
    .orderBy(desc(customers.updatedAt), desc(customers.id))
    .limit(pageSize)
    .offset((at - 1) * pageSize);
  const ids = list.map((c) => c.id);
  const [last, counts] = ids.length
    ? await Promise.all([
        db.select({ id: events.customerId, at: sql<string>`max(${events.at})` }).from(events).where(inArray(events.customerId, ids)).groupBy(events.customerId),
        db.select({ id: cancelSessions.customerId, n: sql<number>`count(*)::int` }).from(cancelSessions).where(inArray(cancelSessions.customerId, ids)).groupBy(cancelSessions.customerId),
      ])
    : [[], []];
  const lastBy = new Map(last.map((r) => [r.id, new Date(r.at)]));
  const countBy = new Map(counts.map((r) => [r.id, r.n]));
  return { rows: list.map((c) => ({ c, lastAt: lastBy.get(c.id) ?? null, flows: countBy.get(c.id) ?? 0 })), total, page: at, pageSize };
});

export const getCustomer = cache(async (id: number) => {
  const v = await requireViewer();
  const db = await getDb();
  const [c] = await db.select().from(customers).where(and(eq(customers.id, id), eq(customers.workspaceId, v.workspaceId)));
  if (!c) return null;
  const [timeline, sessions, payments] = await Promise.all([
    db.select().from(events).where(and(eq(events.customerId, id), eq(events.workspaceId, v.workspaceId))).orderBy(desc(events.at)).limit(200),
    db
      .select()
      .from(cancelSessions)
      .where(and(eq(cancelSessions.customerId, id), eq(cancelSessions.workspaceId, v.workspaceId), notLike(cancelSessions.id, "pv_%")))
      .orderBy(desc(cancelSessions.startedAt))
      .then((rows) => rows.map(publicSession)),
    db.select().from(failedPayments).where(and(eq(failedPayments.customerId, id), eq(failedPayments.workspaceId, v.workspaceId))).orderBy(desc(failedPayments.failedAt)),
  ]);
  return { customer: c, timeline, sessions, payments };
});

export const feedbackData = cache(async (rangeArg: RangeArg, theme: string, q: string) => {
  const v = await requireViewer();
  const range = asRange(rangeArg);
  const db = await getDb();
  const [sessions, flowList] = await Promise.all([sessionRows(v.workspaceId, range.from, range.to), db.select({ reasons: flows.reasons }).from(flows).where(eq(flows.workspaceId, v.workspaceId))]);
  const labels = new Map(flowList.flatMap((f) => f.reasons.map((r) => [r.id, r.label] as const)));
  const needle = q.toLowerCase();
  const matching = sessions
    .filter((s) => s.feedback)
    .filter((s) => !theme || s.themes.includes(theme))
    .filter((s) => !needle || s.feedback!.toLowerCase().includes(needle));
  const answers = matching.slice(0, 60);
  const customerNames = new Map(
    (await db.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.workspaceId, v.workspaceId))).map((c) => [c.id, c.name] as const),
  );
  return {
    reasons: M.reasons(sessions).map((r) => ({ ...r, label: labels.get(r.id) ?? r.id })),
    themes: M.themes(sessions),
    answered: sessions.filter((s) => s.feedback).length,
    matched: matching.length,
    answers: answers.map((s) => ({ ...s, reasonLabel: labels.get(s.reasonId ?? "") ?? s.reasonId, customerName: s.customerId ? customerNames.get(s.customerId) ?? null : null })),
  };
});

export const recoveryData = cache(async (rangeArg: RangeArg) => {
  const v = await requireViewer();
  const range = asRange(rangeArg);
  const [rows, prevRows, fx, settings] = await Promise.all([
    paymentRows(v.workspaceId, range.from, range.to),
    paymentRows(v.workspaceId, range.prevFrom, range.prevTo),
    fxNow(),
    getSettings(v.workspaceId),
  ]);
  // What still stops recovery emails from going out (the cron job skips silently otherwise).
  const setup = env.demo
    ? []
    : [
        !env.publicUrl && "PUBLIC_URL (the https:// address customers reach this install at)",
        mailProblem(),
        !env.cronSecret && "CRON_SECRET, and a job that calls POST /api/cron every hour",
      ].filter((x): x is string => Boolean(x));
  return {
    rows,
    fx,
    range,
    totals: M.overview([], rows.map((r) => r.fp), fx),
    previous: prevRows.length ? M.overview([], prevRows.map((r) => r.fp), fx) : null,
    settings,
    setup,
  };
});

export const installData = cache(async () => {
  const v = await requireViewer();
  const settings = await getSettings(v.workspaceId);
  const stripe = await connectionView(v.workspaceId, "stripe");
  // The embed secret is shown to owners and admins only; the public demo shows a placeholder.
  const secret = v.kind === "demo" ? "sk_ret_demo_placeholder_not_a_real_secret" : v.canEdit ? secretFor(settings.publicId, settings.embedKeyVersion) : null;
  // The demo is shown as a connected install (see DEMO_CONNECTIONS).
  if (v.kind === "demo") return { settings, secret, stripeConnected: true, webhookConnected: true };
  return { settings, secret, stripeConnected: keyAccess(stripe.savedSecrets) !== "none", webhookConnected: stripe.savedSecrets.includes("webhookSecret") };
});

export const workspaceSettings = cache(async () => {
  const v = await requireViewer();
  return getSettings(v.workspaceId);
});

/* ------------------------------------------------------------------------------------------- Platform: API, alerts, data health */

const OUTCOME_FILTERS = ["saved", "canceled", "abandoned", "open"] as const;

/** Cancel-flow visits in a range, newest first, one page at a time (API: /api/v1/cancel-flows). */
export const listCancelSessions = cache(async (rangeArg: RangeArg, outcome: string, page = 1, pageSize = 50) => {
  const v = await requireViewer();
  const range = asRange(rangeArg);
  const db = await getDb();
  const conds = [eq(cancelSessions.workspaceId, v.workspaceId), gte(cancelSessions.startedAt, range.from), lt(cancelSessions.startedAt, range.to), notLike(cancelSessions.id, "pv_%")];
  const cutoff = new Date(Date.now() - M.ABANDON_AFTER_MS);
  if (outcome === "saved" || outcome === "canceled") conds.push(eq(cancelSessions.outcome, outcome));
  // Without a decision: abandoned after two hours, still open before that (the same rule as the metrics).
  if (outcome === "abandoned") conds.push(or(eq(cancelSessions.outcome, "abandoned"), and(isNull(cancelSessions.outcome), lt(cancelSessions.startedAt, cutoff)))!);
  if (outcome === "open") conds.push(and(isNull(cancelSessions.outcome), gte(cancelSessions.startedAt, cutoff))!);
  const [counted] = await db.select({ total: sql<number>`count(*)::int` }).from(cancelSessions).where(and(...conds));
  const total = counted?.total ?? 0;
  const at = Math.min(Math.max(1, Math.floor(page) || 1), Math.max(1, Math.ceil(total / pageSize)));
  const [rows, flowList] = await Promise.all([
    db
      .select({ s: cancelSessions, name: customers.name, email: customers.email, stripeId: customers.stripeId })
      .from(cancelSessions)
      .leftJoin(customers, eq(customers.id, cancelSessions.customerId))
      .where(and(...conds))
      .orderBy(desc(cancelSessions.startedAt), desc(cancelSessions.id))
      .limit(pageSize)
      .offset((at - 1) * pageSize),
    db.select({ id: flows.id, name: flows.name, reasons: flows.reasons, offers: flows.offers }).from(flows).where(eq(flows.workspaceId, v.workspaceId)),
  ]);
  const byId = new Map(flowList.map((f) => [f.id, f]));
  const now = new Date();
  return {
    range,
    total,
    page: at,
    pageSize,
    rows: rows.map(({ s: raw, name, email, stripeId }) => {
      // Never the id: it is the credential of the customer's flow page (see sessionRef).
      const s = publicSession(raw);
      const f = s.flowId ? byId.get(s.flowId) : undefined;
      return {
        ...s,
        outcome: M.outcomeOf(s, now),
        customer: s.customerId ? { id: s.customerId, name, email, stripeId } : null,
        flowName: f?.name ?? null,
        reasonLabel: s.reasonId ? (f?.reasons.find((r) => r.id === s.reasonId)?.label ?? s.reasonId) : null,
        offerTitle: s.offerId ? (f?.offers.find((o) => o.id === s.offerId)?.title ?? s.offerId) : null,
      };
    }),
  };
});
export const SESSION_OUTCOMES = OUTCOME_FILTERS;

/** A customer of this workspace by its id or its Stripe id (cus_…). */
export const customerIdFor = cache(async (ref: string): Promise<number | null> => {
  const v = await requireViewer();
  const db = await getDb();
  const cond = /^\d{1,9}$/.test(ref) ? eq(customers.id, Number(ref)) : /^cus_[A-Za-z0-9]{1,64}$/.test(ref) ? eq(customers.stripeId, ref) : null;
  if (!cond) return null;
  const [c] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.workspaceId, v.workspaceId), cond));
  return c?.id ?? null;
});

/** API tokens of this workspace (never the tokens themselves: prefix and hash only), newest first. */
export const listApiTokens = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const rows = await db
    .select({ id: apiTokens.id, name: apiTokens.name, prefix: apiTokens.prefix, scopes: apiTokens.scopes, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt, revokedAt: apiTokens.revokedAt, createdBy: users.name })
    .from(apiTokens)
    .leftJoin(users, eq(users.id, apiTokens.createdBy))
    .where(eq(apiTokens.workspaceId, v.workspaceId))
    .orderBy(sql`${apiTokens.revokedAt} is not null`, desc(apiTokens.createdAt));
  // The demo has no accounts: its sample tokens are shown as made by the sample team.
  return v.kind === "demo" ? rows.map((r, i) => ({ ...r, createdBy: r.name.includes("Jonas") ? "Jonas Weber" : i % 2 ? "Jonas Weber" : "Maya Fischer" })) : rows;
});

export const WEBHOOK_FILTERS = ["all", "failed", "processed", "ignored"] as const;

/** The Stripe webhook log: newest first, filtered by status, one page at a time, with counts for the last 7 days. */
export const webhookLog = cache(async (status: string, page = 1, pageSize = 50) => {
  const v = await requireViewer();
  const db = await getDb();
  const conds = [eq(stripeEvents.workspaceId, v.workspaceId), lte(stripeEvents.receivedAt, new Date())];
  if (status === "failed" || status === "processed" || status === "ignored") conds.push(eq(stripeEvents.status, status));
  const [counted] = await db.select({ total: sql<number>`count(*)::int` }).from(stripeEvents).where(and(...conds));
  const total = counted?.total ?? 0;
  const at = Math.min(Math.max(1, Math.floor(page) || 1), Math.max(1, Math.ceil(total / pageSize)));
  const [rows, week] = await Promise.all([
    db
      .select({
        id: stripeEvents.id,
        eventId: stripeEvents.eventId,
        type: stripeEvents.type,
        status: stripeEvents.status,
        result: stripeEvents.result,
        error: stripeEvents.error,
        hasPayload: sql<boolean>`${stripeEvents.payload} is not null`,
        attempts: stripeEvents.attempts,
        receivedAt: stripeEvents.receivedAt,
        replayedAt: stripeEvents.replayedAt,
        replayStatus: stripeEvents.replayStatus,
      })
      .from(stripeEvents)
      .where(and(...conds))
      .orderBy(desc(stripeEvents.receivedAt), desc(stripeEvents.id))
      .limit(pageSize)
      .offset((at - 1) * pageSize),
    db
      .select({ status: stripeEvents.status, n: sql<number>`count(*)::int` })
      .from(stripeEvents)
      .where(and(eq(stripeEvents.workspaceId, v.workspaceId), gte(stripeEvents.receivedAt, since(7)), lte(stripeEvents.receivedAt, new Date())))
      .groupBy(stripeEvents.status),
  ]);
  const counts = Object.fromEntries(week.map((r) => [r.status, r.n])) as Partial<Record<string, number>>;
  return { rows, total, page: at, pageSize, week: { processed: counts.processed ?? 0, ignored: counts.ignored ?? 0, failed: counts.failed ?? 0 } };
});

/** The event a replay just ran (Data health shows its result after the redirect). Null unless it was replayed. */
export const replayedEvent = cache(async (id: number) => {
  const v = await requireViewer();
  if (!Number.isInteger(id) || id < 1) return null;
  const db = await getDb();
  const [row] = await db
    .select({ type: stripeEvents.type, eventId: stripeEvents.eventId, result: stripeEvents.result, replayStatus: stripeEvents.replayStatus })
    .from(stripeEvents)
    .where(and(eq(stripeEvents.id, id), eq(stripeEvents.workspaceId, v.workspaceId)));
  return row?.replayStatus === "ok" ? row : null;
});

export type CheckStatus = "ok" | "warn" | "bad";
export interface SetupCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  fix?: { href: string; label: string };
}

const DOCS = (file: string, anchor = "") => `${brand.repo}/blob/main/docs/${file}${anchor ? `#${anchor}` : ""}`;

/**
 * Which of the events OpenRetain needs have arrived in the last 90 days. Stripe does not tell a restricted key which
 * events an endpoint sends, so the log is the evidence: an event type that never arrived is either not selected on the
 * endpoint or has not happened yet (a card renewed by the network is rare). Named, so it can be checked in Stripe.
 */
function eventTypesCheck(seen: string[], anyEvent: boolean): SetupCheck {
  const missing = missingEventTypes(seen);
  const fix = { href: DOCS("webhooks.md", "the-webhook-endpoint"), label: "The event list" };
  if (!anyEvent) return { id: "webhook-events", label: "Webhook events", status: "warn", detail: `No event yet. Select all ${WEBHOOK_EVENT_TYPES.length} events on the Stripe endpoint (Install lists them).`, fix };
  if (!missing.length) return { id: "webhook-events", label: "Webhook events", status: "ok", detail: `All ${WEBHOOK_EVENT_TYPES.length} event types OpenRetain uses arrived in the last 90 days.` };
  return {
    id: "webhook-events",
    label: "Webhook events",
    status: "warn",
    detail: `Not received in the last 90 days: ${missing.join(", ")}. Check that they are selected on the Stripe endpoint; some are simply rare.`,
    fix,
  };
}

/** The Stripe customer import: the at-risk list and the lifecycle emails only know the customers it brought in. */
function importCheck(demo: boolean, keySaved: boolean, row: Awaited<ReturnType<typeof stripeSyncState>>): SetupCheck {
  const base = { id: "stripe-sync", label: "Customer import" };
  if (demo) return { ...base, status: "ok", detail: "Every Stripe customer with a subscription is imported; the last pass finished 3 hours ago." };
  if (!keySaved) return { ...base, status: "warn", detail: "Waits for the Stripe key. Until then no customer is learned: cancel flows need the key, and failed payments of customers not known yet are ignored.", fix: { href: "/connections", label: "Connect Stripe" } };
  if (row?.lastError) return { ...base, status: "bad", detail: `The last run failed: ${row.lastError}`, fix: { href: "/data-health#import", label: "Sync now" } };
  if (!row?.lastFullAt)
    return {
      ...base,
      status: "warn",
      detail: row?.cursor ? `First import in progress: ${row.customersSynced} customers so far.` : "Not imported yet: it runs with the scheduled job (/api/cron), or press Sync now.",
      fix: { href: "/data-health#import", label: "Sync now" },
    };
  const late = Date.now() - row.lastFullAt.getTime() > 2 * RESYNC_AFTER_MS;
  return { ...base, status: late ? "warn" : "ok", detail: `Last full pass ${relativeTime(row.lastFullAt)}.${late ? " Check that the scheduled job runs." : " Runs again daily."}` };
}

/**
 * Stripe's own dunning settings cannot be read with a restricted key, but their effect shows in the webhook log: every
 * retry that fails sends invoice.payment_failed again for the same invoice. Failed payments older than a week with no
 * repeat at all mean Stripe is not retrying (Smart Retries off, or a retry schedule of zero).
 */
function retriesCheck(demo: boolean, olderFailures: number, retries: number): SetupCheck {
  const base = { id: "stripe-retries", label: "Stripe retries and emails", fix: { href: DOCS("stripe-dunning.md"), label: "Running alongside Stripe's dunning" } };
  if (demo) return { ...base, status: "ok", detail: "Stripe retries failed invoices (Smart Retries on). Keep Stripe's own failed-payment emails off, so customers get one set of emails." };
  if (olderFailures >= 3 && retries === 0)
    return {
      ...base,
      status: "warn",
      detail: `${olderFailures} failed payments in the last 90 days and no retry from Stripe for any of them. Turn on Smart Retries (Billing › Revenue recovery › Retries): OpenRetain's emails bring customers to update their card, Stripe's retries charge it.`,
    };
  return {
    ...base,
    status: "ok",
    detail: retries
      ? `Stripe retried failed invoices ${retries} times in the last 90 days. Keep Stripe's own failed-payment emails off, so customers get one set of emails.`
      : "No failed payment to judge yet. Keep Smart Retries on and Stripe's own failed-payment emails off, so customers get one set of emails.",
  };
}

/** Setup checks for Data health: what is missing for emails, webhooks and the cancel flow to work, each with where to fix it. */
export const setupChecks = cache(async (): Promise<SetupCheck[]> => {
  const v = await requireViewer();
  const db = await getDb();
  const demo = v.kind === "demo";
  const [stripe, last, [embed], [failed], seenTypes, sync, [olderFailures], [retried], settings, jobs] = await Promise.all([
    connectionView(v.workspaceId, "stripe"),
    lastWebhookAt(v.workspaceId),
    db
      .select({ at: sql<string | null>`max(${cancelSessions.startedAt})` })
      .from(cancelSessions)
      .where(and(eq(cancelSessions.workspaceId, v.workspaceId), eq(cancelSessions.test, false), notLike(cancelSessions.id, "pv_%"), lte(cancelSessions.startedAt, new Date()))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(stripeEvents)
      .where(and(eq(stripeEvents.workspaceId, v.workspaceId), eq(stripeEvents.status, "failed"), gte(stripeEvents.receivedAt, since(7)))),
    db
      .selectDistinct({ type: stripeEvents.type })
      .from(stripeEvents)
      .where(and(eq(stripeEvents.workspaceId, v.workspaceId), gte(stripeEvents.receivedAt, since(90)))),
    stripeSyncState(v.workspaceId),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(failedPayments)
      .where(and(eq(failedPayments.workspaceId, v.workspaceId), gte(failedPayments.failedAt, since(90)), lte(failedPayments.failedAt, since(7)))),
    // Each of Stripe's retries that fails sends invoice.payment_failed again for the same invoice ("already recorded").
    db
      .select({ n: sql<number>`count(distinct ${stripeEvents.eventId})::int` })
      .from(stripeEvents)
      .where(and(eq(stripeEvents.workspaceId, v.workspaceId), eq(stripeEvents.type, "invoice.payment_failed"), eq(stripeEvents.result, "already recorded"), gte(stripeEvents.receivedAt, since(90)))),
    getSettings(v.workspaceId),
    scheduledJobsView(),
  ]);
  const env_ = (ok: boolean) => (demo ? true : ok);
  let mail: { status: CheckStatus; detail: string };
  try {
    const m = getMailer();
    mail = m ? { status: "ok", detail: `${mailerLabel(m)} sends as ${process.env.MAIL_FROM}.` } : { status: "bad", detail: "No mail provider: recovery, lifecycle and digest emails are not sent. Set BREVO_API_KEY, RESEND_API_KEY or SMTP_URL (SES, Postmark, Mailgun or any SMTP server) with MAIL_FROM." };
  } catch (err) {
    mail = { status: "bad", detail: err instanceof Error ? err.message : String(err) };
  }
  if (demo) mail = { status: "ok", detail: "Brevo sends as Acme Analytics <billing@acme-analytics.example>." };
  const access = demo ? "write" : keyAccess(stripe.savedSecrets);
  const stripeKey = access !== "none";
  const whsec = demo || stripe.savedSecrets.includes("webhookSecret");
  const ageH = last ? (Date.now() - last.getTime()) / 3_600_000 : null;
  const embedAt = embed?.at ? new Date(embed.at) : null;
  const embedDays = embedAt ? (Date.now() - embedAt.getTime()) / 86_400_000 : null;
  const failedN = failed?.n ?? 0;
  return [
    {
      id: "public-url",
      label: "PUBLIC_URL",
      status: env_(Boolean(env.publicUrl)) ? "ok" : "bad",
      detail: demo ? "https://demo.openretain.example" : env.publicUrl ? env.publicUrl : "Not set: update-card and comeback links in emails cannot be built, and pages guess this install's address from the request.",
      fix: env_(Boolean(env.publicUrl)) ? undefined : { href: DOCS("environment.md"), label: "Set PUBLIC_URL" },
    },
    { id: "mail", label: "Mail provider", status: mail.status, detail: mail.detail, fix: mail.status === "ok" ? undefined : { href: DOCS("environment.md"), label: "Add a mail key" } },
    {
      id: "cron",
      label: "CRON_SECRET",
      status: env_(Boolean(env.cronSecret)) ? "ok" : "bad",
      detail: env_(Boolean(env.cronSecret)) ? "Set. Call POST /api/cron every hour with it: recovery, lifecycle and digest emails and alerts run there." : "Not set: no recovery, lifecycle or digest email and no alert is ever sent.",
      fix: env_(Boolean(env.cronSecret)) ? undefined : { href: DOCS("environment.md"), label: "Schedule the job" },
    },
    {
      id: "app-secret",
      label: "APP_SECRET",
      status: env_(Boolean(process.env.APP_SECRET)) ? "ok" : env.production ? "bad" : "warn",
      detail: env_(Boolean(process.env.APP_SECRET)) ? "Set. Saved keys and signed links survive a redeploy." : "Not set: a development secret in the data folder is used. Set one before you deploy, or saved keys stop working.",
      fix: env_(Boolean(process.env.APP_SECRET)) ? undefined : { href: DOCS("environment.md"), label: "Generate one" },
    },
    {
      id: "stripe-key",
      label: "Stripe key",
      status: access === "write" ? "ok" : access === "read" ? "warn" : "bad",
      detail: access === "write"
        ? `Saved (encrypted)${stripe.savedSecrets.includes("readKey") ? ", with a separate read-only key for the import, webhooks and reports" : ""}. Offers are applied and cancellations made in Stripe.`
        : access === "read"
        ? "Read-only key only: the import, dashboards, webhooks and the reconciliation report work; the cancel flow, save offers, recovery and lifecycle emails and the payment banner are off until a write key is added."
        : "Not saved: cancel flows cannot open, and a customer OpenRetain does not know yet cannot be read from Stripe, so their failed payments and new subscriptions are ignored (no recovery email).",
      fix: access === "write" ? undefined : { href: "/connections", label: access === "read" ? "Add a write key" : "Connect Stripe" },
    },
    {
      id: "webhook-secret",
      label: "Webhook signing secret",
      status: whsec ? "ok" : "bad",
      detail: whsec ? "Saved. Every event is checked against it." : "Not saved: Stripe events are refused, so failed payments and cancellations made in Stripe are missed.",
      fix: whsec ? undefined : { href: "/connections", label: "Paste the signing secret" },
    },
    {
      id: "last-webhook",
      label: "Last webhook",
      status: ageH === null ? (whsec ? "bad" : "warn") : ageH < 72 ? "ok" : "warn",
      detail:
        last === null
          ? "No Stripe event has arrived yet. Add the endpoint in Stripe (Install shows it) and send a test event."
          : `${relativeTime(last)}. ${ageH! < 72 ? "Events are arriving." : "Quiet for more than three days: check the endpoint and its signing secret in Stripe, or it is a quiet week."}`,
      fix: ageH !== null && ageH < 72 ? undefined : { href: "/install", label: "Webhook endpoint" },
    },
    eventTypesCheck(demo ? [...WEBHOOK_EVENT_TYPES] : seenTypes.map((r) => r.type), last !== null),
    importCheck(demo, stripeKey, sync),
    retriesCheck(demo, olderFailures?.n ?? 0, retried?.n ?? 0),
    {
      id: "failed-events",
      label: "Failed events",
      status: failedN ? "warn" : "ok",
      detail: failedN ? `${failedN} event${failedN === 1 ? "" : "s"} failed in the last 7 days. Replay them below once the cause is fixed.` : "None in the last 7 days.",
      fix: failedN ? { href: "/data-health?status=failed#events", label: "Show failed events" } : undefined,
    },
    {
      id: "embed",
      label: "Cancel flow installed",
      status: embedDays === null ? "warn" : embedDays <= 30 ? "ok" : "warn",
      detail:
        embedAt === null
          ? "No customer has opened a cancel flow from your app yet (previews do not count)."
          : `Last opened by a customer ${relativeTime(embedAt)}.${embedDays! > 30 ? " Nothing for a month: check that the button still loads embed.js." : ""}`,
      fix: embedDays !== null && embedDays <= 30 ? undefined : { href: "/install", label: "Install the button" },
    },
    jobsCheck(env_(Boolean(env.cronSecret)), jobs.jobs, jobs.staleHours),
    legacyHashCheck(legacyHashesAllowed(settings), settings.legacyHashUsedAt),
  ];
});

/** Scheduled jobs (Data health): the worst state of the jobs /api/cron runs. */
export function jobsCheck(cronOn: boolean, jobs: JobHealth[], stale: number): SetupCheck {
  const base = { id: "jobs", label: "Scheduled jobs", fix: { href: "/data-health#jobs", label: "Show the jobs" } };
  if (!cronOn) return { ...base, status: "bad", detail: "Off until CRON_SECRET is set." };
  const failing = jobs.filter((j) => j.state === "failing");
  const late = jobs.filter((j) => j.state === "late" || j.state === "never");
  if (failing.length) return { ...base, status: "bad", detail: `${failing.map((j) => j.label).join(", ")} failed on the last run. The error is below; the other jobs still ran.` };
  if (late.length === jobs.length) return { ...base, status: "bad", detail: jobs.some((j) => j.lastStartedAt) ? `No run for more than ${stale} hours: check that the scheduler still calls /api/cron.` : "No run recorded yet: schedule POST /api/cron every hour." };
  if (late.length) return { ...base, status: "warn", detail: `${late.map((j) => j.label).join(", ")} did not run for more than ${stale} hours.` };
  const last = jobs.map((j) => j.lastStartedAt).filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0];
  return { ...base, status: "ok", fix: undefined, detail: `Every job ran${last ? ` (last run ${relativeTime(last)})` : ""} and succeeded. One run at a time: an overlapping call is skipped.` };
}

/** Data health, Scheduled jobs: each job's last run, duration and failures (install-wide; sample runs in the demo). */
export const scheduledJobsView = cache(async () => {
  const v = await requireViewer();
  if (v.kind === "demo") {
    const now = Date.now();
    const durations: Record<string, number> = { "stripe-sync": 18_400, dunning: 1_250, lifecycle: 2_100, digest: 40, alerts: 310, "webhook-retries": 520, prune: 95 };
    const jobs: JobHealth[] = CRON_JOBS.map((job) => ({
      job,
      label: JOB_LABELS[job] ?? job,
      state: "ok",
      lastStartedAt: new Date(now - 23 * 60_000),
      lastFinishedAt: new Date(now - 23 * 60_000 + (durations[job] ?? 100)),
      lastDurationMs: durations[job] ?? 100,
      lastError: null,
      runs24h: 24,
      failures24h: job === "webhook-retries" ? 1 : 0,
    }));
    return { jobs, staleHours: staleHours(), healthy: true };
  }
  return scheduledJobs();
});

/**
 * Legacy customer hashes (an HMAC of the customer id alone: no expiry, no replay protection). Off for new workspaces;
 * a workspace that still accepts them gets a warning until it switches to link tokens. Removal is planned for 0.4.0.
 */
export function legacyHashCheck(on: boolean, lastUsed: Date | null, now = new Date()): SetupCheck {
  const base = { id: "legacy-hashes", label: "Legacy customer hashes" };
  if (!on) return { ...base, status: "ok", detail: "Off: only signed, expiring link tokens open the cancel flow and the banner." };
  return {
    ...base,
    status: "warn",
    detail: `Still accepted (no expiry, no replay protection; removal planned for 0.4.0). ${lastUsed ? `Last used ${relativeTime(lastUsed, now)}.` : "None used yet."} Sign link tokens on your server, then turn this off under Install.`,
    fix: { href: "/install", label: "Switch to link tokens" },
  };
}

/** Data health: the outgoing webhook log (Connections › Webhook) with each message's tries and the next one. */
export const outgoingWebhooks = cache(async () => {
  const v = await requireViewer();
  if (v.kind === "demo") {
    const now = Date.now();
    const at = (h: number) => new Date(now - h * 3_600_000);
    const row = (id: number, type: string, h: number, status: "delivered" | "pending" | "failed", attempts: number, lastStatus: number | null, lastError: string | null, next: Date | null) => ({ id, type, status, attempts, lastStatus, lastError, nextAttemptAt: next, createdAt: at(h), deliveredAt: status === "delivered" ? at(h - 0.01) : null });
    return {
      connected: true,
      canEdit: false,
      rows: [
        row(6, "customer.saved", 0.4, "delivered", 1, 200, null, null),
        row(5, "payment.recovered", 2.5, "pending", 2, 503, "HTTP 503", new Date(now + 2 * 3_600_000)),
        row(4, "customer.canceled", 5, "delivered", 1, 200, null, null),
        row(3, "customer.saved", 9, "delivered", 3, 200, null, null),
        row(2, "customer.canceled", 26, "delivered", 1, 204, null, null),
      ],
    };
  }
  const [hook, rows] = await Promise.all([connectionView(v.workspaceId, "webhook"), deliveryLog(v.workspaceId)]);
  return { connected: hook.savedSecrets.includes("url") || Boolean(hook.values.url), canEdit: v.canEdit, rows };
});

/** Data health: the Stripe customer import (last full pass, a pass in progress, the last error) and the customer count. */
export const stripeImportData = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const [[count], stripe] = await Promise.all([db.select({ n: sql<number>`count(*)::int` }).from(customers).where(eq(customers.workspaceId, v.workspaceId)), connectionView(v.workspaceId, "stripe")]);
  if (v.kind === "demo") {
    const at = new Date(Date.now() - 3 * 3_600_000);
    return { connected: true, lastFullAt: at, lastRunAt: at, inProgress: false, lean: false, synced: count?.n ?? 0, lastError: null as string | null, customers: count?.n ?? 0, canEdit: false };
  }
  const row = await stripeSyncState(v.workspaceId);
  return {
    connected: keyAccess(stripe.savedSecrets) !== "none",
    lastFullAt: row?.lastFullAt ?? null,
    lastRunAt: row?.lastRunAt ?? null,
    inProgress: Boolean(row?.cursor),
    /** Stripe was slow, so this pass reads pages without the card expansions: card expiry stays empty for new customers. */
    lean: Boolean(row?.cursor && row?.lean),
    synced: row?.customersSynced ?? 0,
    lastError: row?.lastError ?? null,
    customers: count?.n ?? 0,
    canEdit: v.canEdit,
  };
});

/** The demo has no accounts: what the opt-ins of a team look like. */
const DEMO_OPT_INS = [
  { userId: -1, name: "Maya Fischer", email: "maya@acme-analytics.example", role: "owner" as const, weeklyDigest: true, alertEmails: true },
  { userId: -2, name: "Jonas Weber", email: "jonas@acme-analytics.example", role: "admin" as const, weeklyDigest: true, alertEmails: false },
  { userId: -3, name: "Priya Patel", email: "priya@acme-analytics.example", role: "viewer" as const, weeklyDigest: false, alertEmails: false },
];

/** Digest & alerts: rules, who gets what, the next digest and the message log. */
export const alertsData = cache(async (page = 1, pageSize = 25) => {
  const v = await requireViewer();
  const db = await getDb();
  const demo = v.kind === "demo";
  const [inst, ruleRows, settings, slack, team, [counted]] = await Promise.all([
    getInstance(),
    db.select().from(alertRules).where(eq(alertRules.workspaceId, v.workspaceId)),
    getSettings(v.workspaceId),
    connectionView(v.workspaceId, "slack"),
    demo
      ? Promise.resolve(DEMO_OPT_INS)
      : db
          .select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, weeklyDigest: memberships.weeklyDigest, alertEmails: memberships.alertEmails })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(eq(memberships.workspaceId, v.workspaceId))
          .orderBy(asc(users.id)),
    db.select({ total: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.workspaceId, v.workspaceId), lte(notifications.createdAt, new Date()))),
  ]);
  const total = counted?.total ?? 0;
  const at = Math.min(Math.max(1, Math.floor(page) || 1), Math.max(1, Math.ceil(total / pageSize)));
  const log = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.workspaceId, v.workspaceId), lte(notifications.createdAt, new Date())))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(pageSize)
    .offset((at - 1) * pageSize);
  let mailReady = demo;
  if (!demo) {
    try {
      mailReady = Boolean(getMailer());
    } catch {
      mailReady = false;
    }
  }
  const me = demo ? DEMO_OPT_INS[0]! : v.user ? (team.find((m) => m.userId === v.user!.id) ?? null) : null;
  return {
    rules: rulesWithDefaults(ruleRows),
    currency: inst.reportingCurrency,
    digestSlack: demo ? true : settings.digestSlack,
    slackConnected: demo || slack.savedSecrets.includes("webhookUrl"),
    mailReady,
    cronReady: demo || Boolean(env.cronSecret),
    team: v.isOwner || demo ? team : [],
    me,
    log,
    total,
    page: at,
    pageSize,
  };
});

/** The digest the next cron run would send for this workspace: subject and text as sent, and the figures behind them. */
export const digestPreview = cache(async () => {
  const v = await requireViewer();
  const now = new Date();
  const url = env.publicUrl ?? (v.kind === "demo" ? "https://demo.openretain.example" : null);
  const week = lastWeek(now);
  const input = await digestInput(v.workspaceId, week, now, url);
  return { week, input, ...buildDigest(input) };
});
