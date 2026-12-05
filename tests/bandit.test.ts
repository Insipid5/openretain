import { describe, expect, it } from "vitest";
import { betaSample, chooseAdaptive, keptShare, probabilityBest, seeded, sessionValue, thompsonPick, type Arm } from "@/lib/retention/bandit";

describe("Thompson sampling for adaptive offers", () => {
  it("draws Beta samples with the right mean", () => {
    const rnd = seeded(7);
    const n = 4000;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += betaSample(1 + 30, 1 + 70, rnd);
    expect(sum / n).toBeCloseTo(31 / 102, 2);
  });

  it("converges to the better arm", () => {
    // Simulate 1,500 cancel flows: offer A is taken 40% of the time, offer B 20%.
    const truth: Record<string, number> = { a: 0.4, b: 0.2 };
    const arms: Arm[] = [
      { id: "a", accepted: 0, declined: 0 },
      { id: "b", accepted: 0, declined: 0 },
    ];
    const rnd = seeded(42);
    const outcome = seeded(99);
    let lateA = 0;
    for (let t = 0; t < 1500; t++) {
      const id = thompsonPick(arms, rnd)!;
      const arm = arms.find((x) => x.id === id)!;
      if (outcome() < truth[id]!) arm.accepted++;
      else arm.declined++;
      if (t >= 1000 && id === "a") lateA++;
    }
    expect(lateA / 500).toBeGreaterThan(0.85);
    expect(probabilityBest(arms, seeded(1)).get("a")!).toBeGreaterThan(0.95);
  });

  it("keeps exploring while the data is thin", () => {
    const arms: Arm[] = [
      { id: "a", accepted: 1, declined: 1 },
      { id: "b", accepted: 0, declined: 1 },
    ];
    const rnd = seeded(3);
    const picks = Array.from({ length: 400 }, () => thompsonPick(arms, rnd));
    expect(picks.filter((p) => p === "b").length).toBeGreaterThan(40);
  });

  it("is deterministic for a seed, and probabilities add up to one", () => {
    const arms: Arm[] = [
      { id: "a", accepted: 12, declined: 30 },
      { id: "b", accepted: 9, declined: 31 },
      { id: "c", accepted: 3, declined: 20 },
    ];
    expect(thompsonPick(arms, seeded(5))).toBe(thompsonPick(arms, seeded(5)));
    const p = probabilityBest(arms, seeded(2));
    expect([...p.values()].reduce((s, x) => s + x, 0)).toBeCloseTo(1, 6);
    expect(p.get("a")!).toBeGreaterThan(p.get("c")!);
  });

  it("respects the once-a-year rule: a blocked offer is never shown, even when it is the best", () => {
    const candidates = [
      { id: "d30", kind: "discount" },
      { id: "pause", kind: "pause" },
    ];
    const stats = new Map([
      ["d30", { accepted: 90, declined: 10 }],
      ["pause", { accepted: 5, declined: 95 }],
    ]);
    const rnd = seeded(11);
    for (let i = 0; i < 200; i++) expect(chooseAdaptive(candidates, stats, (c) => c.kind === "discount", rnd)).toBe("pause");
    expect(chooseAdaptive(candidates, stats, () => true, rnd)).toBeNull();
    // Unblocked, the strong discount wins almost always.
    const picks = Array.from({ length: 200 }, () => chooseAdaptive(candidates, stats, () => false, rnd));
    expect(picks.filter((p) => p === "d30").length).toBeGreaterThan(190);
  });

  it("values an accepted offer by the share of a year's MRR it keeps (v2 review P1 10)", () => {
    expect(keptShare({ kind: "discount", percentOff: 30, durationMonths: 3 })).toBeCloseTo(0.925, 6);
    expect(keptShare({ kind: "discount", percentOff: 50, durationMonths: 24 })).toBeCloseTo(0.5, 6); // capped at the 12-month horizon
    expect(keptShare({ kind: "pause", pauseMonths: 2 })).toBeCloseTo(10 / 12, 6);
    expect(keptShare({ kind: "extend_trial", trialDays: 73 })).toBeCloseTo(0.8, 6);
    expect(keptShare({ kind: "switch_plan" }, 10000, 2900)).toBeCloseTo(0.29, 6);
    expect(keptShare({ kind: "contact" })).toBe(0);
    // A cancel is 0; a stored share wins over the offer as it is defined now.
    expect(sessionValue({ outcome: "canceled" }, { kind: "discount", percentOff: 10, durationMonths: 1 })).toBe(0);
    expect(sessionValue({ outcome: "saved", keptShare: 0.7 }, { kind: "discount", percentOff: 10, durationMonths: 1 })).toBe(0.7);
    expect(sessionValue({ outcome: "saved", keptShare: null }, { kind: "discount", percentOff: 60, durationMonths: 12 })).toBeCloseTo(0.4, 6);
  });

  it("does not settle on the bigger giveaway: a deep discount has to be taken enough more to pay for it", () => {
    // 60% off for a year is taken 50% of the time (keeps 0.5 x 0.4 = 0.20 of a year's MRR per showing);
    // 20% off for 3 months 30% of the time (0.3 x 0.95 = 0.285). Acceptance alone would pick the deep one.
    const offers = { deep: { kind: "discount", percentOff: 60, durationMonths: 12 }, light: { kind: "discount", percentOff: 20, durationMonths: 3 } };
    const truth: Record<string, number> = { deep: 0.5, light: 0.3 };
    const arms: Arm[] = [
      { id: "deep", accepted: 0, declined: 0, value: 0 },
      { id: "light", accepted: 0, declined: 0, value: 0 },
    ];
    const rnd = seeded(8);
    const outcome = seeded(77);
    let lateLight = 0;
    for (let t = 0; t < 3000; t++) {
      const id = thompsonPick(arms, rnd) as keyof typeof offers;
      const arm = arms.find((x) => x.id === id)!;
      if (outcome() < truth[id]!) {
        arm.accepted++;
        arm.value! += keptShare(offers[id]);
      } else arm.declined++;
      if (t >= 2000 && id === "light") lateLight++;
    }
    expect(lateLight / 1000).toBeGreaterThan(0.8);
    expect(probabilityBest(arms, seeded(1)).get("light")!).toBeGreaterThan(0.9);
    // The acceptance numbers are still the honest ones: the deep discount is taken more often.
    const rate = (a: Arm) => a.accepted / (a.accepted + a.declined);
    expect(rate(arms.find((a) => a.id === "deep")!)).toBeGreaterThan(rate(arms.find((a) => a.id === "light")!));
  });

  it("never favours a call link that keeps no MRR over an offer that keeps some", () => {
    const stats = new Map([
      ["call", { accepted: 80, declined: 20, value: 0 }],
      ["pause", { accepted: 30, declined: 70, value: 25 }],
    ]);
    const rnd = seeded(4);
    const picks = Array.from({ length: 200 }, () => chooseAdaptive([{ id: "call", kind: "contact" }, { id: "pause", kind: "pause" }], stats, () => false, rnd));
    expect(picks.filter((p) => p === "pause").length).toBeGreaterThan(190);
  });
});
