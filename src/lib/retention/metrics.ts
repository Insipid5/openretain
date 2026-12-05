import { sampleCheck, type SampleCheck } from "./power";
import { convert, type FxTable } from "@/lib/fx";
import { causeOf, type RecoveryCause } from "./recovery";

/*
 * Retention metrics from raw rows. Pure, so every number on the Overview is unit-tested.
 * Money is converted into the reporting currency; a row whose currency has no rate is counted in
 * `unconverted` and left out of money totals (the page says so) instead of being added as if it were USD.
 */

export interface SessionRow {
  startedAt: Date;
  outcome: "saved" | "canceled" | "abandoned" | null;
  mrrCents: number;
  /** MRR still billed after the accepted offer (a discount lowers it); null for older rows and non-saves. */
  keptMrrCents?: number | null;
  currency: string;
  reasonId: string | null;
  offerId: string | null;
  offerKind: string | null;
  offerShown: boolean;
  flowId: number | null;
  themes: string[];
  /** In the random holdout group (shown no offer): left out of the save rate, which measures what the flow did. */
  holdout?: boolean;
}

export interface PaymentRow {
  failedAt: Date;
  status: "open" | "recovered" | "lost";
  amountCents: number;
  currency: string;
  emailsSent: number;
  /** Billing interval of the customer's plan ("month", "year"): Why churn changed turns invoices into MRR with it. */
  interval?: string | null;
  /** Why a recovered payment came back (recovery.ts); null for rows from before it was recorded (counted as "other"). */
  recoveredBy?: string | null;
  /** In the random holdout group (no OpenRetain email): left out of the recovery rate. */
  holdout?: boolean;
}

export type CauseSplit = Record<RecoveryCause, { count: number; cents: number }>;
const emptySplit = (): CauseSplit => ({ openretain: { count: 0, cents: 0 }, stripe_retry: { count: 0, cents: 0 }, other: { count: 0, cents: 0 } });

export interface Fx {
  reporting: string;
  table: FxTable;
}

/** A session with no outcome after this long counts as abandoned (the customer closed the window). */
export const ABANDON_AFTER_MS = 2 * 60 * 60 * 1000;

export function outcomeOf(s: Pick<SessionRow, "outcome" | "startedAt">, now: Date): "saved" | "canceled" | "abandoned" | "open" {
  if (s.outcome) return s.outcome;
  return now.getTime() - s.startedAt.getTime() > ABANDON_AFTER_MS ? "abandoned" : "open";
}

function money(cents: number, currency: string, fx: Fx): number | null {
  const v = convert(cents / 100, currency, fx.reporting, fx.table);
  return v === null ? null : Math.round(v * 100);
}

export interface Overview {
  sessions: number;
  saved: number;
  canceled: number;
  abandoned: number;
  /** saved / (saved + canceled) over sessions shown the flow: abandoned visits are not decisions, holdout sessions saw no offer. */
  saveRate: number | null;
  /** Decided sessions in the holdout group (counted in saved/canceled and MRR, not in the save rate). */
  holdoutDecided: number;
  savedMrrCents: number;
  lostMrrCents: number;
  failed: number;
  recovered: number;
  lost: number;
  open: number;
  /** recovered / (recovered + lost), holdout payments left out. */
  recoveryRate: number | null;
  /** Closed payments in the holdout group (not in the recovery rate). */
  holdoutClosed: number;
  /** Every recovered payment, whatever brought it back. */
  recoveredCents: number;
  /** Recovered payments split by cause: OpenRetain's share is `byCause.openretain`, the headline "recovered by OpenRetain". */
  byCause: CauseSplit;
  atRiskCents: number;
  unconverted: string[];
}

export function overview(sessions: SessionRow[], payments: PaymentRow[], fx: Fx, now = new Date()): Overview {
  const o: Overview = {
    sessions: sessions.length,
    saved: 0,
    canceled: 0,
    abandoned: 0,
    saveRate: null,
    holdoutDecided: 0,
    savedMrrCents: 0,
    lostMrrCents: 0,
    failed: payments.length,
    recovered: 0,
    lost: 0,
    open: 0,
    recoveryRate: null,
    holdoutClosed: 0,
    recoveredCents: 0,
    byCause: emptySplit(),
    atRiskCents: 0,
    unconverted: [],
  };
  const miss = new Set<string>();
  let treatedSaved = 0;
  let treatedDecided = 0;
  for (const s of sessions) {
    const out = outcomeOf(s, now);
    if (out === "open") continue;
    o[out]++;
    if (out === "abandoned") continue;
    if (s.holdout) o.holdoutDecided++;
    else {
      treatedDecided++;
      if (out === "saved") treatedSaved++;
    }
    const m = money(out === "saved" ? (s.keptMrrCents ?? s.mrrCents) : s.mrrCents, s.currency, fx);
    if (m === null) miss.add(s.currency);
    else if (out === "saved") o.savedMrrCents += m;
    else o.lostMrrCents += m;
  }
  let treatedRecovered = 0;
  let treatedClosed = 0;
  for (const p of payments) {
    o[p.status === "open" ? "open" : p.status]++;
    if (p.status !== "open") {
      if (p.holdout) o.holdoutClosed++;
      else {
        treatedClosed++;
        if (p.status === "recovered") treatedRecovered++;
      }
    }
    const cause = p.status === "recovered" ? o.byCause[causeOf(p.recoveredBy)] : null;
    if (cause) cause.count++;
    const m = money(p.amountCents, p.currency, fx);
    if (m === null) {
      miss.add(p.currency);
      continue;
    }
    if (p.status === "recovered") o.recoveredCents += m;
    if (cause) cause.cents += m;
    if (p.status === "open") o.atRiskCents += m;
  }
  o.saveRate = treatedDecided ? treatedSaved / treatedDecided : null;
  o.recoveryRate = treatedClosed ? treatedRecovered / treatedClosed : null;
  o.unconverted = [...miss].sort();
  return o;
}

export interface WeekBucket {
  /** Monday, YYYY-MM-DD (UTC). */
  week: string;
  saved: number;
  canceled: number;
  recovered: number;
}

export function mondayOf(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (x.getUTCDay() + 6) % 7;
  x.setUTCDate(x.getUTCDate() - dow);
  return x.toISOString().slice(0, 10);
}

/** Saves, cancels and recoveries per week, oldest first, with empty weeks filled in. */
export function weekly(sessions: SessionRow[], payments: (PaymentRow & { resolvedAt?: Date | null })[], from: Date, to: Date, now = new Date()): WeekBucket[] {
  const out = new Map<string, WeekBucket>();
  for (let d = new Date(mondayOf(from)); d <= to; d = new Date(d.getTime() + 7 * 86400000)) {
    const k = d.toISOString().slice(0, 10);
    out.set(k, { week: k, saved: 0, canceled: 0, recovered: 0 });
  }
  for (const s of sessions) {
    const r = outcomeOf(s, now);
    const b = out.get(mondayOf(s.startedAt));
    if (b && (r === "saved" || r === "canceled")) b[r]++;
  }
  for (const p of payments) {
    if (p.status !== "recovered") continue;
    const b = out.get(mondayOf(p.resolvedAt ?? p.failedAt));
    if (b) b.recovered++;
  }
  return [...out.values()];
}

export interface DayBucket {
  /** YYYY-MM-DD (UTC): the day, or the Monday of the week when bucketed by week. */
  day: string;
  saved: number;
  canceled: number;
  recovered: number;
}

/**
 * Saves, cancels and recoveries per day (or per week for long ranges), oldest first, empty buckets filled in.
 * A recovery counts on the day it was paid.
 */
export function daily(
  sessions: SessionRow[],
  payments: (PaymentRow & { resolvedAt?: Date | null })[],
  from: Date,
  to: Date,
  now = new Date(),
  by: "day" | "week" = "day",
): DayBucket[] {
  const key = (d: Date) => (by === "week" ? mondayOf(d) : d.toISOString().slice(0, 10));
  const out = new Map<string, DayBucket>();
  const step = by === "week" ? 7 : 1;
  const start = new Date(`${key(from)}T00:00:00Z`);
  for (let d = start; d < to; d = new Date(d.getTime() + step * 86_400_000)) {
    const k = d.toISOString().slice(0, 10);
    out.set(k, { day: k, saved: 0, canceled: 0, recovered: 0 });
  }
  for (const s of sessions) {
    const r = outcomeOf(s, now);
    const b = out.get(key(s.startedAt));
    if (b && (r === "saved" || r === "canceled")) b[r]++;
  }
  for (const p of payments) {
    if (p.status !== "recovered") continue;
    const b = out.get(key(p.resolvedAt ?? p.failedAt));
    if (b) b.recovered++;
  }
  return [...out.values()];
}

export interface Count {
  id: string;
  count: number;
  saved: number;
  share: number;
}

/** Answers to the exit survey, most common first, with how many of them were saved. */
export function reasons(sessions: SessionRow[], now = new Date()): Count[] {
  return tally(sessions.filter((s) => s.reasonId), (s) => [s.reasonId!], now);
}

export function themes(sessions: SessionRow[], now = new Date()): Count[] {
  return tally(sessions.filter((s) => s.themes.length), (s) => s.themes, now);
}

function tally(rows: SessionRow[], keys: (s: SessionRow) => string[], now: Date): Count[] {
  const m = new Map<string, Count>();
  for (const s of rows)
    for (const k of keys(s)) {
      const c = m.get(k) ?? { id: k, count: 0, saved: 0, share: 0 };
      c.count++;
      if (outcomeOf(s, now) === "saved") c.saved++;
      m.set(k, c);
    }
  const total = rows.length || 1;
  return [...m.values()].map((c) => ({ ...c, share: c.count / total })).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

export interface OfferStat {
  kind: string;
  shown: number;
  accepted: number;
  rate: number | null;
  savedMrrCents: number;
}

/** How often each kind of offer was shown and accepted. */
export function offers(sessions: SessionRow[], fx: Fx, now = new Date()): OfferStat[] {
  const m = new Map<string, OfferStat>();
  for (const s of sessions) {
    if (!s.offerShown || !s.offerKind) continue;
    const st = m.get(s.offerKind) ?? { kind: s.offerKind, shown: 0, accepted: 0, rate: null, savedMrrCents: 0 };
    st.shown++;
    if (outcomeOf(s, now) === "saved") {
      st.accepted++;
      st.savedMrrCents += money(s.keptMrrCents ?? s.mrrCents, s.currency, fx) ?? 0;
    }
    m.set(s.offerKind, st);
  }
  return [...m.values()].map((x) => ({ ...x, rate: x.shown ? x.accepted / x.shown : null })).sort((a, b) => b.accepted - a.accepted);
}

export interface FlowStat {
  flowId: number;
  sessions: number;
  saved: number;
  canceled: number;
  saveRate: number | null;
}

/** Per-flow save rate: two flows on the same segment are an A/B test, compared here. */
export function byFlow(sessions: SessionRow[], now = new Date()): Map<number, FlowStat> {
  const m = new Map<number, FlowStat>();
  for (const s of sessions) {
    // Holdout sessions saw no offer: they say nothing about the flow (and would blur an A/B test).
    if (s.flowId == null || s.holdout) continue;
    const st = m.get(s.flowId) ?? { flowId: s.flowId, sessions: 0, saved: 0, canceled: 0, saveRate: null };
    st.sessions++;
    const r = outcomeOf(s, now);
    if (r === "saved") st.saved++;
    if (r === "canceled") st.canceled++;
    m.set(s.flowId, st);
  }
  for (const st of m.values()) st.saveRate = st.saved + st.canceled ? st.saved / (st.saved + st.canceled) : null;
  return m;
}

/**
 * Two-proportion z-test between the two best-sampled flows of an A/B test: |z| >= 1.96 is about 95% confidence.
 * Returns null when either side has fewer than 20 decisions (too early to call). A winner is named only when both flows
 * also have the decisions a test of the observed rates needs (power.ts, 80% power); `sample` says how many that is.
 */
export function abVerdict(a: FlowStat, b: FlowStat): { z: number; winner: number | null; sample: SampleCheck } | null {
  const na = a.saved + a.canceled;
  const nb = b.saved + b.canceled;
  if (na < 20 || nb < 20) return null;
  const pa = a.saved / na;
  const pb = b.saved / nb;
  const p = (a.saved + b.saved) / (na + nb);
  const se = Math.sqrt(p * (1 - p) * (1 / na + 1 / nb));
  // Too few decisions for the rates seen (80% power): the page warns next to the result, and names no winner.
  const sample = sampleCheck({ n: na, k: a.saved }, { n: nb, k: b.saved });
  if (!se) return { z: 0, winner: null, sample };
  const z = (pa - pb) / se;
  return { z, winner: Math.abs(z) >= 1.96 && sample.enough ? (z > 0 ? a.flowId : b.flowId) : null, sample };
}

export const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 1000) / 10}%`);
