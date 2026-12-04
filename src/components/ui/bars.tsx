import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Horizontal share bars: label, bar, figure. The saved part of each bar is drawn in the "recovered" colour. */
export function Bars({ rows, className }: { rows: { key: string; label: ReactNode; share: number; savedShare?: number; note: ReactNode }[]; className?: string }) {
  return (
    <ul className={cn("grid gap-3.5", className)}>
      {rows.map((r) => (
        <li key={r.key} className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
            <span className="min-w-0 truncate text-fg">{r.label}</span>
            <span className="shrink-0 text-[12.5px] text-muted num">{r.note}</span>
          </div>
          <div className="relative h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
            <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--chart-canceled)]" style={{ width: `${Math.max(1.5, r.share * 100)}%` }} />
            {r.savedShare ? <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--chart-recovered)]" style={{ width: `${Math.max(0, r.savedShare * 100)}%` }} /> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
