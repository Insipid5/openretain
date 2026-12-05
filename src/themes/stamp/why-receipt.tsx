import { slipDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ReceiptRows, receiptHeadline } from "@/themes/receipt-rows";
import type { WhyReceiptProps } from "@/themes/slot-types";
import { Barcode, Rubber, Rule, Slip } from "./paper";

/** "Why churn changed" as a typed receipt: before, now and the effect of each line, adding up to the change. */
export function StampWhyReceipt(p: WhyReceiptProps) {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return (
    <section aria-label="What moved churn" className="relative" data-testid="why-receipt">
      <Slip className="px-5 pt-7 pb-6 uppercase sm:px-7">
        <div className="text-center">
          <p className="text-[15px] font-bold tracking-[0.04em]">What moved churn</p>
          <p className="sl-muted">
            {slipDay(p.from, !sameYear)} – {slipDay(p.to)}
          </p>
          <p className="sl-muted">
            vs {slipDay(p.prevFrom, !sameYear)} – {slipDay(p.prevTo)}
          </p>
        </div>
        <Rule />
        <ReceiptRows p={p} muted="sl-muted" good="sl-good" bad="sl-bad" rule="border-dashed border-[var(--paper-rule)]" head="text-[11.5px]" />
        <Rule double />
        <p className="text-center sl-muted">{receiptHeadline(p)}</p>
        <div className="relative">
          <p className={cn("sl-big mt-1.5 text-[56px] normal-case sm:text-[64px]", p.changeCents < 0 ? "sl-bad" : p.changeCents > 0 ? "sl-good" : "")} data-testid="why-net">
            {p.change}
            <span className="ml-1 text-[20px] sl-muted">/mo</span>
          </p>
          {p.changeCents ? (
            <div className="pointer-events-none absolute -top-7 right-0 sm:right-4">
              <Rubber rotate={-10} tone={p.changeCents > 0 ? "good" : undefined} className="text-[14px]">
                {p.changeCents > 0 ? "Better" : "Worse"}
              </Rubber>
            </div>
          ) : null}
        </div>
        <div className="mx-auto mt-4 grid max-w-[22rem] gap-0.5 text-[12px]">
          <div className="sl-line">
            <span className="sl-muted">Changes that lowered churn</span>
            <span className="font-bold sl-good">{p.kept}</span>
          </div>
          <div className="sl-line">
            <span className="sl-muted">Changes that raised churn</span>
            <span className="font-bold sl-bad">{p.cost}</span>
          </div>
        </div>
        <Rule />
        <Barcode seed={`${p.from}${p.to}${p.change}`} />
        <p className="mt-1.5 text-center text-[10.5px] tracking-[0.08em] sl-muted">OpenRetain · self-hosted · AGPL-3.0</p>
      </Slip>
    </section>
  );
}
