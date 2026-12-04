import { Info as InfoIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Small "how is this calculated" hint. Shows on hover and keyboard focus. */
export function Info({ children, className, side = "top", label = "How this is calculated" }: { children: ReactNode; className?: string; side?: "top" | "bottom"; label?: string }) {
  return (
    <span className={cn("group/info relative inline-flex align-middle", className)}>
      <button type="button" aria-label={label} className="inline-flex size-4 items-center justify-center rounded-full text-current opacity-70 hover:opacity-100 focus-visible:opacity-100">
        <InfoIcon className="size-3.5" aria-hidden />
      </button>
      <span
        role="tooltip"
        className={cn(
          // display:none while hidden, so closed tooltips never widen the page on small screens.
          "pointer-events-none absolute left-1/2 z-50 hidden w-64 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-[var(--radius-control)] border border-border bg-surface px-3 py-2 text-left font-[family-name:var(--font-ui)] text-xs leading-relaxed font-normal tracking-normal text-fg-2 normal-case shadow-[var(--shadow-pop)] group-hover/info:block group-focus-within/info:block",
          side === "top" ? "bottom-full mb-2" : "top-full mt-2",
        )}
      >
        {children}
      </span>
    </span>
  );
}
