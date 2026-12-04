import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import { change, points } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Change vs the previous period. `goodWhen` says whether a rise is good (MRR saved) or bad (abandoned). */
export function Delta({
  value,
  goodWhen = "up",
  kind = "pct",
  vs,
  className,
}: {
  value: number | null | undefined;
  goodWhen?: "up" | "down" | "neutral";
  kind?: "pct" | "pts";
  vs?: string;
  className?: string;
}) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className={cn("text-xs opacity-80", className)}>no prior data</span>;
  }
  const flat = Math.abs(value) < 0.0005;
  const good = flat || goodWhen === "neutral" ? null : value > 0 === (goodWhen === "up");
  const Icon = flat ? ArrowRight : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-1 text-xs", className)}>
      <span className={cn("inline-flex items-center gap-0.5 font-semibold num", good === null ? "opacity-80" : good ? "text-good" : "text-bad")}>
        <Icon className="size-3.5" aria-hidden />
        {kind === "pts" ? points(value) : change(value)}
      </span>
      <span className="sr-only">{good === null ? "" : good ? " (better)" : " (worse)"}</span>
      {vs ? <span className="opacity-80">vs {vs}</span> : null}
    </span>
  );
}
