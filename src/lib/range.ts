/**
 * Date ranges for report pages: a preset (?range=7|30|90|365) or a custom span (?from=YYYY-MM-DD&to=YYYY-MM-DD,
 * both inclusive, UTC), and the previous period of equal length for "vs previous" deltas. Pure, unit-tested.
 */
const DAY = 86_400_000;
export const PRESETS = [7, 30, 90, 365] as const;
/** Longest custom range, so a typo cannot make every page scan years of rows. */
const MAX_DAYS = 3 * 366;

export interface Range {
  /** Start, inclusive. */
  from: Date;
  /** End, exclusive. */
  to: Date;
  days: number;
  /** The preset in days, or null for a custom range. */
  preset: number | null;
  /** First and last day shown, YYYY-MM-DD (inclusive). */
  fromDay: string;
  toDay: string;
  prevFrom: Date;
  prevTo: Date;
  /** "last 30 days", "last 12 months" or "Nov 1 – Nov 20, 2026". */
  label: string;
  /** "previous 30 days", "previous 12 months" or "previous 20 days". */
  previousLabel: string;
  /** Query string that reproduces this range ("range=30" or "from=…&to=…"). */
  query: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const first = (v: string | string[] | null | undefined) => (Array.isArray(v) ? v[0] : (v ?? undefined));
const isDay = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)));

const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function finish(from: Date, to: Date, preset: number | null, query: string): Range {
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / DAY));
  const span = to.getTime() - from.getTime();
  const lastDay = new Date(to.getTime() - 1);
  const fromDay = iso(from);
  const toDay = iso(lastDay);
  const label =
    preset === 365
      ? "last 12 months"
      : preset
        ? `last ${preset} days`
        : `${(fromDay.slice(0, 4) === toDay.slice(0, 4) ? fmt : fmtY).format(from)} – ${fmtY.format(lastDay)}`;
  const previousLabel = preset === 365 ? "previous 12 months" : `previous ${days} ${days === 1 ? "day" : "days"}`;
  return { from, to, days, preset, fromDay, toDay, prevFrom: new Date(from.getTime() - span), prevTo: from, label, previousLabel, query };
}

/** A preset range ending now (the last N × 24 hours). */
export function presetRange(days: number, now = new Date()): Range {
  const d = (PRESETS as readonly number[]).includes(days) ? days : 30;
  return finish(new Date(now.getTime() - d * DAY), now, d, `range=${d}`);
}

/** Reads ?range= or ?from=&to= (custom wins when both days are valid and in order). */
export function resolveRange(sp: { range?: string | string[] | null; from?: string | string[] | null; to?: string | string[] | null }, now = new Date()): Range {
  const f = first(sp.from);
  const t = first(sp.to);
  if (isDay(f) && isDay(t) && f <= t) {
    const from = new Date(`${f}T00:00:00Z`);
    const end = new Date(new Date(`${t}T00:00:00Z`).getTime() + DAY);
    const to = end.getTime() > now.getTime() ? now : end;
    if (to.getTime() > from.getTime() && (to.getTime() - from.getTime()) / DAY <= MAX_DAYS) return finish(from, to, null, `from=${f}&to=${t}`);
  }
  return presetRange(Number(first(sp.range)), now);
}
