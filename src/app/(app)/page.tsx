import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { DailyChart } from "@/components/charts/daily-chart";
import { KpiGrid } from "@/components/kpi";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Bars } from "@/components/ui/bars";
import { DataTable } from "@/components/ui/data-table";
import { Empty, Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { ptsChange, relChange, retentionOverview } from "@/lib/data";
import { fmtDateTime, integer, money } from "@/lib/format";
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
  const [{ fx, totals: t, previous: p, accepted, prevAccepted, daily, reasons, offers, recent }, { theme }, { OverviewHero }] = await Promise.all([
    retentionOverview(range),
    currentTheme(),
    themeSlots(),
  ]);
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
      recovered={t.recovered}
      recoveredAmount={money(t.recoveredCents, cur)}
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
        title={range.days > 120 ? "Week by week" : "Day by day"}
        description={`${integer(t.saved)} customers kept and ${integer(t.canceled)} cancelled; ${integer(t.recovered)} failed payments recovered.`}
      />
      <div className="pb-4">
        <DailyChart data={daily} style={CHART_STYLE[theme]} weekly={range.days > 120} />
      </div>
    </Panel>
  );

  const kpis = (
    <KpiGrid
      items={[
        {
          label: "MRR saved",
          value: money(t.savedMrrCents, cur),
          delta: rel(t.savedMrrCents, p.savedMrrCents),
          vs,
          testId: "saved-mrr",
          hint: "MRR still billed after the offer: discounts at the discounted price, pauses and trials at the price they resume at, “talk to us” clicks at zero.",
        },
        {
          label: "Save rate",
          value: pct(t.saveRate),
          delta: ptsChange(t.saveRate, p.saveRate),
          deltaKind: "pts",
          vs,
          hint: "Customers kept out of those who decided: saved ÷ (saved + cancelled). Abandoned visits are not decisions.",
        },
        { label: "Cancel attempts", value: integer(t.sessions), delta: rel(t.sessions, p.sessions), goodWhen: "down", vs, hint: "Customers who clicked Cancel and opened a cancel flow." },
        {
          label: "Offers accepted",
          value: integer(accepted),
          delta: hasPrev && prevAccepted !== null ? relChange(accepted, prevAccepted) : null,
          vs,
          hint: `Save offers taken (discount, pause, plan switch, longer trial, a call): ${integer(accepted)} of ${integer(shown)} shown.`,
        },
        {
          label: "Payments recovered",
          value: money(t.recoveredCents, cur),
          delta: rel(t.recoveredCents, p.recoveredCents),
          vs,
          hint: "Failed invoices from this period that were paid later: by a Stripe retry, a new card or a recovery email.",
        },
        {
          label: "Recovery rate",
          value: pct(t.recoveryRate),
          delta: ptsChange(t.recoveryRate, p.recoveryRate),
          deltaKind: "pts",
          vs,
          hint: "Recovered ÷ (recovered + lost), over failed payments that are closed. Open ones are left out until they settle.",
        },
        { label: "At-risk revenue", short: "At risk", value: money(t.atRiskCents, cur), delta: rel(t.atRiskCents, p.atRiskCents), goodWhen: "down", vs, hint: `${integer(t.open)} failed payments from this period are still open.` },
        { label: "Abandoned", value: integer(t.abandoned), delta: rel(t.abandoned, p.abandoned), goodWhen: "down", vs, hint: "Cancel flows closed without a decision for two hours. The subscription stays as it was." },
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
          <Empty>No answers yet. They appear here as soon as a customer opens a cancel flow.</Empty>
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
        empty="No offers shown yet."
        columns={[
          { key: "offer", label: "Offer" },
          { key: "shown", label: "Shown", numeric: true },
          { key: "accepted", label: "Accepted", numeric: true },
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
            kept: { node: money(o.savedMrrCents, cur), sort: o.savedMrrCents },
          },
        }))}
      />
    </Panel>
  );

  const latest = (
    <Panel>
      <PanelHeader title="Latest cancel flows" description="The eight most recent customers who clicked Cancel." />
      <DataTable
        caption="Latest cancel flows"
        empty={
          <>
            Nothing yet. Add the embed script from <Link href="/install" className="underline">Install</Link> to your cancel button.
          </>
        }
        columns={[
          { key: "customer", label: "Customer" },
          { key: "when", label: "When", hideOnMobile: true },
          { key: "answer", label: "Answer", hideOnMobile: true },
          { key: "offer", label: "Offer", hideOnMobile: true },
          { key: "outcome", label: "Outcome" },
          { key: "mrr", label: "MRR", numeric: true },
        ]}
        rows={recent.map((s) => ({
          id: s.id,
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
            answer: s.reasonLabel ?? "–",
            offer: s.offerKind ? (OFFER_LABEL[s.offerKind] ?? s.offerKind) : "–",
            outcome: { node: <StatusBadge status={s.outcome} />, sort: s.outcome ?? "" },
            mrr: { node: money(s.mrrCents, s.currency), sort: s.mrrCents },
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
      {side ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)] lg:[grid-template-areas:'chart_chart'_'hero_kpis'] xl:grid-cols-[minmax(0,370px)_minmax(0,1fr)] xl:grid-rows-[auto_1fr] xl:gap-6 xl:[grid-template-areas:'hero_chart'_'hero_kpis']">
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
      <div className="mt-5 grid gap-5 lg:grid-cols-2 xl:mt-6 xl:gap-6">
        {why}
        {offerTable}
      </div>
      <div className="mt-5 xl:mt-6">{latest}</div>
    </>
  );
}
