import "server-only";
import { and, asc, desc, eq, gte, lt, ne, notLike, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { cancelSessions, customers, events, failedPayments, instance } from "@/db/schema";
import type { Fx } from "./metrics";
import type { RiskInput } from "./risk";

/*
 * Workspace-scoped row queries shared by the page loaders (src/lib/data.ts, which check the viewer first) and by the
 * scheduled digest and alerts (src/lib/notify, which run for every workspace from /api/cron). Not loaders: never call
 * these from a page or route without checking who is asking.
 */

/** An open upper bound Postgres can still parse (new Date(8.64e15) is year 275760, which it refuses). */
export const FAR_FUTURE = new Date("9999-12-31T00:00:00Z");

/** Reporting currency and rates of the install. */
export async function fxTable(): Promise<Fx> {
  const db = await getDb();
  const [row] = await db.select().from(instance).where(eq(instance.id, 1));
  const reporting = row?.reportingCurrency ?? "USD";
  return { reporting, table: { base: row?.fxBase ?? reporting, rates: row?.fxRates ?? {} } };
}

export async function sessionRows(workspaceId: number, from: Date, to: Date = FAR_FUTURE) {
  const db = await getDb();
  return db
    .select()
    .from(cancelSessions)
    .where(and(eq(cancelSessions.workspaceId, workspaceId), gte(cancelSessions.startedAt, from), lt(cancelSessions.startedAt, to), notLike(cancelSessions.id, "pv_%")))
    .orderBy(desc(cancelSessions.startedAt));
}

export async function paymentRows(workspaceId: number, from: Date, to: Date = FAR_FUTURE) {
  const db = await getDb();
  return db
    .select({ fp: failedPayments, name: customers.name, email: customers.email, customerId: customers.id })
    .from(failedPayments)
    .leftJoin(customers, eq(customers.id, failedPayments.customerId))
    .where(and(eq(failedPayments.workspaceId, workspaceId), gte(failedPayments.failedAt, from), lt(failedPayments.failedAt, to)))
    .orderBy(desc(failedPayments.failedAt));
}

/** Lifecycle facts of customers that the score needs, for one customer or the whole workspace. */
export async function riskInputs(workspaceId: number, customerId?: number) {
  const db = await getDb();
  const since90 = new Date(Date.now() - 90 * 86_400_000);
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
