import { Delta } from "@/components/ui/delta";
import { Info } from "@/components/ui/info";
import { cn } from "@/lib/utils";
import type { KpiItem } from "@/themes/slot-types";

/** Columns follow the width of the KpiGrid container (src/components/kpi.tsx wraps it in @container), not the viewport. */
export const gridCols = { 2: "grid-cols-2", 3: "grid-cols-2 @min-[36rem]:grid-cols-3", 4: "grid-cols-2 @min-[40rem]:grid-cols-4" } as const;

/** Headline figures as torn-off ticket stubs: typed label, ink figure, change below a perforation. */
export function StampKpiGrid({ items, className, columns = 4 }: { items: KpiItem[]; className?: string; columns?: 2 | 3 | 4 }) {
  return (
    <div className={cn("grid gap-2.5 sm:gap-3", gridCols[columns], className)}>
      {items.map((k) => (
        <div key={k.label} className="ticket-wrap min-w-0">
          <div className="ticket flex h-full min-w-0 flex-col px-4 pt-3.5 pb-3 sm:px-5">
            <div className="flex min-h-[2lh] items-start justify-between gap-1 font-mono text-[11px] leading-snug tracking-[0.06em] text-paper-muted uppercase">
              {k.short ? (
                <>
                  <span className="sm:hidden">{k.short}</span>
                  <span className="hidden sm:inline">{k.label}</span>
                </>
              ) : (
                <span>{k.label}</span>
              )}
              {k.hint ? <Info className="-mt-px">{k.hint}</Info> : null}
            </div>
            <div className="mt-1.5 whitespace-nowrap text-[27px] leading-[1.1] display sm:text-[31px]" data-testid={k.testId} title={k.title}>
              {k.value}
            </div>
            {(k.delta !== undefined && k.delta !== null) || k.sub ? (
              <>
                <div className="mt-auto pt-3" aria-hidden>
                  <div className="tk-tear" />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] leading-snug text-paper-muted">
                  {k.delta !== undefined && k.delta !== null ? <Delta value={k.delta} goodWhen={k.goodWhen} kind={k.deltaKind} vs={k.vs} /> : null}
                  {k.sub ? <span className="basis-full">{k.sub}</span> : null}
                </div>
              </>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
