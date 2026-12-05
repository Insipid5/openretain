import { describe, expect, it } from "vitest";
import type { PaymentRow } from "@/lib/retention/metrics";
import { explainChange, type WhySession } from "@/lib/retention/why";

const now = new Date("2026-12-04T12:00:00Z");
const fx = { reporting: "USD", table: { base: "USD", rates: { EUR: 1.1 } } };
const labels = {
  reason: (id: string) => ({ price: "It is too expensive", missing: "Missing a feature" })[id] ?? id,
  offer: (_f: number | null, id: string) => (id === "d30" ? "“30% off”" : `“${id}”`),
  money: (c: number) => `$${Math.round(c / 100)}`,
};

let n = 0;
function row(p: Partial<WhySession>): WhySession {
  n++;
  return {
    startedAt: new Date(now.getTime() - 5 * 86_400_000 - n * 1000),
    outcome: "canceled",
    mrrCents: 10000,
    currency: "USD",
    reasonId: "price",
    offerId: "d30",
    offerKind: "discount",
    offerShown: true,
    flowId: 1,
    themes: [],
    plan: "Team",
    interval: "month",
    ...p,
  };
}
const many = (k: number, p: Partial<WhySession>) => Array.from({ length: k }, () => row(p));
const pay = (status: PaymentRow["status"], k: number, interval: string | null = "month", amountCents = 5000): PaymentRow[] =>
  Array.from({ length: k }, () => ({ failedAt: now, status, amountCents, currency: "USD", emailsSent: 1, interval }));

describe("why churn changed", () => {
  it("says there is nothing to compare without a previous period", () => {
    const r = explainChange({ sessions: many(5, {}), payments: [] }, { sessions: [], payments: [] }, fx, labels, now);
    expect(r.hasPrevious).toBe(false);
    expect(r.drivers).toEqual([]);
    expect(r.summary).toMatch(/nothing to compare/);
  });

  it("explains more attempts, a lower save rate and a growing answer, biggest effect first", () => {
    // Before: 20 attempts, 10 saved. Now: 40 attempts, 10 saved; the growth is all "price".
    const prev = [...many(10, { outcome: "saved", keptMrrCents: 7000 }), ...many(10, { reasonId: "missing" })];
    const cur = [...many(10, { outcome: "saved", keptMrrCents: 7000 }), ...many(10, { reasonId: "missing" }), ...many(20, {})];
    const r = explainChange({ sessions: cur, payments: [] }, { sessions: prev, payments: [] }, fx, labels, now);
    expect(r.hasPrevious).toBe(true);
    const kinds = r.drivers.map((d) => d.kind);
    expect(kinds).toContain("volume");
    expect(kinds).toContain("save-rate");
    expect(kinds).toContain("reason");
    for (let i = 1; i < r.drivers.length; i++) expect(Math.abs(r.drivers[i - 1]!.impactCents)).toBeGreaterThanOrEqual(Math.abs(r.drivers[i]!.impactCents));
    const volume = r.drivers.find((d) => d.kind === "volume")!;
    expect(volume.sentence).toMatch(/^Cancel attempts rose \+100% \(20 → 40\): 20 more customers clicked Cancel/);
    expect(volume.impactCents).toBeLessThan(0);
    const rate = r.drivers.find((d) => d.kind === "save-rate")!;
    expect(rate.sentence).toMatch(/save rate fell 25 points \(50% → 25%\)/);
    expect(r.drivers.find((d) => d.key === "reason:price")!.sentence).toBe("“It is too expensive” grew from 10 to 30 answers (+200%).");
    expect(r.summary).toMatch(/cancel-flow result got worse/);
    expect(r.summary).toMatch(/net −\$300 → −\$2300/);
  });

  it("finds offers whose acceptance moved, plans that drive the change and the recovery rate", () => {
    const prev = [...many(20, { outcome: "saved", plan: "Business" }), ...many(20, { plan: "Business" })];
    const cur = [...many(30, { outcome: "saved", plan: "Business" }), ...many(10, { plan: "Business" })];
    const r = explainChange({ sessions: cur, payments: [...pay("recovered", 8), ...pay("lost", 2)] }, { sessions: prev, payments: [...pay("recovered", 5), ...pay("lost", 5)] }, fx, labels, now);
    const offer = r.drivers.find((d) => d.kind === "offer")!;
    expect(offer.sentence).toBe("Acceptance of “30% off” rose from 50% to 75% (40 shown).");
    expect(offer.impactCents).toBeGreaterThan(0);
    const plan = r.drivers.find((d) => d.kind === "plan")!;
    expect(plan.sentence).toMatch(/^Business \(monthly\) customers lost \$1000 less MRR than before \(20 → 10 cancellations/);
    const rec = r.drivers.find((d) => d.kind === "recovery")!;
    expect(rec.sentence).toMatch(/rose 30 points \(50% → 80%\) on 10 closed payments: about \$150 of MRR a month more kept/);
    expect(r.summary).toMatch(/cancel-flow result got better/);
  });

  it("puts recovery in MRR a month: an annual invoice counts a twelfth, and it never leads the summary (v2 review P1 9)", () => {
    const prev = many(10, {});
    const cur = many(11, {});
    // Annual invoices of $12,000: the recovery change is $3,600 of invoices, but $300 of MRR a month.
    const r = explainChange(
      { sessions: cur, payments: [...pay("recovered", 8, "year", 1_200_000), ...pay("lost", 2, "year", 1_200_000)] },
      { sessions: prev, payments: [...pay("recovered", 5, "year", 1_200_000), ...pay("lost", 5, "year", 1_200_000)] },
      fx,
      labels,
      now,
    );
    const rec = r.drivers.find((d) => d.kind === "recovery")!;
    expect(Math.round(rec.impactCents)).toBe(0.3 * 10 * 100_000);
    expect(r.drivers[0]!.kind).toBe("recovery"); // ranked by the same unit as the others...
    expect(r.summary).not.toMatch(/recovery rate/); // ...but the summary is about the cancel-flow net only
    expect(r.summary).toMatch(/Biggest single change: cancel attempts rose/);
    // The receipt still adds up and holds no recovery line.
    expect(r.receipt.lines.reduce((n, l) => n + l.effectCents, 0)).toBe(r.receipt.nowCents - r.receipt.beforeCents);
    expect(r.receipt.lines.some((l) => /recover/i.test(l.label))).toBe(false);
  });

  it("says no better and no worse when the net did not move, even if saved and lost both moved", () => {
    const prev = [...many(5, { outcome: "saved", keptMrrCents: 10000 }), ...many(5, {})];
    const cur = [...many(10, { outcome: "saved", keptMrrCents: 10000 }), ...many(10, {})];
    const r = explainChange({ sessions: cur, payments: [] }, { sessions: prev, payments: [] }, fx, labels, now);
    expect(r.summary).toMatch(/no better and no worse/);
  });

  it("converts currencies into the reporting currency", () => {
    const prev = many(10, { currency: "EUR" });
    const cur = many(20, { currency: "EUR" });
    const r = explainChange({ sessions: cur, payments: [] }, { sessions: prev, payments: [] }, fx, labels, now);
    expect(r.current.lostMrrCents).toBe(20 * 11000);
    expect(Math.round(r.drivers.find((d) => d.kind === "volume")!.impactCents)).toBe(-10 * 11000);
  });

  it("prints a receipt whose lines add up exactly to the change in net MRR kept", () => {
    const prev = [...many(10, { outcome: "saved", keptMrrCents: 7000 }), ...many(12, {}), ...many(4, { reasonId: "missing" }), ...many(3, { outcome: "saved", offerKind: "pause" })];
    const cur = [...many(14, { outcome: "saved", keptMrrCents: 7000 }), ...many(9, {}), ...many(8, { reasonId: "missing", currency: "EUR" }), ...many(2, { reasonId: null })];
    const r = explainChange({ sessions: cur, payments: [] }, { sessions: prev, payments: [] }, fx, labels, now);
    const { receipt } = r;
    expect(receipt.beforeCents).toBe(r.previous.savedMrrCents - r.previous.lostMrrCents);
    expect(receipt.nowCents).toBe(r.current.savedMrrCents - r.current.lostMrrCents);
    expect(receipt.lines.reduce((n, l) => n + l.effectCents, 0)).toBe(receipt.nowCents - receipt.beforeCents);
    expect(receipt.keptCents + receipt.costCents).toBe(receipt.nowCents - receipt.beforeCents);
    expect(receipt.lines.map((l) => l.label)).toContain("Lost: “Missing a feature”");
    expect(receipt.lines.find((l) => l.key === "saved:pause")).toMatchObject({ beforeCents: 30000, nowCents: 0, effectCents: -30000 });
    expect(r.summary).toMatch(/Biggest single change: /);
  });
});
