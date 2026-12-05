import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, ne, notLike, or, sql } from "drizzle-orm";
import { cache } from "react";
import { requireViewer } from "@/lib/auth";
import { getDb } from "@/db";
import { ADAPTIVE, auditLog, cancelSessions, connections, customers, events, failedPayments, flows, instance, invites, memberships, users, workspaces } from "@/db/schema";
import { presetRange, type Range } from "@/lib/range";
import { PROVIDERS } from "@/config/providers";
import { connectionView, type ConnectionView } from "@/lib/connections";
import { convert, missingRates, type FxTable } from "@/lib/fx";
import * as M from "@/lib/retention/metrics";
import type { Fx } from "@/lib/retention/metrics";
import { abGroups } from "@/lib/retention/segment";
import { getSettings, secretFor } from "@/lib/retention/service";
import { probabilityBest, seeded } from "@/lib/retention/bandit";
import { riskScore, type Risk, type RiskInput } from "@/lib/retention/risk";
import { explainChange } from "@/lib/retention/why";
import { lifecycleOf } from "@/lib/retention/texts";
import { formatMoney } from "@/lib/retention/mrr";
import { env } from "@/lib/env";
import { getMailer } from "@/lib/mail";

/*
 * EVERY exported loader starts with `await requireViewer()` and filters by the viewer's workspace.
 * Round-1 review fix 1: the check lived only in the layout, and Next can render a page segment WITHOUT its
 * layout for an RSC request, so data was readable with no login. forge_check's auth-guard gate and
 * e2e/auth.spec.ts enforce it.
 */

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
  stripe: { savedSecrets: ["secretKey", "webhookSecret"], masks: { secretKey: "rk_live_••••4f2a", webhookSecret: "whsec_••••9c1d" } },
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
/** An open upper bound Postgres can still parse (new Date(8.64e15) is year 275760, which it refuses). */
const FAR_FUTURE = new Date("9999-12-31T00:00:00Z");

async function fxNow(): Promise<Fx> {
  const inst = await getInstance();
  return { reporting: inst.reportingCurrency, table: { base: inst.fxBase ?? inst.reportingCurrency, rates: inst.fxRates } };
}

async function sessionRows(workspaceId: number, from: Date, to: Date = FAR_FUTURE) {
  const db = await getDb();
  return db
    .select()
    .from(cancelSessions)
    .where(and(eq(cancelSessions.workspaceId, workspaceId), gte(cancelSessions.startedAt, from), lt(cancelSessions.startedAt, to), notLike(cancelSessions.id, "pv_%")))
    .orderBy(desc(cancelSessions.startedAt));
}

async function paymentRows(workspaceId: number, from: Date, to: Date = FAR_FUTURE) {
  const db = await getDb();
  return db
    .select({ fp: failedPayments, name: customers.name, email: customers.email, customerId: customers.id })
    .from(failedPayments)
    .leftJoin(customers, eq(customers.id, failedPayments.customerId))
    .where(and(eq(failedPayments.workspaceId, workspaceId), gte(failedPayments.failedAt, from), lt(failedPayments.failedAt, to)))
    .orderBy(desc(failedPayments.failedAt));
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
  const [[ws], [last]] = await Promise.all([
    db.select({ currency: workspaces.currency }).from(workspaces).where(eq(workspaces.id, v.workspaceId)),
    db
      .select({ at: events.at })
      .from(events)
      .where(and(eq(events.workspaceId, v.workspaceId), inArray(events.type, WEBHOOK_EVENTS), lte(events.at, new Date())))
      .orderBy(desc(events.at))
      .limit(1),
  ]);
  const at = last?.at ?? null;
  // "Fresh" = an event in the last three days; older means the webhook may be broken (or the shop is quiet).
  return { currency: ws?.currency ?? "USD", lastWebhookAt: at, fresh: Boolean(at && Date.now() - at.getTime() < 3 * 86_400_000) };
});

/** Timeline events that only a Stripe webhook writes. */
const WEBHOOK_EVENTS = ["payment_failed", "payment_recovered", "payment_lost", "card_updated", "subscription_ended"];

export const listFlowsWithStats = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const [list, sessions] = await Promise.all([
    db.select().from(flows).where(eq(flows.workspaceId, v.workspaceId)).orderBy(asc(flows.id)),
    sessionRows(v.workspaceId, since(90)),
  ]);
  const stats = M.byFlow(sessions);
  return { flows: list.map((f) => ({ ...f, stats: stats.get(f.id) ?? null })), groups: abGroups(list).map((g) => g.map((f) => f.id)), stats };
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
  /** Probability that this offer has the highest acceptance rate, from the same Beta beliefs the sampler uses. */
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
  const rows = await db
    .select({ reasonId: cancelSessions.reasonId, offerId: cancelSessions.offerId, outcome: cancelSessions.outcome, n: sql<number>`count(*)::int` })
    .from(cancelSessions)
    .where(and(eq(cancelSessions.workspaceId, v.workspaceId), eq(cancelSessions.flowId, flowId), eq(cancelSessions.offerShown, true), notLike(cancelSessions.id, "pv_%")))
    .groupBy(cancelSessions.reasonId, cancelSessions.offerId, cancelSessions.outcome);
  return adaptive.map((r) => {
    const arms = (r.candidates ?? []).map((id) => {
      const mine = rows.filter((x) => x.reasonId === r.id && x.offerId === id);
      const count = (o: string | null) => mine.filter((x) => x.outcome === o).reduce((n, x) => n + x.n, 0);
      const accepted = count("saved");
      const declined = count("canceled");
      return { offerId: id, label: flow.offers.find((o) => o.id === id)?.title ?? id, shown: mine.reduce((n, x) => n + x.n, 0), accepted, declined, rate: accepted + declined ? accepted / (accepted + declined) : null };
    });
    const p = probabilityBest(arms.map((a) => ({ id: a.offerId, accepted: a.accepted, declined: a.declined })), seeded(flowId * 31 + r.id.length));
    return { reasonId: r.id, label: r.label, arms: arms.map((a): ArmView => ({ ...a, pBest: p.get(a.offerId) ?? 0 })) };
  });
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
  const toWhy = (rows: typeof cur) => rows.map((r) => ({ ...r.s, plan: r.plan, interval: r.interval }));
  const result = explainChange(
    { sessions: toWhy(cur), payments: pays.map((p) => p.fp) },
    { sessions: toWhy(prev), payments: prevPays.map((p) => p.fp) },
    fx,
    {
      reason: (id) => reasonLabels.get(id) ?? id,
      offer: (flowId, id) => offerLabels.get(`${flowId}:${id}`) ?? `“${id}”`,
      money: (c) => formatMoney(c, fx.reporting, { compact: Math.abs(c) >= 10_000 }),
    },
  );
  return { ...result, fx, range };
});

/** Lifecycle facts of customers that the score needs, for one customer or the whole workspace. */
async function riskInputs(workspaceId: number, customerId?: number) {
  const db = await getDb();
  const since90 = since(90);
  const scope = (col: typeof customers.id | typeof cancelSessions.customerId | typeof failedPayments.customerId | typeof events.customerId) => (customerId ? eq(col, customerId) : undefined);
  const [list, open, attempts, downgrades] = await Promise.all([
    db.select().from(customers).where(and(eq(customers.workspaceId, workspaceId), ne(customers.status, "canceled"), scope(customers.id))),
    db
      .select({ id: failedPayments.customerId, n: sql<number>`count(*)::int` })
      .from(failedPayments)
      .where(and(eq(failedPayments.workspaceId, workspaceId), eq(failedPayments.status, "open"), scope(failedPayments.customerId)))
      .groupBy(failedPayments.customerId),
    db
      .select({ id: cancelSessions.customerId, at: cancelSessions.startedAt, outcome: cancelSessions.outcome, offerKind: cancelSessions.offerKind, completedAt: cancelSessions.completedAt })
      .from(cancelSessions)
      .where(and(eq(cancelSessions.workspaceId, workspaceId), gte(cancelSessions.startedAt, since90), notLike(cancelSessions.id, "pv_%"), scope(cancelSessions.customerId)))
      .orderBy(asc(cancelSessions.startedAt)),
    db
      .select({ id: events.customerId, at: events.at })
      .from(events)
      .where(and(eq(events.workspaceId, workspaceId), eq(events.type, "downgraded"), gte(events.at, since90), scope(events.customerId))),
  ]);
  const openBy = new Map(open.map((o) => [o.id, o.n]));
  const lastBy = new Map<number, RiskInput["lastAttempt"]>();
  const downBy = new Map<number, Date>();
  for (const a of attempts) {
    if (a.id == null) continue;
    lastBy.set(a.id, { at: a.at, outcome: a.outcome, offerKind: a.offerKind });
    // A save by a plan switch is a downgrade too.
    if (a.outcome === "saved" && a.offerKind === "switch_plan") downBy.set(a.id, a.completedAt ?? a.at);
  }
  for (const d of downgrades) if (d.id != null && (!downBy.get(d.id) || downBy.get(d.id)! < d.at)) downBy.set(d.id, d.at);
  return list.map((c) => ({
    customer: c,
    input: {
      status: c.status,
      customerSince: c.customerSince,
      openFailedPayments: openBy.get(c.id) ?? 0,
      cardExpMonth: c.cardExpMonth,
      cardExpYear: c.cardExpYear,
      pauseResumesAt: c.pauseResumesAt,
      discountEndsAt: c.discountEndsAt,
      lastAttempt: lastBy.get(c.id) ?? null,
      downgradedAt: downBy.get(c.id) ?? null,
    } satisfies RiskInput,
  }));
}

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
        !getMailer() && "a mail key: BREVO_API_KEY or RESEND_API_KEY, with MAIL_FROM",
        !env.cronSecret && "CRON_SECRET, and a job that calls POST /api/cron every hour",
      ].filter((x): x is string => Boolean(x));
  return { lifecycle: lifecycleOf(settings.lifecycle), brand: settings.brandName, recent, counts: Object.fromEntries(counts.map((c) => [c.type, c.n])) as Record<string, number>, setup };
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
    db.select().from(cancelSessions).where(and(eq(cancelSessions.customerId, id), eq(cancelSessions.workspaceId, v.workspaceId))).orderBy(desc(cancelSessions.startedAt)),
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
        !getMailer() && "a mail key: BREVO_API_KEY or RESEND_API_KEY, with MAIL_FROM",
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
  const secret = v.kind === "demo" ? "sk_ret_demo_placeholder_not_a_real_secret" : v.canEdit ? secretFor(settings.publicId) : null;
  // The demo is shown as a connected install (see DEMO_CONNECTIONS).
  if (v.kind === "demo") return { settings, secret, stripeConnected: true, webhookConnected: true };
  return { settings, secret, stripeConnected: stripe.savedSecrets.includes("secretKey"), webhookConnected: stripe.savedSecrets.includes("webhookSecret") };
});

export const workspaceSettings = cache(async () => {
  const v = await requireViewer();
  return getSettings(v.workspaceId);
});
