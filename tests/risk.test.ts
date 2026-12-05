import { describe, expect, it } from "vitest";
import { AT_RISK, riskScore, type RiskInput } from "@/lib/retention/risk";

const DAY = 86_400_000;
const now = new Date("2026-12-04T12:00:00Z");
const base: RiskInput = {
  status: "active",
  customerSince: new Date("2024-01-01T00:00:00Z"),
  openFailedPayments: 0,
  cardExpMonth: 5,
  cardExpYear: 2029,
  pauseResumesAt: null,
  discountEndsAt: null,
  lastAttempt: null,
  downgradedAt: null,
};

describe("at-risk score", () => {
  it("is zero for a healthy long-time customer and for cancelled ones", () => {
    expect(riskScore(base, now)).toEqual({ score: 0, level: "none", reasons: [] });
    expect(riskScore({ ...base, status: "canceled", openFailedPayments: 2 }, now).score).toBe(0);
  });

  it("adds up the signals with their reasons, biggest first", () => {
    const r = riskScore({ ...base, openFailedPayments: 1, cardExpMonth: 12, cardExpYear: 2026 }, now);
    expect(r.score).toBe(55);
    expect(r.level).toBe("medium");
    expect(riskScore({ ...base, openFailedPayments: 1, cardExpMonth: 10, cardExpYear: 2026 }, now)).toMatchObject({ score: 70, level: "high" });
    expect(r.reasons.map((x) => x.key)).toEqual(["payment", "card"]);
    expect(r.reasons[1]!.label).toBe("Card expires Dec 31");
  });

  it("flags an expired card, a pause or a discount that ends soon, a recent cancel attempt, a downgrade and low tenure", () => {
    expect(riskScore({ ...base, cardExpMonth: 10, cardExpYear: 2026 }, now).reasons[0]).toMatchObject({ key: "card", points: 30 });
    expect(riskScore({ ...base, pauseResumesAt: new Date(now.getTime() + 5 * DAY) }, now).reasons[0]).toMatchObject({ key: "pause", points: 15 });
    expect(riskScore({ ...base, pauseResumesAt: new Date(now.getTime() + 40 * DAY) }, now).score).toBe(0);
    const kept = riskScore({ ...base, discountEndsAt: new Date(now.getTime() + 10 * DAY), lastAttempt: { at: new Date(now.getTime() - 80 * DAY), outcome: "saved", offerKind: "discount" } }, now);
    expect(kept.reasons).toEqual([{ key: "discount", label: "Kept by a discount that ends Dec 14", points: 20 }]);
    expect(riskScore({ ...base, discountEndsAt: new Date(now.getTime() + 10 * DAY) }, now).score).toBe(10);
    expect(riskScore({ ...base, lastAttempt: { at: new Date(now.getTime() - 12 * DAY), outcome: "abandoned", offerKind: null } }, now).reasons[0]!.label).toBe("Tried to cancel 12 days ago");
    expect(riskScore({ ...base, lastAttempt: { at: new Date(now.getTime() - 90 * DAY), outcome: "saved", offerKind: "pause" } }, now).score).toBe(0);
    expect(riskScore({ ...base, downgradedAt: new Date(now.getTime() - 20 * DAY) }, now).score).toBe(15);
    expect(riskScore({ ...base, customerSince: new Date(now.getTime() - 9 * DAY) }, now).reasons[0]!.label).toBe("Customer for 9 days");
  });

  it("caps at 100", () => {
    const r = riskScore(
      {
        ...base,
        customerSince: new Date(now.getTime() - 20 * DAY),
        openFailedPayments: 3,
        cardExpMonth: 11,
        cardExpYear: 2026,
        pauseResumesAt: new Date(now.getTime() + 2 * DAY),
        discountEndsAt: new Date(now.getTime() + 2 * DAY),
        lastAttempt: { at: new Date(now.getTime() - 2 * DAY), outcome: "saved", offerKind: "discount" },
        downgradedAt: new Date(now.getTime() - 2 * DAY),
      },
      now,
    );
    expect(r.score).toBe(100);
    // The attempt that won the discount is the discount signal: not counted twice.
    expect(r.reasons.map((x) => x.key)).toEqual(["payment", "card", "discount", "pause", "downgrade", "tenure"]);
  });

  it("needs a strong signal or two weak ones to call a customer at risk", () => {
    const weak = [
      { customerSince: new Date(now.getTime() - 9 * DAY) },
      { discountEndsAt: new Date(now.getTime() + 10 * DAY) },
      { cardExpMonth: 12, cardExpYear: 2026 },
      { pauseResumesAt: new Date(now.getTime() + 5 * DAY) },
      { lastAttempt: { at: new Date(now.getTime() - 12 * DAY), outcome: "abandoned", offerKind: null } },
      { downgradedAt: new Date(now.getTime() - 20 * DAY) },
      { discountEndsAt: new Date(now.getTime() + 10 * DAY), lastAttempt: { at: new Date(now.getTime() - 20 * DAY), outcome: "saved", offerKind: "discount" } },
    ] satisfies Partial<RiskInput>[];
    for (const w of weak) {
      const r = riskScore({ ...base, ...w }, now);
      expect(r.score).toBeLessThan(AT_RISK);
      expect(r.level).toBe("low");
    }
    expect(riskScore({ ...base, openFailedPayments: 1 }, now).level).toBe("medium");
    expect(riskScore({ ...base, cardExpMonth: 10, cardExpYear: 2026 }, now).level).toBe("medium");
    expect(riskScore({ ...base, downgradedAt: new Date(now.getTime() - 20 * DAY), lastAttempt: { at: new Date(now.getTime() - 12 * DAY), outcome: "abandoned", offerKind: null } }, now)).toMatchObject({ score: 30, level: "medium" });
  });
});

describe("usage and health signals (optional, posted by your product)", () => {
  const at = new Date(now.getTime() - 2 * DAY);
  const usage = (u: Partial<NonNullable<RiskInput["usage"]>>) => ({ ...base, usage: { lastActiveAt: null, usageTrend: null, healthScore: null, at, ...u } });

  it("change nothing when none were posted", () => {
    expect(riskScore({ ...base, usage: null }, now)).toEqual(riskScore(base, now));
  });

  it("count inactivity, falling usage and a low health score, each with its reason", () => {
    expect(riskScore(usage({ lastActiveAt: new Date(now.getTime() - 40 * DAY) }), now).reasons).toEqual([{ key: "usage", label: "No product use for 40 days", points: 20 }]);
    expect(riskScore(usage({ lastActiveAt: new Date(now.getTime() - 20 * DAY) }), now).score).toBe(10);
    expect(riskScore(usage({ lastActiveAt: new Date(now.getTime() - 3 * DAY) }), now).score).toBe(0);
    expect(riskScore(usage({ usageTrend: -0.6 }), now).reasons[0]).toEqual({ key: "usage", label: "Usage down 60%", points: 20 });
    expect(riskScore(usage({ usageTrend: -0.3 }), now).score).toBe(10);
    expect(riskScore(usage({ usageTrend: 0.5 }), now).score).toBe(0);
    expect(riskScore(usage({ healthScore: 22 }), now).reasons[0]!.label).toBe("Health score 22/100");
    expect(riskScore(usage({ healthScore: 45 }), now).score).toBe(10);
    expect(riskScore(usage({ healthScore: 80 }), now).score).toBe(0);
  });

  it("add at most 30 together, so usage alone makes a customer at risk but never high risk", () => {
    const r = riskScore(usage({ lastActiveAt: new Date(now.getTime() - 60 * DAY), usageTrend: -0.9, healthScore: 5 }), now);
    expect(r.score).toBe(30);
    expect(r.score).toBeGreaterThanOrEqual(AT_RISK);
    expect(r.level).toBe("medium");
    expect(r.reasons.map((x) => x.points)).toEqual([20, 10]);
  });

  it("are ignored once 45 days old, so a stale feed cannot keep a customer flagged", () => {
    const stale = { ...base, usage: { lastActiveAt: new Date(now.getTime() - 90 * DAY), usageTrend: -0.9, healthScore: 5, at: new Date(now.getTime() - 46 * DAY) } };
    expect(riskScore(stale, now).score).toBe(0);
  });

  it("add to the other signals", () => {
    expect(riskScore({ ...usage({ healthScore: 10 }), openFailedPayments: 1 }, now)).toMatchObject({ score: 60, level: "high" });
  });
});

