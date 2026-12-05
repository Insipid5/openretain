/** Monthly recurring revenue of a Stripe subscription, in minor units. Pure: tested against fixtures. */
export interface StripeItemLike {
  quantity?: number | null;
  price: {
    unit_amount: number | null;
    currency: string;
    /** usage_type "metered": billed in arrears for the usage reported, so it is not recurring revenue (counts 0). */
    recurring: { interval: "day" | "week" | "month" | "year"; interval_count: number; usage_type?: string | null } | null;
  };
}

type CouponLike = { percent_off?: number | null; amount_off?: number | null };
/** An expanded Discount: `coupon` (basil) or `source.coupon` (later versions); an unexpanded id is ignored. */
export type StripeDiscountLike = string | { coupon?: CouponLike | string | null; source?: { coupon?: CouponLike | string | null } | null };

const PER_MONTH: Record<string, number> = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

export function itemMrrCents(item: StripeItemLike): number {
  const r = item.price?.recurring;
  const unit = item.price?.unit_amount;
  // Never negative and never NaN, also for a malformed payload (a string amount, a negative quantity, an odd interval).
  if (!r || typeof unit !== "number" || !Number.isFinite(unit) || unit < 0 || !PER_MONTH[r.interval]) return 0;
  // A usage-based price's unit amount is per unit of usage, not per month: MRR counts licensed (flat, per-seat) items only.
  if (r.usage_type === "metered") return 0;
  const qty = typeof item.quantity === "number" && Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 1;
  const count = typeof r.interval_count === "number" && r.interval_count >= 1 ? r.interval_count : 1;
  return Math.round((unit * qty * PER_MONTH[r.interval]!) / count);
}

export function subscriptionMrrCents(items: StripeItemLike[], discounts: StripeDiscountLike[] | null = []): number {
  let total = items.reduce((s, i) => s + itemMrrCents(i), 0);
  for (const d of discounts ?? []) {
    if (typeof d === "string") continue;
    const c = d.coupon ?? d.source?.coupon;
    if (!c || typeof c === "string") continue;
    if (c.percent_off) total = Math.round(total * (1 - c.percent_off / 100));
    else if (c.amount_off) total = Math.max(0, total - c.amount_off);
  }
  return total;
}

/** Stripe zero-decimal currencies: amounts are already whole units. */
const ZERO_DECIMAL = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);

export function toMajor(minor: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? minor : minor / 100;
}

export function formatMoney(minor: number, currency: string, opts: { compact?: boolean } = {}): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    maximumFractionDigits: opts.compact ? 0 : 2,
    minimumFractionDigits: opts.compact ? 0 : undefined,
  }).format(toMajor(minor, currency));
}
