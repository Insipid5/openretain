import type { Overview } from "@/lib/retention/metrics";
import { formatMoney } from "@/lib/retention/mrr";
import { isoWeek } from "./alerts";

/*
 * The weekly digest: last week (Monday to Sunday, UTC, like every date in the app) against the week before, as plain
 * text that reads the same in an email, in Slack and in the in-app preview. Pure (tests/notify.test.ts).
 */

const DAY = 86_400_000;

export interface DigestWeek {
  /** "2026-W48": the week reported on, also the dedup key of the send. */
  key: string;
  /** Monday 00:00 UTC, inclusive. */
  from: Date;
  /** The next Monday 00:00 UTC, exclusive. */
  to: Date;
}

/** The last complete week before `now`. */
export function lastWeek(now: Date): DigestWeek {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dow = new Date(today).getUTCDay() || 7;
  const to = new Date(today - (dow - 1) * DAY);
  const from = new Date(to.getTime() - 7 * DAY);
  return { key: isoWeek(from), from, to };
}

export interface DigestInput {
  appName: string;
  workspace: string;
  currency: string;
  week: DigestWeek;
  current: Overview;
  previous: Overview;
  /** Most common survey answers of the week, with how many of those customers stayed. */
  topReasons: { label: string; count: number; saved: number; share: number }[];
  atRisk: { total: number; high: number; highMrrCents: number };
  /** Link to the app, or null when PUBLIC_URL is not set. */
  url: string | null;
}

const fmtDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtDayY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function signed(n: number, unit = ""): string {
  if (n === 0) return `±0${unit}`;
  return `${n > 0 ? "+" : "−"}${Math.abs(n)}${unit}`;
}

function relative(cur: number, prev: number): string {
  if (!prev) return cur ? "new" : "±0";
  const r = Math.round(((cur - prev) / Math.abs(prev)) * 100);
  return signed(r, "%");
}

const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 1000) / 10}%`);

/** Subject and plain-text body. Lines are padded so they line up in a monospace preview. */
export function buildDigest(d: DigestInput): { subject: string; text: string } {
  const money = (c: number) => formatMoney(c, d.currency, { compact: Math.abs(c) >= 10_000 });
  const c = d.current;
  const p = d.previous;
  const last = new Date(d.week.to.getTime() - DAY);
  const span = `${fmtDay.format(d.week.from)} – ${fmtDayY.format(last)}`;
  const ratePts = c.saveRate !== null && p.saveRate !== null ? Math.round((c.saveRate - p.saveRate) * 1000) / 10 : null;
  // Columns line up in a monospace font; a long value still keeps one space before its comparison.
  const row = (label: string, value: string, delta: string) => `${label.padEnd(16)}${`${value} `.padEnd(16)}${delta}`.trimEnd();
  const lines = [
    `${d.appName} weekly digest · ${d.workspace}`,
    `Week of ${span} (UTC)`,
    "",
    row("Saves", String(c.saved), `${signed(c.saved - p.saved)} vs previous week`),
    row("Cancellations", String(c.canceled), signed(c.canceled - p.canceled)),
    row("Save rate", pct(c.saveRate), ratePts === null ? "" : signed(ratePts, " pts")),
    row("MRR kept", money(c.savedMrrCents), relative(c.savedMrrCents, p.savedMrrCents)),
    row("MRR lost", money(c.lostMrrCents), relative(c.lostMrrCents, p.lostMrrCents)),
    row("Recovered", `${money(c.recoveredCents)} (${c.recovered})`, relative(c.recoveredCents, p.recoveredCents)),
    row("  by OpenRetain", `${money(c.byCause.openretain.cents)} (${c.byCause.openretain.count})`, relative(c.byCause.openretain.cents, p.byCause.openretain.cents)),
    row("  Stripe retry", `${money(c.byCause.stripe_retry.cents)} (${c.byCause.stripe_retry.count})`, ""),
    ...(c.byCause.other.count ? [row("  other", `${money(c.byCause.other.cents)} (${c.byCause.other.count})`, "")] : []),
    row("Failed payments", String(c.failed), signed(c.failed - p.failed)),
    row("At risk now", `${d.atRisk.total.toLocaleString("en-US")} customers`, d.atRisk.high ? `${d.atRisk.high} high (${money(d.atRisk.highMrrCents)} MRR)` : ""),
  ];
  if (d.topReasons.length) {
    lines.push("", "Top reasons");
    d.topReasons.slice(0, 3).forEach((r, i) => lines.push(`  ${i + 1}. ${r.label.length > 26 ? `${r.label.slice(0, 25)}…` : r.label.padEnd(26)} ${pct(r.share).padStart(6)}  ${r.saved} of ${r.count} stayed`));
  } else {
    lines.push("", "No cancel attempts this week.");
  }
  if (c.unconverted.length) lines.push("", `Not converted (no exchange rate): ${c.unconverted.join(", ")}.`);
  lines.push("", d.url ? `Open ${d.appName}: ${d.url}` : `Open ${d.appName} to see the details.`);
  lines.push("You get this because you turned on the weekly digest.", "Turn it off under Digest & alerts.");
  const subject = `${d.appName}: ${c.saved} saved, ${c.canceled} cancelled, ${money(c.savedMrrCents)} MRR kept (${span})`;
  return { subject, text: lines.join("\n") };
}
