import type { DigestInput } from "@/lib/notify/digest";
import { formatMoney } from "@/lib/retention/mrr";
import { cn } from "@/lib/utils";
import type { DigestSlipProps } from "./slot-types";

/*
 * The digest preview, shared by every theme's DigestSlip slot: the same figures as the plain text that is sent,
 * laid out as label / value / change lines that fit any width (the change folds under the value in a narrow box).
 */

const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 1000) / 10}%`);
const signed = (n: number, unit = "") => (n === 0 ? `±0${unit}` : `${n > 0 ? "+" : "−"}${Math.abs(n).toLocaleString("en-US")}${unit}`);
const relative = (cur: number, prev: number) => (!prev ? (cur ? "new" : "±0") : signed(Math.round(((cur - prev) / Math.abs(prev)) * 100), "%"));
const tone = (d: number, goodWhen: "up" | "down"): "good" | "bad" | "neutral" => (!d ? "neutral" : (d > 0) === (goodWhen === "up") ? "good" : "bad");

/** Slot props from the digest input, with the same rounding as the text digest. */
export function digestSlipProps(d: DigestInput, subject: string): DigestSlipProps {
  const money = (c: number) => formatMoney(c, d.currency, { compact: Math.abs(c) >= 10_000 });
  const c = d.current;
  const p = d.previous;
  const day = (t: Date) => t.toISOString().slice(0, 10);
  const pts = c.saveRate !== null && p.saveRate !== null ? Math.round((c.saveRate - p.saveRate) * 1000) / 10 : null;
  return {
    appName: d.appName,
    workspace: d.workspace,
    from: day(d.week.from),
    to: day(new Date(d.week.to.getTime() - 86_400_000)),
    lines: [
      { key: "saves", label: "Saves", value: String(c.saved), change: signed(c.saved - p.saved), tone: tone(c.saved - p.saved, "up") },
      { key: "canceled", label: "Cancellations", value: String(c.canceled), change: signed(c.canceled - p.canceled), tone: tone(c.canceled - p.canceled, "down") },
      { key: "rate", label: "Save rate", value: pct(c.saveRate), change: pts === null ? "" : signed(pts, " pts"), tone: tone(pts ?? 0, "up") },
      { key: "kept", label: "MRR kept", value: money(c.savedMrrCents), change: relative(c.savedMrrCents, p.savedMrrCents), tone: tone(c.savedMrrCents - p.savedMrrCents, "up") },
      { key: "lost", label: "MRR lost", value: money(c.lostMrrCents), change: relative(c.lostMrrCents, p.lostMrrCents), tone: tone(c.lostMrrCents - p.lostMrrCents, "down") },
      { key: "recovered", label: "Recovered", value: money(c.recoveredCents), sub: `${c.recovered} payment${c.recovered === 1 ? "" : "s"}`, change: relative(c.recoveredCents, p.recoveredCents), tone: tone(c.recoveredCents - p.recoveredCents, "up") },
      {
        key: "recovered-ours",
        label: "by OpenRetain",
        value: money(c.byCause.openretain.cents),
        sub: `${c.byCause.openretain.count} after an email or card update · ${c.byCause.stripe_retry.count} by Stripe retry${c.byCause.other.count ? ` · ${c.byCause.other.count} other` : ""}`,
        change: relative(c.byCause.openretain.cents, p.byCause.openretain.cents),
        tone: tone(c.byCause.openretain.cents - p.byCause.openretain.cents, "up"),
      },
      { key: "failed", label: "Failed payments", value: String(c.failed), change: signed(c.failed - p.failed), tone: tone(c.failed - p.failed, "down") },
      {
        key: "risk",
        label: "At risk now",
        value: d.atRisk.total.toLocaleString("en-US"),
        sub: d.atRisk.high ? `${d.atRisk.high} high · ${money(d.atRisk.highMrrCents)} MRR` : "none at high risk",
        change: "",
        tone: "neutral",
      },
    ],
    reasons: d.topReasons.slice(0, 3).map((r) => ({ label: r.label, share: pct(r.share), stayed: `${r.saved} of ${r.count} stayed` })),
    unconverted: c.unconverted,
    subject,
  };
}

/** Lines, the three reasons and nothing else; each theme frames them and passes its classes. */
export function DigestRows({ p, muted, good, bad, rule, head, title = "Top reasons" }: { p: DigestSlipProps; muted: string; good: string; bad: string; rule: string; head?: string; title?: string }) {
  const t = (x: "good" | "bad" | "neutral") => (x === "good" ? good : x === "bad" ? bad : muted);
  const cols = "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 @xs:grid-cols-[minmax(0,1fr)_auto_5.5rem]";
  return (
    <div className="@container">
      <div className={cn(cols, "pb-1", muted, head)} aria-hidden>
        <span />
        <span className="text-right">Week</span>
        <span className="hidden text-right @xs:block">vs before</span>
      </div>
      <dl className="grid">
        {p.lines.map((l) => (
          <div key={l.key} className={cn(cols, "py-[3px]")}>
            <dt className="min-w-0">
              {l.label}
              {l.sub ? <span className={cn("block text-[0.85em] leading-snug", muted)}>{l.sub}</span> : null}
            </dt>
            <dd className="text-right whitespace-nowrap">
              {l.value}
              {l.change ? <span className={cn("block text-[0.85em] leading-snug @xs:hidden", t(l.tone))}>{l.change}</span> : null}
            </dd>
            <dd className={cn("hidden text-right whitespace-nowrap @xs:block", t(l.tone))}>{l.change}</dd>
          </div>
        ))}
      </dl>
      <div className={cn("mt-3 border-t pt-2.5", rule)}>
        {p.reasons.length ? (
          <>
            <p className={cn("pb-1", muted, head)}>{title}</p>
            <ol className="grid gap-1.5">
              {p.reasons.map((r, i) => (
                <li key={r.label} className="grid grid-cols-[1.4em_minmax(0,1fr)_auto] items-baseline gap-x-2">
                  <span className={muted}>{i + 1}.</span>
                  <span className="min-w-0">
                    {r.label}
                    <span className={cn("block text-[0.85em] leading-snug", muted)}>{r.stayed}</span>
                  </span>
                  <span className="text-right whitespace-nowrap">{r.share}</span>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className={muted}>No cancel attempts this week.</p>
        )}
        {p.unconverted.length ? <p className={cn("mt-2 text-[0.85em]", muted)}>Not converted (no exchange rate): {p.unconverted.join(", ")}.</p> : null}
      </div>
    </div>
  );
}
