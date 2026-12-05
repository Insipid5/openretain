import { describe, expect, it } from "vitest";
import { cardEmailDue, cardExpiresAt, lifecycleDue, pauseEmailDue, winbackDue } from "@/lib/retention/lifecycle";
import { DEFAULT_LIFECYCLE, lifecycleOf, winbackBody } from "@/lib/retention/texts";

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

describe("lifecycle emails start off (v2 review round 2, P1 3)", () => {
  it("all three are off by default", () => {
    const lc = lifecycleOf(null);
    expect([lc.cardExpiry.enabled, lc.pauseEnding.enabled, lc.winback.enabled]).toEqual([false, false, false]);
  });

  it("a card-expiry or pause email saved as on by 0.1.0 (where it defaulted to on) stays off until an admin turns it on", () => {
    const upgraded = lifecycleOf({ cardExpiry: { ...DEFAULT_LIFECYCLE.cardExpiry, enabled: true }, pauseEnding: { ...DEFAULT_LIFECYCLE.pauseEnding, enabled: true } });
    expect(upgraded.cardExpiry.enabled).toBe(false);
    expect(upgraded.pauseEnding.enabled).toBe(false);
    const chosen = lifecycleOf({ cardExpiry: { ...DEFAULT_LIFECYCLE.cardExpiry, enabled: true, turnedOnAt: "2026-12-01T00:00:00.000Z" } });
    expect(chosen.cardExpiry.enabled).toBe(true);
    expect(lifecycleOf({ cardExpiry: { ...DEFAULT_LIFECYCLE.cardExpiry, enabled: false, turnedOnAt: "2026-12-01T00:00:00.000Z" } }).cardExpiry.enabled).toBe(false);
  });

  it("counts what is due whether the email is on or not, and never an address that unsubscribed", () => {
    const base = { status: "active", email: "A@x.test", cardExpMonth: 12, cardExpYear: 2026, cardNoticeFor: null, pauseResumesAt: new Date(now.getTime() + 2 * DAY), pauseNoticeFor: null, canceledAt: null, winbackSentAt: null, marketingOptOutAt: null };
    const days = { cardExpiry: 14, pauseEnding: 3, winback: 30 };
    expect(lifecycleDue(base, days, now)).toEqual({ card: "2026-12", pause: true, winback: false, unsubscribed: false });
    const gone = { ...base, status: "canceled", canceledAt: new Date(now.getTime() - 31 * DAY) };
    expect(lifecycleDue(gone, days, now)).toMatchObject({ card: null, pause: false, winback: true, unsubscribed: false });
    // Unsubscribed from another customer row with the same address, in any letter case.
    expect(lifecycleDue(gone, days, now, new Set(["a@x.test"]))).toMatchObject({ winback: true, unsubscribed: true });
    expect(lifecycleDue({ ...base, email: null }, days, now)).toMatchObject({ card: null, pause: false, winback: false });
  });

  it("the win-back email carries the sender's postal address and the unsubscribe link", () => {
    expect(DEFAULT_LIFECYCLE.winback.body).toContain("{address}");
    const old = winbackBody("Hi {name}\n{link}");
    expect(old).toContain("{brand}, {address}");
    expect(old.endsWith("Unsubscribe from these emails: {unsubscribe}")).toBe(true);
    expect(winbackBody(DEFAULT_LIFECYCLE.winback.body)).toBe(DEFAULT_LIFECYCLE.winback.body);
  });
});
