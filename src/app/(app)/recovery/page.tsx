import Link from "next/link";
import { DunningEditor } from "@/components/settings-forms";
import { requireViewer } from "@/lib/auth";
import { parseRange, recoveryData } from "@/lib/data";
import { pct } from "@/lib/retention/metrics";
import { fmtDate, money, RangeTabs } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Failed payments" };

export default async function RecoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const v = await requireViewer();
  const range = parseRange((await searchParams).range);
  const { rows, fx, totals: t, settings, setup } = await recoveryData(range);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Failed payments</h1>
          <p className="muted" style={{ margin: 0 }}>
            Stripe retries the card (Smart Retries); OpenRetain emails the customer a link to Stripe&apos;s update-card page and retries the invoice the moment a new card is added. Recovered counts every failed invoice that was paid later, by any means.
          </p>
        </div>
        <RangeTabs path="/recovery" range={range} />
      </div>
      {setup.length && settings.dunningEnabled ? (
        <p className="error" role="status" data-testid="dunning-setup">
          Recovery emails are not going out yet. Set {setup.join("; ")}. See docs/environment.md.
        </p>
      ) : null}
      <div className="grid">
        <div className="panel kpi hero">
          <div className="muted">Recovered</div>
          <div className="v">{money(t.recoveredCents, fx.reporting)}</div>
          <div className="sub">{t.recovered} payments</div>
        </div>
        <div className="panel kpi">
          <div className="muted">Recovery rate</div>
          <div className="v">{pct(t.recoveryRate)}</div>
          <div className="sub">of {t.recovered + t.lost} closed</div>
        </div>
        <div className="panel kpi">
          <div className="muted">Still open</div>
          <div className="v">{money(t.atRiskCents, fx.reporting)}</div>
          <div className="sub">{t.open} payments</div>
        </div>
        <div className="panel kpi">
          <div className="muted">Lost</div>
          <div className="v">{t.lost}</div>
          <div className="sub">subscription ended unpaid</div>
        </div>
      </div>
      <section className="panel">
        <h2>Payments</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Failed</th>
                <th>Customer</th>
                <th>Why</th>
                <th className="num">Emails</th>
                <th>Status</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ fp, name, email, customerId }) => (
                <tr key={fp.id}>
                  <td className="mono">{fmtDate(fp.failedAt)}</td>
                  <td>{customerId ? <Link href={`/customers/${customerId}`}>{name || email || "Customer"}</Link> : "–"}</td>
                  <td className="muted">{fp.failureReason ?? "–"}</td>
                  <td className="num">{fp.emailsSent}</td>
                  <td>
                    <span className={`pill ${fp.status}`}>{fp.status}</span>
                    {fp.resolvedAt && fp.status === "recovered" ? <span className="muted small"> after {Math.max(0, Math.round((fp.resolvedAt.getTime() - fp.failedAt.getTime()) / 86_400_000))} days</span> : null}
                  </td>
                  <td className="num">{money(fp.amountCents, fp.currency)}</td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={6} className="muted">
                    No failed payments in this range. They appear when Stripe sends invoice.payment_failed (see Install).
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <h2>Recovery emails</h2>
        <p className="muted small">
          Sent by the scheduled job (<code>/api/cron</code>) through Brevo or Resend. Placeholders: <code>{"{name}"}</code> <code>{"{amount}"}</code> <code>{"{link}"}</code> <code>{"{brand}"}</code>.
        </p>
        <DunningEditor enabled={settings.dunningEnabled} steps={settings.dunningSteps} readOnly={!v.canEdit} />
      </section>
    </>
  );
}
