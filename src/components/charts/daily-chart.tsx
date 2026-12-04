"use client";

import { useMemo } from "react";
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

export function LegendItem({ color, label, shape = "square", dash }: { color: string; label: string; shape?: "square" | "line" | "dot"; dash?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-fg-2">
      {shape === "dot" ? (
        <span aria-hidden className="size-2.5 rounded-full ring-2 ring-surface" style={{ background: color }} />
      ) : shape === "line" ? (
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

/** Seven-day buckets from daily points (low-volume ranges read as weeks, not as a barcode of zeros and ones). */
function toWeeks(data: DailyPoint[]): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (let i = 0; i < data.length; i += 7) {
    const chunk = data.slice(i, i + 7);
    out.push(chunk.reduce((a, p) => ({ day: a.day, saved: a.saved + p.saved, canceled: a.canceled + p.canceled, recovered: a.recovered + p.recovered }), { ...chunk[0]!, saved: 0, canceled: 0, recovered: 0 }));
  }
  return out;
}

/** 0 and three or four whole-number steps that cover the maximum: 0 4 8 12 16, never a half-empty axis. */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw && Number.isInteger(s)) ?? 10 * mag);
  const ticks = [0];
  while (ticks[ticks.length - 1]! < max) ticks.push(ticks[ticks.length - 1]! + step);
  return ticks;
}

/**
 * Customers decided per day: saved and cancelled stacked in one bar, so the bar is the day's decisions and
 * the dark part the share kept. Recovered payments are dots (whole counts, never a curve between days).
 * Weekly buckets for long ranges, and for short ones with under three decisions a day.
 */
export function DailyChart({ data: raw, style, weekly: longRange }: { data: DailyPoint[]; style: ChartStyle; weekly?: boolean }) {
  const { data, weekly } = useMemo(() => {
    const decided = raw.reduce((n, p) => n + p.saved + p.canceled, 0);
    const sparse = !longRange && raw.length > 14 && decided / raw.length < 3;
    return sparse ? { data: toWeeks(raw), weekly: true } : { data: raw, weekly: Boolean(longRange) };
  }, [raw, longRange]);
  const ticks = useMemo(() => niceTicks(Math.max(0, ...data.map((p) => Math.max(p.saved + p.canceled, p.recovered)))), [data]);
  const r = style.barRadius;
  const empty = data.every((p) => !p.saved && !p.canceled && !p.recovered);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 px-5">
        <LegendItem color="var(--chart-saved)" label="Saved" />
        <LegendItem color="var(--chart-canceled)" label="Cancelled" />
        <LegendItem color="var(--chart-recovered)" label="Payments recovered" shape="dot" />
        <span className="ml-auto text-[12px] text-muted">{weekly ? "per week" : "per day"}</span>
      </div>
      {empty ? (
        <div className="grid h-[250px] place-items-center px-5 text-center text-[13px] text-muted">Nothing happened in this range yet.</div>
      ) : (
      <div className="h-[250px] w-full" role="img" aria-label={`Customers saved and cancelled, and payments recovered, per ${weekly ? "week" : "day"}`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -12 }} barCategoryGap={data.length > 45 ? "18%" : style.barGap}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="2 4" />
            <XAxis dataKey="day" tickFormatter={(d: string) => shortDay(d).toUpperCase()} tickLine={false} axisLine={false} tick={tick} minTickGap={28} tickMargin={8} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={tick} width={42} domain={[0, ticks[ticks.length - 1]!]} ticks={ticks} />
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
            <Bar dataKey="saved" stackId="decided" fill="var(--chart-saved)" maxBarSize={28} isAnimationActive={false} />
            <Bar dataKey="canceled" stackId="decided" fill="var(--chart-canceled)" radius={[r, r, 0, 0]} maxBarSize={28} isAnimationActive={false} />
            <Line
              dataKey="recovered"
              stroke="none"
              legendType="circle"
              isAnimationActive={false}
              dot={(d: { cx?: number; cy?: number; value?: number; index?: number }) =>
                d.value && d.cx != null && d.cy != null ? (
                  <circle key={d.index} cx={d.cx} cy={d.cy} r={data.length > 60 ? 2.5 : 3.5} fill="var(--chart-recovered)" stroke="var(--surface)" strokeWidth={1.5} />
                ) : (
                  <g key={d.index} />
                )
              }
              activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--surface)", fill: "var(--chart-recovered)" }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      )}
    </div>
  );
}
