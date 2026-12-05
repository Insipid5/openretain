import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const badge = cva("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap leading-[1.5]", {
  variants: {
    tone: {
      neutral: "bg-surface-2 text-fg-2 ring-1 ring-border ring-inset",
      good: "bg-good-soft text-good",
      bad: "bg-bad-soft text-bad",
      warn: "bg-warn-soft text-warn",
      accent: "bg-[var(--accent-soft)] text-fg",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export type Tone = NonNullable<VariantProps<typeof badge>["tone"]>;

export function Badge({ className, tone, dot, children, ...props }: ComponentProps<"span"> & VariantProps<typeof badge> & { dot?: boolean }) {
  return (
    <span className={cn(badge({ tone }), className)} {...props}>
      {dot ? <span aria-hidden className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

const STATUS: Record<string, { tone: Tone; label: string }> = {
  saved: { tone: "good", label: "Saved" },
  recovered: { tone: "good", label: "Recovered" },
  active: { tone: "good", label: "Active" },
  canceled: { tone: "bad", label: "Cancelled" },
  lost: { tone: "bad", label: "Lost" },
  past_due: { tone: "warn", label: "Payment failing" },
  unpaid: { tone: "warn", label: "Unpaid" },
  paused: { tone: "neutral", label: "Paused" },
  incomplete: { tone: "warn", label: "Incomplete" },
  open: { tone: "warn", label: "Open" },
  abandoned: { tone: "neutral", label: "Abandoned" },
  draft: { tone: "neutral", label: "Draft" },
};

/** A status from the database (saved, canceled, past_due, …) as a coloured badge. */
export function StatusBadge({ status, className }: { status: string | null | undefined; className?: string }) {
  const s = STATUS[status ?? ""] ?? { tone: "neutral" as const, label: status ? status.replace(/_/g, " ") : "No decision" };
  return (
    <Badge tone={s.tone} dot className={className}>
      {s.label}
    </Badge>
  );
}
