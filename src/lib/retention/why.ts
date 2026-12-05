import { convert } from "@/lib/fx";
import { outcomeOf, overview, type Fx, type Overview, type PaymentRow, type SessionRow } from "./metrics";

/*
 * "Why churn changed": the selected period against the previous one, explained in plain sentences, biggest
 * effect first. Every driver is put in one unit, MRR per month in the reporting currency, so a change in volume,
 * in the save rate, in one survey answer, in one offer, in one plan and in payment recovery can be ranked:
 *   volume      (attempts now − before) × share lost before × MRR per attempt
 *   save rate   (rate now − before) × decisions now × MRR per decision now
 *   an answer   (count now − before) × share of that answer lost before × MRR per attempt
 *   an offer    (acceptance now − before) × times shown now × MRR per showing now
 *   a plan      MRR lost on that plan now − before
 *   recovery    (recovery rate now − before) × the MRR of the closed failures now (an annual invoice counts 1/12)
 * Positive = more MRR kept. Recovery is outside the cancel flows, so it is ranked with the others (same unit) but is
 * not part of the receipt or of the summary's net figure, which are about cancel flows only.
 * Pure, so every sentence is unit-tested.
 */

export interface WhySession extends SessionRow {
  /** Plan label of the customer ("Team"), and the billing interval. */
  plan?: string | null;
  interval?: string | null;
}

export interface WhyPeriod {
  sessions: WhySession[];
  payments: PaymentRow[];
}

export type DriverKind = "volume" | "save-rate" | "reason" | "offer" | "plan" | "recovery";

export interface Driver {
  key: string;
  kind: DriverKind;
  /** What moved, short: "Cancel attempts", "“It is too expensive”". */
  title: string;
  sentence: string;
  /** Effect on MRR kept per month, reporting currency minor units. Positive is good. */
  impactCents: number;
  before: string;
  after: string;
}

/**
 * One line of the receipt: MRR saved by one kind of offer, or MRR lost to one survey answer, before and now.
 * `effectCents` is the change in net MRR kept (saved minus lost) this line causes, so the lines add up
 * exactly to the change of the net figure.
 */
export interface ReceiptLine {
  key: string;
  group: "saved" | "lost";
  label: string;
  beforeCents: number;
  nowCents: number;
  effectCents: number;
}

export interface Receipt {
  /** MRR saved − MRR lost, previous period. */
  beforeCents: number;
  /** MRR saved − MRR lost, this period. */
  nowCents: number;
  lines: ReceiptLine[];
  /** Sum of the positive effects, and of the negative ones (negative). */
  keptCents: number;
  costCents: number;
}

export interface WhyResult {
  current: Overview;
  previous: Overview;
  drivers: Driver[];
  receipt: Receipt;
  /** One paragraph: the headline and the top drivers. */
  summary: string;
  hasPrevious: boolean;
}

export interface WhyLabels {
  reason: (id: string) => string;
  /** Offer label by flow and offer id. */
  offer: (flowId: number | null, offerId: string) => string;
  money: (cents: number) => string;
}

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const pts = (x: number) => `${Math.abs(Math.round(x * 1000) / 10)} points`;
const rel = (a: number, b: number) => (b ? `${a >= b ? "+" : "−"}${Math.round((Math.abs(a - b) / b) * 100)}%` : "new");
const int = (n: number) => new Intl.NumberFormat("en-US").format(n);

function mrrOf(s: SessionRow, fx: Fx): number | null {
  const v = convert(s.mrrCents / 100, s.currency, fx.reporting, fx.table);
  return v === null ? null : Math.round(v * 100);
}

interface Agg {
  attempts: number;
  saved: number;
  canceled: number;
  mrr: number;
  mrrN: number;
  lost: number;
}

function agg(rows: WhySession[], fx: Fx, now: Date): Agg {
  const a: Agg = { attempts: rows.length, saved: 0, canceled: 0, mrr: 0, mrrN: 0, lost: 0 };
  for (const s of rows) {
    const out = outcomeOf(s, now);
    const m = mrrOf(s, fx);
    if (m !== null) {
      a.mrr += m;
      a.mrrN++;
    }
    if (out === "saved") a.saved++;
    if (out === "canceled") {
      a.canceled++;
      a.lost += m ?? 0;
    }
  }
  return a;
}

const avg = (a: Agg) => (a.mrrN ? a.mrr / a.mrrN : 0);
const lossShare = (a: Agg) => (a.saved + a.canceled ? a.canceled / (a.saved + a.canceled) : 0);
const rate = (a: Agg) => (a.saved + a.canceled ? a.saved / (a.saved + a.canceled) : null);

function groupBy<T>(rows: T[], key: (r: T) => string | null): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (k === null) continue;
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return m;
}

const OFFER_KIND_LABEL: Record<string, string> = { discount: "Discount", pause: "Pause", switch_plan: "Plan switch", extend_trial: "Longer trial", contact: "Talk to us" };

/**
 * Net MRR kept (saved − lost) before and now, split into lines that add up: saved per kind of offer, lost per
 * survey answer (the four that moved most, the rest as "other answers"). Every session is rounded to cents
 * once, as in `overview`, so the totals match the cards to the cent.
 */
export function buildReceipt(cur: WhySession[], prev: WhySession[], fx: Fx, labels: Pick<WhyLabels, "reason">, now = new Date()): Receipt {
  const sums = (rows: WhySession[]) => {
    const saved = new Map<string, number>();
    const lost = new Map<string, number>();
    for (const s of rows) {
      const out = outcomeOf(s, now);
      if (out === "saved") {
        const v = convert((s.keptMrrCents ?? s.mrrCents) / 100, s.currency, fx.reporting, fx.table);
        if (v === null) continue;
        const k = s.offerKind ?? "none";
        saved.set(k, (saved.get(k) ?? 0) + Math.round(v * 100));
      } else if (out === "canceled") {
        const m = mrrOf(s, fx);
        if (m === null) continue;
        const k = s.reasonId ?? "none";
        lost.set(k, (lost.get(k) ?? 0) + m);
      }
    }
    return { saved, lost };
  };
  const a = sums(cur);
  const b = sums(prev);
  const total = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
  const savedLines: ReceiptLine[] = [...new Set([...a.saved.keys(), ...b.saved.keys()])].map((k) => {
    const before = b.saved.get(k) ?? 0;
    const nowC = a.saved.get(k) ?? 0;
    return { key: `saved:${k}`, group: "saved", label: k === "none" ? "Kept without an offer" : `Saved by ${(OFFER_KIND_LABEL[k] ?? k).toLowerCase()}`, beforeCents: before, nowCents: nowC, effectCents: nowC - before };
  });
  let lostLines: ReceiptLine[] = [...new Set([...a.lost.keys(), ...b.lost.keys()])].map((k) => {
    const before = b.lost.get(k) ?? 0;
    const nowC = a.lost.get(k) ?? 0;
    return { key: `lost:${k}`, group: "lost", label: k === "none" ? "Lost, no answer" : `Lost: “${labels.reason(k)}”`, beforeCents: before, nowCents: nowC, effectCents: before - nowC };
  });
  const byEffect = (x: ReceiptLine, y: ReceiptLine) => Math.abs(y.effectCents) - Math.abs(x.effectCents) || x.key.localeCompare(y.key);
  lostLines.sort(byEffect);
  if (lostLines.length > 5) {
    const rest = lostLines.slice(4);
    const sum = (f: (l: ReceiptLine) => number) => rest.reduce((n, l) => n + f(l), 0);
    lostLines = [...lostLines.slice(0, 4), { key: "lost:other", group: "lost", label: `Lost: ${rest.length} other answers`, beforeCents: sum((l) => l.beforeCents), nowCents: sum((l) => l.nowCents), effectCents: sum((l) => l.effectCents) }];
  }
  const lines = [...savedLines.sort(byEffect), ...lostLines].filter((l) => l.beforeCents || l.nowCents);
  return {
    beforeCents: total(b.saved) - total(b.lost),
    nowCents: total(a.saved) - total(a.lost),
    lines,
    keptCents: lines.filter((l) => l.effectCents > 0).reduce((n, l) => n + l.effectCents, 0),
    costCents: lines.filter((l) => l.effectCents < 0).reduce((n, l) => n + l.effectCents, 0),
  };
}

const planLabel = (s: WhySession) => (s.plan ? `${s.plan} (${s.interval === "year" ? "annual" : "monthly"})` : null);

export function explainChange(cur: WhyPeriod, prev: WhyPeriod, fx: Fx, labels: WhyLabels, now = new Date()): WhyResult {
  const current = overview(cur.sessions, cur.payments, fx, now);
  const previous = overview(prev.sessions, prev.payments, fx, now);
  const hasPrevious = prev.sessions.length + prev.payments.length > 0;
  const drivers: Driver[] = [];
  const A = agg(cur.sessions, fx, now);
  const B = agg(prev.sessions, fx, now);
  const perAttempt = avg(B) || avg(A);
  const m = (c: number) => labels.money(Math.abs(Math.round(c)));

  if (hasPrevious) {
    // Volume.
    const dn = A.attempts - B.attempts;
    if (dn !== 0) {
      const impact = -dn * lossShare(B) * perAttempt;
      drivers.push({
        key: "volume",
        kind: "volume",
        title: "Cancel attempts",
        before: int(B.attempts),
        after: int(A.attempts),
        impactCents: impact,
        sentence: `Cancel attempts ${dn > 0 ? "rose" : "fell"} ${rel(A.attempts, B.attempts)} (${int(B.attempts)} → ${int(A.attempts)}): ${int(Math.abs(dn))} ${dn > 0 ? "more" : "fewer"} customers clicked Cancel, about ${m(impact)} of MRR ${dn > 0 ? "more at risk" : "less at risk"} at the old save rate.`,
      });
    }
    // Save rate.
    const ra = rate(A);
    const rb = rate(B);
    if (ra !== null && rb !== null && ra !== rb) {
      const decided = A.saved + A.canceled;
      const impact = (ra - rb) * decided * (avg(A) || perAttempt);
      drivers.push({
        key: "save-rate",
        kind: "save-rate",
        title: "Save rate",
        before: pct(rb),
        after: pct(ra),
        impactCents: impact,
        sentence: `The save rate ${ra > rb ? "rose" : "fell"} ${pts(ra - rb)} (${pct(rb)} → ${pct(ra)}): about ${m(impact)} of MRR ${ra > rb ? "kept that would have left" : "lost that the old rate would have kept"} on ${int(decided)} decisions.`,
      });
    }
    // Survey answers.
    const ga = groupBy(cur.sessions, (s) => s.reasonId);
    const gb = groupBy(prev.sessions, (s) => s.reasonId);
    for (const id of new Set([...ga.keys(), ...gb.keys()])) {
      const a = agg(ga.get(id) ?? [], fx, now);
      const b = agg(gb.get(id) ?? [], fx, now);
      const d = a.attempts - b.attempts;
      if (Math.abs(d) < Math.max(3, b.attempts * 0.1)) continue;
      const share = b.attempts ? lossShare(b) : lossShare(B);
      const impact = -d * share * perAttempt;
      const label = labels.reason(id);
      drivers.push({
        key: `reason:${id}`,
        kind: "reason",
        title: `“${label}”`,
        before: int(b.attempts),
        after: int(a.attempts),
        impactCents: impact,
        sentence: `“${label}” ${d > 0 ? "grew" : "shrank"} from ${int(b.attempts)} to ${int(a.attempts)} answers (${rel(a.attempts, b.attempts)}).`,
      });
    }
    // Offers: acceptance per flow and offer, where both periods showed it at least 10 times.
    const shown = (rows: WhySession[]) => rows.filter((s) => s.offerShown && s.offerId && ["saved", "canceled"].includes(outcomeOf(s, now)));
    const oa = groupBy(shown(cur.sessions), (s) => `${s.flowId ?? 0}:${s.offerId}`);
    const ob = groupBy(shown(prev.sessions), (s) => `${s.flowId ?? 0}:${s.offerId}`);
    for (const [k, rowsA] of oa) {
      const rowsB = ob.get(k) ?? [];
      if (rowsA.length < 10 || rowsB.length < 10) continue;
      const a = agg(rowsA, fx, now);
      const b = agg(rowsB, fx, now);
      const d = rate(a)! - rate(b)!;
      if (Math.abs(d) < 0.03) continue;
      const impact = d * rowsA.length * avg(a);
      const [flowId, offerId] = [Number(k.split(":")[0]) || null, k.slice(k.indexOf(":") + 1)];
      const label = labels.offer(flowId, offerId);
      drivers.push({
        key: `offer:${k}`,
        kind: "offer",
        title: label,
        before: pct(rate(b)!),
        after: pct(rate(a)!),
        impactCents: impact,
        sentence: `Acceptance of ${label} ${d > 0 ? "rose" : "fell"} from ${pct(rate(b)!)} to ${pct(rate(a)!)} (${int(rowsA.length)} shown).`,
      });
    }
    // Plans: MRR lost per plan.
    const pa = groupBy(cur.sessions, planLabel);
    const pb = groupBy(prev.sessions, planLabel);
    for (const k of new Set([...pa.keys(), ...pb.keys()])) {
      const a = agg(pa.get(k) ?? [], fx, now);
      const b = agg(pb.get(k) ?? [], fx, now);
      const impact = -(a.lost - b.lost);
      if (Math.abs(a.canceled - b.canceled) < 3 || !impact) continue;
      drivers.push({
        key: `plan:${k}`,
        kind: "plan",
        title: `${k} customers`,
        before: m(b.lost),
        after: m(a.lost),
        impactCents: impact,
        sentence: `${k} customers lost ${m(impact)} ${impact < 0 ? "more" : "less"} MRR than before (${int(b.canceled)} → ${int(a.canceled)} cancellations, ${m(b.lost)} → ${m(a.lost)} lost).`,
      });
    }
    // Payment recovery.
    if (current.recoveryRate !== null && previous.recoveryRate !== null && current.recoveryRate !== previous.recoveryRate) {
      const closed = current.recovered + current.lost;
      // An invoice is a month of MRR on a monthly plan and twelve on an annual one: per month, as every other driver.
      const perMonth = (p: PaymentRow) => p.amountCents / (p.interval === "year" ? 12 : 1);
      const closedMrr = cur.payments.filter((p) => p.status !== "open").reduce((s, p) => s + (convert(perMonth(p) / 100, p.currency, fx.reporting, fx.table) ?? 0) * 100, 0);
      const d = current.recoveryRate - previous.recoveryRate;
      const impact = d * closedMrr;
      drivers.push({
        key: "recovery",
        kind: "recovery",
        title: "Payment recovery rate",
        before: pct(previous.recoveryRate),
        after: pct(current.recoveryRate),
        impactCents: impact,
        sentence: `The recovery rate of failed payments ${d > 0 ? "rose" : "fell"} ${pts(d)} (${pct(previous.recoveryRate)} → ${pct(current.recoveryRate)}) on ${int(closed)} closed payments: about ${m(impact)} of MRR a month ${d > 0 ? "more" : "less"} kept (annual invoices counted per month). This is outside the cancel flows, so it is not in the receipt.`,
      });
    }
  }
  // Whole cents: the field is documented as cents, and FX and per-month shares make fractions.
  for (const d of drivers) d.impactCents = Math.round(d.impactCents);
  drivers.sort((a, b) => Math.abs(b.impactCents) - Math.abs(a.impactCents) || a.key.localeCompare(b.key));

  const net = current.savedMrrCents - current.lostMrrCents;
  const prevNet = previous.savedMrrCents - previous.lostMrrCents;
  const signedMoney = (c: number) => `${c < 0 ? "−" : ""}${labels.money(Math.abs(c))}`;
  // About cancel flows only: cancellations made in Stripe or by failed payments are not decisions in a flow.
  const headline = !hasPrevious
    ? `No data for the previous period yet, so there is nothing to compare: ${int(current.sessions)} cancel attempts, ${labels.money(current.savedMrrCents)} of MRR saved and ${labels.money(current.lostMrrCents)} lost.`
    : `In cancel flows, MRR saved ${current.savedMrrCents >= previous.savedMrrCents ? "rose" : "fell"} from ${labels.money(previous.savedMrrCents)} to ${labels.money(current.savedMrrCents)} and MRR lost ${current.lostMrrCents >= previous.lostMrrCents ? "rose" : "fell"} from ${labels.money(previous.lostMrrCents)} to ${labels.money(current.lostMrrCents)}: net ${signedMoney(prevNet)} → ${signedMoney(net)}, so the cancel-flow result got ${net === prevNet ? "no better and no worse" : net > prevNet ? "better" : "worse"}.`;
  // Two sentences: the net result, then the change behind it that mattered most (recovery is not part of that net).
  const top = drivers.find((d) => d.kind !== "recovery");
  const summary = [headline, top ? `Biggest single change: ${top.sentence.charAt(0).toLowerCase()}${top.sentence.slice(1)}` : null].filter(Boolean).join(" ");
  const receipt = buildReceipt(cur.sessions, prev.sessions, fx, labels, now);
  return { current, previous, drivers, receipt, summary, hasPrevious };
}
