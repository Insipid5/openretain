import { CalendarRange, CreditCard, Gift, Layers, MessageSquareText, Percent, Scale, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { KpiGrid } from "@/components/kpi";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Info } from "@/components/ui/info";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { ptsChange, relChange, whyData } from "@/lib/data";
import { integer, kpiMoney, money } from "@/lib/format";
import { resolveRange } from "@/lib/range";
import { pct } from "@/lib/retention/metrics";
import type { DriverKind } from "@/lib/retention/why";
import { cn } from "@/lib/utils";
import { themeSlots } from "@/themes/slots";

export const dynamic = "force-dynamic";
export const metadata = { title: "Why churn changed" };

const KIND: Record<DriverKind, { label: string; icon: LucideIcon }> = {
  volume: { label: "Volume", icon: Users },
  "save-rate": { label: "Save rate", icon: Percent },
  reason: { label: "Answer", icon: MessageSquareText },
  offer: { label: "Offer", icon: Gift },
  plan: { label: "Plan", icon: Layers },
  recovery: { label: "Recovery", icon: CreditCard },
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

export default async function WhyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const v = await requireViewer();
  const range = resolveRange(await searchParams);
  const [{ current: t, previous: p, drivers: all, receipt, summary, hasPrevious, fx }, { WhyReceipt }] = await Promise.all([whyData(range), themeSlots()]);
  // The ten biggest, and only those worth reading (at least 5% of the biggest effect).
  const top = Math.max(0, ...all.map((d) => Math.abs(d.impactCents)));
  const drivers = all.filter((d) => Math.abs(d.impactCents) >= top * 0.05).slice(0, 10);
  const rest = all.length - drivers.length;
  const cur = fx.reporting;
  const vs = range.previousLabel;
  const rel = (a: number, b: number) => (hasPrevious ? relChange(a, b) : null);
  const max = Math.max(1, ...drivers.map((d) => Math.abs(d.impactCents)));
  const signed = (c: number) => `${c > 0 ? "+" : c < 0 ? "−" : ""}${money(Math.abs(Math.round(c)), cur)}`;
  // Effect on MRR kept (positive is good); the receipt prints it as the change in churn, so its lines add up.
  const change = receipt.nowCents - receipt.beforeCents;

  return (
    <>
      <PageHeader
        title="Why churn changed"
        description={`Net churn (MRR lost minus MRR saved) in the ${range.label} against the ${vs}, on a receipt whose lines add up, then the changes behind it, biggest first.`}
        range={range}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] xl:gap-6">
        {hasPrevious ? (
          <WhyReceipt
            workspace={v.workspaceName}
            from={range.fromDay}
            to={range.toDay}
            prevFrom={iso(range.prevFrom)}
            prevTo={iso(new Date(range.prevTo.getTime() - 1))}
            lines={receipt.lines.map((l) => ({ key: l.key, group: l.group, label: l.label, before: money(l.beforeCents, cur), now: money(l.nowCents, cur), effect: signed(-l.effectCents), effectCents: l.effectCents }))}
            before={(receipt.beforeCents > 0 ? "−" : "") + money(Math.abs(receipt.beforeCents), cur)}
            now={(receipt.nowCents > 0 ? "−" : "") + money(Math.abs(receipt.nowCents), cur)}
            change={signed(-change)}
            changeAbs={money(Math.abs(change), cur)}
            changeCents={change}
            kept={signed(-receipt.keptCents)}
            cost={signed(-receipt.costCents)}
          />
        ) : (
          <Panel>
            <EmptyState icon={<CalendarRange />} title={`No data for the ${vs} yet`}>
              Pick a shorter range, or come back when there is a previous period to compare with.
            </EmptyState>
          </Panel>
        )}
        <div className="grid min-w-0 gap-5">
          <Panel>
            <PanelHeader title="In short" />
            <PanelBody>
              <p className="text-[14px] leading-relaxed text-fg" data-testid="why-summary">
                {summary}
              </p>
            </PanelBody>
          </Panel>
          <KpiGrid
            columns={2}
            items={[
              { label: "Cancel attempts", value: integer(t.sessions), delta: rel(t.sessions, p.sessions), goodWhen: "down", vs, sub: hasPrevious ? `was ${integer(p.sessions)}` : undefined, hint: "Customers who clicked Cancel and opened a cancel flow." },
              { label: "Save rate", value: pct(t.saveRate), delta: ptsChange(t.saveRate, p.saveRate), deltaKind: "pts", vs, sub: hasPrevious ? `was ${pct(p.saveRate)}` : undefined, hint: "Saved ÷ (saved + cancelled). Abandoned visits are not decisions." },
              { label: "Recovery rate", value: pct(t.recoveryRate), delta: ptsChange(t.recoveryRate, p.recoveryRate), deltaKind: "pts", vs, sub: hasPrevious ? `was ${pct(p.recoveryRate)}` : undefined, hint: "Failed payments recovered ÷ (recovered + lost)." },
              {
                label: "Payments recovered",
                short: "Recovered",
                ...kpiMoney(t.recoveredCents, cur),
                delta: rel(t.recoveredCents, p.recoveredCents),
                vs,
                sub: hasPrevious ? `was ${money(p.recoveredCents, cur)}` : undefined,
                hint: "Failed invoices from this period that were paid later. One-off amounts, so they are not part of the MRR receipt.",
              },
            ]}
          />
        </div>
      </div>

      <Panel className="mt-5 xl:mt-6">
        <PanelHeader
          title="The changes behind it"
          description="Each change in MRR per month, in one unit so they can be ranked. They overlap (more attempts on one plan is also more volume), so unlike the receipt they do not add up. Hover the (i) for the sentence."
        />
        {drivers.length ? (
          <div className="@container">
            <div className="hidden grid-cols-[28px_minmax(0,1fr)_88px_88px_104px_168px] items-center gap-4 border-b border-border px-5 pb-2 text-muted label @3xl:grid" aria-hidden>
              <span />
              <span>What moved</span>
              <span className="text-right">Before</span>
              <span className="text-right">Now</span>
              <span className="text-right">Effect / mo</span>
              <span className="text-center">Cost · kept</span>
            </div>
            <ol className="grid" data-testid="why-drivers">
              {drivers.map((d, i) => {
                const k = KIND[d.kind];
                const Icon = k.icon;
                const up = d.impactCents > 0;
                const w = Math.max(2, (Math.abs(d.impactCents) / max) * 50);
                return (
                  <li
                    key={d.key}
                    className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-t border-border px-5 py-3 first:border-t-0 @3xl:grid-cols-[28px_minmax(0,1fr)_88px_88px_104px_168px]"
                  >
                    <span className="grid size-7 place-items-center rounded-full bg-surface-2 text-[12px] font-semibold text-fg-2 ring-1 ring-border num" aria-hidden>
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <span className="mb-1 flex w-fit items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 align-[1px] text-[11px] text-muted ring-1 ring-border label @3xl:mr-2 @3xl:mb-0 @3xl:inline-flex">
                        <Icon className="size-3" aria-hidden />
                        {k.label}
                      </span>
                      <span className="font-medium text-fg">{d.title}</span>
                      <Info className="ml-1.5 text-muted" label="What happened">
                        {d.sentence}
                      </Info>
                      <span className="mt-0.5 block text-[12px] text-muted num @3xl:hidden">
                        {d.before} → {d.after}
                      </span>
                    </div>
                    <span className="hidden text-right text-[12.5px] text-muted num @3xl:block">{d.before}</span>
                    <span className="hidden text-right text-[12.5px] text-fg num @3xl:block">{d.after}</span>
                    <span className={cn("text-right text-[13px] font-semibold num", up ? "text-good" : "text-bad")}>{signed(d.impactCents)}</span>
                    <span className="relative col-span-2 col-start-2 h-2.5 @3xl:col-span-1 @3xl:col-start-auto" aria-hidden>
                      <span className="absolute inset-y-[-3px] left-1/2 w-px bg-border-strong" />
                      <span
                        className={cn("absolute inset-y-0 rounded-full", up ? "left-1/2 bg-good" : "right-1/2 bg-bad")}
                        style={{ width: `${w}%` }}
                      />
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <EmptyState icon={hasPrevious ? <Scale /> : <CalendarRange />} title={hasPrevious ? "Nothing moved enough to explain" : `No data for the ${vs} yet`}>
            {hasPrevious ? "The two periods look alike: no change in volume, answers, offers, plans or recovery stands out." : "Pick a shorter range, or come back when there is a previous period to compare with."}
          </EmptyState>
        )}
        {drivers.length && rest > 0 ? <p className="border-t border-border px-5 py-3 text-[12.5px] text-muted">{rest} smaller {rest === 1 ? "change" : "changes"} left out.</p> : null}
        <details className="border-t border-border px-5 py-3 text-[12.5px] leading-relaxed text-muted">
          <summary className="cursor-pointer font-medium text-fg-2">How it is worked out</summary>
          <div className="mt-2 grid max-w-[90ch] gap-2">
            <p>
              <strong className="text-fg-2">Receipt</strong>: MRR saved (per kind of offer) minus MRR lost (per survey answer), each cancel flow counted once, so the lines add up to the change exactly.
            </p>
            <p>
              <strong className="text-fg-2">Volume</strong>: the change in cancel attempts × the share that cancelled before × MRR per attempt. <strong className="text-fg-2">Save rate</strong>: the change in rate × decisions now × MRR per decision.{" "}
              <strong className="text-fg-2">Answers</strong> and <strong className="text-fg-2">offers</strong> work the same way per answer and per offer (offers shown at least 10 times in both periods). <strong className="text-fg-2">Plans</strong>: MRR lost on that plan now minus before.{" "}
              <strong className="text-fg-2">Recovery</strong>: the change in recovery rate × the MRR of the closed failed payments (an annual invoice counts as a twelfth a month). It is outside the cancel flows, so it is ranked here but is not part of the receipt or of the net figure in the summary.
            </p>
            <p>
              Read the answers themselves in{" "}
              <Link href={`/feedback?${range.query}`} className="text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                Feedback
              </Link>
              .
            </p>
          </div>
        </details>
      </Panel>
    </>
  );
}
