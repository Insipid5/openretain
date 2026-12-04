import Link from "next/link";
import { requireViewer } from "@/lib/auth";
import { feedbackData, parseRange } from "@/lib/data";
import { THEMES, themeLabel } from "@/lib/retention/themes";
import { Bars, Empty, fmtDate, RangeTabs } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Feedback" };

export default async function FeedbackPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireViewer();
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const theme = THEMES.some((t) => t.id === sp.theme) ? String(sp.theme) : "";
  const q = String(sp.q ?? "").slice(0, 80);
  const { reasons, themes, answers, answered } = await feedbackData(range, theme, q);
  const extra = `${theme ? `&theme=${theme}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Feedback</h1>
          <p className="muted" style={{ margin: 0 }}>
            What customers said when they clicked Cancel. Free-text answers are grouped into themes automatically.
          </p>
        </div>
        <div className="row">
          <RangeTabs path="/feedback" range={range} extra={extra} />
          <a className="button" href={`/api/export?range=${range}`}>
            Export CSV
          </a>
        </div>
      </div>
      <div className="two" style={{ marginTop: 16 }}>
        <section className="panel">
          <h2>Survey answers</h2>
          {reasons.length ? <Bars rows={reasons.map((r) => ({ key: r.id, label: r.label, value: r.count, share: r.share, note: `${Math.round(r.share * 100)}%` }))} /> : <Empty>No answers in this range.</Empty>}
        </section>
        <section className="panel">
          <h2>Themes in {answered} written answers</h2>
          {themes.length ? (
            <div className="bars">
              {themes.map((t) => (
                <div className="bar" key={t.id}>
                  <Link href={`/feedback?range=${range}&theme=${t.id}`} aria-current={theme === t.id ? "true" : undefined}>
                    {themeLabel(t.id)}
                  </Link>
                  <span className="track">
                    <span className="fill" style={{ display: "block", width: `${Math.max(2, t.share * 100)}%` }} />
                  </span>
                  <span className="num muted">{t.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <Empty>No written answers yet.</Empty>
          )}
        </section>
      </div>
      <section className="panel">
        <div className="page-head">
          <h2 style={{ margin: 0 }}>
            {theme ? `“${themeLabel(theme)}”` : "All written answers"} ({answers.length})
          </h2>
          <form className="row" role="search">
            <input type="hidden" name="range" value={range} />
            {theme ? <input type="hidden" name="theme" value={theme} /> : null}
            <input name="q" defaultValue={q} placeholder="Search answers" aria-label="Search answers" style={{ maxWidth: 220 }} />
            <button type="submit" className="quiet">
              Search
            </button>
            {theme || q ? <Link href={`/feedback?range=${range}`}>Clear</Link> : null}
          </form>
        </div>
        <div className="answers" style={{ marginTop: 12 }}>
          {answers.map((a) => (
            <figure key={a.id} style={{ margin: 0 }}>
              <blockquote className="quote">{a.feedback}</blockquote>
              <figcaption className="muted small" style={{ marginTop: 4 }}>
                {a.customerId ? <Link href={`/customers/${a.customerId}`}>{a.customerName ?? "Customer"}</Link> : "Customer"} · {a.reasonLabel} · {fmtDate(a.startedAt)} ·{" "}
                <span className={`pill ${a.outcome ?? ""}`}>{a.outcome ?? "no decision"}</span>
                {a.themes.map((t) => (
                  <span className="badge" key={t}>
                    {themeLabel(t)}
                  </span>
                ))}
              </figcaption>
            </figure>
          ))}
          {!answers.length ? <Empty>No answers match.</Empty> : null}
        </div>
      </section>
    </>
  );
}
