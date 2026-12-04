import Link from "next/link";
import { notFound } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { getCustomer } from "@/lib/data";
import { fmtDate, fmtDateTime, money } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customer" };

const LABEL: Record<string, string> = {
  flow_opened: "Opened the cancel flow",
  survey_answered: "Answered the survey",
  saved: "Saved",
  canceled: "Cancelled",
  payment_failed: "Payment failed",
  dunning_email: "Recovery email sent",
  update_card_opened: "Opened the update-card link",
  card_updated: "Updated the card",
  payment_recovered: "Payment recovered",
  payment_lost: "Payment written off",
  subscription_ended: "Subscription ended",
};

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  await requireViewer();
  const id = Number((await params).id);
  const data = Number.isInteger(id) ? await getCustomer(id) : null;
  if (!data) notFound();
  const { customer: c, timeline, sessions, payments } = data;
  const saved = sessions.filter((s) => s.outcome === "saved").length;
  return (
    <>
      <p className="small" style={{ margin: "0 0 8px" }}>
        <Link href="/customers">← Customers</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>{c.name || c.email || c.stripeId}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {c.email} · <span className="mono">{c.stripeId}</span>
          </p>
        </div>
        <span className={`pill ${c.status}`}>{c.status.replace("_", " ")}</span>
      </div>
      <div className="grid">
        <div className="panel kpi">
          <div className="muted">MRR</div>
          <div className="v">{money(c.mrrCents, c.currency)}</div>
          <div className="sub">
            {c.plan ?? "–"} · {c.interval === "year" ? "annual" : "monthly"}
          </div>
        </div>
        <div className="panel kpi">
          <div className="muted">Customer since</div>
          <div className="v">{fmtDate(c.customerSince)}</div>
        </div>
        <div className="panel kpi">
          <div className="muted">Cancel flows</div>
          <div className="v">{sessions.length}</div>
          <div className="sub">{saved} saved</div>
        </div>
        <div className="panel kpi">
          <div className="muted">Failed payments</div>
          <div className="v">{payments.length}</div>
          <div className="sub">{payments.filter((p) => p.status === "recovered").length} recovered</div>
        </div>
      </div>
      <section className="panel">
        <h2>Timeline</h2>
        <ol className="timeline">
          {timeline.map((e) => (
            <li key={e.id}>
              <span className="when">{fmtDateTime(e.at)}</span>
              <span>
                <strong>{LABEL[e.type] ?? e.type}</strong>
                {e.detail ? <span className="muted"> · {e.detail}</span> : null}
              </span>
              <span className="num">{e.amountCents != null && e.currency ? money(e.amountCents, e.currency) : ""}</span>
            </li>
          ))}
          {!timeline.length ? <li className="muted">Nothing recorded yet.</li> : null}
        </ol>
      </section>
    </>
  );
}
