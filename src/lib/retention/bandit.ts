/*
 * Adaptive offers: per survey answer, the server picks one of 2-4 candidate offers with Thompson sampling.
 * Each candidate has a Beta(1 + accepted, 1 + declined) belief about its acceptance rate, built from the past
 * decided sessions of the same flow and answer; one draw per candidate, the highest draw is shown. Offers that
 * do well get shown more, but a weaker one keeps getting the odd chance while the data is thin.
 * Pure and seeded (pass `rnd`), so it is unit-tested and the demo data is reproducible.
 */

export interface Arm {
  id: string;
  /** Times the offer was shown and taken. */
  accepted: number;
  /** Times the offer was shown and the customer cancelled anyway. */
  declined: number;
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

/** One Thompson-sampling round: draws Beta(1 + accepted, 1 + declined) per arm and returns the arm with the highest draw. */
export function thompsonPick(arms: Arm[], rnd: Rnd): string | null {
  let best: string | null = null;
  let top = -1;
  for (const a of arms) {
    const draw = betaSample(1 + a.accepted, 1 + a.declined, rnd);
    if (draw > top) {
      top = draw;
      best = a.id;
    }
  }
  return best;
}

/** Probability that each arm has the highest acceptance rate, by Monte Carlo over the same Beta beliefs. */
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
export function chooseAdaptive(candidates: Candidate[], stats: Map<string, { accepted: number; declined: number }>, blocked: (c: Candidate) => boolean, rnd: Rnd): string | null {
  const open = candidates.filter((c) => !blocked(c));
  if (!open.length) return null;
  if (open.length === 1) return open[0]!.id;
  return thompsonPick(
    open.map((c) => ({ id: c.id, accepted: stats.get(c.id)?.accepted ?? 0, declined: stats.get(c.id)?.declined ?? 0 })),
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
