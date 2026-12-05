import { CalendarX2, DoorOpen, Gift, MessageSquareText, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { chartWeekly } from "@/components/charts/buckets";
import { DailyChart } from "@/components/charts/daily-chart";
import { KpiGrid } from "@/components/kpi";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bars } from "@/components/ui/bars";
import { DataTable } from "@/components/ui/data-table";
import { MoneyCell } from "@/components/ui/money";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { holdoutData, ptsChange, realizedData, relChange, retentionOverview, saveDurability } from "@/lib/data";
import { stillActive } from "@/components/durability";
import { IncrementalPanel } from "@/components/holdout-panel";
import { fmtDateTime, integer, money, moneyCell, kpiMoney } from "@/lib/format";
import { resolveRange } from "@/lib/range";
import { pct } from "@/lib/retention/metrics";
import { CHART_STYLE } from "@/themes/registry";
import { currentTheme } from "@/themes/server";
import { HERO_PLACEMENT, themeSlots } from "@/themes/slots";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview" };

const OFFER_LABEL: Record<string, string> = { discount: "Discount", pause: "Pause", switch_plan: "Plan switch", extend_trial: "Longer trial", contact: "Talk to us" };

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const v = await requireViewer();
  const range = resolveRange(await searchParams);
  const [{ fx, started, totals: t, previous: p, accepted, prevAccepted, prevShown, recoverDays, prevRecoverDays, daily, reasons, offers, recent }, { theme }, { OverviewHero }, durability, real, holdout] = await Promise.all([
    retentionOverview(range),
    currentTheme(),
    themeSlots(),
    saveDurability(),
    realizedData(),
    holdoutData(),
  ]);
  const durable = stillActive(durability.overall, 90);
  const cur = fx.reporting;
  const vs = range.previousLabel;
  const hasPrev = p.sessions + p.failed > 0;
  const rel = (a: number, b: number) => (hasPrev ? relChange(a, b) : null);
  const shown = offers.reduce((n, o) => n + o.shown, 0);

  const hero = (
    <OverviewHero
      workspace={v.workspaceName}
      from={range.fromDay}
      to={range.toDay}
      days={range.days}
      currency={cur}
      previousLabel={vs}
      attempts={t.sessions}
      saved={t.saved}
      canceled={t.canceled}
      abandoned={t.abandoned}
      savedMrr={money(t.savedMrrCents, cur)}
      lostMrr={t.lostMrrCents ? `−${money(t.lostMrrCents, cur)}` : money(0, cur)}
      recovered={t.byCause.openretain.count}
      recoveredAmount={money(t.byCause.openretain.cents, cur)}
      recoveredAll={t.recovered}
      atRisk={money(t.atRiskCents, cur)}
      openPayments={t.open}
      saveRate={t.saveRate}
      saveRateDelta={ptsChange(t.saveRate, p.saveRate)}
      topReasons={reasons.slice(0, 3).map((r) => ({ label: r.label, count: r.count, share: r.share }))}
      daily={daily}
    />
  );

  const chart = (
    <Panel>
      <PanelHeader
        title={chartWeekly(daily, range.days > 120).weekly ? "Week by week" : "Day by day"}
        description={`${integer(t.saved)} customers kept and ${integer(t.canceled)} cancelled; ${integer(t.recovered)} failed payments recovered, ${integer(t.byCause.openretain.count)} of them after an OpenRetain email or card update (attributed).`}
      />
      <div className="pb-4">
        <DailyChart data={daily} style={CHART_STYLE[theme]} weekly={range.days > 120} />
      </div>
    </Panel>
  );

  // The slip already prints MRR saved, save rate, attempts, recoveries and the money at risk: the cards add
  // what it does not have.
  const perSave = t.saved ? t.savedMrrCents / t.saved : null;
  const prevPerSave = p.saved ? p.savedMrrCents / p.saved : null;
  const takeRate = shown ? accepted / shown : null;
  const prevTake = prevShown && prevAccepted !== null ? prevAccepted / prevShown : null;
  const days = (d: number | null) => (d === null ? "–" : `${d < 10 ? d.toFixed(1) : Math.round(d)} ${d === 1 ? "day" : "days"}`);
  const kpis = (
    <KpiGrid
      columns={3}
      // Beside the hero (lg, hero first): the cards share its height, so both columns end together.
      className={HERO_PLACEMENT[theme] === "side" ? "lg:max-xl:h-full lg:max-xl:auto-rows-fr" : undefined}
      items={[
        {
          label: "MRR per save",
          ...(perSave === null ? { value: "–" } : kpiMoney(perSave, cur)),
          delta: perSave !== null && prevPerSave !== null && hasPrev ? relChange(perSave, prevPerSave) : null,
          vs,
          testId: "mrr-per-save",
          hint: "Projected: MRR saved ÷ customers kept, what one save is worth a month after the offer if the customer stays. The realized panel shows what Stripe collected.",
        },
        {
          label: "Offer take rate",
          value: pct(takeRate),
          delta: hasPrev ? ptsChange(takeRate, prevTake) : null,
          deltaKind: "pts",
          vs,
          sub: `${integer(accepted)} of ${integer(shown)} offers`,
          hint: "Offers taken ÷ offers shown, over cancel flows in this range that showed a save offer (discount, pause, plan switch, longer trial or a call).",
        },
        {
          label: "Still active after 90 days",
          short: "Active at 90d",
          value: durable.value,
          sub: durable.sub,
          testId: "still-active-90",
          hint: "Of the customers who took an offer at least 90 days ago (any date, not only this range), the share whose subscription is still live. The flow pages show 30 and 180 days and each offer.",
        },
        {
          label: "Failed payments",
          value: integer(t.failed),
          delta: rel(t.failed, p.failed),
          goodWhen: "down",
          vs,
          hint: "Invoices that failed in this range, recovered or not.",
        },
        {
          label: "Recovery rate",
          value: pct(t.recoveryRate),
          delta: ptsChange(t.recoveryRate, p.recoveryRate),
          deltaKind: "pts",
          vs,
          hint: "Attributed: recovered ÷ (recovered + lost), over failed payments that are closed and not in the holdout group. Open ones are left out until they settle. What OpenRetain adds over Stripe's retries alone is in the Incremental panel.",
        },
        {
          label: "Days to recover",
          short: "To recover",
          value: days(recoverDays),
          delta: hasPrev && recoverDays !== null && prevRecoverDays ? relChange(recoverDays, prevRecoverDays) : null,
          goodWhen: "down",
          vs,
          hint: "Median time from a failed payment to its recovery, over the payments recovered in this range.",
        },
      ]}
    />
  );

  const why = (
    <Panel>
      <PanelHeader
        title="Why customers cancel"
        description="Answers to the exit survey; the green part was saved."
        actions={
          <Link href={`/feedback?${range.query}`} className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
            Read the feedback
          </Link>
        }
      />
      <PanelBody>
        {reasons.length ? (
          <Bars rows={reasons.map((r) => ({ key: r.id, label: r.label, share: r.share, savedShare: r.count ? (r.saved / r.count) * r.share : 0, note: `${r.count} · ${r.saved} saved` }))} />
        ) : (
          <EmptyState compact icon={<MessageSquareText />} title="No answers in this range">
            They appear here as soon as a customer opens a cancel flow.
          </EmptyState>
        )}
      </PanelBody>
    </Panel>
  );

  const offerTable = (
    <Panel>
      <PanelHeader title="Offers" description="How often each kind of offer was shown, taken, and the MRR it kept." />
      <DataTable
        caption="Offers"
        initialSort={{ key: "accepted", dir: "desc" }}
        empty={{ title: "No offers shown yet", children: "Each answer in a cancel flow can lead to an offer: a discount, a pause, a plan switch or a call.", icon: <Gift /> }}
        columns={[
          { key: "offer", label: "Offer" },
          { key: "shown", label: "Shown", numeric: true, hideBelow: "lg" },
          { key: "accepted", label: "Accepted", numeric: true, hideBelow: "md" },
          { key: "rate", label: "Rate", numeric: true },
          { key: "kept", label: "MRR kept", numeric: true },
        ]}
        rows={offers.map((o) => ({
          id: o.kind,
          cells: {
            offer: { node: <span className="font-medium text-fg">{OFFER_LABEL[o.kind] ?? o.kind}</span>, sort: OFFER_LABEL[o.kind] ?? o.kind },
            shown: { node: integer(o.shown), sort: o.shown },
            accepted: { node: integer(o.accepted), sort: o.accepted },
            rate: { node: pct(o.rate), sort: o.rate },
            // A call keeps no MRR by itself: the customer is still deciding, so a dash reads better than $0.00.
            kept:
              o.kind === "contact"
                ? { node: <span className="text-muted" title="A call does not change the subscription by itself: what it keeps shows in MRR saved once the customer stays.">–</span>, sort: -1 }
                : { node: moneyCell(o.savedMrrCents, cur), sort: o.savedMrrCents },
          },
        }))}
      />
    </Panel>
  );

  const r = real.result;
  const realizedPanel = (
    <Panel data-testid="realized-revenue">
      <PanelHeader
        title="Revenue from saves, realized"
        description={
          real.since
            ? `What Stripe collected from saved customers after the save, less refunds, until they cancelled. Every save since ${real.since.toISOString().slice(0, 10)}, whatever the range above.`
            : "What Stripe collected from saved customers after the save, less refunds, until they cancelled. Starts with the first paid invoice OpenRetain receives (invoice.paid)."
        }
      />
      <PanelBody>
        {r && r.saves ? (
          <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div>
              <dt className="text-[12.5px] text-muted">Net per save</dt>
              <dd className="text-[22px] font-semibold tabular-nums text-fg" data-testid="realized-per-save">
                {money(r.perSaveCents ?? 0, cur)}
              </dd>
              <dd className="text-[12.5px] text-muted">
                over {r.avgMonths === null ? "–" : r.avgMonths.toFixed(1)} months on average
              </dd>
            </div>
            <div>
              <dt className="text-[12.5px] text-muted">Collected after saves</dt>
              <dd className="text-[22px] font-semibold tabular-nums text-fg">{money(r.collectedCents, cur)}</dd>
              <dd className="text-[12.5px] text-muted">paid invoices, at the discounted price where there was one</dd>
            </div>
            <div>
              <dt className="text-[12.5px] text-muted">Refunded</dt>
              <dd className="text-[22px] font-semibold tabular-nums text-fg">{money(r.refundedCents, cur)}</dd>
              <dd className="text-[12.5px] text-muted">net {money(r.netCents, cur)}</dd>
            </div>
            <div>
              <dt className="text-[12.5px] text-muted">Saves counted</dt>
              <dd className="text-[22px] font-semibold tabular-nums text-fg">{integer(r.saves)}</dd>
              <dd className="text-[12.5px] text-muted">
                {integer(r.churned)} cancelled later; their revenue stops there
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-[13px] text-fg-2">No saves since payments began to be recorded.</p>
        )}
      </PanelBody>
    </Panel>
  );

  const latest = (
    <Panel>
      <PanelHeader title="Latest cancel flows" description="The eight most recent customers who clicked Cancel." />
      <DataTable
        caption="Latest cancel flows"
        empty={{
          title: "No cancel flows in this range",
          children: "They appear here as soon as a customer clicks Cancel. Add the embed script to your cancel button to start.",
          icon: <DoorOpen />,
          action: (
            <Link href="/install" className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
              Open Install
            </Link>
          ),
        }}
        columns={[
          { key: "customer", label: "Customer" },
          { key: "when", label: "When", hideBelow: "2xl" },
          { key: "answer", label: "Answer", hideBelow: "3xl" },
          { key: "offer", label: "Offer", hideBelow: "4xl" },
          { key: "outcome", label: "Outcome" },
          { key: "mrr", label: "MRR", numeric: true },
        ]}
        rows={recent.map((s) => ({
          id: s.ref,
          cells: {
            customer: {
              node: s.customerId ? (
                <Link href={`/customers/${s.customerId}`} className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                  {s.customerName ?? "Customer"}
                </Link>
              ) : (
                "–"
              ),
              sort: s.customerName ?? "",
            },
            when: { node: <span className="text-muted num">{fmtDateTime(s.startedAt)}</span>, sort: s.startedAt.getTime() },
            answer: (
              <span className="block max-w-[28ch] truncate" title={s.reasonLabel ?? undefined}>
                {s.reasonLabel ?? "–"}
              </span>
            ),
            offer: s.offerKind ? (OFFER_LABEL[s.offerKind] ?? s.offerKind) : "–",
            outcome: { node: <StatusBadge status={s.outcome} />, sort: s.outcome ?? "" },
            mrr: { node: <MoneyCell cents={s.mrrCents} currency={s.currency} reporting={cur} />, sort: s.mrrCents },
          },
        }))}
      />
    </Panel>
  );

  const side = HERO_PLACEMENT[theme] === "side";
  return (
    <>
      <PageHeader
        title="Overview"
        description={`Cancel flows and failed payments, ${range.label}, in ${cur}. Changes are against the ${vs}.`}
        range={range}
        exportHref={`/api/export?kind=daily&${range.query}`}
      />
      {t.unconverted.length ? (
        <Notice tone="bad" role="status" className="mb-5">
          <TriangleAlert aria-hidden />
          Add a rate for {t.unconverted.join(", ")} in Settings: those amounts are left out of the totals.
        </Notice>
      ) : null}
      {!started ? (
        <Panel className="overflow-hidden" data-testid="welcome">
          <div className="grid gap-6 px-6 py-8 sm:px-8 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div className="max-w-[60ch]">
              <p className="text-muted label">Getting started</p>
              <h2 className="mt-1.5 text-[26px] leading-tight text-ink display">Waiting for your first cancel attempt</h2>
              <p className="mt-2 text-[14px] leading-relaxed text-fg-2">
                Add the embed script to your cancel button and connect Stripe. The first customer who clicks Cancel shows up here with their answer, the offer they saw and what they decided.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Button asChild size="lg">
                <Link href="/install">Open Install</Link>
              </Button>
              <Button asChild variant="quiet" size="lg">
                <Link href="/flows">Preview a cancel flow</Link>
              </Button>
            </div>
          </div>
        </Panel>
      ) : t.sessions + t.failed === 0 ? (
        // A range with nothing in it: say so, instead of a slip of zeros and eight $0.00 cards.
        <Panel data-testid="empty-range">
          <EmptyState icon={<CalendarX2 />} title={`Nothing in ${range.preset ? "the " : ""}${range.label}`} action={
            <Button asChild variant="quiet">
              <Link href="/">Show the last 30 days</Link>
            </Button>
          }>
            No cancel flows and no failed payments in this range. Pick a later range, or go back to the last 30 days.
          </EmptyState>
        </Panel>
      ) : null}
      {started && t.sessions + t.failed > 0 ? <IncrementalPanel cancel={holdout.cancel} recovery={holdout.recovery} /> : null}
      {!started || t.sessions + t.failed === 0 ? null : side ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)] lg:[grid-template-areas:'hero_kpis'_'chart_chart'] xl:grid-cols-[minmax(0,370px)_minmax(0,1fr)] xl:grid-rows-[auto_1fr] xl:gap-6 xl:[grid-template-areas:'hero_chart'_'hero_kpis']">
          <div className="lg:[grid-area:hero] xl:sticky xl:top-6 xl:self-start">{hero}</div>
          <div className="min-w-0 lg:[grid-area:chart]">{chart}</div>
          <div className="min-w-0 lg:[grid-area:kpis]">{kpis}</div>
        </div>
      ) : (
        <div className="grid gap-5">
          {hero}
          {kpis}
          {chart}
        </div>
      )}
      {started && t.sessions + t.failed === 0 ? null : (
        <>
          <div className="mt-5 grid gap-5 xl:mt-6 xl:grid-cols-2 xl:gap-6">
            {why}
            {offerTable}
          </div>
          <div className="mt-5 xl:mt-6">{realizedPanel}</div>
          <div className="mt-5 xl:mt-6">{latest}</div>
        </>
      )}
    </>
  );
}
