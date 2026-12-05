import { formatMoney, toMajor } from "@/lib/retention/mrr";

/**
 * Money, one rule per context:
 * - `money`: headline figures (KPI cards, slips, sentences): whole units from 100 up, cents below.
 * - `moneyCell`: table columns: always two decimals, so digits line up under each other.
 */
export const money = (cents: number, currency: string) => formatMoney(cents, currency, { compact: Math.abs(cents) >= 10_000 }).replace("-", "−");
export const moneyCell = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(toMajor(cents, currency)).replace("-", "−");

/**
 * A KPI card figure: `money`, but six-figure amounts and up in compact notation ($287.4K) so the card never
 * cuts the number. `title` carries the full amount for the hover tooltip and screen readers.
 */
export function kpiMoney(cents: number, currency: string): { value: string; title?: string } {
  const full = money(cents, currency);
  if (Math.abs(toMajor(cents, currency)) < 100_000) return { value: full };
  const short = new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase(), notation: "compact", maximumFractionDigits: 1 }).format(toMajor(cents, currency)).replace("-", "−");
  return { value: short, title: full };
}

/** Axis labels: $1,600, $12.3K. Input in major units. */
export function moneyAxis(value: number, currency: string): string {
  if (Math.abs(value) < 10_000) return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
  return new Intl.NumberFormat("en-US", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value);
}

export const integer = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "–" : new Intl.NumberFormat("en-US").format(n));

/** Signed relative change, "+12.3%" / "−4.0%". */
export function change(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "–";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value * 100).toFixed(1)}%`;
}

/** Signed difference of two rates in percentage points, "+3.2 pts". */
export function points(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "–";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value * 100).toFixed(1)} pts`;
}

const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dayYearFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "2026-11-27" → "Nov 27" (or "Nov 27, 2026"). */
export function shortDay(day: string, withYear = false): string {
  return (withYear ? dayYearFmt : dayFmt).format(new Date(`${day}T00:00:00Z`));
}

/** "2026-11-27" → "NOV 27 2026" for slips. */
export function slipDay(day: string, withYear = true): string {
  const d = new Date(`${day}T00:00:00Z`);
  const m = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase();
  return `${m} ${String(d.getUTCDate()).padStart(2, "0")}${withYear ? ` ${d.getUTCFullYear()}` : ""}`;
}

export function relativeTime(date: Date, now = new Date()): string {
  const s = Math.round((now.getTime() - date.getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

const dateFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

/** "Aug 25, 2026" (detail pages: always with the year). */
export const fmtDate = (d: Date | null | undefined) => (d ? dateFmt.format(d) : "–");
/** "Dec 3" in tables, "Dec 3, 2025" when the year is not this year. */
export const fmtDay = (d: Date | null | undefined, now = new Date()) => (d ? (d.getUTCFullYear() === now.getUTCFullYear() ? dayFmt : dayYearFmt).format(d) : "–");
/** "Dec 3, 19:00" (year added when it is not this year). Times in UTC, like the rest of the app. */
export const fmtDateTime = (d: Date, now = new Date()) => `${fmtDay(d, now)}, ${timeFmt.format(d)}`;
