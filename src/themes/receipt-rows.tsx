import { cn } from "@/lib/utils";
import type { WhyReceiptProps } from "./slot-types";

/**
 * The rows of the "what moved churn" receipt, shared by every theme's WhyReceipt slot: net before, one line
 * per offer kind and survey answer, net now. Each theme passes its own classes for muted text, rules and
 * the kept/cost colours. Effects are printed as changes in churn, so before + effects = now reads as printed. Below ~450px the Before column folds under the label as "was …".
 */
export function ReceiptRows({
  p,
  muted,
  good,
  bad,
  rule,
  head,
}: {
  p: WhyReceiptProps;
  muted: string;
  good: string;
  bad: string;
  /** Border classes for the separators. */
  rule: string;
  /** Classes of the column headings. */
  head?: string;
}) {
  const cols = "grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 @md:grid-cols-[minmax(0,1fr)_auto_auto_auto] @md:gap-x-5";
  const tone = (c: number) => (c > 0 ? good : c < 0 ? bad : muted);
  return (
    <div className="@container">
      <div className={cn(cols, "pb-1.5", muted, head)} aria-hidden>
        <span />
        <span className="hidden text-right @md:block">Before</span>
        <span className="text-right">Now</span>
        <span className="text-right">Churn ± / mo</span>
      </div>
      <dl className="grid">
        <div className={cn(cols, "py-1 font-bold")}>
          <dt>Net churn before</dt>
          <dd className="hidden @md:block" />
          <dd />
          <dd className="text-right whitespace-nowrap">{p.before}</dd>
        </div>
        {p.lines.map((l) => (
          <div key={l.key} className={cn(cols, "py-1")} data-testid="receipt-line">
            <dt className="min-w-0">
              {l.label}
              <span className={cn("block text-[0.85em] @md:hidden", muted)}>was {l.before}</span>
            </dt>
            <dd className={cn("hidden text-right whitespace-nowrap @md:block", muted)}>{l.before}</dd>
            <dd className={cn("text-right whitespace-nowrap", muted)}>{l.now}</dd>
            <dd className={cn("text-right font-bold whitespace-nowrap", tone(l.effectCents))}>{l.effect}</dd>
          </div>
        ))}
        <div className={cn(cols, "mt-1.5 border-t pt-2 font-bold", rule)}>
          <dt>Net churn now</dt>
          <dd className="hidden @md:block" />
          <dd className={cn("text-right font-normal whitespace-nowrap", muted)}>
            effect <span className={tone(p.changeCents)}>{p.change}</span>
          </dd>
          <dd className="text-right whitespace-nowrap">{p.now}</dd>
        </div>
      </dl>
    </div>
  );
}

/** "Churn cost $6,536 more per month" / "… less per month" / "… the same". */
export function receiptHeadline(p: WhyReceiptProps): string {
  if (!p.changeCents) return "Churn cost the same per month";
  return `Churn cost ${p.changeAbs} ${p.changeCents < 0 ? "more" : "less"} per month`;
}
