import { Anchor } from "lucide-react";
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

export function HarborMark({ className }: { className?: string }) {
  return (
    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full bg-[var(--mark-bg)] text-[var(--mark-fg)]", className)} aria-hidden>
      <Anchor className="size-4" strokeWidth={2.4} />
    </span>
  );
}

/** The save rate as a mooring ring: brass for kept, the rest of the ring is what drifted away. */
function Ring({ rate }: { rate: number | null }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, rate ?? 0));
  return (
    <svg viewBox="0 0 128 128" className="size-full -rotate-90" aria-hidden>
      <circle cx="64" cy="64" r={r} fill="none" stroke="var(--chart-canceled)" strokeWidth="12" />
      <circle cx="64" cy="64" r={r} fill="none" stroke="var(--stamp)" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${c * v} ${c}`} />
    </svg>
  );
}

function Row({ label, value, tone, hint, indent }: { label: ReactNode; value: ReactNode; tone?: "good" | "bad"; hint?: ReactNode; indent?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 py-1.5 text-[13.5px]", indent && "pl-3")}>
      <span className="min-w-0 text-paper-muted">
        {label}
        {hint ? <Info className="ml-1">{hint}</Info> : null}
      </span>
      <span className={cn("shrink-0 font-semibold num", tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-paper-ink")}>{value}</span>
    </div>
  );
}

function HarborOverviewHero(p: OverviewHeroProps) {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return (
    <section aria-label="Retention summary" className="buoy px-6 pt-7 pb-6" data-rise>
      <div aria-hidden className="buoy-rim" />
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[15px] font-semibold text-paper-ink">{p.workspace}</p>
          <p className="text-[12.5px] text-paper-muted">
            {shortDay(p.from, !sameYear)} – {shortDay(p.to, true)} · {p.days} days
          </p>
        </div>
        {p.saved ? (
          <span className="brass-pill">
            <Anchor className="size-3.5" aria-hidden /> {integer(p.saved)} kept
          </span>
        ) : null}
      </div>
      <div className="relative mx-auto my-6 size-[188px]">
        <Ring rate={p.saveRate} />
        <div className="absolute inset-0 grid place-content-center text-center">
          <span className="text-[12.5px] text-paper-muted">Save rate</span>
          <span className="text-[40px] leading-none text-paper-ink display">{pct(p.saveRate)}</span>
        </div>
      </div>
      <p className="text-center">
        <Delta value={p.saveRateDelta} kind="pts" vs={p.previousLabel} className="text-[12.5px] text-paper-muted" />
      </p>
      <div className="mt-5 divide-y divide-[var(--paper-rule)] border-t border-[var(--paper-rule)]">
        <div className="py-1.5">
          <Row label="Cancel attempts" value={integer(p.attempts)} />
          <Row label="Saved" value={integer(p.saved)} tone="good" indent />
          <Row label="Cancelled" value={integer(p.canceled)} indent />
          <Row label="Abandoned" value={integer(p.abandoned)} indent />
        </div>
        <div className="py-1.5">
          <Row label="MRR saved" value={p.savedMrr} tone="good" hint="Projected, a monthly run rate: MRR still billed after the offer (discounts at the discounted price, pauses and trials at the price they resume at). What Stripe really collected is under Revenue from saves, realized." />
          <Row label="MRR lost" value={p.lostMrr} />
          <Row label={`Recovered by OpenRetain (${integer(p.recovered)} of ${integer(p.recoveredAll)})`} value={p.recoveredAmount} hint="Paid after the customer opened an OpenRetain update-card link or added a new card; Stripe's retries alone are not counted here. Attributed, not incremental: what OpenRetain adds over Stripe's retries alone is in the Incremental panel." />
          <Row label={`At risk (${integer(p.openPayments)} open)`} value={p.atRisk} tone={p.openPayments ? "bad" : undefined} />
        </div>
        {p.topReasons.length ? (
          <div className="grid gap-2 pt-3">
            <p className="text-[12.5px] text-paper-muted">Top reasons</p>
            {p.topReasons.map((r) => (
              <div key={r.label} className="grid gap-1">
                <div className="flex justify-between gap-3 text-[13px]">
                  <span className="truncate text-paper-ink">{r.label}</span>
                  <span className="text-paper-muted num">{Math.round(r.share * 100)}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--chart-canceled)]">
                  <div className="h-full rounded-full bg-[var(--stamp)]" style={{ width: `${Math.max(2, r.share * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <p className="mt-6 text-center text-[11px] tracking-[0.06em] text-paper-muted uppercase">OpenRetain · self-hosted · AGPL-3.0</p>
    </section>
  );
}

function HarborKpiGrid({ items, className, columns = 4 }: { items: KpiItem[]; className?: string; columns?: 2 | 3 | 4 }) {
  return (
    <div className={cn("grid gap-3", gridCols[columns], className)}>
      {items.map((k) => (
        <div key={k.label} className="panel flex min-w-0 flex-col px-4 pt-4 pb-3.5 sm:px-5" data-rise>
          <div className="flex min-h-[2lh] items-start justify-between gap-1 text-[12.5px] leading-snug text-muted">
            <span>
              {k.short ? (
                <>
                  <span className="sm:hidden">{k.short}</span>
                  <span className="hidden sm:inline">{k.label}</span>
                </>
              ) : (
                k.label
              )}
            </span>
            {k.hint ? <Info>{k.hint}</Info> : null}
          </div>
          <div className="mt-1 whitespace-nowrap text-[28px] leading-[1.1] text-ink display sm:text-[32px]" data-testid={k.testId} title={k.title}>
            {k.value}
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

function HarborLoginFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--nav-bg)] bg-[radial-gradient(900px_420px_at_50%_-10%,rgb(227_174_69/0.18),transparent_70%)] px-5 py-10">
      <div className="mb-6 flex items-center gap-2.5 text-[var(--nav-fg)]">
        <HarborMark />
        <span className="text-[20px] font-semibold display">{brand.name}</span>
      </div>
      <div className="buoy w-full max-w-[400px] px-7 pt-8 pb-7">
        <div aria-hidden className="buoy-rim" />
        <h1 className="text-[30px] leading-tight text-paper-ink display">{title}</h1>
        <div className="mt-4 text-[13.5px]">{children}</div>
      </div>
    </div>
  );
}

function HarborFlowAccent() {
  return <div aria-hidden className="buoy-waves" />;
}

function HarborKeptMark() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1 text-[14px] font-semibold text-[var(--on-accent)]">
      <Anchor className="size-4" aria-hidden /> Kept
    </span>
  );
}

function HarborWhyReceipt(p: WhyReceiptProps) {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return (
    <section aria-label="What moved churn" className="buoy px-5 pt-7 pb-6 sm:px-7" data-rise data-testid="why-receipt">
      <div aria-hidden className="buoy-rim" />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[15px] font-semibold text-paper-ink">What moved churn</p>
          <p className="text-[12.5px] text-paper-muted">
            {shortDay(p.from, !sameYear)} – {shortDay(p.to, true)} vs {shortDay(p.prevFrom, !sameYear)} – {shortDay(p.prevTo, true)}
          </p>
        </div>
        <span className="brass-pill">
          <Anchor className="size-3.5" aria-hidden /> MRR lost − MRR saved
        </span>
      </div>
      <div className="mt-5 text-[13.5px] text-paper-ink num">
        <ReceiptRows p={p} muted="text-paper-muted" good="text-good" bad="text-bad" rule="border-[var(--paper-rule)]" head="text-[12px] font-sans" />
      </div>
      <div className="mt-6 grid gap-4 border-t border-[var(--paper-rule)] pt-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div>
          <p className="text-[13px] text-paper-muted">{receiptHeadline(p)}</p>
          <p className={cn("mt-1 text-[44px] leading-none display", p.changeCents < 0 ? "text-bad" : p.changeCents > 0 ? "text-good" : "text-paper-ink")} data-testid="why-net">
            {p.change}
            <span className="ml-1 text-[18px] text-paper-muted">/mo</span>
          </p>
        </div>
        <dl className="grid min-w-[12rem] gap-1 text-[13px]">
          <div className="flex justify-between gap-4">
            <dt className="text-paper-muted">Changes that lowered churn</dt>
            <dd className="font-semibold text-good num">{p.kept}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-paper-muted">Changes that raised churn</dt>
            <dd className="font-semibold text-bad num">{p.cost}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

/** The weekly digest on a buoy card: brass rim, the week as a pill, figures in the paper ink. */
function HarborDigestSlip(p: DigestSlipProps) {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return (
    <section aria-label="Digest preview" className="buoy px-5 pt-6 pb-5 sm:px-6" data-testid="digest-preview">
      <div aria-hidden className="buoy-rim" />
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-paper-ink">Weekly digest</p>
          <p className="text-[12.5px] text-paper-muted [overflow-wrap:anywhere]">{p.workspace}</p>
        </div>
        <span className="brass-pill text-[12px]">
          <Anchor className="size-3.5" aria-hidden /> {shortDay(p.from, !sameYear)} – {shortDay(p.to, true)}
        </span>
      </div>
      <div className="mt-4 text-[13.5px] text-paper-ink num">
        <DigestRows p={p} muted="text-paper-muted" good="text-good" bad="text-bad" rule="border-[var(--paper-rule)]" head="text-[12px] font-sans" />
      </div>
      <p className="mt-4 border-t border-[var(--paper-rule)] pt-3 text-[12px] leading-snug text-paper-muted">Subject: {p.subject}</p>
    </section>
  );
}

export const harborSlots: Partial<Slots> = {
  Mark: HarborMark,
  OverviewHero: HarborOverviewHero,
  WhyReceipt: HarborWhyReceipt,
  DigestSlip: HarborDigestSlip,
  KpiGrid: HarborKpiGrid,
  LoginFrame: HarborLoginFrame,
  FlowAccent: HarborFlowAccent,
  KeptMark: HarborKeptMark,
};
