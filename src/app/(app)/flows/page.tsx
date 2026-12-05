import { Eye, FlaskConical, Plus, Trophy } from "lucide-react";
import Link from "next/link";
import { createFlowAction, previewFlowAction } from "@/app/retention-actions";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { HoldoutPanel } from "@/components/holdout-panel";
import { holdoutData, listFlowsWithStats } from "@/lib/data";
import { integer } from "@/lib/format";
import { abVerdict, pct } from "@/lib/retention/metrics";
import { tooFewText } from "@/lib/retention/power";
import { describeSegment } from "@/lib/retention/segment";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cancel flows" };

type Stat = { saved: number; canceled: number; saveRate: number | null } | null | undefined;

/** "Discount first is ahead by 6.2 points so far." (z stays in the tooltip; the sample it needs is the line under it). */
function standing(names: [string, string], a: Stat, b: Stat): string | null {
  if (!a || !b) return null;
  const na = a.saved + a.canceled;
  const nb = b.saved + b.canceled;
  if (!na || !nb) return null;
  const pa = a.saved / na;
  const pb = b.saved / nb;
  const diff = Math.abs(pa - pb);
  if (diff < 0.001) return "Both flows save the same share so far.";
  const leader = pa > pb ? names[0] : names[1];
  // How many decisions it takes to be sure is the "too few to call" line under it (power.ts, 80% power).
  return `${leader} is ahead by ${(diff * 100).toFixed(1)} points so far.`;
}

export default async function FlowsPage() {
  const v = await requireViewer();
  const [{ flows, groups }, holdout] = await Promise.all([listFlowsWithStats(), holdoutData()]);
  const byId = new Map(flows.map((f) => [f.id, f]));
  return (
    <>
      <PageHeader
        title="Cancel flows"
        description="The most specific segment wins. Two active flows on the same segment split traffic by weight: that is an A/B test. Figures are for the last 90 days."
        actions={
          v.canEdit ? (
            <form action={createFlowAction}>
              <Button type="submit">
                <Plus aria-hidden /> New flow
              </Button>
            </form>
          ) : null
        }
      />

      {groups.length ? (
        <div className="mb-5 grid gap-4">
          {groups.map((g) => {
            const members = g.map((id) => byId.get(id)!);
            const [a, b] = members;
            const verdict = a?.stats && b?.stats ? abVerdict(a.stats, b.stats) : null;
            const best = Math.max(...members.map((f) => f.stats?.saveRate ?? 0));
            return (
              <Panel key={g.join("-")} data-testid="ab-test" className="overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-[18px]">
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-9 place-items-center rounded-full bg-[var(--accent-soft)] text-accent">
                      <FlaskConical className="size-4.5" aria-hidden />
                    </span>
                    <div>
                      <h2 className="text-[16px] font-semibold text-fg">A/B test: {members.map((f) => f.name).join(" vs ")}</h2>
                      <p className="text-[13px] text-muted">Same segment, traffic split by weight.</p>
                    </div>
                  </div>
                  {verdict?.winner ? (
                    <Badge tone="good">
                      <Trophy className="size-3" aria-hidden /> {byId.get(verdict.winner)!.name} wins
                    </Badge>
                  ) : verdict && !verdict.sample.enough ? (
                    <Badge tone="warn" dot>
                      Too few to call
                    </Badge>
                  ) : (
                    <Badge tone="neutral" dot>
                      Running
                    </Badge>
                  )}
                </div>
                <div className={cn("mt-4 grid gap-px border-t border-border bg-border", members.length > 1 && "sm:grid-cols-2")}>
                  {members.map((f) => {
                    const lead = (f.stats?.saveRate ?? 0) === best && best > 0;
                    return (
                      <div key={f.id} className="bg-surface px-5 py-4">
                        <div className="flex items-center justify-between gap-2">
                          <Link href={`/flows/${f.id}`} className="truncate font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                            {f.name}
                          </Link>
                          <span className="shrink-0 text-[12px] text-muted num">weight {f.weight}</span>
                        </div>
                        <div className="mt-2 flex items-baseline gap-2">
                          <span className={cn("text-[32px] leading-none display", lead ? "text-good" : "text-ink")}>{pct(f.stats?.saveRate ?? null)}</span>
                          <span className="text-[12.5px] text-muted">saved</span>
                        </div>
                        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                          <div className={cn("h-full rounded-full", lead ? "bg-good" : "bg-[var(--chart-saved)]")} style={{ width: `${(f.stats?.saveRate ?? 0) * 100}%` }} />
                        </div>
                        <p className="mt-2 text-[12.5px] text-muted num">
                          {integer(f.stats?.saved ?? 0)} saved of {integer((f.stats?.saved ?? 0) + (f.stats?.canceled ?? 0))} decisions
                        </p>
                      </div>
                    );
                  })}
                </div>
                <p className="border-t border-border bg-surface-2/60 px-5 py-3 text-[13px] text-fg-2" title={verdict ? `z = ${verdict.z.toFixed(2)} (1.96 is about 95% confidence)` : undefined}>
                  {verdict === null
                    ? "Each flow needs 20 decisions before the test can be called."
                    : verdict.winner
                      ? `${byId.get(verdict.winner)!.name} saves more customers, with about 95% confidence.`
                      : (standing([a!.name, b!.name], a?.stats, b?.stats) ?? "Not enough decisions yet.")}
                  {verdict && tooFewText(verdict.sample, "decisions") ? (
                    <span className="mt-1 block font-medium text-warn" data-testid="ab-too-few">
                      {tooFewText(verdict.sample, "decisions")}
                    </span>
                  ) : null}
                </p>
              </Panel>
            );
          })}
        </div>
      ) : null}

      <div className="mb-5">
        <HoldoutPanel side={holdout.cancel} kind="cancel" />
      </div>
      <Panel>
        <PanelHeader title="All flows" description="Open a flow to edit its survey, offers and texts, with a live preview of what customers see." />
        <DataTable
          caption="Cancel flows"
          empty={{ title: "No flows yet", children: "Without an active flow, customers see a plain cancel confirmation." }}
          columns={[
            { key: "name", label: "Flow", wrap: true },
            { key: "status", label: "Status" },
            { key: "who", label: "Who sees it", hideBelow: "4xl", wrap: true },
            // The traffic split also shows on each A/B test card: the first column to go when the table gets narrow.
            { key: "weight", label: "Weight", numeric: true, hideBelow: "5xl" },
            { key: "visits", label: "Visits (90d)", numeric: true, hideBelow: "lg" },
            { key: "rate", label: "Save rate", numeric: true },
            { key: "durable", label: "Active after 90 days", numeric: true, hideBelow: "3xl" },
            { key: "preview", label: "", sortable: false },
          ]}
          rows={flows.map((f) => ({
            id: f.id,
            cells: {
              name: {
                node: (
                  <span className="flex flex-wrap items-center gap-2">
                    <Link href={`/flows/${f.id}`} className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                      {f.name}
                    </Link>
                    {Object.keys(f.translations).length ? <Badge tone="neutral">{["en", ...Object.keys(f.translations)].join(" · ")}</Badge> : null}
                  </span>
                ),
                sort: f.name,
              },
              status: { node: <Badge tone={f.status === "active" ? "good" : "neutral"} dot>{f.status === "active" ? "Active" : "Draft"}</Badge>, sort: f.status },
              who: <span className="text-fg-2">{describeSegment(f.segment)}</span>,
              weight: { node: f.weight, sort: f.weight },
              visits: { node: integer(f.stats?.sessions ?? 0), sort: f.stats?.sessions ?? 0 },
              rate: { node: pct(f.stats?.saveRate ?? null), sort: f.stats?.saveRate ?? null },
              durable: {
                node: <span title={`${f.durable90.active} of ${f.durable90.eligible} saves at least 90 days old still have a live subscription`}>{f.durable90.eligible ? pct(f.durable90.rate) : "–"}</span>,
                sort: f.durable90.rate,
              },
              preview: {
                node: (
                  <form action={previewFlowAction} className="flex justify-end">
                    <input type="hidden" name="flowId" value={f.id} />
                    <Button type="submit" variant="quiet" size="sm">
                      <Eye aria-hidden /> <span className="@max-lg:sr-only">Preview</span>
                    </Button>
                  </form>
                ),
              },
            },
          }))}
        />
      </Panel>
    </>
  );
}
