import { describe, expect, it } from "vitest";
import { DEMO_ITEMS, demoRows } from "@/lib/demo/seed";

describe("demo data", () => {
  it("is deterministic so screenshots are stable", () => {
    expect(demoRows(1)).toEqual(demoRows(1));
    expect(demoRows(1)).toHaveLength(DEMO_ITEMS);
  });
  it("looks real: no zero or empty values", () => {
    for (const r of demoRows(1)) {
      expect(r.name.length).toBeGreaterThan(2);
      expect(r.amount).toBeGreaterThan(0);
    }
  });
  it("uses two currencies, so conversion paths run in every demo", () => {
    expect(new Set(demoRows(1).map((r) => r.currency))).toEqual(new Set(["USD", "EUR"]));
  });
});
