import { describe, expect, it } from "vitest";
import { cardEmailDue, cardExpiresAt, pauseEmailDue, winbackDue } from "@/lib/retention/lifecycle";
import { DEFAULT_LIFECYCLE, lifecycleOf } from "@/lib/retention/texts";

const DAY = 86_400_000;
const now = new Date("2026-12-20T09:00:00Z");

describe("lifecycle email timing", () => {
  it("a card works through the last day of its expiry month", () => {
    expect(cardExpiresAt(12, 2026).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("emails about an expiring card N days before, once per expiry", () => {
    const c = { cardExpMonth: 12, cardExpYear: 2026, cardNoticeFor: null };
    expect(cardEmailDue(c, 14, now)).toBe("2026-12");
    expect(cardEmailDue(c, 7, now)).toBeNull(); // 12 days left: not yet with a 7-day setting
    expect(cardEmailDue({ ...c, cardNoticeFor: "2026-12" }, 14, now)).toBeNull();
    expect(cardEmailDue({ ...c, cardExpMonth: 11 }, 14, now)).toBeNull(); // already expired: dunning's job
    expect(cardEmailDue({ ...c, cardExpYear: 2028 }, 14, now)).toBeNull();
    expect(cardEmailDue({ cardExpMonth: null, cardExpYear: null, cardNoticeFor: null }, 14, now)).toBeNull();
    // A new card with a later expiry gets its own email when its time comes.
    expect(cardEmailDue({ cardExpMonth: 1, cardExpYear: 2027, cardNoticeFor: "2026-12" }, 14, new Date("2027-01-20T00:00:00Z"))).toBe("2027-01");
  });

  it("reminds N days before a pause ends, once per pause", () => {
    const resumes = new Date(now.getTime() + 2 * DAY);
    expect(pauseEmailDue({ pauseResumesAt: resumes, pauseNoticeFor: null }, 3, now)).toBe(true);
    expect(pauseEmailDue({ pauseResumesAt: resumes, pauseNoticeFor: resumes }, 3, now)).toBe(false);
    expect(pauseEmailDue({ pauseResumesAt: new Date(now.getTime() + 5 * DAY), pauseNoticeFor: null }, 3, now)).toBe(false);
    expect(pauseEmailDue({ pauseResumesAt: new Date(now.getTime() - DAY), pauseNoticeFor: null }, 3, now)).toBe(false);
    expect(pauseEmailDue({ pauseResumesAt: null, pauseNoticeFor: null }, 3, now)).toBe(false);
  });

  it("wins back N days after the cancellation, never for old ones, once per cancellation", () => {
    const at = new Date(now.getTime() - 31 * DAY);
    expect(winbackDue({ canceledAt: at, winbackSentAt: null }, 30, now)).toBe(true);
    expect(winbackDue({ canceledAt: at, winbackSentAt: now }, 30, now)).toBe(false);
    expect(winbackDue({ canceledAt: new Date(now.getTime() - 10 * DAY), winbackSentAt: null }, 30, now)).toBe(false);
    expect(winbackDue({ canceledAt: new Date(now.getTime() - 200 * DAY), winbackSentAt: null }, 30, now)).toBe(false);
    // Came back, left again: a new cancellation gets a new email.
    expect(winbackDue({ canceledAt: at, winbackSentAt: new Date(at.getTime() - 90 * DAY) }, 30, now)).toBe(true);
  });

  it("fills missing settings from the defaults", () => {
    const lc = lifecycleOf({ winback: { ...DEFAULT_LIFECYCLE.winback, enabled: true, days: 45 } });
    expect(lc.winback).toMatchObject({ enabled: true, days: 45 });
    expect(lc.cardExpiry).toEqual(DEFAULT_LIFECYCLE.cardExpiry);
    expect(lifecycleOf(null).pauseEnding.days).toBe(3);
  });
});
