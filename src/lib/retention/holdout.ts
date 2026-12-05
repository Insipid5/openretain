import { createHash } from "node:crypto";
import { sampleCheck, type SampleCheck } from "./power";

/*
 * Holdout groups (docs/experiments.md, "Holdout groups"): a random share of cancel sessions sees no save offer, and a
 * random share of failed payments gets no recovery email, banner or card-update retry from OpenRetain (Stripe's own
 * retries continue). Comparing each group with the rest measures what OpenRetain adds, not just what it touches.
 *
 * The draw is a hash of a random id (the cancel session's id, the invoice id), so it is random across customers and the
 * same every time it is read again.
 */

/** Whether the item with this id falls in a holdout of `pct` percent (0-50). */
export function inHoldout(id: string, pct: number | undefined): boolean {
  if (!pct || pct <= 0) return false;
  const x = parseInt(createHash("sha256").update(`holdout:${id}`).digest("hex").slice(0, 8), 16) / 0x1_0000_0000;
  return x < Math.min(pct, 50) / 100;
}

export interface Group {
  /** Items in the group that count (old enough to have an outcome). */
  n: number;
  /** Of those, the ones with the good outcome (kept, recovered). */
  k: number;
}

export interface Lift {
  treated: Group & { rate: number };
  holdout: Group & { rate: number };
  /** treated rate minus holdout rate, in points of a share (0.12 = 12 points). */
  lift: number;
  /** 95% confidence interval of the lift (Newcombe's hybrid score interval). */
  low: number;
  high: number;
  /** The interval excludes 0. */
  significant: boolean;
  /** Whether both groups have the cases a test of the observed rates needs (80% power): else "too few cases to call". */
  sample: SampleCheck;
}

const Z = 1.959964;

/** Wilson score interval of a share. */
export function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const d = 1 + (Z * Z) / n;
  const centre = (p + (Z * Z) / (2 * n)) / d;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/**
 * The difference of two shares with its 95% interval (Newcombe 1998, method 10: from the two Wilson intervals). Stays
 * inside [-1, 1] and behaves with small groups and shares near 0 or 1, where the plain normal interval does not.
 * null until both groups have at least one item.
 */
export function liftOf(treated: Group, holdout: Group): Lift | null {
  if (!treated.n || !holdout.n) return null;
  const p1 = treated.k / treated.n;
  const p2 = holdout.k / holdout.n;
  const [l1, u1] = wilson(treated.k, treated.n);
  const [l2, u2] = wilson(holdout.k, holdout.n);
  const d = p1 - p2;
  const low = d - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2);
  const high = d + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2);
  return { treated: { ...treated, rate: p1 }, holdout: { ...holdout, rate: p2 }, lift: d, low, high, significant: low > 0 || high < 0, sample: sampleCheck(treated, holdout) };
}

/** A payment failure counts for the recovery lift once it is this old (or settled): Stripe's retries take weeks. */
export const RECOVERY_WINDOW_DAYS = 30;
