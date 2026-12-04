import Link from "next/link";
import { createFlowAction, previewFlowAction } from "@/app/retention-actions";
import { requireViewer } from "@/lib/auth";
import { listFlowsWithStats } from "@/lib/data";
import { abVerdict, pct } from "@/lib/retention/metrics";
import { describeSegment } from "@/lib/retention/segment";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cancel flows" };

export default async function FlowsPage() {
  const v = await requireViewer();
  const { flows, groups } = await listFlowsWithStats();
  const byId = new Map(flows.map((f) => [f.id, f]));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Cancel flows</h1>
          <p className="muted" style={{ margin: 0 }}>
            The most specific segment wins. Two active flows on the same segment split traffic by weight: that is an A/B test.
          </p>
        </div>
        {v.canEdit ? (
          <form action={createFlowAction}>
            <button type="submit">New flow</button>
          </form>
        ) : null}
      </div>

      {groups.map((g) => {
        const [a, b] = g.map((id) => byId.get(id)!);
        const verdict = a?.stats && b?.stats ? abVerdict(a.stats, b.stats) : null;
        return (
          <section className="panel" key={g.join("-")} data-testid="ab-test">
            <h2>A/B test: {g.map((id) => byId.get(id)!.name).join(" vs ")}</h2>
            <p style={{ margin: 0 }}>
              {g.map((id) => `${byId.get(id)!.name}: ${pct(byId.get(id)!.stats?.saveRate ?? null)} saved`).join(" · ")}.{" "}
              {verdict === null
                ? "Too early to call: each flow needs 20 decisions."
                : verdict.winner
                  ? `${byId.get(verdict.winner)!.name} wins with about 95% confidence (z = ${verdict.z.toFixed(2)}).`
                  : `No clear winner yet (z = ${verdict.z.toFixed(2)}; 1.96 is about 95% confidence).`}
            </p>
          </section>
        );
      })}

      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Flow</th>
                <th>Status</th>
                <th>Who sees it</th>
                <th className="num">Weight</th>
                <th className="num">Visits (90d)</th>
                <th className="num">Save rate</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {flows.map((f) => (
                <tr key={f.id}>
                  <td>
                    <Link href={`/flows/${f.id}`}>{f.name}</Link>
                    {Object.keys(f.translations).length ? <span className="badge">{["en", ...Object.keys(f.translations)].join(" · ")}</span> : null}
                  </td>
                  <td>
                    <span className={`pill ${f.status === "active" ? "active" : ""}`}>{f.status}</span>
                  </td>
                  <td>{describeSegment(f.segment)}</td>
                  <td className="num">{f.weight}</td>
                  <td className="num">{f.stats?.sessions ?? 0}</td>
                  <td className="num">{pct(f.stats?.saveRate ?? null)}</td>
                  <td>
                    <form action={previewFlowAction}>
                      <input type="hidden" name="flowId" value={f.id} />
                      <button type="submit" className="quiet">
                        Preview
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
              {!flows.length ? (
                <tr>
                  <td colSpan={7} className="muted">
                    No flows yet. Without an active flow, customers see a plain cancel confirmation.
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
