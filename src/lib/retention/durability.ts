import { VALUE_HORIZON_MONTHS, type OfferTerms } from "./bandit";

/*
 * Save durability: does a customer who took an offer still pay 30, 90 and 180 days later? A save that cancels as soon
 * as the discount ends kept far less than a year of MRR. Each saved cancel-flow visit is checked against the customer
 * today: still active (not cancelled within N days of the save), cancelled while the offer ran, or cancelled after the
 * offer ended. Only saves at least N days old count for the N-day figure. Pure, so every number is unit-tested.
 *
 * The adaptive sampler assumes a save keeps its MRR for 12 months (bandit.ts keptShare). Once enough saves are 90 days
 * old, the observed survival replaces part of that assumption: the expected share of 12 months a save stays, from the
 * survival at 30/90/180 days, blended with the 12-month prior (DURABILITY_PRIOR saves' worth of weight).
 */

export const HORIZONS = [30, 90, 180] as const;
export type Horizon = (typeof HORIZONS)[number];

/** Saves 90 days old needed before observed durability is used in rewards and estimates. */
export const MIN_DURABLE_SAVES = 20;
/** Weight of the 12-month assumption, in saves: with 20 observed saves the result is halfway between the two. */
export const DURABILITY_PRIOR = 20;

const DAY = 86_400_000;

export interface SaveRow {
  /** When the offer was accepted. */
  savedAt: Date;
  offerKind: string | null;
  /** When the offer stops (discount months, pause, longer trial); null when it has no end (plan switch, a call). */
  offerEndsAt: Date | null;
  /** When the customer's subscription ended, if it did. */
  canceledAt: Date | null;
  /** Cancelled with no date known (an import found no live subscription): counted as cancelled at once. */
  canceled: boolean;
}

export interface HorizonStat {
  /** Saves at least this old. */
  eligible: number;
  active: number;
  canceledDuringOffer: number;
  canceledAfterOffer: number;
  /** active ÷ eligible, null with no eligible save. */
  rate: number | null;
}

export type Durability = Record<Horizon, HorizonStat>;

const addMonths = (d: Date, months: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + months);
  return x;
};

/** When an accepted offer stops: the same defaults and limits acceptOffer applies in Stripe. */
export function offerEndsAt(offer: OfferTerms | null | undefined, savedAt: Date): Date | null {
  const n = (v: number | null | undefined, d: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v ?? d)));
  switch (offer?.kind) {
    case "discount":
      return addMonths(savedAt, n(offer.durationMonths, 1, 1, 36));
    case "pause":
      return addMonths(savedAt, n(offer.pauseMonths, 1, 1, 12));
    case "extend_trial":
      return new Date(savedAt.getTime() + n(offer.trialDays, 14, 1, 90) * DAY);
    default:
      return null;
  }
}

export function durability(rows: SaveRow[], now = new Date()): Durability {
  const out = Object.fromEntries(HORIZONS.map((h) => [h, { eligible: 0, active: 0, canceledDuringOffer: 0, canceledAfterOffer: 0, rate: null }])) as unknown as Durability;
  for (const r of rows) {
    for (const h of HORIZONS) {
      const until = r.savedAt.getTime() + h * DAY;
      if (until > now.getTime()) continue;
      const st = out[h];
      st.eligible++;
      const endedAt = r.canceledAt ?? (r.canceled ? r.savedAt : null);
      if (!endedAt || endedAt.getTime() > until) st.active++;
      else if (r.offerEndsAt && endedAt.getTime() <= r.offerEndsAt.getTime()) st.canceledDuringOffer++;
      else st.canceledAfterOffer++;
    }
  }
  for (const h of HORIZONS) out[h].rate = out[h].eligible ? out[h].active / out[h].eligible : null;
  return out;
}

/**
 * The expected share of the next `horizon` months (12 unless the workspace sets another) a save stays a customer, from
 * survival at 30/90/180 days (1 at day 0, straight lines between, the 90→180 day monthly rate carried on past six
 * months). null while fewer than MIN_DURABLE_SAVES saves are 90 days old.
 */
export function observedStay(d: Durability, horizon = VALUE_HORIZON_MONTHS): number | null {
  if (d[90].eligible < MIN_DURABLE_SAVES) return null;
  const s30 = d[30].rate ?? 1;
  const s90 = Math.min(s30, d[90].rate ?? s30);
  const s180 = d[180].eligible >= MIN_DURABLE_SAVES ? Math.min(s90, d[180].rate ?? s90) : s90 * (s90 / Math.max(s30, 1e-9)) ** 1.5;
  const monthly = s90 > 0 ? (s180 / s90) ** (1 / 3) : 0;
  // Area under the survival curve over the horizon (trapezoids at months 0, 1, 3, 6 and the horizon), as a share of it.
  const all: [number, number][] = [
    [0, 1],
    [1, s30],
    [3, s90],
    [6, s180],
  ];
  const at = (m: number): number => {
    if (m >= 6) return s180 * monthly ** (m - 6);
    const i = all.findIndex(([x]) => x >= m);
    const [x1, y1] = all[i]!;
    const [x0, y0] = all[i - 1] ?? all[0]!;
    return x1 === x0 ? y1 : y0 + ((y1 - y0) * (m - x0)) / (x1 - x0);
  };
  const pts: [number, number][] = [...all.filter(([x]) => x < horizon), [horizon, at(horizon)]];
  let area = 0;
  for (let i = 1; i < pts.length; i++) area += ((pts[i]![0] - pts[i - 1]![0]) * (pts[i]![1] + pts[i - 1]![1])) / 2;
  return Math.min(1, Math.max(0, area / horizon));
}

/**
 * The factor a save's reward and its kept-MRR estimate are multiplied by: 1 (the assumption that a save stays for the
 * whole horizon) until enough data exists, then the observed stay blended with that prior by the number of
 * 90-day-old saves.
 */
export function stayFactor(d: Durability, horizon = VALUE_HORIZON_MONTHS): { factor: number; observed: number | null; saves: number; horizon: number } {
  const observed = observedStay(d, horizon);
  const saves = d[90].eligible;
  if (observed === null) return { factor: 1, observed: null, saves, horizon };
  return { factor: (saves * observed + DURABILITY_PRIOR * 1) / (saves + DURABILITY_PRIOR), observed, saves, horizon };
}
