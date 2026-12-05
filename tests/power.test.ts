import { describe, expect, it } from "vitest";
import { MIN_PER_GROUP, neededPerGroup, sampleCheck, tooFewText } from "@/lib/retention/power";
import { liftOf } from "@/lib/retention/holdout";
import { abVerdict } from "@/lib/retention/metrics";

/* "Too few cases to call" (ChatGPT round 3): a sample-size check at 80% power next to the 95% intervals. */

describe("neededPerGroup", () => {
  it("matches the textbook two-proportion sample size (80% power, 5% two-sided)", () => {
    // Fleiss without continuity correction: 50% vs 40% needs 388 per group, 20% vs 10% needs 199.
    expect(neededPerGroup(0.5, 0.4)).toBe(388);
    expect(neededPerGroup(0.2, 0.1)).toBe(199);
    // Symmetric, and a bigger difference needs fewer cases.
    expect(neededPerGroup(0.4, 0.5)).toBe(neededPerGroup(0.5, 0.4));
    expect(neededPerGroup(0.6, 0.3)!).toBeLessThan(neededPerGroup(0.5, 0.4)!);
  });

  it("never asks for fewer than the floor, and gives up under one point", () => {
    expect(neededPerGroup(0.95, 0.05)).toBe(MIN_PER_GROUP);
    expect(neededPerGroup(0.3, 0.3)).toBeNull();
    expect(neededPerGroup(0.305, 0.3)).toBeNull();
  });
});

describe("sampleCheck and the warning", () => {
  it("is enough only when both groups reach the needed count", () => {
    expect(sampleCheck({ n: 400, k: 200 }, { n: 400, k: 160 })).toEqual({ needed: 388, smallest: 400, enough: true });
    const c = sampleCheck({ n: 400, k: 200 }, { n: 40, k: 16 });
    expect(c.enough).toBe(false);
    expect(c.smallest).toBe(40);
    expect(tooFewText(c)).toMatch(/Too few cases to call: .*about \d+ per group are needed \(80% power, 5% level\); the smaller group has 40\./);
    expect(tooFewText(sampleCheck({ n: 500, k: 150 }, { n: 500, k: 150 }), "decisions")).toMatch(/Too few decisions to call: the groups differ by under one point/);
    expect(tooFewText(sampleCheck({ n: 400, k: 200 }, { n: 400, k: 160 }))).toBeNull();
    expect(sampleCheck({ n: 0, k: 0 }, { n: 10, k: 5 }).enough).toBe(false);
  });

  it("a holdout lift whose interval excludes zero can still be too small to call", () => {
    // 16 of 20 vs 8 of 20: the 95% interval excludes zero, yet a test of rates like these needs more cases per group.
    const l = liftOf({ n: 20, k: 16 }, { n: 20, k: 8 })!;
    expect(l.significant).toBe(true);
    expect(l.sample.enough).toBe(false);
    expect(l.sample.needed).toBeGreaterThan(20);
    const big = liftOf({ n: 600, k: 300 }, { n: 600, k: 240 })!;
    expect(big.sample.enough).toBe(true);
  });

  it("an A/B test names no winner below the needed decisions, even past |z| 1.96", () => {
    const flow = (flowId: number, saved: number, canceled: number) => ({ flowId, sessions: saved + canceled, saved, canceled, saveRate: saved / (saved + canceled) });
    const small = abVerdict(flow(1, 16, 9), flow(2, 8, 17))!;
    expect(Math.abs(small.z)).toBeGreaterThan(1.96);
    expect(small.sample.enough).toBe(false);
    expect(small.winner).toBeNull();
    const large = abVerdict(flow(1, 300, 300), flow(2, 240, 360))!;
    expect(large.sample.enough).toBe(true);
    expect(large.winner).toBe(1);
  });
});
