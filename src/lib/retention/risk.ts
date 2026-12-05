/*
 * At-risk customers: a 0-100 score with the reasons behind it, from facts OpenRetain already has. Pure and unit-tested.
 * The points are a plain checklist rather than a model, so every score can be read and argued with:
 *   open failed payment 40 · card expired 30 / expiring within 30 days 15 · saved by a discount that ends within
 *   30 days 20 (another discount ending 10) · pause ending within 14 days 15 · cancel attempt in the last 60 days 15 ·
 *   moved to a cheaper plan in the last 90 days 15 · customer for less than 60 days 10. Capped at 100.
 * A customer is "at risk" from 30 points: a failing payment or a dead card on its own, otherwise two signals at once.
 * One weak signal (a new sign-up, a discount ending, one cancel click) only puts a customer on the watch list.
 * The cancel attempt that won a discount is the discount signal, so it is not counted twice.
 *
 * Optional usage and health signals, posted by your product (POST /api/v1/customers/:id/signals): no product use for
 * 30 days 20 (14 days 10) · usage down 50% or more 20 (25% or more 10) · your health score below 30 20 (below 50 10).
 * Together they add at most 30, and signals not updated for 45 days are ignored, so a stale feed cannot keep a
 * customer flagged. Without signals the score is exactly what it was.
 */

const DAY = 86_400_000;

export interface RiskInput {
  status: string;
  customerSince: Date | null;
  openFailedPayments: number;
  cardExpMonth: number | null;
  cardExpYear: number | null;
  pauseResumesAt: Date | null;
  discountEndsAt: Date | null;
  /** Most recent cancel flow of this customer: when, how it ended, and the kind of offer taken. */
  lastAttempt: { at: Date; outcome: string | null; offerKind: string | null } | null;
  downgradedAt: Date | null;
  /** Usage and health signals your product posted, if any (`at`: when they were posted). */
  usage?: { lastActiveAt: Date | null; usageTrend: number | null; healthScore: number | null; at: Date | null } | null;
}

export interface RiskReason {
  key: "payment" | "card" | "discount" | "pause" | "attempt" | "downgrade" | "tenure" | "usage";
  label: string;
  points: number;
}

export type RiskLevel = "high" | "medium" | "low" | "none";

export interface Risk {
  score: number;
  level: RiskLevel;
  reasons: RiskReason[];
}

const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const days = (ms: number) => Math.round(ms / DAY);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** From this score a customer is listed as at risk; below it, with any signal, they are on the watch list. */
export const AT_RISK = 30;
export const HIGH_RISK = 60;

export function riskLevel(score: number): RiskLevel {
  return score >= HIGH_RISK ? "high" : score >= AT_RISK ? "medium" : score > 0 ? "low" : "none";
}

export function riskScore(c: RiskInput, now: Date): Risk {
  if (c.status === "canceled") return { score: 0, level: "none", reasons: [] };
  const reasons: RiskReason[] = [];
  const t = now.getTime();
  if (c.openFailedPayments > 0) reasons.push({ key: "payment", label: `Payment failing (${plural(c.openFailedPayments, "open invoice")})`, points: 40 });
  if (c.cardExpMonth && c.cardExpYear) {
    const end = Date.UTC(c.cardExpYear, c.cardExpMonth, 1);
    if (end <= t) reasons.push({ key: "card", label: "Card on file has expired", points: 30 });
    else if (end - t <= 30 * DAY) reasons.push({ key: "card", label: `Card expires ${short.format(new Date(end - DAY))}`, points: 15 });
  }
  const discountSoon = c.discountEndsAt && c.discountEndsAt.getTime() > t && c.discountEndsAt.getTime() - t <= 30 * DAY;
  const savedByDiscount = c.lastAttempt?.outcome === "saved" && c.lastAttempt.offerKind === "discount";
  if (discountSoon) {
    reasons.push(
      savedByDiscount
        ? { key: "discount", label: `Kept by a discount that ends ${short.format(c.discountEndsAt!)}`, points: 20 }
        : { key: "discount", label: `Discount ends ${short.format(c.discountEndsAt!)}`, points: 10 },
    );
  }
  if (c.pauseResumesAt && c.pauseResumesAt.getTime() > t && c.pauseResumesAt.getTime() - t <= 14 * DAY) {
    reasons.push({ key: "pause", label: `Pause ends ${short.format(c.pauseResumesAt)}`, points: 15 });
  }
  if (c.lastAttempt && t - c.lastAttempt.at.getTime() <= 60 * DAY && t >= c.lastAttempt.at.getTime() && !(discountSoon && savedByDiscount)) {
    const ago = days(t - c.lastAttempt.at.getTime());
    reasons.push({ key: "attempt", label: ago < 1 ? "Tried to cancel today" : `Tried to cancel ${plural(ago, "day")} ago`, points: 15 });
  }
  if (c.downgradedAt && t - c.downgradedAt.getTime() <= 90 * DAY) reasons.push({ key: "downgrade", label: "Moved to a cheaper plan", points: 15 });
  if (c.customerSince && t - c.customerSince.getTime() < 60 * DAY) {
    reasons.push({ key: "tenure", label: `Customer for ${plural(Math.max(0, days(t - c.customerSince.getTime())), "day")}`, points: 10 });
  }
  reasons.push(...usageReasons(c.usage, t));
  reasons.sort((a, b) => b.points - a.points);
  const score = Math.min(100, reasons.reduce((s, r) => s + r.points, 0));
  return { score, level: riskLevel(score), reasons };
}

/** Signals older than this are ignored. */
export const SIGNAL_MAX_AGE_DAYS = 45;
/** The most the usage and health signals add together. */
export const USAGE_MAX_POINTS = 30;

function usageReasons(u: RiskInput["usage"], t: number): RiskReason[] {
  if (!u || !u.at || t - u.at.getTime() > SIGNAL_MAX_AGE_DAYS * DAY) return [];
  const out: RiskReason[] = [];
  if (u.lastActiveAt) {
    const idle = days(t - u.lastActiveAt.getTime());
    if (idle >= 30) out.push({ key: "usage", label: `No product use for ${plural(idle, "day")}`, points: 20 });
    else if (idle >= 14) out.push({ key: "usage", label: `No product use for ${plural(idle, "day")}`, points: 10 });
  }
  if (u.usageTrend !== null && Number.isFinite(u.usageTrend)) {
    const down = Math.round(-u.usageTrend * 100);
    if (down >= 50) out.push({ key: "usage", label: `Usage down ${down}%`, points: 20 });
    else if (down >= 25) out.push({ key: "usage", label: `Usage down ${down}%`, points: 10 });
  }
  if (u.healthScore !== null && Number.isFinite(u.healthScore)) {
    if (u.healthScore < 30) out.push({ key: "usage", label: `Health score ${u.healthScore}/100`, points: 20 });
    else if (u.healthScore < 50) out.push({ key: "usage", label: `Health score ${u.healthScore}/100`, points: 10 });
  }
  // Capped together: the strongest first, the last one trimmed to fit.
  out.sort((a, b) => b.points - a.points);
  let left = USAGE_MAX_POINTS;
  return out.flatMap((r) => {
    const p = Math.min(r.points, left);
    left -= p;
    return p > 0 ? [{ ...r, points: p }] : [];
  });
}
