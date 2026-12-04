import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Panel({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("panel min-w-0", className)} {...props} />;
}

export function PanelHeader({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <header className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-[18px] pb-3 sm:flex-nowrap", className)}>
      <div className="min-w-[min(100%,15rem)] flex-1">
        <h2 className="text-[16px] leading-snug font-semibold tracking-[-0.005em] text-fg">{title}</h2>
        {description ? <p className="mt-0.5 max-w-[80ch] text-[13px] leading-snug text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div> : null}
    </header>
  );
}

export function PanelBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("px-5 pb-5", className)} {...props} />;
}

export function Empty({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("px-5 py-10 text-center text-[13px] text-muted", className)}>{children}</p>;
}

/** Inline notice: a coloured strip with an icon slot. */
export function Notice({ tone = "warn", children, className, ...props }: ComponentProps<"div"> & { tone?: "warn" | "bad" | "good" | "neutral" }) {
  const t = { warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", good: "bg-good-soft text-good", neutral: "bg-surface-2 text-fg-2" }[tone];
  return (
    <div className={cn("flex items-start gap-2.5 rounded-[var(--radius-control)] px-3.5 py-2.5 text-[13.5px] leading-snug [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0", t, className)} {...props}>
      {children}
    </div>
  );
}
