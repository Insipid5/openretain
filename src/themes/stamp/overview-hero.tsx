import { Info } from "@/components/ui/info";
import { integer, points, slipDay } from "@/lib/format";
import { pct } from "@/lib/retention/metrics";
import { cn } from "@/lib/utils";
import type { OverviewHeroProps } from "@/themes/slot-types";
import { Barcode, Line, Rubber, Rule, Slip } from "./paper";
import { PrintOnce } from "./print-once";

/** The retention slip: the period typed out on a perforated form, the save rate stamped KEPT. */
export function StampOverviewHero(p: OverviewHeroProps) {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  const d = p.saveRateDelta;
  return (
    <section aria-label="Retention slip" className="relative">
      <Slip print className="px-6 pt-7 pb-6 uppercase">
        <div className="text-center">
          <p className="truncate text-[15px] font-bold tracking-[0.04em]">{p.workspace}</p>
          <p className="sl-muted">Retention slip</p>
          <p className="sl-muted">
            {slipDay(p.from, !sameYear)} – {slipDay(p.to)} &nbsp; {p.days} {p.days === 1 ? "day" : "days"}
          </p>
        </div>
        <Rule />
        <Line label="Cancel attempts" value={integer(p.attempts)} total />
        <Line label={<span className="pl-3">Saved</span>} value={integer(p.saved)} tone="good" />
        <Line label={<span className="pl-3">Cancelled</span>} value={integer(p.canceled)} />
        <Line label={<span className="pl-3">Abandoned</span>} value={integer(p.abandoned)} tone="muted" />
        <Rule />
        <Line
          label={
            <>
              MRR saved
              <Info className="ml-1">Projected, a monthly run rate: MRR still billed after the offer (discounts at the discounted price, pauses and trials at the price they resume at, &ldquo;talk to us&rdquo; at zero). What Stripe really collected is under Revenue from saves, realized.</Info>
            </>
          }
          value={p.savedMrr}
          tone="good"
          total
        />
        <Line label="MRR lost" value={p.lostMrr} />
        <Line
          label={
            <>
              Recovered by OpenRetain
              <Info className="ml-1">Failed payments paid after the customer opened an OpenRetain update-card link or added a new card. Payments Stripe&apos;s retries brought back alone are on Failed payments, not here. Attributed, not incremental: what OpenRetain adds over Stripe&apos;s retries alone is in the Incremental panel.</Info>
            </>
          }
          sub={<span className="uppercase">&nbsp;&nbsp;{integer(p.recovered)} of {integer(p.recoveredAll)} recovered invoices</span>}
          value={p.recoveredAmount}
        />
        <Line
          label={
            <>
              At risk
              <Info className="ml-1">Failed payments from this period that are still open: Stripe is retrying and the recovery emails are going out.</Info>
            </>
          }
          sub={<span className="uppercase">&nbsp;&nbsp;{integer(p.openPayments)} open</span>}
          value={p.atRisk}
          tone={p.openPayments ? "bad" : undefined}
        />
        <Rule double />
        <p className="text-center sl-muted">Save rate</p>
        <div className="relative">
          <p className="sl-big mt-1 text-[64px] normal-case" data-testid="slip-save-rate">
            {pct(p.saveRate)}
          </p>
          {p.saved > 0 ? (
            <div className="pointer-events-none absolute -top-8 -right-1">
              <Rubber rotate={-12} className="text-[15px]">
                Kept
              </Rubber>
            </div>
          ) : null}
        </div>
        <p className="mt-2 text-center normal-case">
          <span className={cn("font-bold", d === null ? "sl-muted" : d >= 0 ? "sl-good" : "sl-bad")}>{d === null ? "no prior data" : points(d)}</span>
          <span className="sl-muted"> vs {p.previousLabel}</span>
        </p>
        <p className="mt-0.5 text-center text-[11.5px] normal-case sl-muted">
          {integer(p.saved)} kept of {integer(p.saved + p.canceled)} decisions
        </p>
        {p.topReasons.length ? (
          <>
            <Rule />
            <p className="sl-muted">Top reasons</p>
            {p.topReasons.map((r) => (
              <Line key={r.label} label={<span className="block truncate">{r.label}</span>} value={`${Math.round(r.share * 100)}%`} />
            ))}
          </>
        ) : null}
        <Rule />
        <Barcode seed={`${p.from}${p.to}${p.saved}`} />
        <p className="mt-1.5 text-center text-[10.5px] tracking-[0.08em] sl-muted">OpenRetain · self-hosted · AGPL-3.0</p>
      </Slip>
      <PrintOnce />
    </section>
  );
}
