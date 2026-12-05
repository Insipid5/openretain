import { CreditCard, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { KpiGrid } from "@/components/kpi";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { DunningEditor } from "@/components/settings-forms";
import { requireViewer } from "@/lib/auth";
import { ptsChange, recoveryData, relChange } from "@/lib/data";
import { fmtDay, integer, kpiMoney } from "@/lib/format";
import { MoneyCell } from "@/components/ui/money";
import { resolveRange } from "@/lib/range";
import { pct } from "@/lib/retention/metrics";

export const dynamic = "force-dynamic";
export const metadata = { title: "Failed payments" };

/** "same day", "after 1 day", "after 4 days". */
function afterDays(from: Date, to: Date): string {
  const d = Math.max(0, Math.round((to.getTime() - from.getTime()) / 86_400_000));
  return d === 0 ? "same day" : `after ${d} ${d === 1 ? "day" : "days"}`;
}

export default async function RecoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const v = await requireViewer();
  const range = resolveRange(await searchParams);
  const { rows, fx, totals: t, previous: p, settings, setup } = await recoveryData(range);
  const cur = fx.reporting;
  const vs = range.previousLabel;
  const rel = (a: number, b: number | undefined) => (p && b !== undefined ? relChange(a, b) : null);
  return (
    <>
      <PageHeader editable
        title="Failed payments"
        description="Card payments that failed, and how many came back after Stripe's retries and the recovery emails."
        range={range}
        exportHref={`/api/export?kind=payments&${range.query}`}
      />
      {setup.length && settings.dunningEnabled ? (
        <Notice tone="warn" role="status" data-testid="dunning-setup" className="mb-5">
          <TriangleAlert aria-hidden />
          <span>Recovery emails are not going out yet. Set {setup.join("; ")}. See docs/environment.md.</span>
        </Notice>
      ) : null}
      <KpiGrid
        className="mb-5"
        items={[
          { label: "Recovered", ...kpiMoney(t.recoveredCents, cur), delta: rel(t.recoveredCents, p?.recoveredCents), vs, sub: `${integer(t.recovered)} payments`, hint: "Every failed invoice from this period that was paid later, by any means." },
          { label: "Recovery rate", value: pct(t.recoveryRate), delta: ptsChange(t.recoveryRate, p?.recoveryRate ?? null), deltaKind: "pts", vs, sub: `of ${integer(t.recovered + t.lost)} closed`, hint: "Recovered ÷ (recovered + lost). Open payments are left out until they settle." },
          { label: "Still open", ...kpiMoney(t.atRiskCents, cur), delta: rel(t.atRiskCents, p?.atRiskCents), goodWhen: "down", vs, sub: `${integer(t.open)} payments`, hint: "Stripe is still retrying these, and recovery emails are going out." },
          { label: "Lost", value: integer(t.lost), delta: rel(t.lost, p?.lost), goodWhen: "down", vs, sub: "ended unpaid", hint: "The subscription ended after its last retry without a payment." },
        ]}
      />
      <div className="grid gap-5 xl:gap-6">
        <Panel className="min-w-0">
          <PanelHeader title="Payments" description={`Failed in the ${range.label}, newest first. Click a column to sort.`} />
          <DataTable
            caption="Failed payments"
            testId="payments"
            pageSize={25}
            empty={{
              title: "No failed payments in this range",
              children: "They appear when Stripe sends invoice.payment_failed. The webhook endpoint is on the Install page.",
              icon: <CreditCard />,
              action: (
                <Link href="/install" className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px]">
                  Open Install
                </Link>
              ),
            }}
            columns={[
              { key: "customer", label: "Customer", width: "20%", wrap: true },
              { key: "failed", label: "Failed", hideBelow: "2xl", width: "11%" },
              { key: "why", label: "Why", hideBelow: "4xl", wrap: true },
              { key: "emails", label: "Emails", numeric: true, hideBelow: "3xl", width: "8%" },
              { key: "status", label: "Status", width: "20%", wrap: true },
              { key: "amount", label: "Amount", numeric: true, width: "13%", wrap: true, className: "@xl:whitespace-nowrap" },
            ]}
            rows={rows.map(({ fp, name, email, customerId }) => ({
              id: fp.id,
              cells: {
                customer: {
                  node: customerId ? (
                    <Link href={`/customers/${customerId}`} className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                      {name || email || "Customer"}
                    </Link>
                  ) : (
                    "–"
                  ),
                  sort: (name || email || "").toLowerCase(),
                },
                failed: { node: <span className="text-muted num">{fmtDay(fp.failedAt)}</span>, sort: fp.failedAt.getTime() },
                why: (
                  <span className="line-clamp-2 leading-snug text-fg-2" title={fp.failureReason ?? undefined}>
                    {fp.failureReason ?? "–"}
                  </span>
                ),
                emails: { node: fp.emailsSent, sort: fp.emailsSent },
                status: {
                  node: (
                    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <StatusBadge status={fp.status} />
                      {fp.resolvedAt && fp.status === "recovered" ? <span className="text-[12px] whitespace-nowrap text-muted">{afterDays(fp.failedAt, fp.resolvedAt)}</span> : null}
                    </span>
                  ),
                  sort: fp.status,
                },
                amount: { node: <MoneyCell cents={fp.amountCents} currency={fp.currency} reporting={cur} />, sort: fp.amountCents },
              },
            }))}
          />
        </Panel>
        <Panel className="min-w-0">
          <PanelHeader
            title="Email schedule"
            description={
              <>
                Stripe retries the card (Smart Retries); these emails send the customer a link to Stripe&apos;s update-card page, and the invoice is retried the moment a new card is added.
                Sent by the scheduled job (<code>/api/cron</code>) through Brevo or Resend. Placeholders: <code>{"{name}"}</code> <code>{"{amount}"}</code> <code>{"{link}"}</code>{" "}
                <code>{"{brand}"}</code>.
              </>
            }
          />
          <PanelBody>
            <DunningEditor enabled={settings.dunningEnabled} steps={settings.dunningSteps} readOnly={!v.canEdit} />
          </PanelBody>
        </Panel>
      </div>
    </>
  );
}
