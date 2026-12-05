/*
 * "Too few cases to call" (docs/experiments.md): how many cases each group of a comparison needs before its result
 * means much. A 95% interval that excludes zero can still come from a handful of cases by luck; the classic sample-size
 * formula for two shares says how many cases per group a test needs to find a difference of the observed size 80% of
 * the time (two-sided, 5% level). Below that, the holdout panels and the A/B test show a warning next to the interval.
 * Pure, so it is unit-tested.
 */

const Z_ALPHA = 1.959964; // two-sided 5%
const Z_POWER = 0.841621; // 80% power

/** Never fewer than this per group, whatever the formula says (tiny samples make the observed rates themselves noisy). */
export const MIN_PER_GROUP = 20;
/** A difference smaller than this (1 point) is not worth a sample size: no practical test can call it. */
export const MIN_EFFECT = 0.01;

/**
 * Cases needed in EACH group to detect the difference between shares p1 and p2 with 80% power at the 5% level
 * (Fleiss' formula without continuity correction). null when the difference is under one point.
 */
export function neededPerGroup(p1: number, p2: number): number | null {
  const d = Math.abs(p1 - p2);
  if (!Number.isFinite(d) || d < MIN_EFFECT) return null;
  const pbar = (p1 + p2) / 2;
  const a = Z_ALPHA * Math.sqrt(2 * pbar * (1 - pbar));
  const b = Z_POWER * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.max(MIN_PER_GROUP, Math.ceil(((a + b) * (a + b)) / (d * d)));
}

export interface SampleCheck {
  /** Cases needed per group for the observed rates (null: the difference is under one point). */
  needed: number | null;
  /** The smaller group's cases. */
  smallest: number;
  /** Both groups have at least `needed` cases. */
  enough: boolean;
}

/** Whether two groups (cases n, good outcomes k) are large enough to call, for the rates they show. */
export function sampleCheck(a: { n: number; k: number }, b: { n: number; k: number }): SampleCheck {
  const smallest = Math.min(a.n, b.n);
  if (!a.n || !b.n) return { needed: null, smallest, enough: false };
  const needed = neededPerGroup(a.k / a.n, b.k / b.n);
  return { needed, smallest, enough: needed !== null && smallest >= needed };
}

/** The warning text, or null when the groups are large enough. `unit`: "cases", "decisions", "failed payments". */
export function tooFewText(c: SampleCheck, unit = "cases"): string | null {
  if (c.enough) return null;
  const n = (x: number) => x.toLocaleString("en-US");
  if (c.needed === null) return `Too few ${unit} to call: the groups differ by under one point, which no practical sample can tell apart from chance.`;
  return `Too few ${unit} to call: for the rates seen so far, about ${n(c.needed)} per group are needed (80% power, 5% level); the smaller group has ${n(c.smallest)}.`;
}
