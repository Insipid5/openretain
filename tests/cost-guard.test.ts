import { describe, expect, it } from "vitest";
import { assertQueryCost, estimateConnectionCost } from "@/lib/cost-guard";
import { QUERIES, QUERY_COST_CAP } from "@/lib/queries";

describe("API query cost guard", () => {
  it("multiplies nested page sizes", () => {
    expect(estimateConnectionCost("{ a(first: 10) { b(first: 5) { id } } }")).toBe(1 + 10 + 50);
    expect(() => assertQueryCost("huge", "{ o(first: 50) { l(first: 100) { r(first: 20) { id } } } }")).toThrow(/cap/);
  });
  for (const [name, q] of Object.entries(QUERIES)) {
    it(`${name} stays under the vendor cap`, () => {
      expect(assertQueryCost(name, q, QUERY_COST_CAP)).toBeLessThanOrEqual(QUERY_COST_CAP);
    });
  }
});
