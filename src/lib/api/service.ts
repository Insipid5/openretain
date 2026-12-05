import "server-only";
import { causeOf, type RecoveryCause } from "@/lib/retention/recovery";
import { atRiskCustomers, customerIdFor, customerRisk, getCustomer, getInstance, listCancelSessions, listCustomers, recoveryData, relChange, retentionOverview, SESSION_OUTCOMES, whyData } from "@/lib/data";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { customers } from "@/db/schema";
import { requireViewer } from "@/lib/auth";
import { riskInputs } from "@/lib/retention/facts";
import { riskScore } from "@/lib/retention/risk";
import { PRESETS, resolveRange, type Range } from "@/lib/range";
import type { Overview } from "@/lib/retention/metrics";
import { ApiInputError, ApiNotFoundError } from "./route";

/*
 * The read API's JSON, shared by /api/v1 and the MCP tools so both always answer the same. Every function runs inside
 * withApiAuth (a read-only viewer for the token's workspace) and reads through the same loaders as the pages.
 * Money is in minor units (cents) with its currency; times are ISO 8601 in UTC; rates are fractions (0.41 = 41%).
 */

export type Args = Record<string, unknown>;

const str = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : String(v));
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** ?range=7|30|90|365 or ?from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive, UTC). Anything else is a 400, never a silent default. */
export function apiRange(args: Args, now = new Date()): Range {
  const range = str(args.range);
  const from = str(args.from);
  const to = str(args.to);
  if (from || to) {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!from || !to || !day.test(from) || !day.test(to)) throw new ApiInputError("from and to must both be dates, YYYY-MM-DD.");
    if (from > to) throw new ApiInputError("from must be on or before to.");
    const r = resolveRange({ from, to }, now);
    if (r.preset !== null) throw new ApiInputError("That range is not valid: at most three years, and not entirely in the future.");
    return r;
  }
  if (range !== undefined && !(PRESETS as readonly number[]).includes(Number(range))) throw new ApiInputError(`range must be one of ${PRESETS.join(", ")}.`);
  return resolveRange({ range: range ?? "30" }, now);
}

/** ?page= (from 1) and ?limit= (1-200, default 50). */
export function apiPage(args: Args): { page: number; limit: number } {
  const p = str(args.page);
  const l = str(args.limit);
  const page = p === undefined ? 1 : Number(p);
  const limit = l === undefined ? 50 : Number(l);
  if (!Number.isInteger(page) || page < 1 || page > 100_000) throw new ApiInputError("page must be a whole number from 1.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new ApiInputError("limit must be a whole number from 1 to 200.");
  return { page, limit };
}

function pagination(page: number, limit: number, total: number) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return { page, limit, total, pages, nextPage: page < pages ? page + 1 : null };
}

/** from/to are the days the range touches; start (inclusive) and end (exclusive) are the exact instants. */
const rangeJson = (r: Range) => ({ from: r.fromDay, to: r.toDay, start: r.from.toISOString(), end: r.to.toISOString(), days: r.days, label: r.label });
const prevJson = (r: Range) => ({ from: r.prevFrom.toISOString().slice(0, 10), to: new Date(r.prevTo.getTime() - 1).toISOString().slice(0, 10) });

function overviewJson(o: Overview) {
  return {
    cancelAttempts: o.sessions,
    saved: o.saved,
    canceled: o.canceled,
    abandoned: o.abandoned,
    saveRate: o.saveRate,
    mrrKeptCents: o.savedMrrCents,
    mrrLostCents: o.lostMrrCents,
    failedPayments: o.failed,
    recoveredPayments: o.recovered,
    lostPayments: o.lost,
    openPayments: o.open,
    recoveryRate: o.recoveryRate,
    recoveredCents: o.recoveredCents,
    /** The attributable part: paid after an OpenRetain email link or a card update (see docs/stripe-dunning.md). */
    recoveredByOpenRetainCents: o.byCause.openretain.cents,
    recoveredByCause: causeJson(o),
    atRiskCents: o.atRiskCents,
  };
}

/** Recovered payments by cause: openretain (after an OpenRetain email or card update), stripeRetry (Stripe's retry alone), other (manual). */
const API_CAUSE: Record<RecoveryCause, string> = { openretain: "openretain", stripe_retry: "stripeRetry", other: "other" };

function causeJson(o: Overview) {
  return {
    openretain: { count: o.byCause.openretain.count, cents: o.byCause.openretain.cents },
    stripeRetry: { count: o.byCause.stripe_retry.count, cents: o.byCause.stripe_retry.cents },
    other: { count: o.byCause.other.count, cents: o.byCause.other.cents },
  };
}

/** GET /api/v1/workspace */
export async function workspaceReport() {
  const v = await requireViewer();
  const inst = await getInstance();
  return { workspace: { id: v.workspaceId, name: v.workspaceName }, reportingCurrency: inst.reportingCurrency, apiVersion: "v1", readOnly: true };
}

/** GET /api/v1/metrics */
export async function metricsReport(args: Args) {
  const range = apiRange(args);
  const o = await retentionOverview(range);
  return {
    range: rangeJson(range),
    previousRange: prevJson(range),
    currency: o.fx.reporting,
    current: { ...overviewJson(o.totals), offersAccepted: o.accepted },
    previous: { ...overviewJson(o.previous), offersAccepted: o.prevAccepted },
    change: {
      saved: relChange(o.totals.saved, o.previous.saved),
      canceled: relChange(o.totals.canceled, o.previous.canceled),
      saveRatePts: o.totals.saveRate !== null && o.previous.saveRate !== null ? o.totals.saveRate - o.previous.saveRate : null,
      mrrKeptCents: relChange(o.totals.savedMrrCents, o.previous.savedMrrCents),
      recoveredCents: relChange(o.totals.recoveredCents, o.previous.recoveredCents),
    },
    reasons: o.reasons.map((r) => ({ id: r.id, label: r.label, count: r.count, saved: r.saved, share: r.share })),
    offers: o.offers.map((x) => ({ kind: x.kind, shown: x.shown, accepted: x.accepted, rate: x.rate, mrrKeptCents: x.savedMrrCents })),
    unconvertedCurrencies: o.totals.unconverted,
  };
}

type CustomerRow = Awaited<ReturnType<typeof listCustomers>>["rows"][number]["c"];
function customerJson(c: CustomerRow) {
  return {
    id: c.id,
    stripeId: c.stripeId,
    name: c.name,
    email: c.email,
    plan: c.plan,
    interval: c.interval,
    status: c.status,
    mrrCents: c.mrrCents,
    currency: c.currency,
    customerSince: iso(c.customerSince),
    canceledAt: iso(c.canceledAt),
    pauseResumesAt: iso(c.pauseResumesAt),
    discountEndsAt: iso(c.discountEndsAt),
    marketingOptOutAt: iso(c.marketingOptOutAt),
    updatedAt: iso(c.updatedAt),
  };
}

/** GET /api/v1/customers?q=&status=active|canceled|past_due */
export async function customersReport(args: Args) {
  const { page, limit } = apiPage(args);
  const status = str(args.status) ?? "";
  if (status && !["active", "canceled", "past_due"].includes(status)) throw new ApiInputError("status must be active, canceled or past_due.");
  const q = (str(args.q) ?? "").slice(0, 80);
  const r = await listCustomers(q, status, page, limit);
  return {
    data: r.rows.map(({ c, lastAt, flows }) => ({ ...customerJson(c), lastEventAt: iso(lastAt), cancelAttempts: flows })),
    pagination: pagination(r.page, limit, r.total),
  };
}

/** GET /api/v1/customers/:id (a number, or the Stripe id cus_…) */
export async function customerReport(ref: string) {
  const id = await customerIdFor(String(ref).slice(0, 80));
  if (id === null) throw new ApiNotFoundError("No customer with that id or Stripe id in this workspace.");
  const [c, risk] = await Promise.all([getCustomer(id), customerRisk(id)]);
  if (!c) throw new ApiNotFoundError("No customer with that id or Stripe id in this workspace.");
  return {
    customer: customerJson(c.customer),
    risk: risk ? { score: risk.score, level: risk.level, reasons: risk.reasons.map((r) => ({ key: r.key, label: r.label, points: r.points })) } : null,
    cancelAttempts: c.sessions.map((s) => ({ ref: s.ref, startedAt: iso(s.startedAt), completedAt: iso(s.completedAt), outcome: s.outcome, reasonId: s.reasonId, feedback: s.feedback, offerId: s.offerId, offerKind: s.offerKind, mrrCents: s.mrrCents, keptMrrCents: s.keptMrrCents, currency: s.currency })),
    failedPayments: c.payments.map((p) => ({ invoiceId: p.invoiceId, status: p.status, amountCents: p.amountCents, currency: p.currency, failureReason: p.failureReason, emailsSent: p.emailsSent, failedAt: iso(p.failedAt), resolvedAt: iso(p.resolvedAt) })),
    timeline: c.timeline.slice(0, 100).map((e) => ({ type: e.type, detail: e.detail, amountCents: e.amountCents, currency: e.currency, at: iso(e.at) })),
  };
}

const RISK_VIEWS = ["risk", "high", "medium", "watch"] as const;

/** GET /api/v1/at-risk?level=risk|high|medium|watch (default risk: high and medium). */
export async function atRiskReport(args: Args) {
  const { page, limit } = apiPage(args);
  const level = str(args.level) ?? "risk";
  if (!(RISK_VIEWS as readonly string[]).includes(level)) throw new ApiInputError(`level must be one of ${RISK_VIEWS.join(", ")}.`);
  const r = await atRiskCustomers(page, level as (typeof RISK_VIEWS)[number], limit);
  return {
    summary: { total: r.total, high: r.high, medium: r.medium, low: r.low, highMrrCents: r.highMrrCents, mediumMrrCents: r.mediumMrrCents, currency: r.currency },
    data: r.top.map((x) => ({ ...customerJson(x.customer), risk: { score: x.risk.score, level: x.risk.level, reasons: x.risk.reasons.map((y) => ({ key: y.key, label: y.label, points: y.points })) } })),
    pagination: pagination(r.page, limit, r.total),
  };
}

/** GET /api/v1/cancel-flows?outcome=saved|canceled|abandoned|open: every visit to a cancel flow in the range. */
export async function cancelSessionsReport(args: Args) {
  const range = apiRange(args);
  const { page, limit } = apiPage(args);
  const outcome = str(args.outcome) ?? "";
  if (outcome && !(SESSION_OUTCOMES as readonly string[]).includes(outcome)) throw new ApiInputError(`outcome must be one of ${SESSION_OUTCOMES.join(", ")}.`);
  const r = await listCancelSessions(range, outcome, page, limit);
  return {
    range: rangeJson(range),
    data: r.rows.map((s) => ({
      ref: s.ref,
      startedAt: iso(s.startedAt),
      completedAt: iso(s.completedAt),
      outcome: s.outcome,
      customer: s.customer,
      flow: s.flowId ? { id: s.flowId, name: s.flowName } : null,
      reason: s.reasonId ? { id: s.reasonId, label: s.reasonLabel } : null,
      feedback: s.feedback,
      themes: s.themes,
      offer: s.offerId ? { id: s.offerId, kind: s.offerKind, title: s.offerTitle, shown: s.offerShown } : null,
      mrrCents: s.mrrCents,
      keptMrrCents: s.keptMrrCents,
      currency: s.currency,
      locale: s.locale,
    })),
    pagination: pagination(r.page, limit, r.total),
  };
}

/** GET /api/v1/failed-payments?status=open|recovered|lost */
export async function failedPaymentsReport(args: Args) {
  const range = apiRange(args);
  const { page, limit } = apiPage(args);
  const status = str(args.status) ?? "";
  if (status && !["open", "recovered", "lost"].includes(status)) throw new ApiInputError("status must be open, recovered or lost.");
  const r = await recoveryData(range);
  const rows = status ? r.rows.filter((x) => x.fp.status === status) : r.rows;
  const at = Math.min(page, Math.max(1, Math.ceil(rows.length / limit)));
  return {
    range: rangeJson(range),
    currency: r.fx.reporting,
    totals: { failed: r.totals.failed, recovered: r.totals.recovered, lost: r.totals.lost, open: r.totals.open, recoveryRate: r.totals.recoveryRate, recoveredCents: r.totals.recoveredCents, recoveredByOpenRetainCents: r.totals.byCause.openretain.cents, recoveredByCause: causeJson(r.totals), atRiskCents: r.totals.atRiskCents },
    data: rows.slice((at - 1) * limit, at * limit).map(({ fp, name, email }) => ({
      invoiceId: fp.invoiceId,
      customer: fp.customerId ? { id: fp.customerId, name, email } : null,
      status: fp.status,
      amountCents: fp.amountCents,
      currency: fp.currency,
      failureReason: fp.failureReason,
      emailsSent: fp.emailsSent,
      failedAt: iso(fp.failedAt),
      resolvedAt: iso(fp.resolvedAt),
      recoveredBy: fp.status === "recovered" ? API_CAUSE[causeOf(fp.recoveredBy)] : null,
      recoveryEvidence: fp.recoveryEvidence,
    })),
    pagination: pagination(at, limit, rows.length),
  };
}

/** GET /api/v1/why: why churn changed against the previous period, biggest MRR effect first. */
export async function whyReport(args: Args) {
  const range = apiRange(args);
  const w = await whyData(range);
  return {
    range: rangeJson(range),
    previousRange: prevJson(range),
    currency: w.fx.reporting,
    summary: w.summary,
    hasPrevious: w.hasPrevious,
    current: overviewJson(w.current),
    previous: overviewJson(w.previous),
    drivers: w.drivers.map((d) => ({ kind: d.kind, title: d.title, sentence: d.sentence, impactCents: d.impactCents, before: d.before, after: d.after })),
  };
}

const signalsBody = z
  .object({
    last_active_at: z.iso.datetime({ offset: true }).nullable().optional(),
    usage_trend: z.number().min(-1).max(10).nullable().optional(),
    health_score: z.number().int().min(0).max(100).nullable().optional(),
  })
  .strict()
  .refine((b) => b.last_active_at !== undefined || b.usage_trend !== undefined || b.health_score !== undefined, "Send at least one of last_active_at, usage_trend, health_score.");

/**
 * POST /api/v1/customers/:id/signals (scope signals:write): usage and health signals your product knows and Stripe
 * does not, as inputs of the at-risk score (risk.ts). A field left out keeps its stored value; null clears it.
 * Answers the customer's id and new score, never their name or email.
 */
export async function postSignals(ref: string, body: unknown, now = new Date()) {
  const parsed = signalsBody.safeParse(body);
  if (!parsed.success) throw new ApiInputError(parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  const b = parsed.data;
  if (b.last_active_at && new Date(b.last_active_at).getTime() > now.getTime() + 300_000) throw new ApiInputError("last_active_at: is in the future.");
  const id = await customerIdFor(String(ref).slice(0, 80));
  if (id === null) throw new ApiNotFoundError("No customer with that id or Stripe id in this workspace.");
  const v = await requireViewer();
  const db = await getDb();
  await db
    .update(customers)
    .set({
      ...(b.last_active_at !== undefined ? { lastActiveAt: b.last_active_at === null ? null : new Date(b.last_active_at) } : {}),
      ...(b.usage_trend !== undefined ? { usageTrend: b.usage_trend } : {}),
      ...(b.health_score !== undefined ? { healthScore: b.health_score } : {}),
      signalsAt: now,
    })
    .where(and(eq(customers.id, id), eq(customers.workspaceId, v.workspaceId)));
  const [row] = await riskInputs(v.workspaceId, id);
  const risk = row ? riskScore(row.input, now) : null;
  return {
    customer: { id, stripeId: row?.customer.stripeId ?? null },
    signals: { lastActiveAt: iso(row?.customer.lastActiveAt), usageTrend: row?.customer.usageTrend ?? null, healthScore: row?.customer.healthScore ?? null, signalsAt: iso(now) },
    risk: risk ? { score: risk.score, level: risk.level } : null,
  };
}
