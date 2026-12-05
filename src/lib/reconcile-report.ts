import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { cancelSessions, customers, failedPayments } from "@/db/schema";
import { compareCustomer, compareDecisions, compareInvoice, type LocalDecision, type ReconRow } from "@/lib/retention/reconcile";
import { mainSubscription } from "@/lib/retention/service";
import { StripeError, type StripeApi } from "@/lib/stripe";

/** Customers checked per report by default, and at most (each takes one or two Stripe reads, plus one per open invoice). */
export const RECON_DEFAULT_LIMIT = 100;
export const RECON_MAX_LIMIT = 500;
/** Decisions this recent are checked against the subscription. */
export const RECON_DECISION_DAYS = 90;
const PARALLEL = 4;

export interface ReconReport {
  rows: ReconRow[];
  checked: number;
  /** Customers the report did not reach (over the limit or the time budget). */
  skipped: number;
}

/**
 * Compares the workspace's customers with Stripe, most relevant first: those with an open failed payment, then those
 * with a recent cancel-flow decision (newest first in both), then the highest MRR. Read-only on both sides.
 */
export async function reconcileWorkspace(workspaceId: number, stripe: StripeApi, opts: { limit?: number; now?: Date; budgetMs?: number } = {}): Promise<ReconReport> {
  const now = opts.now ?? new Date();
  const limit = Math.max(1, Math.min(RECON_MAX_LIMIT, Math.floor(opts.limit ?? RECON_DEFAULT_LIMIT)));
  const deadline = Date.now() + (opts.budgetMs ?? 50_000);
  const db = await getDb();
  const since = new Date(now.getTime() - RECON_DECISION_DAYS * 86_400_000);

  const [open, decided, all] = await Promise.all([
    db.select().from(failedPayments).where(and(eq(failedPayments.workspaceId, workspaceId), eq(failedPayments.status, "open"))).orderBy(desc(failedPayments.failedAt)),
    db
      .select({ customerId: cancelSessions.customerId, sessionId: cancelSessions.id, subscriptionId: cancelSessions.subscriptionId, outcome: cancelSessions.outcome, offerKind: cancelSessions.offerKind, completedAt: cancelSessions.completedAt })
      .from(cancelSessions)
      .where(
        and(
          eq(cancelSessions.workspaceId, workspaceId),
          inArray(cancelSessions.outcome, ["saved", "canceled"]),
          isNotNull(cancelSessions.subscriptionId),
          gte(cancelSessions.completedAt, since),
          eq(cancelSessions.test, false),
          eq(cancelSessions.shadow, false),
        ),
      )
      .orderBy(desc(cancelSessions.completedAt)),
    db.select().from(customers).where(and(eq(customers.workspaceId, workspaceId), ne(customers.stripeId, ""))).orderBy(desc(customers.mrrCents)),
  ]);

  const byId = new Map(all.map((c) => [c.id, c]));
  const order: number[] = [];
  const seen = new Set<number>();
  const add = (id: number | null) => {
    if (id == null || !byId.has(id) || seen.has(id)) return;
    seen.add(id);
    order.push(id);
  };
  open.forEach((p) => add(p.customerId));
  decided.forEach((d) => add(d.customerId));
  all.filter((c) => c.status !== "canceled").forEach((c) => add(c.id));
  const picked = order.slice(0, limit);

  const rows: ReconRow[][] = [];
  let next = 0;
  let checked = 0;
  const worker = async () => {
    while (next < picked.length && Date.now() < deadline) {
      const i = next++;
      const c = byId.get(picked[i]!)!;
      rows[i] = await checkOne(c, stripe, decided.filter((d) => d.customerId === c.id) as LocalDecision[], open.filter((p) => p.customerId === c.id), now);
      checked++;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  const skipped = order.length - checked;
  const out = rows.flat().filter(Boolean);
  if (skipped > 0) {
    out.push({ stripeCustomer: "", customer: "", check: "report", ref: "", openretain: `${checked} customers checked`, stripe: "", result: "match", note: `${skipped} more customers were not checked (limit or time budget): download again with a higher ?limit= (at most ${RECON_MAX_LIMIT}).` });
  }
  return { rows: out, checked, skipped };
}

async function checkOne(c: typeof customers.$inferSelect, stripe: StripeApi, decisions: LocalDecision[], open: (typeof failedPayments.$inferSelect)[], now: Date): Promise<ReconRow[]> {
  const local = { stripeId: c.stripeId, name: c.name, email: c.email, status: c.status, plan: c.plan, mrrCents: c.mrrCents, currency: c.currency, pauseResumesAt: c.pauseResumesAt, discountEndsAt: c.discountEndsAt };
  const who = [c.name, c.email].filter(Boolean).join(" ") || c.stripeId;
  const fail = (check: string, ref: string, err: unknown): ReconRow => {
    const missing = err instanceof StripeError && (err.status === 404 || err.code === "resource_missing");
    return { stripeCustomer: c.stripeId, customer: who, check, ref, openretain: "known", stripe: missing ? "not found" : "", result: missing ? "not_in_stripe" : "error", note: missing ? "Stripe has no such object for this key (deleted, or another account or mode)." : err instanceof Error ? err.message.slice(0, 200) : "Stripe did not answer." };
  };
  let info;
  try {
    info = await stripe.customer(c.stripeId);
  } catch (err) {
    return [fail("customer", "", err)];
  }
  const rows = [...compareCustomer(local, mainSubscription(info.subscriptions)), ...compareDecisions(local, decisions, info, now)];
  for (const p of open) {
    try {
      rows.push(compareInvoice(local, p, await stripe.invoiceStatus(p.invoiceId)));
    } catch (err) {
      rows.push(fail("invoice", p.invoiceId, err));
    }
  }
  return rows;
}
