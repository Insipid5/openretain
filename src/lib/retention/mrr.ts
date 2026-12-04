/** Monthly recurring revenue of a Stripe subscription, in minor units. Pure: tested against fixtures. */
export interface StripeItemLike {
  quantity?: number | null;
  price: {
    unit_amount: number | null;
    currency: string;
    recurring: { interval: "day" | "week" | "month" | "year"; interval_count: number } | null;
  };
}

export interface StripeDiscountLike {
  coupon?: { percent_off?: number | null; amount_off?: number | null } | null;
}

const PER_MONTH: Record<string, number> = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

export function itemMrrCents(item: StripeItemLike): number {
  const r = item.price.recurring;
  if (!r || item.price.unit_amount == null) return 0;
  const perInterval = item.price.unit_amount * (item.quantity ?? 1);
  return Math.round((perInterval * PER_MONTH[r.interval]!) / Math.max(1, r.interval_count));
}

export function subscriptionMrrCents(items: StripeItemLike[], discount?: StripeDiscountLike | null): number {
  let total = items.reduce((s, i) => s + itemMrrCents(i), 0);
  const c = discount?.coupon;
  if (c?.percent_off) total = Math.round(total * (1 - c.percent_off / 100));
  else if (c?.amount_off) total = Math.max(0, total - c.amount_off);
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
