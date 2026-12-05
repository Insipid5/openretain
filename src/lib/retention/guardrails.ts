import type { Guardrails, Offer } from "@/db/schema";

/*
 * Offer guardrails (Safety page): server-side limits on who gets a save offer and how much one may give away. Checked
 * when the offer is chosen and again when it is accepted, so a flow edited to give more, or an offer left on screen
 * while the limits changed, cannot get past them. A "talk to us" offer changes nothing in Stripe and is always allowed.
 */

const DAY = 86_400_000;
export const DEFAULT_COOLDOWN_DAYS = 365;

/** Offers that change what the customer pays. */
export const BILLING_KINDS = ["discount", "pause", "extend_trial", "switch_plan"];

export interface OfferFacts {
  /** When the customer's subscription started (null: unknown). */
  customerSince: Date | null;
  plan: string | null;
  priceId: string | null;
  mrrCents: number;
}

/** Days before the same customer may get a discount, pause or longer trial again. */
export function cooldownDays(g: Guardrails | undefined): number {
  const d = g?.cooldownDays;
  return typeof d === "number" && Number.isFinite(d) && d >= 0 ? Math.floor(d) : DEFAULT_COOLDOWN_DAYS;
}

/** Why this offer may not be shown to (or accepted by) this customer, or null when it may. */
export function guardrailBlock(g: Guardrails | undefined, offer: { kind: string } & Pick<Offer, "percentOff" | "durationMonths">, f: OfferFacts, now = new Date()): string | null {
  if (!g || !BILLING_KINDS.includes(offer.kind)) return null;
  if (g.minTenureDays && g.minTenureDays > 0) {
    const days = f.customerSince ? (now.getTime() - f.customerSince.getTime()) / DAY : null;
    if (days === null || days < g.minTenureDays) return `customer for less than ${g.minTenureDays} days`;
  }
  if (g.plans?.length) {
    const wanted = g.plans.map((p) => p.trim().toLowerCase()).filter(Boolean);
    const has = [f.plan, f.priceId].filter((x): x is string => Boolean(x)).map((x) => x.toLowerCase());
    if (wanted.length && !has.some((x) => wanted.includes(x))) return "plan not eligible for offers";
  }
  if (g.minMrrCents && f.mrrCents < g.minMrrCents) return "MRR below the minimum for offers";
  if (offer.kind === "discount") {
    if (g.maxPercentOff && (offer.percentOff ?? 20) > g.maxPercentOff) return `discount above ${g.maxPercentOff}%`;
    if (g.maxDiscountMonths && (offer.durationMonths ?? 1) > g.maxDiscountMonths) return `discount longer than ${g.maxDiscountMonths} months`;
  }
  return null;
}

/** One line for the Safety page and the flow editor: what the guardrails allow. */
export function describeGuardrails(g: Guardrails | undefined): string[] {
  const out = [`The same customer gets a discount, pause or longer trial at most once every ${cooldownDays(g)} days.`];
  if (!g) return out;
  if (g.minTenureDays) out.push(`Only customers of at least ${g.minTenureDays} days get offers.`);
  if (g.plans?.length) out.push(`Only these plans get offers: ${g.plans.join(", ")}.`);
  if (g.minMrrCents) out.push(`Only subscriptions of at least ${(g.minMrrCents / 100).toFixed(2)} a month get offers.`);
  if (g.maxPercentOff) out.push(`Discounts above ${g.maxPercentOff}% are never shown.`);
  if (g.maxDiscountMonths) out.push(`Discounts longer than ${g.maxDiscountMonths} months are never shown.`);
  return out;
}
