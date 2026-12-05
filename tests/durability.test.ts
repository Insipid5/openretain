import { describe, expect, it } from "vitest";
import { DURABILITY_PRIOR, durability, MIN_DURABLE_SAVES, observedStay, offerEndsAt, stayFactor, type SaveRow } from "@/lib/retention/durability";

const DAY = 86_400_000;
const now = new Date("2026-12-05T00:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * DAY);
const save = (savedDaysAgo: number, canceledDaysAfter: number | null, offerMonths: number | null = 3): SaveRow => {
  const savedAt = ago(savedDaysAgo);
  return {
    savedAt,
    offerKind: offerMonths ? "discount" : "switch_plan",
    offerEndsAt: offerMonths ? offerEndsAt({ kind: "discount", durationMonths: offerMonths }, savedAt) : null,
    canceledAt: canceledDaysAfter === null ? null : new Date(savedAt.getTime() + canceledDaysAfter * DAY),
    canceled: canceledDaysAfter !== null,
  };
};

describe("save durability (gap C)", () => {
  it("counts each save only at the horizons it is old enough for, and says when the others left", () => {
    const d = durability([save(200, null), save(200, 20), save(200, 120), save(100, null), save(40, null), save(10, null)], now);
    expect(d[30]).toEqual({ eligible: 5, active: 4, canceledDuringOffer: 1, canceledAfterOffer: 0, rate: 0.8 });
    expect(d[90]).toEqual({ eligible: 4, active: 3, canceledDuringOffer: 1, canceledAfterOffer: 0, rate: 0.75 });
    // Cancelled 120 days after a 3-month discount: after the offer ended.
    expect(d[180]).toEqual({ eligible: 3, active: 1, canceledDuringOffer: 1, canceledAfterOffer: 1, rate: 1 / 3 });
  });
  it("treats an offer without an end as over at once, and a cancellation without a date as at once", () => {
    const d = durability([save(100, 5, null), { ...save(100, null), canceled: true }], now);
    expect(d[90].canceledAfterOffer).toBe(1);
    expect(d[90].canceledDuringOffer).toBe(1);
  });
  it("ends offers where acceptOffer ends them in Stripe", () => {
    const at = new Date("2026-01-31T00:00:00Z");
    expect(offerEndsAt({ kind: "pause", pauseMonths: 2 }, at)!.toISOString().slice(0, 10)).toBe("2026-03-31");
    expect(offerEndsAt({ kind: "extend_trial", trialDays: 14 }, at)!.toISOString().slice(0, 10)).toBe("2026-02-14");
    expect(offerEndsAt({ kind: "discount", durationMonths: 99 }, at)!.toISOString().slice(0, 10)).toBe("2029-01-31");
    expect(offerEndsAt({ kind: "contact" }, at)).toBeNull();
  });
  it("keeps the 12-month assumption until enough saves are 90 days old, then blends in what was observed", () => {
    const few = durability(Array.from({ length: MIN_DURABLE_SAVES - 1 }, () => save(100, 40)), now);
    expect(observedStay(few)).toBeNull();
    expect(stayFactor(few).factor).toBe(1);
    // Everyone still there: the observed stay is the whole year.
    const loyal = durability(Array.from({ length: 40 }, () => save(200, null)), now);
    expect(observedStay(loyal)).toBeCloseTo(1, 6);
    expect(stayFactor(loyal).factor).toBeCloseTo(1, 6);
    // Half of the saves leave right after a one-month discount: the reward shrinks, but the prior holds it up.
    const flaky = durability(Array.from({ length: 40 }, (_, i) => save(200, i % 2 ? 35 : null, 1)), now);
    const stay = observedStay(flaky)!;
    expect(stay).toBeGreaterThan(0.4);
    expect(stay).toBeLessThan(0.65);
    const f = stayFactor(flaky);
    expect(f.factor).toBeCloseTo((40 * stay + DURABILITY_PRIOR) / (40 + DURABILITY_PRIOR), 9);
    expect(f.saves).toBe(40);
  });

  it("uses the workspace's value horizon: a shorter one counts the early months more, a longer one the later ones", () => {
    // Half leave after 35 days, the rest stay: survival 1 at 30 days, 0.5 from 90 days on.
    const flaky = durability(Array.from({ length: 40 }, (_, i) => save(200, i % 2 ? 35 : null, 1)), now);
    const s12 = observedStay(flaky)!;
    expect(observedStay(flaky, 12)).toBe(s12);
    const s3 = observedStay(flaky, 3)!;
    const s24 = observedStay(flaky, 24)!;
    // Month 0 weighs more in a short horizon, so the share stayed is higher there.
    expect(s3).toBeGreaterThan(s12);
    expect(s24).toBeLessThan(s12);
    // Area: month 0-1 at 1, months 1-3 from 1 to 0.5, then 0.5 to month 24; as a share of 24.
    expect(s24).toBeCloseTo((1 + 1.5 + 0.5 * 21) / 24, 6);
    expect(stayFactor(flaky, 24)).toMatchObject({ horizon: 24, observed: s24 });
    // Before enough saves are 90 days old nothing is observed, whatever the horizon.
    expect(stayFactor(durability([save(100, null)], now), 6)).toEqual({ factor: 1, observed: null, saves: 1, horizon: 6 });
  });
});

describe("value horizon", () => {
  it("is 12 months unless the workspace sets 3 to 36, and weighs an offer's cost over it", async () => {
    const { horizonOf, keptShare } = await import("@/lib/retention/bandit");
    expect(horizonOf(null)).toBe(12);
    expect(horizonOf({})).toBe(12);
    expect(horizonOf({ valueHorizonMonths: 6 })).toBe(6);
    expect(horizonOf({ valueHorizonMonths: 1 })).toBe(3);
    expect(horizonOf({ valueHorizonMonths: 99 })).toBe(36);
    expect(horizonOf({ valueHorizonMonths: Number.NaN })).toBe(12);
    const d = { kind: "discount", percentOff: 30, durationMonths: 3 };
    expect(keptShare(d)).toBeCloseTo(0.925, 9);
    expect(keptShare(d, null, null, 6)).toBeCloseTo(0.85, 9);
    expect(keptShare(d, null, null, 24)).toBeCloseTo(0.9625, 9);
    expect(keptShare({ kind: "pause", pauseMonths: 2 }, null, null, 6)).toBeCloseTo(4 / 6, 9);
    expect(keptShare({ kind: "extend_trial", trialDays: 73 }, null, null, 12)).toBeCloseTo(0.8, 9);
  });
});
