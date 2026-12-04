import { ArrowRight, CalendarRange, CreditCard, Gift, Layers, MessageSquareText, Percent, Scale, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { KpiGrid } from "@/components/kpi";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { ptsChange, relChange, whyData } from "@/lib/data";
import { integer, money } from "@/lib/format";
import { resolveRange } from "@/lib/range";
import { pct } from "@/lib/retention/metrics";
import type { DriverKind } from "@/lib/retention/why";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Why churn changed" };

const KIND: Record<DriverKind, { label: string; icon: LucideIcon }> = {
  volume: { label: "Volume", icon: Users },
  "save-rate": { label: "Save rate", icon: Percent },
  reason: { label: "Survey answer", icon: MessageSquareText },
  offer: { label: "Offer", icon: Gift },
  plan: { label: "Plan", icon: Layers },
  recovery: { label: "Recovery", icon: CreditCard },
};

export default async function WhyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireViewer();
  const range = resolveRange(await searchParams);
  const { current: t, previous: p, drivers: all, summary, hasPrevious, fx } = await whyData(range);
  // The ten biggest, and only those worth reading (at least 5% of the biggest effect).
  const top = Math.max(0, ...all.map((d) => Math.abs(d.impactCents)));
  const drivers = all.filter((d) => Math.abs(d.impactCents) >= top * 0.05).slice(0, 10);
  const rest = all.length - drivers.length;
  const cur = fx.reporting;
  const vs = range.previousLabel;
  const rel = (a: number, b: number) => (hasPrevious ? relChange(a, b) : null);
  const max = Math.max(1, ...drivers.map((d) => Math.abs(d.impactCents)));
  const good = drivers.filter((d) => d.impactCents > 0).reduce((s, d) => s + d.impactCents, 0);
  const bad = drivers.filter((d) => d.impactCents < 0).reduce((s, d) => s + d.impactCents, 0);

  return (
    <>
      <PageHeader
        title="Why churn changed"
        description={`The ${range.label} against the ${vs}, explained: what moved, and how much MRR each change kept or cost, biggest effect first.`}
        range={range}
      />
      <KpiGrid
        className="mb-5"
        items={[
          { label: "Cancel attempts", value: integer(t.sessions), delta: rel(t.sessions, p.sessions), goodWhen: "down", vs, sub: hasPrevious ? `was ${integer(p.sessions)}` : undefined },
          { label: "Save rate", value: pct(t.saveRate), delta: ptsChange(t.saveRate, p.saveRate), deltaKind: "pts", vs, sub: hasPrevious ? `was ${pct(p.saveRate)}` : undefined },
          { label: "MRR saved", value: money(t.savedMrrCents, cur), delta: rel(t.savedMrrCents, p.savedMrrCents), vs, sub: hasPrevious ? `was ${money(p.savedMrrCents, cur)}` : undefined },
          { label: "MRR lost", value: money(t.lostMrrCents, cur), delta: rel(t.lostMrrCents, p.lostMrrCents), goodWhen: "down", vs, sub: hasPrevious ? `was ${money(p.lostMrrCents, cur)}` : undefined },
          {
            label: "Recovery rate",
            value: pct(t.recoveryRate),
            delta: ptsChange(t.recoveryRate, p.recoveryRate),
            deltaKind: "pts",
            vs,
            sub: hasPrevious ? `was ${pct(p.recoveryRate)}` : undefined,
            hint: "Failed payments recovered ÷ (recovered + lost).",
          },
          { label: "Payments recovered", short: "Recovered", value: money(t.recoveredCents, cur), delta: rel(t.recoveredCents, p.recoveredCents), vs, sub: hasPrevious ? `was ${money(p.recoveredCents, cur)}` : undefined },
        ]}
        columns={3}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
        <Panel className="min-w-0">
          <PanelHeader title="Drivers" description="Each change in MRR per month, in the same unit so they can be compared. Green kept MRR, red cost it." />
          {drivers.length ? (
            <ol className="grid" data-testid="why-drivers">
              {drivers.map((d, i) => {
                const k = KIND[d.kind];
                const Icon = k.icon;
                const up = d.impactCents > 0;
                return (
                  <li key={d.key} className="grid grid-cols-[28px_minmax(0,1fr)] gap-3 border-t border-border px-5 py-3.5 first:border-t-0 sm:grid-cols-[28px_minmax(0,1fr)_auto]">
                    <span className="grid size-7 place-items-center rounded-full bg-surface-2 text-[12px] font-semibold text-fg-2 ring-1 ring-border num" aria-hidden>
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted label">
                          <Icon className="size-3.5" aria-hidden />
                          {k.label}
                        </span>
                        <span className="font-medium text-fg">{d.title}</span>
                        <span className="inline-flex items-center gap-1 text-[12.5px] text-muted num">
                          {d.before}
                          <ArrowRight className="size-3" aria-label="to" />
                          {d.after}
                        </span>
                      </div>
                      <p className="mt-1 text-[13.5px] leading-snug text-fg-2">{d.sentence}</p>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                        <div className={cn("h-full rounded-full", up ? "bg-[var(--chart-recovered)]" : "bg-[var(--chart-canceled)]")} style={{ width: `${Math.max(2, (Math.abs(d.impactCents) / max) * 100)}%` }} />
                      </div>
                    </div>
                    <div className="col-start-2 sm:col-start-3 sm:text-right">
                      <Badge tone={up ? "good" : "bad"} className="num">
                        {up ? "+" : "−"}
                        {money(Math.abs(Math.round(d.impactCents)), cur)}/mo
                      </Badge>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : null}
          {drivers.length && rest > 0 ? <p className="border-t border-border px-5 py-3 text-[12.5px] text-muted">{rest} smaller {rest === 1 ? "change" : "changes"} left out.</p> : null}
          {drivers.length ? null : (
            <EmptyState icon={hasPrevious ? <Scale /> : <CalendarRange />} title={hasPrevious ? "Nothing moved enough to explain" : `No data for the ${vs} yet`}>
              {hasPrevious ? "The two periods look alike: no change in volume, answers, offers, plans or recovery stands out." : "Pick a shorter range, or come back when there is a previous period to compare with."}
            </EmptyState>
          )}
        </Panel>
        <div className="order-first grid min-w-0 gap-5 xl:order-none">
          <Panel>
            <PanelHeader title="In short" />
            <PanelBody>
              <p className="text-[14px] leading-relaxed text-fg" data-testid="why-summary">
                {summary}
              </p>
              {drivers.length ? (
                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4">
                  <div>
                    <dt className="text-muted label">Changes that kept MRR</dt>
                    <dd className="mt-0.5 text-[18px] font-semibold text-good num">+{money(Math.round(good), cur)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted label">Changes that cost MRR</dt>
                    <dd className="mt-0.5 text-[18px] font-semibold text-bad num">−{money(Math.abs(Math.round(bad)), cur)}</dd>
                  </div>
                </dl>
              ) : null}
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="How it is worked out" />
            <PanelBody className="grid gap-2 text-[12.5px] leading-relaxed text-muted">
              <p>
                <strong className="text-fg-2">Volume</strong>: the change in cancel attempts × the share that cancelled before × MRR per attempt.{" "}
                <strong className="text-fg-2">Save rate</strong>: the change in rate × decisions now × MRR per decision.
              </p>
              <p>
                <strong className="text-fg-2">Answers</strong> and <strong className="text-fg-2">offers</strong> work the same way per answer and per offer (offers shown at least 10 times in both periods).{" "}
                <strong className="text-fg-2">Plans</strong>: MRR lost on that plan now minus before. <strong className="text-fg-2">Recovery</strong>: the change in recovery rate × the amount of closed failed payments.
              </p>
              <p>
                The effects overlap (more attempts on one plan is also more volume), so they do not add up to one total. Read the answers in{" "}
                <Link href={`/feedback?${range.query}`} className="text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                  Feedback
                </Link>
                .
              </p>
            </PanelBody>
          </Panel>
        </div>
      </div>
    </>
  );
}
