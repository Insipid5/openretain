import { currencyStatus, listItems, totalsByCategory } from "@/lib/data";
import { requireViewer } from "@/lib/auth";
import { convert } from "@/lib/fx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview" };

export default async function OverviewPage() {
  await requireViewer();
  const [rows, totals, fx] = await Promise.all([listItems(), totalsByCategory(), currencyStatus()]);
  const money = (n: number, c: string) => new Intl.NumberFormat("en-US", { style: "currency", currency: c }).format(n);
  // Multi-currency: every row keeps its currency; the total converts into the reporting currency or says what is missing.
  const converted = rows.map((r) => convert(r.amount, r.currency, fx.reporting, fx.table));
  const total = converted.every((x) => x !== null) ? converted.reduce<number>((s, x) => s + (x ?? 0), 0) : null;
  return (
    <>
      <h1>Overview</h1>
      <p className="muted">Example page: replace with the core screen of your product.</p>
      {fx.missing.length ? (
        <p className="error" role="status">
          Add a rate for {fx.missing.join(", ")} in Settings to see totals in {fx.reporting}.
        </p>
      ) : null}
      <div className="grid">
        <div className="panel kpi">
          <div className="muted">Total ({fx.reporting})</div>
          <div className="v">{total === null ? "–" : money(total, fx.reporting)}</div>
        </div>
        {totals.map((t) => (
          <div className="panel kpi" key={t.category}>
            <div className="muted">{t.category}</div>
            <div className="v">{t.count} items</div>
          </div>
        ))}
      </div>
      <section className="panel">
        <h2>All items</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Category</th>
                <th>Created</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{r.category}</td>
                  <td>{r.createdAt.toISOString().slice(0, 10)}</td>
                  <td className="num">{money(r.amount, r.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
