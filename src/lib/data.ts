import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, notLike, or, sql } from "drizzle-orm";
import { cache } from "react";
import { requireViewer } from "@/lib/auth";
import { getDb } from "@/db";
import { auditLog, cancelSessions, connections, customers, events, failedPayments, flows, instance, invites, memberships, users, workspaces } from "@/db/schema";
import { presetRange, type Range } from "@/lib/range";
import { PROVIDERS } from "@/config/providers";
import { connectionView } from "@/lib/connections";
import { missingRates, type FxTable } from "@/lib/fx";
import * as M from "@/lib/retention/metrics";
import type { Fx } from "@/lib/retention/metrics";
import { abGroups } from "@/lib/retention/segment";
import { getSettings, secretFor } from "@/lib/retention/service";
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
export const listConnectionViews = cache(async () => {
  const v = await requireViewer();
  return Promise.all(PROVIDERS.map((p) => connectionView(v.workspaceId, p.id)));
});

export const listTeam = cache(async () => {
  const v = await requireViewer();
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
    totals: M.overview(sessions, payments, fx, now),
    previous: M.overview(
      prevSessions,
      prevPays.map((p) => p.fp),
      fx,
      now,
    ),
    accepted: offers.reduce((n, o) => n + o.accepted, 0),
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

export const listCustomers = cache(async (q: string, status: string) => {
  const v = await requireViewer();
  const db = await getDb();
  const conds = [eq(customers.workspaceId, v.workspaceId)];
  if (q) conds.push(or(ilike(customers.name, `%${q}%`), ilike(customers.email, `%${q}%`), ilike(customers.stripeId, `%${q}%`))!);
  if (["active", "canceled", "past_due"].includes(status)) conds.push(eq(customers.status, status));
  const lastSeenSql = sql<string | null>`(select max(e."at") from "events" e where e."customer_id" = "customers"."id")`;
  const rows = await db
    .select({
      c: customers,
      lastAt: lastSeenSql.mapWith((x) => (x ? new Date(x as string) : null)),
      flows: sql<number>`(select count(*) from "cancel_sessions" s where s."customer_id" = "customers"."id")::int`,
    })
    .from(customers)
    .where(and(...conds))
    .orderBy(sql`${lastSeenSql} desc nulls last`)
    .limit(200);
  return rows;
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
  const answers = sessions
    .filter((s) => s.feedback)
    .filter((s) => !theme || s.themes.includes(theme))
    .filter((s) => !needle || s.feedback!.toLowerCase().includes(needle))
    .slice(0, 100);
  const customerNames = new Map(
    (await db.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.workspaceId, v.workspaceId))).map((c) => [c.id, c.name] as const),
  );
  return {
    reasons: M.reasons(sessions).map((r) => ({ ...r, label: labels.get(r.id) ?? r.id })),
    themes: M.themes(sessions),
    answered: sessions.filter((s) => s.feedback).length,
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
  return { settings, secret, stripeConnected: stripe.savedSecrets.includes("secretKey"), webhookConnected: stripe.savedSecrets.includes("webhookSecret") };
});

export const workspaceSettings = cache(async () => {
  const v = await requireViewer();
  return getSettings(v.workspaceId);
});
