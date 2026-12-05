import { Siren } from "lucide-react";
import type { Risk, RiskLevel } from "@/lib/retention/risk";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const TONE: Record<RiskLevel, { bar: string; text: string; label: string }> = {
  high: { bar: "bg-bad", text: "text-bad", label: "High risk" },
  medium: { bar: "bg-warn", text: "text-warn", label: "Medium risk" },
  low: { bar: "bg-border-strong", text: "text-fg-2", label: "Watch" },
  none: { bar: "bg-good", text: "text-good", label: "No risk signals" },
};

/** Score 0-100 as a number and a short bar. */
export function RiskMeter({ score, level, className }: { score: number; level: RiskLevel; className?: string }) {
  const t = TONE[level];
  return (
    <span className={cn("inline-flex items-center justify-end gap-2", className)} aria-label={`${t.label}, score ${score} of 100`}>
      <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-surface-2 sm:block" aria-hidden>
        <span className={cn("block h-full rounded-full", t.bar)} style={{ width: `${Math.max(4, score)}%` }} />
      </span>
      <span className={cn("w-7 text-right font-semibold num", t.text)}>{score}</span>
    </span>
  );
}

/** The customer page's risk card: level, score and every reason with its points. */
export function RiskCard({ risk }: { risk: Risk }) {
  const t = TONE[risk.level];
  return (
    <div className="grid gap-3 px-5 py-4" data-testid="risk-card">
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn("grid size-9 place-items-center rounded-full", risk.level === "high" ? "bg-bad-soft text-bad" : risk.level === "medium" ? "bg-warn-soft text-warn" : risk.level === "none" ? "bg-good-soft text-good" : "bg-surface-2 text-fg-2 ring-1 ring-border")}>
          <Siren className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn("font-semibold", t.text)}>{t.label}</p>
          <p className="text-[12.5px] text-muted">Churn-risk score {risk.score} of 100</p>
        </div>
        {risk.score ? (
          <span className="h-2 w-28 overflow-hidden rounded-full bg-surface-2" aria-hidden>
            <span className={cn("block h-full rounded-full", t.bar)} style={{ width: `${risk.score}%` }} />
          </span>
        ) : null}
      </div>
      {risk.reasons.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {risk.reasons.map((r) => (
            <li key={r.label}>
              <Badge tone={risk.level === "high" ? "bad" : risk.level === "medium" ? "warn" : "neutral"}>
                {r.label} <span className="opacity-70 num">+{r.points}</span>
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
