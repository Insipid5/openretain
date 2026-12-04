import { Eye, FlaskConical, Plus, Trophy } from "lucide-react";
import Link from "next/link";
import { createFlowAction, previewFlowAction } from "@/app/retention-actions";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { listFlowsWithStats } from "@/lib/data";
import { integer } from "@/lib/format";
import { abVerdict, pct } from "@/lib/retention/metrics";
import { describeSegment } from "@/lib/retention/segment";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cancel flows" };

export default async function FlowsPage() {
  const v = await requireViewer();
  const { flows, groups } = await listFlowsWithStats();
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
                  {verdict === null ? (
                    <Badge tone="neutral">Too early to call</Badge>
                  ) : verdict.winner ? (
                    <Badge tone="good">
                      <Trophy className="size-3" aria-hidden /> {byId.get(verdict.winner)!.name} wins
                    </Badge>
                  ) : (
                    <Badge tone="warn">No clear winner yet</Badge>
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
                <p className="border-t border-border bg-surface-2/60 px-5 py-3 text-[13px] text-fg-2">
                  {verdict === null
                    ? "Each flow needs 20 decisions before the test can be called."
                    : verdict.winner
                      ? `${byId.get(verdict.winner)!.name} wins with about 95% confidence (z = ${verdict.z.toFixed(2)}).`
                      : `No clear winner yet (z = ${verdict.z.toFixed(2)}; 1.96 is about 95% confidence).`}
                </p>
              </Panel>
            );
          })}
        </div>
      ) : null}

      <Panel>
        <PanelHeader title="All flows" description="Open a flow to edit its survey, offers and texts, with a live preview of what customers see." />
        <DataTable
          caption="Cancel flows"
          empty="No flows yet. Without an active flow, customers see a plain cancel confirmation."
          columns={[
            { key: "name", label: "Flow" },
            { key: "status", label: "Status" },
            { key: "who", label: "Who sees it", hideOnMobile: true },
            { key: "weight", label: "Weight", numeric: true, hideOnMobile: true },
            { key: "visits", label: "Visits (90d)", numeric: true, hideOnMobile: true },
            { key: "rate", label: "Save rate", numeric: true },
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
              preview: {
                node: (
                  <form action={previewFlowAction} className="flex justify-end">
                    <input type="hidden" name="flowId" value={f.id} />
                    <Button type="submit" variant="quiet" size="sm">
                      <Eye aria-hidden /> Preview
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
