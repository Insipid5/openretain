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

export interface LifecycleCustomer {
  status: string;
  email: string | null;
  cardExpMonth: number | null;
  cardExpYear: number | null;
  cardNoticeFor: string | null;
  pauseResumesAt: Date | null;
  pauseNoticeFor: Date | null;
  canceledAt: Date | null;
  winbackSentAt: Date | null;
  marketingOptOutAt: Date | null;
}

/**
 * Which lifecycle emails a customer is due for now, whether or not the email is turned on: the cron job sends the ones
 * that are on, and the Emails page counts all three (how many customers each would email on the next run).
 * `optedOut` holds the lower-cased addresses that used an unsubscribe link (any customer row with that address); a
 * win-back that is due for one of them is reported with `unsubscribed: true` and is never sent.
 */
export function lifecycleDue(
  c: LifecycleCustomer,
  days: { cardExpiry: number; pauseEnding: number; winback: number },
  now: Date,
  optedOut: Set<string> = new Set(),
): { card: string | null; pause: boolean; winback: boolean; unsubscribed: boolean } {
  if (!c.email) return { card: null, pause: false, winback: false, unsubscribed: false };
  const live = c.status !== "canceled";
  return {
    card: live ? cardEmailDue(c, days.cardExpiry, now) : null,
    pause: live && pauseEmailDue(c, days.pauseEnding, now),
    winback: !live && winbackDue(c, days.winback, now),
    unsubscribed: Boolean(c.marketingOptOutAt) || optedOut.has(c.email.toLowerCase()),
  };
}

/** "December 31, 2026" for the {date} placeholder. */
export function longDate(d: Date): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(d);
}
