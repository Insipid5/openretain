/*
 * Adaptive offers: per survey answer, the server picks one of 2-4 candidate offers with Thompson sampling.
 * The reward is not "taken or not" but the share of the next year's MRR the showing kept (keptShare): a cancel is 0,
 * 30% off for 3 months is 0.925, a 2-month pause 0.83, "talk to us" 0 (it changes nothing in Stripe). So a deeper
 * discount has to be taken enough more often to pay for itself; it does not win just by being the bigger giveaway.
 * Each candidate has a Beta(1 + kept, 1 + shown - kept) belief about the MRR kept per showing, built from the past
 * decided sessions of the same flow and answer; one draw per candidate, the highest draw is shown. Offers that do
 * well get shown more, but a weaker one keeps getting the odd chance while the data is thin.
 * Pure and seeded (pass `rnd`), so it is unit-tested and the demo data is reproducible.
 */

export interface Arm {
  id: string;
  /** Times the offer was shown and taken. */
  accepted: number;
  /** Times the offer was shown and the customer cancelled anyway. */
  declined: number;
  /** Sum of keptShare over the taken ones (0 to `accepted`). Left out: every take counts as 1 (acceptance only). */
  value?: number;
}

/** The months over which an offer's cost is weighed against the MRR it keeps, unless the workspace sets another. */
export const VALUE_HORIZON_MONTHS = 12;
export const MIN_HORIZON_MONTHS = 3;
export const MAX_HORIZON_MONTHS = 36;

/** A workspace's value horizon (Safety page, Measurement): a whole number of months, 3 to 36, else 12. */
export function horizonOf(safety: { valueHorizonMonths?: number | null } | null | undefined): number {
  const h = Number(safety?.valueHorizonMonths);
  return Number.isFinite(h) && h > 0 ? Math.min(MAX_HORIZON_MONTHS, Math.max(MIN_HORIZON_MONTHS, Math.round(h))) : VALUE_HORIZON_MONTHS;
}

export interface OfferTerms {
  kind: string;
  percentOff?: number | null;
  durationMonths?: number | null;
  pauseMonths?: number | null;
  trialDays?: number | null;
}

const clampN = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

/**
 * The share of the next `horizon` months of MRR (12 unless the workspace sets another) an accepted offer keeps, 0 to 1
 * (the reward of the sampler). Defaults and limits are the ones acceptOffer applies in Stripe.
 * - discount: 1 - percent off x discounted months / horizon
 * - pause: 1 - paused months / horizon; trial extension: 1 - extra days / (horizon in days)
 * - switch plan: MRR after the switch / MRR before
 * - talk to us: 0 (nothing changes in Stripe, the same as "MRR saved")
 */
export function keptShare(offer: OfferTerms | null | undefined, mrrCents?: number | null, keptMrrCents?: number | null, horizon = VALUE_HORIZON_MONTHS): number {
  const h = horizon;
  switch (offer?.kind) {
    case "discount":
      return 1 - (clampN(offer.percentOff ?? 20, 1, 100) / 100) * (Math.min(clampN(offer.durationMonths ?? 1, 1, 36), h) / h);
    case "pause":
      return 1 - Math.min(clampN(offer.pauseMonths ?? 1, 1, 12), h) / h;
    case "extend_trial":
      return Math.max(0, 1 - clampN(offer.trialDays ?? 14, 1, 90) / ((h * 365) / 12));
    case "switch_plan":
      return mrrCents && mrrCents > 0 && keptMrrCents != null ? Math.min(1, Math.max(0, keptMrrCents / mrrCents)) : 1;
    case "contact":
      return 0;
    default:
      return 1;
  }
}

/**
 * The reward of one decided session: the stored keptShare when there is one; for rows from before it was stored,
 * worked out from the offer as it is defined now. A cancel is 0.
 */
export function sessionValue(row: { outcome: string | null; keptShare?: number | null; mrrCents?: number | null; keptMrrCents?: number | null }, offer: OfferTerms | null | undefined): number {
  if (row.outcome !== "saved") return 0;
  if (row.keptShare != null) return Math.min(1, Math.max(0, row.keptShare));
  return keptShare(offer, row.mrrCents, row.keptMrrCents);
}

export type Rnd = () => number;

/** A standard normal draw (Box-Muller). */
function normal(rnd: Rnd): number {
  let u = 0;
  while (u === 0) u = rnd();
  const v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** A Gamma(shape, 1) draw (Marsaglia-Tsang; shape < 1 boosted). */
export function gammaSample(shape: number, rnd: Rnd): number {
  if (shape < 1) {
    let u = 0;
    while (u === 0) u = rnd();
    return gammaSample(shape + 1, rnd) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(rnd);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rnd();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/** A Beta(a, b) draw. */
export function betaSample(a: number, b: number, rnd: Rnd): number {
  const x = gammaSample(a, rnd);
  const y = gammaSample(b, rnd);
  return x / (x + y);
}

/** One Thompson-sampling round: draws Beta(1 + kept, 1 + shown - kept) per arm and returns the arm with the highest draw. */
export function thompsonPick(arms: Arm[], rnd: Rnd): string | null {
  let best: string | null = null;
  let top = -1;
  for (const a of arms) {
    const n = a.accepted + a.declined;
    const kept = Math.min(n, Math.max(0, a.value ?? a.accepted));
    const draw = betaSample(1 + kept, 1 + n - kept, rnd);
    if (draw > top) {
      top = draw;
      best = a.id;
    }
  }
  return best;
}

/** Probability that each arm keeps the most MRR per showing, by Monte Carlo over the same Beta beliefs. */
export function probabilityBest(arms: Arm[], rnd: Rnd, draws = 4000): Map<string, number> {
  const wins = new Map(arms.map((a) => [a.id, 0]));
  if (!arms.length) return new Map();
  for (let i = 0; i < draws; i++) {
    const id = thompsonPick(arms, rnd)!;
    wins.set(id, wins.get(id)! + 1);
  }
  return new Map([...wins].map(([id, w]) => [id, w / draws]));
}

export interface Candidate {
  id: string;
  kind: string;
}

/**
 * Picks the offer for an adaptive answer. `blocked` says whether the customer may not get an offer (the once-a-year
 * rule for discounts, pauses and trial extensions); blocked candidates are never shown. Returns null when none is left.
 */
export function chooseAdaptive(candidates: Candidate[], stats: Map<string, { accepted: number; declined: number; value?: number }>, blocked: (c: Candidate) => boolean, rnd: Rnd): string | null {
  const open = candidates.filter((c) => !blocked(c));
  if (!open.length) return null;
  if (open.length === 1) return open[0]!.id;
  return thompsonPick(
    open.map((c) => ({ id: c.id, accepted: stats.get(c.id)?.accepted ?? 0, declined: stats.get(c.id)?.declined ?? 0, value: stats.get(c.id)?.value })),
    rnd,
  );
}

/** A seeded uniform generator (LCG): deterministic draws for tests, the demo and the "probability best" column. */
export function seeded(seed: number): Rnd {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}
