import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, lt, ne, notLike, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { cancelSessions, customers, events, failedPayments, flows, instance } from "@/db/schema";
import { durability, offerEndsAt, stayFactor, type SaveRow } from "./durability";
import { VALUE_HORIZON_MONTHS } from "./bandit";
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

/**
 * The public reference of a cancel session: the first 16 hex characters of a SHA-256 of its id. The id itself is the
 * only credential of the customer's flow page (answer, accept, cancel), so it never leaves the server: pages, the API,
 * MCP and outgoing webhooks show this reference instead. It cannot be turned back into the id.
 */
export function sessionRef(id: string): string {
  return createHash("sha256").update(`cancel-session:${id}`).digest("hex").slice(0, 16);
}

/** A session row without its id (the flow credential), with its public reference. */
export function publicSession<T extends { id: string }>(row: T): Omit<T, "id"> & { ref: string } {
  const { id, ...rest } = row;
  return { ...rest, ref: sessionRef(id) };
}

/** Cancel sessions of a range, newest first, WITHOUT their ids (see sessionRef). */
export async function sessionRows(workspaceId: number, from: Date, to: Date = FAR_FUTURE) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(cancelSessions)
    .where(and(eq(cancelSessions.workspaceId, workspaceId), gte(cancelSessions.startedAt, from), lt(cancelSessions.startedAt, to), notLike(cancelSessions.id, "pv_%")))
    .orderBy(desc(cancelSessions.startedAt));
  return rows.map(publicSession);
}

export async function paymentRows(workspaceId: number, from: Date, to: Date = FAR_FUTURE) {
  const db = await getDb();
  return db
    .select({ fp: failedPayments, name: customers.name, email: customers.email, customerId: customers.id, interval: customers.interval })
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
      usage: c.signalsAt ? { lastActiveAt: c.lastActiveAt, usageTrend: c.usageTrend, healthScore: c.healthScore, at: c.signalsAt } : null,
    } satisfies RiskInput,
  }));
}

/** A saved cancel-flow visit with what became of the customer: the input of save durability (durability.ts). */
export interface SaveFact extends SaveRow {
  flowId: number | null;
  offerId: string | null;
}

/**
 * Saved visits of a workspace (previews and test-mode visits left out) since `from`, each with the customer's
 * cancellation and the end of the offer they took (from the flow's offer as it is defined now).
 */
export async function saveFacts(workspaceId: number, from: Date = new Date(Date.now() - 400 * 86_400_000), flowId?: number): Promise<SaveFact[]> {
  const db = await getDb();
  const [rows, flowList] = await Promise.all([
    db
      .select({
        flowId: cancelSessions.flowId,
        offerId: cancelSessions.offerId,
        offerKind: cancelSessions.offerKind,
        savedAt: cancelSessions.completedAt,
        startedAt: cancelSessions.startedAt,
        canceledAt: customers.canceledAt,
        status: customers.status,
      })
      .from(cancelSessions)
      .innerJoin(customers, eq(customers.id, cancelSessions.customerId))
      .where(
        and(
          eq(cancelSessions.workspaceId, workspaceId),
          eq(cancelSessions.outcome, "saved"),
          eq(cancelSessions.test, false),
          gte(cancelSessions.startedAt, from),
          notLike(cancelSessions.id, "pv_%"),
          flowId === undefined ? undefined : eq(cancelSessions.flowId, flowId),
        ),
      ),
    db.select({ id: flows.id, offers: flows.offers }).from(flows).where(eq(flows.workspaceId, workspaceId)),
  ]);
  const offersOf = new Map(flowList.map((f) => [f.id, f.offers]));
  return rows.map((r) => {
    const savedAt = r.savedAt ?? r.startedAt;
    const offer = r.flowId ? offersOf.get(r.flowId)?.find((o) => o.id === r.offerId) : undefined;
    const ended = r.canceledAt && r.canceledAt >= savedAt ? r.canceledAt : null;
    return {
      flowId: r.flowId,
      offerId: r.offerId,
      offerKind: r.offerKind,
      savedAt,
      offerEndsAt: offerEndsAt(offer ?? (r.offerKind ? { kind: r.offerKind } : null), savedAt),
      canceledAt: ended,
      canceled: r.status === "canceled" && !ended,
    };
  });
}

/** Stay factor per offer kind (durability.ts stayFactor): what the adaptive sampler multiplies a save's reward by. */
export async function stayFactors(workspaceId: number, now = new Date(), horizon = VALUE_HORIZON_MONTHS): Promise<Map<string, number>> {
  const facts = await saveFacts(workspaceId);
  const byKind = new Map<string, SaveFact[]>();
  for (const f of facts) if (f.offerKind) byKind.set(f.offerKind, [...(byKind.get(f.offerKind) ?? []), f]);
  return new Map([...byKind].map(([kind, rows]) => [kind, stayFactor(durability(rows, now), horizon).factor]));
}
