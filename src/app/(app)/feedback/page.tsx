import { MessageSquareText, Quote, Search, SearchX, X } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Bars } from "@/components/ui/bars";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { feedbackData } from "@/lib/data";
import { fmtDay, integer } from "@/lib/format";
import { resolveRange } from "@/lib/range";
import { THEMES, themeLabel } from "@/lib/retention/themes";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Feedback" };

export default async function FeedbackPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireViewer();
  const sp = await searchParams;
  const range = resolveRange(sp);
  const theme = THEMES.some((t) => t.id === sp.theme) ? String(sp.theme) : "";
  const q = String(sp.q ?? "").slice(0, 80);
  const { reasons, themes, answers, answered, matched } = await feedbackData(range, theme, q);
  const href = (t: string) => `/feedback?${range.query}${t ? `&theme=${t}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  return (
    <>
      <PageHeader
        title="Feedback"
        description="What customers said when they clicked Cancel. Free-text answers are grouped into themes automatically."
        range={range}
        exportHref={`/api/export?kind=feedback&${range.query}`}
      />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Panel>
          <PanelHeader title="Survey answers" description="Share of answers; the green part was saved." />
          <PanelBody>
            {reasons.length ? (
              <Bars rows={reasons.map((r) => ({ key: r.id, label: r.label, share: r.share, savedShare: r.count ? (r.saved / r.count) * r.share : 0, note: `${Math.round(r.share * 100)}% · ${r.count}` }))} />
            ) : (
              <EmptyState compact icon={<MessageSquareText />} title="No answers in this range">
                Survey answers appear as soon as a customer opens a cancel flow.
              </EmptyState>
            )}
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader title="Themes" description={`Found in ${answered} written answers. Pick one to read only those.`} />
          <PanelBody>
            {themes.length ? (
              <>
                <nav aria-label="Themes" className="flex flex-wrap gap-2">
                  <Link
                    href={href("")}
                    aria-current={!theme ? "true" : undefined}
                    className={cn(
                      "inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13.5px] font-medium transition-colors",
                      !theme ? "border-primary bg-primary text-on-primary" : "border-border bg-surface text-fg-2 hover:border-border-strong hover:text-fg",
                    )}
                  >
                    All
                    <span className="text-[12px] opacity-80 num">{answered}</span>
                  </Link>
                  {themes.map((t) => (
                    <Link
                      key={t.id}
                      href={href(t.id)}
                      aria-current={theme === t.id ? "true" : undefined}
                      className={cn(
                        "inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13.5px] font-medium transition-colors",
                        theme === t.id ? "border-primary bg-primary text-on-primary" : "border-border bg-surface text-fg-2 hover:border-border-strong hover:text-fg",
                      )}
                    >
                      {themeLabel(t.id)}
                      <span className={cn("rounded-full px-1.5 text-[12px] num", theme === t.id ? "bg-white/20" : "bg-surface-2 text-fg")}>{t.count}</span>
                    </Link>
                  ))}
                </nav>
                {/* One label column for all rows, as wide as the longest label up to 14rem, so the bars start together. */}
                <ul className="mt-5 grid grid-cols-[fit-content(min(14rem,50%))_minmax(3rem,1fr)_2.5rem] gap-x-3 gap-y-2.5 border-t border-border pt-4" aria-label="Themes by count">
                  {themes.slice(0, 6).map((t) => (
                    <li key={t.id} className="col-span-3 grid grid-cols-subgrid items-center text-[13px]">
                      <span className="truncate text-fg-2" title={themeLabel(t.id)}>
                        {themeLabel(t.id)}
                      </span>
                      <span className="h-2 overflow-hidden rounded-full bg-surface-2">
                        <span className="block h-full rounded-full bg-[var(--chart-saved)]" style={{ width: `${Math.max(4, (t.count / Math.max(1, themes[0]!.count)) * 100)}%` }} />
                      </span>
                      <span className="text-right text-muted num">{t.count}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <EmptyState compact icon={<Quote />} title="No written answers yet">
                Answers that ask for free text are grouped here into themes like price, missing features and bugs.
              </EmptyState>
            )}
          </PanelBody>
        </Panel>
      </div>

      <section className="mt-7" aria-labelledby="answers-heading">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <h2 id="answers-heading" className="flex flex-wrap items-center gap-2 text-[16px] leading-snug font-semibold tracking-[-0.005em] text-fg">
            {theme ? `Written answers: ${themeLabel(theme)}` : "All written answers"}
            <Badge tone="neutral">{matched > answers.length ? `newest ${answers.length} of ${integer(matched)}` : integer(matched)}</Badge>
          </h2>
          <form className="flex w-full gap-2 sm:w-auto" role="search">
            <input type="hidden" name={range.preset ? "range" : "from"} value={range.preset ? String(range.preset) : range.fromDay} />
            {range.preset ? null : <input type="hidden" name="to" value={range.toDay} />}
            {theme ? <input type="hidden" name="theme" value={theme} /> : null}
            <div className="relative min-w-0 flex-1 sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <input name="q" defaultValue={q} placeholder="Search answers" aria-label="Search answers" className="pl-9" />
            </div>
            <Button type="submit" variant="quiet">
              Search
            </Button>
            {theme || q ? (
              <Button asChild variant="ghost">
                <Link href={`/feedback?${range.query}`}>
                  <X aria-hidden /> Clear
                </Link>
              </Button>
            ) : null}
          </form>
        </div>
        {answers.length ? (
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {answers.map((a) => (
              <figure key={a.ref} className="panel flex min-w-0 flex-col px-5 pt-4 pb-4">
                <Quote className="size-5 text-muted opacity-70" aria-hidden />
                <blockquote className="mt-2 mb-3 text-[15px] leading-relaxed text-fg">{a.feedback}</blockquote>
                <figcaption className="mt-auto grid gap-2 border-t border-border pt-3 text-[12.5px] text-muted">
                  <span className="flex min-w-0 items-center gap-x-2 whitespace-nowrap">
                    {a.customerId ? (
                      <Link href={`/customers/${a.customerId}`} className="truncate font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                        {a.customerName ?? "Customer"}
                      </Link>
                    ) : (
                      <span>Customer</span>
                    )}
                    <span aria-hidden>·</span>
                    <span className="min-w-0 truncate" title={a.reasonLabel ?? undefined}>
                      {a.reasonLabel}
                    </span>
                    <span className="ml-auto shrink-0 pl-2">{fmtDay(a.startedAt)}</span>
                  </span>
                  <span className="flex min-h-[22px] flex-wrap gap-1.5">
                    <StatusBadge status={a.outcome} />
                    {a.themes.map((t) => (
                      <Badge key={t} tone="accent">
                        {themeLabel(t)}
                      </Badge>
                    ))}
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <Panel>
            <EmptyState
              icon={q ? <SearchX /> : <Quote />}
              title={q || theme ? "No answers match" : "No written answers in this range"}
              action={
                q || theme ? (
                  <Link href={`/feedback?${range.query}`} className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px]">
                    Clear the filter
                  </Link>
                ) : undefined
              }
            >
              {q ? `No written answer contains “${q}”${theme ? " in this theme" : ""}.` : theme ? "No written answer in this range has this theme." : "Customers write a sentence when an answer asks for free text."}
            </EmptyState>
          </Panel>
        )}
      </section>
    </>
  );
}
