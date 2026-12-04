import { moneyCell } from "@/lib/format";

/**
 * A table amount: always two decimals in tabular figures. Amounts in another currency than the report's
 * carry a small currency chip on the left, so a mixed column reads as deliberate and the digits still line up.
 */
export function MoneyCell({ cents, currency, reporting, was }: { cents: number; currency: string; reporting?: string; was?: boolean }) {
  const other = reporting && currency.toUpperCase() !== reporting.toUpperCase();
  return (
    <span className={was ? "text-muted" : undefined}>
      {was ? <span className="mr-1 font-sans text-[11.5px]">was</span> : null}
      {other ? (
        <span className="mr-1.5 inline-block rounded-[4px] bg-surface-2 px-1 py-px align-[1px] font-sans text-[10px] font-semibold tracking-[0.04em] text-muted ring-1 ring-border ring-inset">{currency.toUpperCase()}</span>
      ) : null}
      {moneyCell(cents, currency)}
    </span>
  );
}
