import type { Segment } from "@/db/schema";

/** What a flow needs to know about the customer who clicked Cancel. */
export interface CustomerFacts {
  /** Stripe price id and product name of the subscription. */
  priceId?: string | null;
  plan?: string | null;
  interval?: "month" | "year" | string | null;
  /** Monthly recurring revenue in minor units (cents). */
  mrrCents: number;
  /** Days since the customer started paying. */
  tenureDays: number;
}

export function matchesSegment(s: Segment | null | undefined, c: CustomerFacts): boolean {
  if (!s) return true;
  if (s.plans?.length) {
    const wanted = s.plans.map((p) => p.trim().toLowerCase()).filter(Boolean);
    const have = [c.priceId, c.plan].filter(Boolean).map((x) => String(x).toLowerCase());
    if (wanted.length && !wanted.some((w) => have.includes(w))) return false;
  }
  if (s.intervals?.length && !s.intervals.includes((c.interval ?? "") as "month" | "year")) return false;
  const mrr = c.mrrCents / 100;
  if (s.minMrr != null && mrr < s.minMrr) return false;
  if (s.maxMrr != null && mrr > s.maxMrr) return false;
  if (s.minTenureDays != null && c.tenureDays < s.minTenureDays) return false;
  if (s.maxTenureDays != null && c.tenureDays > s.maxTenureDays) return false;
  return true;
}

/** How specific a segment is: a flow for "annual plans over $100" beats the catch-all flow. */
export function specificity(s: Segment | null | undefined): number {
  if (!s) return 0;
  return (
    (s.plans?.length ? 4 : 0) +
    (s.intervals?.length ? 2 : 0) +
    (s.minMrr != null ? 1 : 0) +
    (s.maxMrr != null ? 1 : 0) +
    (s.minTenureDays != null ? 1 : 0) +
    (s.maxTenureDays != null ? 1 : 0)
  );
}

interface FlowLike {
  id: number;
  status: string;
  weight: number;
  segment: Segment;
}

/**
 * Picks the flow for a customer: active flows whose segment matches; the most specific segment wins;
 * several flows with the same segment split traffic by weight (an A/B test).
 */
export function pickFlow<F extends FlowLike>(flows: F[], c: CustomerFacts, rnd: () => number = Math.random): F | null {
  const matching = flows.filter((f) => f.status === "active" && matchesSegment(f.segment, c));
  if (!matching.length) return null;
  const top = Math.max(...matching.map((f) => specificity(f.segment)));
  const pool = matching.filter((f) => specificity(f.segment) === top).sort((a, b) => a.id - b.id);
  const total = pool.reduce((s, f) => s + Math.max(0, f.weight), 0);
  if (total <= 0) return pool[0]!;
  let x = rnd() * total;
  for (const f of pool) {
    x -= Math.max(0, f.weight);
    if (x < 0) return f;
  }
  return pool[pool.length - 1]!;
}

/** Active flows that share a segment with another active flow: shown as A/B tests on the Flows page. */
export function abGroups<F extends FlowLike>(flows: F[]): F[][] {
  const groups = new Map<string, F[]>();
  for (const f of flows.filter((x) => x.status === "active")) {
    const key = JSON.stringify(normalizeSegment(f.segment));
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

export function normalizeSegment(s: Segment): Segment {
  const out: Segment = {};
  if (s.plans?.length) out.plans = [...s.plans].map((p) => p.trim()).filter(Boolean).sort();
  if (s.intervals?.length) out.intervals = [...s.intervals].sort();
  for (const k of ["minMrr", "maxMrr", "minTenureDays", "maxTenureDays"] as const) if (s[k] != null) out[k] = s[k];
  return out;
}

export function describeSegment(s: Segment): string {
  const parts: string[] = [];
  if (s.plans?.length) parts.push(`plan ${s.plans.join(" or ")}`);
  if (s.intervals?.length) parts.push(s.intervals.map((i) => (i === "year" ? "annual" : "monthly")).join(" or ") + " billing");
  if (s.minMrr != null) parts.push(`MRR ≥ ${s.minMrr}`);
  if (s.maxMrr != null) parts.push(`MRR ≤ ${s.maxMrr}`);
  if (s.minTenureDays != null) parts.push(`customer ≥ ${s.minTenureDays} days`);
  if (s.maxTenureDays != null) parts.push(`customer ≤ ${s.maxTenureDays} days`);
  return parts.length ? parts.join(", ") : "Everyone";
}
