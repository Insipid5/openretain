import Link from "next/link";
import { requireViewer } from "@/lib/auth";
import { parseRange, retentionOverview } from "@/lib/data";
import { pct } from "@/lib/retention/metrics";
import { Bars, Empty, fmtDateTime, money, RangeTabs, WeeklyChart } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview" };

const OFFER_LABEL: Record<string, string> = { discount: "Discount", pause: "Pause", switch_plan: "Plan switch", extend_trial: "Longer trial", contact: "Talk to us" };

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireViewer();
  const range = parseRange((await searchParams).range);
  const { fx, totals: t, weeks, reasons, offers, recent } = await retentionOverview(range);
  const cur = fx.reporting;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="muted" style={{ margin: 0 }}>
            Cancel flows and failed payments, last {range === 365 ? "12 months" : `${range} days`}, in {cur}.
            <br />
            MRR saved is what stays billed after the offer: discounts at the discounted price, pauses and trials at the price they resume at, &ldquo;talk to us&rdquo; clicks at zero.
          </p>
        </div>
        <RangeTabs path="/" range={range} />
      </div>
      {t.unconverted.length ? (
        <p className="error" role="status">
          Add a rate for {t.unconverted.join(", ")} in Settings: those amounts are left out of the totals.
        </p>
      ) : null}
      <div className="grid">
        <div className="panel kpi hero">
          <div className="muted">MRR saved</div>
          <div className="v" data-testid="saved-mrr">
            {money(t.savedMrrCents, cur)}
          </div>
          <div className="sub">
            {t.saved} customers kept · {money(t.lostMrrCents, cur)} cancelled
          </div>
        </div>
        <div className="panel kpi">
          <div className="muted">Save rate</div>
          <div className="v">{pct(t.saveRate)}</div>
          <div className="sub">
            {t.saved} saved of {t.saved + t.canceled} decisions
          </div>
        </div>
        <div className="panel kpi">
          <div className="muted">Payments recovered</div>
          <div className="v">{money(t.recoveredCents, cur)}</div>
          <div className="sub">
            {t.recovered} of {t.recovered + t.lost} closed · {pct(t.recoveryRate)}
          </div>
        </div>
        <div className="panel kpi">
          <div className="muted">At risk now</div>
          <div className="v">{money(t.atRiskCents, cur)}</div>
          <div className="sub">
            {t.open} failed payment{t.open === 1 ? "" : "s"} still open
          </div>
        </div>
      </div>

      <section className="panel">
        <h2>Week by week</h2>
        <WeeklyChart weeks={weeks} />
      </section>

      <div className="two">
        <section className="panel">
          <h2>Why customers cancel</h2>
          {reasons.length ? (
            <Bars rows={reasons.map((r) => ({ key: r.id, label: r.label, value: r.count, share: r.share, note: `${r.count} · ${r.saved} saved` }))} />
          ) : (
            <Empty>No answers yet. They appear here as soon as a customer opens a cancel flow.</Empty>
          )}
          <p className="small" style={{ marginBottom: 0 }}>
            <Link href={`/feedback?range=${range}`}>Read the feedback →</Link>
          </p>
        </section>
        <section className="panel">
          <h2>Offers</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Offer</th>
                  <th className="num">Shown</th>
                  <th className="num">Accepted</th>
                  <th className="num">Rate</th>
                  <th className="num">MRR kept</th>
                </tr>
              </thead>
              <tbody>
                {offers.map((o) => (
                  <tr key={o.kind}>
                    <td>{OFFER_LABEL[o.kind] ?? o.kind}</td>
                    <td className="num">{o.shown}</td>
                    <td className="num">{o.accepted}</td>
                    <td className="num">{pct(o.rate)}</td>
                    <td className="num">{money(o.savedMrrCents, cur)}</td>
                  </tr>
                ))}
                {!offers.length ? (
                  <tr>
                    <td colSpan={5} className="muted">
                      No offers shown yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="panel">
        <h2>Latest cancel flows</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Answer</th>
                <th>Offer</th>
                <th>Outcome</th>
                <th className="num">MRR</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((s) => (
                <tr key={s.id}>
                  <td className="mono">{fmtDateTime(s.startedAt)}</td>
                  <td>{reasons.find((r) => r.id === s.reasonId)?.label ?? "–"}</td>
                  <td>{s.offerKind ? (OFFER_LABEL[s.offerKind] ?? s.offerKind) : "–"}</td>
                  <td>
                    <span className={`pill ${s.outcome ?? ""}`}>{s.outcome ?? "no decision"}</span>
                  </td>
                  <td className="num">
                    {s.customerId ? <Link href={`/customers/${s.customerId}`}>{money(s.mrrCents, s.currency)}</Link> : money(s.mrrCents, s.currency)}
                  </td>
                </tr>
              ))}
              {!recent.length ? (
                <tr>
                  <td colSpan={5} className="muted">
                    Nothing yet. Add the embed script from <Link href="/install">Install</Link> to your cancel button.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
