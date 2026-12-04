/*
 * When a lifecycle email is due. Pure (the cron runner in service.ts claims and sends), so every rule is unit-tested:
 * - card expiry: N days before the default card's expiry month ends, once per expiry;
 * - pause ending: N days before pause_collection.resumes_at, once per pause;
 * - win-back: N days after the subscription ended, once per cancellation, and never for old cancellations
 *   (turning the email on must not mail everyone who left in the past years).
 */

const DAY = 86_400_000;
/** A win-back email is sent within this many days after it became due, or not at all. */
export const WINBACK_WINDOW_DAYS = 14;

/** A card is valid through the last day of its expiry month: it stops working at the start of the next month (UTC). */
export function cardExpiresAt(month: number, year: number): Date {
  return new Date(Date.UTC(year, month, 1));
}

export const cardKey = (month: number, year: number) => `${year}-${String(month).padStart(2, "0")}`;

export function cardEmailDue(c: { cardExpMonth: number | null; cardExpYear: number | null; cardNoticeFor: string | null }, days: number, now: Date): string | null {
  if (!c.cardExpMonth || !c.cardExpYear) return null;
  const end = cardExpiresAt(c.cardExpMonth, c.cardExpYear);
  const key = cardKey(c.cardExpMonth, c.cardExpYear);
  if (c.cardNoticeFor === key) return null;
  if (now >= end || now.getTime() < end.getTime() - days * DAY) return null;
  return key;
}

export function pauseEmailDue(c: { pauseResumesAt: Date | null; pauseNoticeFor: Date | null }, days: number, now: Date): boolean {
  const r = c.pauseResumesAt;
  if (!r || r <= now) return false;
  if (c.pauseNoticeFor && c.pauseNoticeFor.getTime() === r.getTime()) return false;
  return r.getTime() - days * DAY <= now.getTime();
}

export function winbackDue(c: { canceledAt: Date | null; winbackSentAt: Date | null }, days: number, now: Date): boolean {
  const at = c.canceledAt;
  if (!at) return false;
  if (c.winbackSentAt && c.winbackSentAt >= at) return false;
  const due = at.getTime() + days * DAY;
  return now.getTime() >= due && now.getTime() < due + WINBACK_WINDOW_DAYS * DAY;
}

/** "December 31, 2026" for the {date} placeholder. */
export function longDate(d: Date): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(d);
}
