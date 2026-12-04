import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Numbered steps with exactly one number per step: the number is drawn by CSS (a counter with empty alt
 * text), so copying the page and screen readers get "Connect Stripe", never "1Connect Stripe".
 */
export function Steps({ items, className, label }: { items: { title: ReactNode; body: ReactNode; id?: string }[]; className?: string; label?: string }) {
  return (
    <ol aria-label={label} className={cn("steps grid gap-8", className)}>
      {items.map((s, i) => (
        <li key={s.id ?? i} id={s.id} className="min-w-0">
          <h2 className="pt-1 text-[17px] leading-snug font-semibold text-fg">{s.title}</h2>
          <div className="mt-3 grid min-w-0 gap-3">{s.body}</div>
        </li>
      ))}
    </ol>
  );
}
