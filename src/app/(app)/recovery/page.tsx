import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { KpiGrid } from "@/components/kpi";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { DunningEditor } from "@/components/settings-forms";
import { requireViewer } from "@/lib/auth";
import { ptsChange, recoveryData, relChange } from "@/lib/data";
import { fmtDate, integer, money } from "@/lib/format";
import { resolveRange } from "@/lib/range";
import { pct } from "@/lib/retention/metrics";

export const dynamic = "force-dynamic";
export const metadata = { title: "Failed payments" };

export default async function RecoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const v = await requireViewer();
  const range = resolveRange(await searchParams);
  const { rows, fx, totals: t, previous: p, settings, setup } = await recoveryData(range);
  const cur = fx.reporting;
  const vs = range.previousLabel;
  const rel = (a: number, b: number | undefined) => (p && b !== undefined ? relChange(a, b) : null);
  return (
    <>
      <PageHeader
        title="Failed payments"
        description="Stripe retries the card (Smart Retries); OpenRetain emails the customer a link to Stripe's update-card page and retries the invoice the moment a new card is added."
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
          { label: "Recovered", value: money(t.recoveredCents, cur), delta: rel(t.recoveredCents, p?.recoveredCents), vs, sub: `${integer(t.recovered)} payments`, hint: "Every failed invoice from this period that was paid later, by any means." },
          { label: "Recovery rate", value: pct(t.recoveryRate), delta: ptsChange(t.recoveryRate, p?.recoveryRate ?? null), deltaKind: "pts", vs, sub: `of ${integer(t.recovered + t.lost)} closed`, hint: "Recovered ÷ (recovered + lost). Open payments are left out until they settle." },
          { label: "Still open", value: money(t.atRiskCents, cur), delta: rel(t.atRiskCents, p?.atRiskCents), goodWhen: "down", vs, sub: `${integer(t.open)} payments`, hint: "Stripe is still retrying these, and recovery emails are going out." },
          { label: "Lost", value: integer(t.lost), delta: rel(t.lost, p?.lost), goodWhen: "down", vs, sub: "ended unpaid", hint: "The subscription ended after its last retry without a payment." },
        ]}
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]">
        <Panel className="min-w-0">
          <PanelHeader title="Payments" description={`Failed in the ${range.label}, newest first. Click a column to sort.`} />
          <DataTable
            caption="Failed payments"
            maxHeight={720}
            empty="No failed payments in this range. They appear when Stripe sends invoice.payment_failed (see Install)."
            columns={[
              { key: "customer", label: "Customer" },
              { key: "failed", label: "Failed", hideOnMobile: true },
              { key: "why", label: "Why", hideOnMobile: true },
              { key: "emails", label: "Emails", numeric: true, hideOnMobile: true },
              { key: "status", label: "Status" },
              { key: "amount", label: "Amount", numeric: true },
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
                failed: { node: <span className="whitespace-nowrap text-muted num">{fmtDate(fp.failedAt)}</span>, sort: fp.failedAt.getTime() },
                why: <span className="text-fg-2">{fp.failureReason ?? "–"}</span>,
                emails: { node: fp.emailsSent, sort: fp.emailsSent },
                status: {
                  node: (
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={fp.status} />
                      {fp.resolvedAt && fp.status === "recovered" ? (
                        <span className="text-[12px] text-muted">after {Math.max(0, Math.round((fp.resolvedAt.getTime() - fp.failedAt.getTime()) / 86_400_000))} d</span>
                      ) : null}
                    </span>
                  ),
                  sort: fp.status,
                },
                amount: { node: money(fp.amountCents, fp.currency), sort: fp.amountCents },
              },
            }))}
          />
        </Panel>
        <Panel className="min-w-0 self-start">
          <PanelHeader
            title="Email schedule"
            description={
              <>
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
