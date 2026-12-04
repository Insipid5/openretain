import Link from "next/link";
import { requireViewer } from "@/lib/auth";
import { listCustomers } from "@/lib/data";
import { fmtDate, money } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customers" };

const STATUSES = [
  { id: "", label: "All" },
  { id: "active", label: "Active" },
  { id: "past_due", label: "Payment failing" },
  { id: "canceled", label: "Cancelled" },
];

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireViewer();
  const sp = await searchParams;
  const q = String(sp.q ?? "").slice(0, 80);
  const status = String(sp.status ?? "");
  const rows = await listCustomers(q, status);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Customers</h1>
          <p className="muted" style={{ margin: 0 }}>
            Everyone who opened a cancel flow or had a failed payment. Open one for the full timeline.
          </p>
        </div>
      </div>
      <form className="row" style={{ margin: "16px 0" }} role="search">
        <input name="q" defaultValue={q} placeholder="Name, email or cus_..." aria-label="Search customers" style={{ maxWidth: 280 }} />
        <select name="status" defaultValue={status} aria-label="Status" style={{ width: "auto" }}>
          {STATUSES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <button type="submit" className="quiet">
          Filter
        </button>
      </form>
      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Plan</th>
                <th>Status</th>
                <th className="num">MRR</th>
                <th className="num">Cancel flows</th>
                <th>Last activity</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ c, lastAt, flows }) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/customers/${c.id}`}>{c.name || c.email || c.stripeId}</Link>
                    <div className="muted small">{c.email}</div>
                  </td>
                  <td>
                    {c.plan ?? "–"}
                    {c.interval === "year" ? <span className="badge">annual</span> : null}
                  </td>
                  <td>
                    <span className={`pill ${c.status}`}>{c.status.replace("_", " ")}</span>
                  </td>
                  <td className="num">{money(c.mrrCents, c.currency)}</td>
                  <td className="num">{flows}</td>
                  <td className="mono">{fmtDate(lastAt)}</td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={6} className="muted">
                    No customers match.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {rows.length === 200 ? <p className="muted small">Showing the 200 most recent. Search to narrow down.</p> : null}
      </section>
    </>
  );
}
