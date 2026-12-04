/*
 * Multi-currency from day 1 (OpenMargin: a store in RSD and an ad account in EUR blocked the whole
 * setup until cross rates existed). Every workspace and every connected account keeps its own
 * currency; reports convert into one reporting currency with cross rates. Pure functions: rates
 * come from the owner (typed in) or from the ECB daily file (src/lib/fx-fetch.ts).
 *
 * A rate table: the value of 1 unit of each currency in `base`, e.g. { base: "USD", rates: { EUR: 1.08 } }.
 */

export interface FxTable {
  base: string;
  rates: Record<string, number>;
}

export const CURRENCY_RE = /^[A-Z]{3}$/;

/** Parses the ECB's eurofxref-daily.xml: units of each currency per 1 EUR, and the reference date. */
export function parseEcbDaily(xml: string): { date: string; perEur: Record<string, number> } {
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  if (!date) throw new Error("The ECB response has no reference date.");
  const perEur: Record<string, number> = { EUR: 1 };
  for (const m of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g)) {
    const rate = Number(m[2]);
    if (Number.isFinite(rate) && rate > 0) perEur[m[1]!] = rate;
  }
  if (Object.keys(perEur).length < 5) throw new Error("The ECB response has too few rates.");
  return { date, perEur };
}

/** Cross rates from the ECB table: the value of 1 unit of each currency in `reporting`. Currencies the ECB does not quote are left out. */
export function crossRates(perEur: Record<string, number>, reporting: string, currencies: readonly string[]): Record<string, number> {
  const rep = perEur[reporting];
  const out: Record<string, number> = {};
  if (!rep) return out;
  for (const c of currencies) {
    if (c === reporting) continue;
    const per = perEur[c];
    if (per) out[c] = Math.round((rep / per) * 1e6) / 1e6;
  }
  return out;
}

/** Rate to turn 1 unit of `from` into `to`, through the table's base. Null when a rate is missing (show it, never guess 1). */
export function rateBetween(table: FxTable, from: string, to: string): number | null {
  if (from === to) return 1;
  const inBase = (c: string) => (c === table.base ? 1 : table.rates[c]);
  const f = inBase(from);
  const t = inBase(to);
  if (!f || !t) return null;
  return f / t;
}

/** Converts an amount; null when a rate is missing. Rounded to cents. */
export function convert(amount: number, from: string, to: string, table: FxTable): number | null {
  const r = rateBetween(table, from, to);
  return r === null ? null : Math.round(amount * r * 100) / 100;
}

/** Currencies used somewhere that have no rate into the reporting currency: the UI lists these as "add a rate". */
export function missingRates(table: FxTable, reporting: string, used: readonly string[]): string[] {
  return [...new Set(used)].filter((c) => c !== reporting && rateBetween(table, c, reporting) === null).sort();
}

/** Parses "EUR=1.08, RSD=0.0092" typed into a settings field. */
export function parseRatesInput(input: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of input.split(/[,\n;]+/)) {
    const m = /^\s*([A-Za-z]{3})\s*[=:]\s*([0-9]+(?:\.[0-9]+)?)\s*$/.exec(part);
    if (!m) {
      if (part.trim()) throw new Error(`Could not read "${part.trim()}". Write it as EUR=1.08.`);
      continue;
    }
    const v = Number(m[2]);
    if (!(v > 0)) throw new Error(`The rate for ${m[1]!.toUpperCase()} must be above 0.`);
    out[m[1]!.toUpperCase()] = v;
  }
  return out;
}
