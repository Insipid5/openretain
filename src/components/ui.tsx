import Link from "next/link";
import type { WeekBucket } from "@/lib/retention/metrics";
import { formatMoney } from "@/lib/retention/mrr";

export const money = (cents: number, currency: string) => formatMoney(cents, currency, { compact: Math.abs(cents) >= 10_000 });

export function RangeTabs({ path, range, extra = "" }: { path: string; range: number; extra?: string }) {
  return (
    <nav className="seg" aria-label="Date range">
      {[30, 90, 365].map((d) => (
        <Link key={d} href={`${path}?range=${d}${extra}`} aria-current={d === range ? "true" : undefined}>
          {d === 365 ? "12m" : `${d}d`}
        </Link>
      ))}
    </nav>
  );
}

/** Saves and cancels per week as stacked bars, recovered payments as a line. Plain SVG, no chart library. */
export function WeeklyChart({ weeks }: { weeks: WeekBucket[] }) {
  const W = 720;
  const H = 200;
  const pad = { l: 28, r: 8, t: 10, b: 22 };
  const max = Math.max(4, ...weeks.map((w) => w.saved + w.canceled), ...weeks.map((w) => w.recovered));
  const bw = (W - pad.l - pad.r) / Math.max(1, weeks.length);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const line = weeks.map((w, i) => `${i ? "L" : "M"}${pad.l + i * bw + bw / 2},${y(w.recovered)}`).join(" ");
  const ticks = [0, Math.round(max / 2), max];
  const every = Math.ceil(weeks.length / 8);
  return (
    <figure style={{ margin: 0 }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Saved and cancelled customers and recovered payments per week">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--rule)" strokeDasharray="2 4" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {weeks.map((w, i) => {
          const x = pad.l + i * bw + bw * 0.18;
          const width = bw * 0.64;
          return (
            <g key={w.week}>
              <rect className="g-canceled" x={x} y={y(w.saved + w.canceled)} width={width} height={y(w.saved) - y(w.saved + w.canceled)} rx={2}>
                <title>{`Week of ${w.week}: ${w.canceled} cancelled`}</title>
              </rect>
              <rect className="g-saved" x={x} y={y(w.saved)} width={width} height={H - pad.b - y(w.saved)} rx={2}>
                <title>{`Week of ${w.week}: ${w.saved} saved`}</title>
              </rect>
              {i % every === 0 ? (
                <text x={x + width / 2} y={H - 6} textAnchor="middle">
                  {w.week.slice(5)}
                </text>
              ) : null}
            </g>
          );
        })}
        <path className="g-rec" d={line} />
      </svg>
      <figcaption className="legend">
        <span>
          <i style={{ background: "var(--accent)" }} />
          Saved
        </span>
        <span>
          <i style={{ background: "var(--rule)" }} />
          Cancelled
        </span>
        <span>
          <i style={{ background: "var(--ink)", height: 2, borderRadius: 0 }} />
          Recovered payments
        </span>
      </figcaption>
    </figure>
  );
}

export function Bars({ rows }: { rows: { key: string; label: string; value: number; share: number; note?: string; savedShare?: number }[] }) {
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar" key={r.key}>
          <span>{r.label}</span>
          <span className="track" title={`${Math.round(r.share * 100)}%`}>
            <span className="fill" style={{ display: "block", width: `${Math.max(2, r.share * 100)}%` }} />
          </span>
          <span className="num muted">{r.note ?? r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="muted">{children}</p>;
}

export const fmtDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "–");
export const fmtDateTime = (d: Date) => `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`;
