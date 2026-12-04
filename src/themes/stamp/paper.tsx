import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A perforated paper slip. `print` makes it feed in on the first Overview load of a session. */
export function Slip({ className, children, print, ...props }: ComponentProps<"div"> & { print?: boolean }) {
  return (
    <div className="slip-wrap">
      <div className={cn("slip", className)} data-print={print ? "" : undefined} {...props}>
        <div aria-hidden className="slip-grain" />
        <div className="relative">{children}</div>
      </div>
    </div>
  );
}

export function Rule({ double }: { double?: boolean }) {
  return <hr className={double ? "sl-rule-double" : "sl-rule"} />;
}

/** One slip line: label left, figure right. */
export function Line({ label, value, sub, total, tone, className }: { label: ReactNode; value?: ReactNode; sub?: ReactNode; total?: boolean; tone?: "good" | "bad" | "muted"; className?: string }) {
  return (
    <div className={cn("sl-line", total && "sl-total", tone && `sl-${tone}`, className)}>
      <span>
        {label}
        {sub ? <span className="block text-[11px] leading-snug sl-muted">{sub}</span> : null}
      </span>
      {value !== undefined ? <span>{value}</span> : null}
    </div>
  );
}

/** Decorative barcode, deterministic for a given seed. */
export function Barcode({ seed, bars = 52, className }: { seed: string; bars?: number; className?: string }) {
  let s = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 233280, 7);
  const out: { w: number; gap: number }[] = [];
  for (let i = 0; i < bars; i++) {
    s = (s * 9301 + 49297) % 233280;
    out.push({ w: 1 + Math.floor((s / 233280) * 3.2), gap: 1 + ((s >> 3) % 3) });
  }
  return (
    <div aria-hidden className={cn("sl-barcode", className)}>
      {out.map((b, i) => (
        <i key={i} style={{ width: b.w, marginRight: b.gap }} />
      ))}
    </div>
  );
}

/** The rubber stamp: KEPT, LOST, RECOVERED. */
export function Rubber({ children, rotate = -8, tone, className }: { children: ReactNode; rotate?: number; tone?: "ink" | "good"; className?: string }) {
  return (
    <span className={cn("rubber", className)} data-tone={tone} style={{ ["--rot" as string]: `${rotate}deg` }}>
      {children}
    </span>
  );
}
