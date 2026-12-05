import type { ReactNode } from "react";
import { Delta } from "@/components/ui/delta";
import { Info } from "@/components/ui/info";
import { brand } from "@/config/brand";
import { integer, shortDay } from "@/lib/format";
import { pct } from "@/lib/retention/metrics";
import { cn } from "@/lib/utils";
import type { DigestSlipProps, KpiItem, OverviewHeroProps, Slots, WhyReceiptProps } from "@/themes/slot-types";
import { DigestRows } from "@/themes/digest-rows";
import { ReceiptRows, receiptHeadline } from "@/themes/receipt-rows";
import { gridCols } from "@/themes/stamp/kpi-grid";

export function PulseMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" aria-hidden className={cn("size-7 shrink-0", className)}>
      <rect width="28" height="28" rx="7" fill="var(--mark-bg)" />
      <polyline points="3,15 9,15 11.5,8 15,21 17.5,13 19,15 25,15" fill="none" stroke="var(--mark-fg)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** An ECG trace: one beat per day, as tall as the customers kept that day. */
function heartbeat(daily: OverviewHeroProps["daily"], w = 1000, h = 140) {
  const base = h * 0.62;
  const max = Math.max(1, ...daily.map((d) => d.saved));
  const step = w / Math.max(1, daily.length);
  const pts: string[] = [`0,${base}`];
  daily.forEach((d, i) => {
    const x = i * step;
    if (!d.saved) return;
    const amp = (0.25 + 0.75 * (d.saved / max)) * base * 0.92;
    pts.push(`${x + step * 0.3},${base}`, `${x + step * 0.4},${base - amp}`, `${x + step * 0.52},${base + amp * 0.32}`, `${x + step * 0.62},${base}`);
  });
  pts.push(`${w},${base}`);
  return { points: pts.join(" ") };
}

function Vital({ label, value, tone, hint }: { label: string; value: ReactNode; tone?: "good" | "bad"; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-[var(--paper-rule)] py-1.5 last:border-0">
      <span className="mo-label">
        {label}
        {hint ? <Info className="ml-1 text-[var(--paper-muted)]">{hint}</Info> : null}
      </span>
      <span className={cn("text-[14px] num", tone === "good" ? "mo-good" : tone === "bad" ? "mo-bad" : "")}>{value}</span>
    </div>
  );
}

function PulseOverviewHero(p: OverviewHeroProps) {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  const beat = heartbeat(p.daily);
  return (
    <section aria-label="Retention monitor" className="monitor">
      <div aria-hidden className="monitor-grid" />
      <div className="relative grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="mo-label">
              <span className="pulse-dot mr-2 align-middle" aria-hidden />
              {p.workspace.toLowerCase()} · save rate · {shortDay(p.from, !sameYear).toLowerCase()} – {shortDay(p.to, true).toLowerCase()}
            </p>
            <Delta value={p.saveRateDelta} kind="pts" vs={p.previousLabel} className="text-[var(--paper-muted)] [&_.text-good]:text-[var(--paper-good)] [&_.text-bad]:text-[var(--paper-bad)]" />
          </div>
          <p className="mt-2 text-[64px] leading-none tracking-[-0.04em] num sm:text-[84px]"><Tight text={pct(p.saveRate)} /></p>
          <p className="mt-1 text-[13px] mo-muted">
            {integer(p.saved)} kept of {integer(p.saved + p.canceled)} decisions
          </p>
          <svg viewBox="0 0 1000 140" preserveAspectRatio="none" className="mo-sweep mt-4 h-[120px] w-full" data-testid="heartbeat" role="img" aria-label={`Heartbeat: customers kept per ${p.days > 120 ? "week" : "day"}`}>
            <polyline points={beat.points} fill="none" className="mo-trace" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          <div className="mt-1 flex justify-between mo-label">
            <span>{shortDay(p.from).toLowerCase()}</span>
            <span>{p.topReasons[0] ? `top reason: ${p.topReasons[0].label.toLowerCase()} (${Math.round(p.topReasons[0].share * 100)}%)` : ""}</span>
            <span>{shortDay(p.to).toLowerCase()}</span>
          </div>
        </div>
        <div className="min-w-0 rounded-[8px] border border-[var(--paper-rule)] bg-white/[0.02] px-4 py-2">
          <Vital label="cancel attempts" value={integer(p.attempts)} />
          <Vital label="saved" value={integer(p.saved)} tone="good" />
          <Vital label="cancelled" value={integer(p.canceled)} />
          <Vital label="abandoned" value={integer(p.abandoned)} />
          <Vital label="mrr saved" value={p.savedMrr} tone="good" hint="Projected, a monthly run rate: MRR still billed after the offer (discounts at the discounted price, pauses and trials at the price they resume at). What Stripe really collected is under Revenue from saves, realized." />
          <Vital label="mrr lost" value={p.lostMrr} />
          <Vital label={`recovered by openretain · ${p.recovered}/${p.recoveredAll}`} value={p.recoveredAmount} hint="Paid after the customer opened an OpenRetain update-card link or added a new card; Stripe's retries alone are not counted here. Attributed, not incremental: what OpenRetain adds over Stripe's retries alone is in the Incremental panel." />
          <Vital label={`at risk · ${p.openPayments} open`} value={p.atRisk} tone={p.openPayments ? "bad" : undefined} />
          <p className="pt-2 pb-1 text-center text-[10.5px] tracking-[0.06em] mo-muted">openretain · self-hosted · agpl-3.0</p>
        </div>
      </div>
    </section>
  );
}

function PulseKpiGrid({ items, className, columns = 4 }: { items: KpiItem[]; className?: string; columns?: 2 | 3 | 4 }) {
  return (
    <div className={cn("grid gap-2.5", gridCols[columns], className)}>
      {items.map((k) => (
        <div key={k.label} className="vital-card flex min-w-0 flex-col py-3.5 pr-4 pl-5">
          <div className="flex min-h-[2lh] items-start justify-between gap-1 leading-snug text-muted label">
            <span>{k.short ? <span className="sm:hidden">{k.short}</span> : null}<span className={k.short ? "hidden sm:inline" : undefined}>{k.label}</span></span>
            {k.hint ? <Info>{k.hint}</Info> : null}
          </div>
          <div className="mt-1.5 whitespace-nowrap text-[26px] leading-[1.1] tracking-[-0.03em] text-ink num sm:text-[29px]" data-testid={k.testId} title={k.title}>
            {typeof k.value === "string" ? <Tight text={k.value} /> : k.value}
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-2 text-[12px] leading-snug text-muted">
            {k.delta !== undefined && k.delta !== null ? <Delta value={k.delta} goodWhen={k.goodWhen} kind={k.deltaKind} vs={k.vs} /> : null}
            {k.sub ? <span className="basis-full">{k.sub}</span> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function PulseLoginFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg)] px-5 py-10">
      <div className="mb-6 flex items-center gap-2.5 text-ink">
        <PulseMark />
        <span className="text-[20px] font-semibold tracking-[-0.02em]">{brand.name}</span>
      </div>
      <svg viewBox="0 0 400 40" className="mb-5 h-8 w-full max-w-[400px]" aria-hidden>
        <polyline points="0,22 150,22 165,22 175,6 188,34 198,22 400,22" fill="none" stroke="var(--accent)" strokeWidth="2" style={{ filter: "drop-shadow(0 0 4px color-mix(in oklab, var(--accent) 60%, transparent))" }} />
      </svg>
      <div className="w-full max-w-[400px] rounded-[var(--radius-panel)] border border-border bg-surface px-7 pt-7 pb-7 shadow-[var(--shadow-pop)]">
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.03em] text-ink">{title}</h1>
        <div className="mt-4 text-[13.5px]">{children}</div>
      </div>
    </div>
  );
}

/** Monospace gives "." and "," a full cell: pull them in so 32.6% does not read as "32 . 6%". */
function Tight({ text }: { text: string }) {
  return text.split(/([.,])/).map((part, i) => (part === "." || part === "," ? <span key={i} className="-mx-[0.2em]">{part}</span> : part));
}

/** A faint monitor trace across the whole top edge of the cancel card: steady line, three even beats. */
function PulseFlowAccent() {
  const beat = (x: number) => `${x},9 ${x + 6},9 ${x + 9},2 ${x + 13},15 ${x + 16},9 ${x + 22},9`;
  return (
    <svg viewBox="0 0 480 16" aria-hidden className="pointer-events-none absolute top-[6px] right-0 left-0 h-4 w-full opacity-60" preserveAspectRatio="none">
      <polyline points={`0,9 ${beat(110)} ${beat(229)} ${beat(348)} 480,9`} fill="none" stroke="var(--accent)" strokeWidth="1.25" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function PulseKeptMark() {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-[var(--accent)] px-3 py-1 font-mono text-[13px] text-[var(--accent)]">
      <svg viewBox="0 0 40 16" className="h-3.5 w-9" aria-hidden>
        <polyline points="0,8 12,8 16,2 21,14 25,8 40,8" fill="none" stroke="currentColor" strokeWidth="2" />
      </svg>
      kept
    </span>
  );
}

function PulseWhyReceipt(p: WhyReceiptProps) {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return (
    <section aria-label="What moved churn" className="monitor" data-testid="why-receipt">
      <div aria-hidden className="monitor-grid" />
      <div className="relative p-5 sm:p-6">
        <p className="mo-label">
          <span className="pulse-dot mr-2 align-middle" aria-hidden />
          what moved churn · {shortDay(p.from, !sameYear).toLowerCase()} – {shortDay(p.to, true).toLowerCase()} vs {shortDay(p.prevFrom, !sameYear).toLowerCase()} – {shortDay(p.prevTo, true).toLowerCase()}
        </p>
        <p className={cn("mt-3 text-[52px] leading-none tracking-[-0.04em] num sm:text-[64px]", p.changeCents < 0 ? "mo-bad" : p.changeCents > 0 ? "mo-good" : "")} data-testid="why-net">
          <Tight text={p.change} />
          <span className="ml-1.5 text-[18px] mo-muted">/mo</span>
        </p>
        <p className="mt-1 text-[13px] mo-muted">{receiptHeadline(p).toLowerCase()} · lowered by <span className="mo-good">{p.kept}</span> · raised by <span className="mo-bad">{p.cost}</span></p>
        <div className="mt-5 rounded-[8px] border border-[var(--paper-rule)] bg-white/[0.02] px-4 py-3 text-[13px] lowercase num">
          <ReceiptRows p={p} muted="mo-muted" good="mo-good" bad="mo-bad" rule="border-[var(--paper-rule)]" head="mo-label" />
        </div>
      </div>
    </section>
  );
}

/** The weekly digest as a monitor readout: lowercase labels on black glass. */
function PulseDigestSlip(p: DigestSlipProps) {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return (
    <section aria-label="Digest preview" className="monitor" data-testid="digest-preview">
      <div aria-hidden className="monitor-grid" />
      <div className="relative p-5">
        <p className="mo-label [overflow-wrap:anywhere]">
          <span className="pulse-dot mr-2 align-middle" aria-hidden />
          weekly digest · {p.workspace.toLowerCase()} · {shortDay(p.from, !sameYear).toLowerCase()} – {shortDay(p.to, true).toLowerCase()}
        </p>
        <div className="mt-3 rounded-[8px] border border-[var(--paper-rule)] bg-white/[0.02] px-4 py-3 text-[13px] lowercase num">
          <DigestRows p={p} muted="mo-muted" good="mo-good" bad="mo-bad" rule="border-[var(--paper-rule)]" head="mo-label" />
        </div>
        <p className="mt-3 text-[12px] leading-snug mo-muted">subject: {p.subject}</p>
      </div>
    </section>
  );
}

export const pulseSlots: Partial<Slots> = {
  Mark: PulseMark,
  OverviewHero: PulseOverviewHero,
  WhyReceipt: PulseWhyReceipt,
  DigestSlip: PulseDigestSlip,
  KpiGrid: PulseKpiGrid,
  LoginFrame: PulseLoginFrame,
  FlowAccent: PulseFlowAccent,
  KeptMark: PulseKeptMark,
};
