"use client";

import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { shortDay } from "@/lib/format";
import type { ChartStyle } from "@/themes/registry";

export interface DailyPoint {
  day: string;
  saved: number;
  canceled: number;
  recovered: number;
}

const tick = { fill: "var(--chart-axis)", fontSize: 11 };

export function LegendItem({ color, label, shape = "square", dash }: { color: string; label: string; shape?: "square" | "line"; dash?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-fg-2">
      {shape === "line" ? (
        <svg aria-hidden width="18" height="4" className="overflow-visible">
          <line x1="1" x2="17" y1="2" y2="2" stroke={color} strokeWidth="2.25" strokeLinecap="round" strokeDasharray={dash || undefined} />
        </svg>
      ) : (
        <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: color }} />
      )}
      {label}
    </span>
  );
}

/** Saved vs cancelled per day (bars) with recovered payments (line). Weekly buckets for long ranges. */
export function DailyChart({ data, style, weekly }: { data: DailyPoint[]; style: ChartStyle; weekly?: boolean }) {
  const dense = data.length > 45;
  const r = style.barRadius;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 px-5">
        <LegendItem color="var(--chart-saved)" label="Saved" />
        <LegendItem color="var(--chart-canceled)" label="Cancelled" />
        <LegendItem color="var(--chart-recovered)" label="Payments recovered" shape="line" dash={style.dash} />
      </div>
      <div className="h-[250px] w-full" role="img" aria-label={`Customers saved and cancelled, and payments recovered, per ${weekly ? "week" : "day"}`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 6, right: 16, bottom: 0, left: -12 }} barCategoryGap={dense ? 2 : style.barGap} barGap={1}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="2 4" />
            <XAxis dataKey="day" tickFormatter={(d: string) => shortDay(d).toUpperCase()} tickLine={false} axisLine={false} tick={tick} minTickGap={28} tickMargin={8} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={tick} width={42} />
            <Tooltip
              cursor={{ fill: "var(--surface-2)", opacity: 0.8 }}
              content={({ active, payload }) => {
                const p = active ? (payload?.[0]?.payload as DailyPoint | undefined) : undefined;
                if (!p) return null;
                const decided = p.saved + p.canceled;
                return (
                  <div className="min-w-48 rounded-[var(--radius-control)] bg-surface px-3 py-2.5 text-xs shadow-[var(--shadow-pop)]">
                    <p className="mb-1.5 text-muted label">{weekly ? `Week of ${shortDay(p.day, true)}` : shortDay(p.day, true)}</p>
                    <dl className="grid gap-1">
                      {[
                        { label: "Saved", value: p.saved, color: "var(--chart-saved)" },
                        { label: "Cancelled", value: p.canceled, color: "var(--chart-canceled)" },
                        { label: "Payments recovered", value: p.recovered, color: "var(--chart-recovered)" },
                      ].map((row) => (
                        <div key={row.label} className="flex items-center justify-between gap-4">
                          <dt className="flex items-center gap-1.5 text-fg-2">
                            <span aria-hidden className="size-2 rounded-[2px]" style={{ background: row.color }} />
                            {row.label}
                          </dt>
                          <dd className="font-medium text-fg num">{row.value}</dd>
                        </div>
                      ))}
                      <div className="mt-1 flex justify-between gap-4 border-t border-border pt-1 text-muted">
                        <dt>Save rate</dt>
                        <dd className="num">{decided ? `${Math.round((p.saved / decided) * 100)}%` : "–"}</dd>
                      </div>
                    </dl>
                  </div>
                );
              }}
            />
            <Bar dataKey="saved" fill="var(--chart-saved)" radius={[r, r, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            <Bar dataKey="canceled" fill="var(--chart-canceled)" radius={[r, r, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            <Line
              dataKey="recovered"
              type={style.curve}
              stroke="var(--chart-recovered)"
              strokeWidth={style.lineWidth}
              strokeDasharray={style.dash || undefined}
              strokeLinecap="round"
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
