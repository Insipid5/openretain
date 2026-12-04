import { describe, expect, it } from "vitest";
import { betaSample, chooseAdaptive, probabilityBest, seeded, thompsonPick, type Arm } from "@/lib/retention/bandit";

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
});
