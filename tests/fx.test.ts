import { describe, expect, it } from "vitest";
import { convert, crossRates, missingRates, parseEcbDaily, parseRatesInput, rateBetween } from "@/lib/fx";

const XML = `<Cube time='2026-12-02'><Cube currency='USD' rate='1.08'/><Cube currency='CHF' rate='0.94'/><Cube currency='GBP' rate='0.85'/><Cube currency='RSD' rate='117.2'/></Cube>`;

describe("multi-currency", () => {
  it("parses the ECB file and builds cross rates into the reporting currency", () => {
    const { date, perEur } = parseEcbDaily(XML);
    expect(date).toBe("2026-12-02");
    const r = crossRates(perEur, "USD", ["EUR", "RSD", "USD", "JPY"]);
    expect(r.EUR).toBeCloseTo(1.08, 6);
    expect(r.RSD).toBeCloseTo(1.08 / 117.2, 6);
    expect(r).not.toHaveProperty("JPY");
  });
  it("converts through the base both ways and never guesses a missing rate", () => {
    const t = { base: "USD", rates: { EUR: 1.08, RSD: 0.0092 } };
    expect(convert(100, "EUR", "USD", t)).toBe(108);
    expect(convert(108, "USD", "EUR", t)).toBe(100);
    expect(rateBetween(t, "RSD", "EUR")).toBeCloseTo(0.0092 / 1.08, 8);
    expect(convert(1, "CHF", "USD", t)).toBeNull();
    expect(missingRates(t, "USD", ["USD", "EUR", "CHF", "CHF"])).toEqual(["CHF"]);
  });
  it("reads typed-in rates and explains bad input", () => {
    expect(parseRatesInput("eur=1.08; RSD: 0.0092")).toEqual({ EUR: 1.08, RSD: 0.0092 });
    expect(() => parseRatesInput("EUR 1.08")).toThrow(/EUR=1.08/);
  });
});
