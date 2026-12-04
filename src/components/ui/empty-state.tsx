import { Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  title: ReactNode;
  children?: ReactNode;
  /** An icon element, e.g. <Gift /> (an element, not a component, so it can cross into client tables). */
  icon?: ReactNode;
  /** One link or button: where to go to make this fill up. */
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}

/** Nothing to show yet: an icon, a title, one line of why or what next, and one action. Used for every empty panel. */
export function EmptyState({ title, children, icon = <Inbox />, action, className, compact }: EmptyStateProps) {
  return (
    <div className={cn("grid justify-items-center px-6 text-center", compact ? "gap-1.5 py-8" : "gap-2 py-12", className)} data-empty>
      <span className="mb-1 grid size-11 place-items-center rounded-full bg-surface-2 text-muted ring-1 ring-border [&_svg]:size-5" aria-hidden>
        {icon}
      </span>
      <p className="text-[14.5px] font-semibold text-fg">{title}</p>
      {children ? <p className="max-w-[52ch] text-[13px] leading-snug text-muted">{children}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
