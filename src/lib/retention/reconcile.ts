import type { CustomerInfo, SubscriptionInfo } from "@/lib/stripe";

/*
 * Billing reconciliation (docs/reconciliation.md): what OpenRetain believes about a customer, set against what Stripe
 * says right now. One row per check, each "match" or "differs" (or "not_in_stripe", "error"), exported as CSV from the
 * Data health page. Read-only: nothing is written to Stripe or to OpenRetain. Pure here; the route reads both sides.
 */

export type ReconResult = "match" | "differs" | "not_in_stripe" | "error";

export interface ReconRow {
  stripeCustomer: string;
  customer: string;
  /** status, plan, mrr, paused_until, discount_ends, cancellation, offer, invoice, customer, report. */
  check: string;
  /** The session or invoice the check is about, if any. */
  ref: string;
  openretain: string;
  stripe: string;
  result: ReconResult;
  note: string;
}

export interface LocalCustomer {
  stripeId: string;
  name: string | null;
  email: string | null;
  status: string;
  plan: string | null;
  mrrCents: number;
  currency: string;
  pauseResumesAt: Date | null;
  discountEndsAt: Date | null;
}

/** A finished cancel-flow decision that wrote to Stripe (not shadow, test, or holdout). */
export interface LocalDecision {
  sessionId: string;
  subscriptionId: string;
  outcome: "saved" | "canceled";
  offerKind: string | null;
  completedAt: Date;
}

export interface LocalOpenPayment {
  invoiceId: string;
  amountCents: number;
  currency: string;
}

/** Discounts and pauses last at least a month: a save younger than this should still show in Stripe. */
export const OFFER_CHECK_DAYS = 28;
const DAY = 86_400_000;

const major = (cents: number, currency: string) => `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");
const who = (c: LocalCustomer) => [c.name, c.email].filter(Boolean).join(" ") || c.stripeId;

/** Status, plan, MRR, pause end and discount end of the subscription that describes the customer. */
export function compareCustomer(local: LocalCustomer, main: SubscriptionInfo | null): ReconRow[] {
  const base = { stripeCustomer: local.stripeId, customer: who(local), ref: "" };
  const row = (check: string, a: string, b: string, note = ""): ReconRow => ({ ...base, check, openretain: a, stripe: b, result: a === b ? "match" : "differs", note: a === b ? "" : note });
  const stripeStatus = main?.status ?? "canceled";
  const rows = [row("status", local.status, stripeStatus, "OpenRetain missed an update; the next import or webhook corrects it.")];
  if (local.status === "canceled" && !main) return rows;
  rows.push(
    row("plan", local.plan ?? "", main?.plan ?? ""),
    row("mrr", major(local.mrrCents, local.currency), main ? major(main.mrrCents, main.currency) : major(0, local.currency), "Metrics use the OpenRetain figure until the next import."),
    row("paused_until", day(local.pauseResumesAt), day(main?.pauseResumesAt)),
    row("discount_ends", day(local.discountEndsAt), day(main?.discountEndsAt)),
  );
  return rows;
}

/**
 * Whether each recent decision still shows in Stripe: a cancellation as cancel-at-period-end (or an ended
 * subscription); a discount or pause accepted in the last OFFER_CHECK_DAYS as a discount or pause on that subscription.
 * Only the latest decision per subscription is checked (a later one replaces it).
 */
export function compareDecisions(local: LocalCustomer, decisions: LocalDecision[], info: CustomerInfo, now: Date): ReconRow[] {
  const latest = new Map<string, LocalDecision>();
  for (const d of [...decisions].sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime())) latest.set(d.subscriptionId, d);
  const rows: ReconRow[] = [];
  for (const d of latest.values()) {
    const sub = info.subscriptions.find((s) => s.id === d.subscriptionId) ?? null;
    const base = { stripeCustomer: local.stripeId, customer: who(local), ref: d.sessionId };
    if (d.outcome === "canceled") {
      const stripe = !sub ? "ended" : sub.cancelAtPeriodEnd ? "cancels at period end" : "renews";
      rows.push({ ...base, check: "cancellation", openretain: `cancel at period end (${day(d.completedAt)})`, stripe, result: stripe === "renews" ? "differs" : "match", note: stripe === "renews" ? "The customer canceled in OpenRetain but the subscription still renews (or was resumed later in Stripe)." : "" });
      continue;
    }
    if (now.getTime() - d.completedAt.getTime() > OFFER_CHECK_DAYS * DAY) continue;
    if (d.offerKind !== "discount" && d.offerKind !== "pause") continue;
    const want = d.offerKind === "discount" ? "discount" : "pause";
    const has = sub ? (want === "discount" ? sub.discountEndsAt && sub.discountEndsAt > now : sub.pauseResumesAt && sub.pauseResumesAt > now) : false;
    const stripe = !sub ? "subscription ended" : has ? `${want} until ${day(want === "discount" ? sub.discountEndsAt : sub.pauseResumesAt)}` : `no ${want}`;
    rows.push({ ...base, check: "offer", openretain: `${want} accepted ${day(d.completedAt)}`, stripe, result: has ? "match" : "differs", note: has ? "" : sub ? `Stripe shows no ${want} on the subscription: check it in the Stripe Dashboard.` : "The subscription ended after the save." });
  }
  return rows;
}

/** An invoice OpenRetain counts as an open failed payment, against its status in Stripe. */
export function compareInvoice(local: LocalCustomer, p: LocalOpenPayment, stripeStatus: string): ReconRow {
  const ok = stripeStatus === "open";
  const note = ok ? "" : stripeStatus === "paid" ? "Paid in Stripe: OpenRetain missed invoice.paid (replay it from Data health) and keeps emailing until it is closed." : `The invoice is ${stripeStatus} in Stripe.`;
  return { stripeCustomer: local.stripeId, customer: who(local), check: "invoice", ref: p.invoiceId, openretain: `open, ${major(p.amountCents, p.currency)}`, stripe: stripeStatus, result: ok ? "match" : "differs", note };
}

export const RECON_HEADER = "stripe_customer,customer,check,ref,openretain,stripe,result,note";
export const reconCells = (r: ReconRow) => [r.stripeCustomer, r.customer, r.check, r.ref, r.openretain, r.stripe, r.result, r.note];
