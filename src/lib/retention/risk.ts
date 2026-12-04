/*
 * At-risk customers: a 0-100 score with the reasons behind it, from facts OpenRetain already has. Pure and unit-tested.
 * The points are a plain checklist rather than a model, so every score can be read and argued with:
 *   open failed payment 35 · card expired 25 / expiring within 30 days 20 · saved by a discount that ends within
 *   30 days 25 (another discount ending 10) · pause ending within 14 days 20 · cancel attempt in the last 60 days 15 ·
 *   moved to a cheaper plan in the last 90 days 15 · customer for less than 60 days 10. Capped at 100.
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
}

export interface RiskReason {
  key: "payment" | "card" | "discount" | "pause" | "attempt" | "downgrade" | "tenure";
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

export function riskLevel(score: number): RiskLevel {
  return score >= 50 ? "high" : score >= 25 ? "medium" : score > 0 ? "low" : "none";
}

export function riskScore(c: RiskInput, now: Date): Risk {
  if (c.status === "canceled") return { score: 0, level: "none", reasons: [] };
  const reasons: RiskReason[] = [];
  const t = now.getTime();
  if (c.openFailedPayments > 0) reasons.push({ key: "payment", label: `Payment failing (${plural(c.openFailedPayments, "open invoice")})`, points: 35 });
  if (c.cardExpMonth && c.cardExpYear) {
    const end = Date.UTC(c.cardExpYear, c.cardExpMonth, 1);
    if (end <= t) reasons.push({ key: "card", label: "Card on file has expired", points: 25 });
    else if (end - t <= 30 * DAY) reasons.push({ key: "card", label: `Card expires ${short.format(new Date(end - DAY))}`, points: 20 });
  }
  const discountSoon = c.discountEndsAt && c.discountEndsAt.getTime() > t && c.discountEndsAt.getTime() - t <= 30 * DAY;
  const savedByDiscount = c.lastAttempt?.outcome === "saved" && c.lastAttempt.offerKind === "discount";
  if (discountSoon) {
    reasons.push(
      savedByDiscount
        ? { key: "discount", label: `Kept by a discount that ends ${short.format(c.discountEndsAt!)}`, points: 25 }
        : { key: "discount", label: `Discount ends ${short.format(c.discountEndsAt!)}`, points: 10 },
    );
  }
  if (c.pauseResumesAt && c.pauseResumesAt.getTime() > t && c.pauseResumesAt.getTime() - t <= 14 * DAY) {
    reasons.push({ key: "pause", label: `Pause ends ${short.format(c.pauseResumesAt)}`, points: 20 });
  }
  if (c.lastAttempt && t - c.lastAttempt.at.getTime() <= 60 * DAY && t >= c.lastAttempt.at.getTime()) {
    const ago = days(t - c.lastAttempt.at.getTime());
    reasons.push({ key: "attempt", label: ago < 1 ? "Tried to cancel today" : `Tried to cancel ${plural(ago, "day")} ago`, points: 15 });
  }
  if (c.downgradedAt && t - c.downgradedAt.getTime() <= 90 * DAY) reasons.push({ key: "downgrade", label: "Moved to a cheaper plan", points: 15 });
  if (c.customerSince && t - c.customerSince.getTime() < 60 * DAY) {
    reasons.push({ key: "tenure", label: `Customer for ${plural(Math.max(0, days(t - c.customerSince.getTime())), "day")}`, points: 10 });
  }
  reasons.sort((a, b) => b.points - a.points);
  const score = Math.min(100, reasons.reduce((s, r) => s + r.points, 0));
  return { score, level: riskLevel(score), reasons };
}
