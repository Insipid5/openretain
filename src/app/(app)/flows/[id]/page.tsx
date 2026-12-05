import { Copy, Eye, Shuffle, Trash2 } from "lucide-react";
import { notFound } from "next/navigation";
import { FlowEditor } from "@/components/flow-editor";
import { createFlowAction, deleteFlowAction, previewFlowAction } from "@/app/retention-actions";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireViewer } from "@/lib/auth";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { adaptiveStats, getFlow, saveDurability, workspaceSettings, type ArmView } from "@/lib/data";
import { DurabilityPanel } from "@/components/durability";
import { currentTheme } from "@/themes/server";
import { integer } from "@/lib/format";
import { cn } from "@/lib/utils";
import { describeSegment } from "@/lib/retention/segment";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit flow" };

export default async function FlowPage({ params }: { params: Promise<{ id: string }> }) {
  const v = await requireViewer();
  const id = Number((await params).id);
  const flow = Number.isInteger(id) ? await getFlow(id) : null;
  if (!flow) notFound();
  const [adaptive, settings, { theme }, durable] = await Promise.all([adaptiveStats(flow.id), workspaceSettings(), currentTheme(), saveDurability(flow.id)]);
  const locales = ["en", ...Object.keys(flow.translations)];
  return (
    <>
      <PageHeader editable
        back={{ href: "/flows", label: "Cancel flows" }}
        title={flow.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <Badge tone={flow.status === "active" ? "good" : "neutral"} dot>
              {flow.status === "active" ? "Active" : "Draft"}
            </Badge>
            <span>Shown to {describeSegment(flow.segment).toLowerCase()}.</span>
          </span>
        }
        actions={
          <>
            {locales.map((l) => (
              <form action={previewFlowAction} key={l}>
                <input type="hidden" name="flowId" value={flow.id} />
                <input type="hidden" name="locale" value={l} />
                <Button type="submit" variant="quiet">
                  <Eye aria-hidden />
                  Preview{locales.length > 1 ? ` (${l})` : ""}
                </Button>
              </form>
            ))}
            {v.canEdit ? (
              <form action={createFlowAction}>
                <input type="hidden" name="copyOf" value={flow.id} />
                <Button type="submit" variant="quiet">
                  <Copy aria-hidden />
                  Create A/B variant
                </Button>
              </form>
            ) : null}
          </>
        }
      />
      {adaptive.length ? (
        <Panel className="mb-6" data-testid="adaptive-stats">
          <PanelHeader
            title={
              <span className="inline-flex items-center gap-2">
                <Shuffle className="size-4 text-muted" aria-hidden /> Adaptive offers
              </span>
            }
            description={
              <span title="Thompson sampling: one Beta(1 + kept, 1 + shown − kept) draw per offer from this flow's past sessions, where kept is the share of a year's MRR each taken offer kept; the highest draw is shown.">
                For these answers each customer sees one of several offers. Best means the most MRR kept over the value horizon per showing (12 months unless changed on the Safety page), not the most taken: over 12 months a cancel keeps 0, 30% off for 3 months keeps 92.5%, a 2-month pause 83%, a call 0. Once enough saves are 90 days old, each save is also weighed by how long saves from that kind of offer actually stayed (Save durability below). So a deeper discount is shown more only when it is taken enough more often to pay for itself; the others keep a small share so the numbers stay honest.
              </span>
            }
          />
          <div className={cn("grid gap-px border-t border-border bg-border", adaptive.length > 1 && "lg:grid-cols-2")}>
            {adaptive.map((r) => (
              <AdaptiveReason key={r.reasonId} label={r.label} arms={r.arms} />
            ))}
          </div>
        </Panel>
      ) : null}
      <DurabilityPanel view={durable} scope="who reached this flow" />
      <FlowEditor
        flowId={flow.id}
        readOnly={!v.canEdit}
        look={{ theme, brandName: settings.brandName, accent: settings.accent }}
        initial={{
          name: flow.name,
          status: flow.status,
          weight: flow.weight,
          segment: flow.segment,
          texts: flow.texts,
          reasons: flow.reasons,
          offers: flow.offers,
          defaultOfferId: flow.defaultOfferId,
          translations: flow.translations,
        }}
      />
      {v.canEdit ? (
        <form action={deleteFlowAction} className="mt-8">
          <input type="hidden" name="flowId" value={flow.id} />
          <Button type="submit" variant="danger">
            <Trash2 aria-hidden /> Delete this flow
          </Button>
        </form>
      ) : null}
    </>
  );
}

/** One decimal, always: 98.1% and 1.9%, never 98.1% next to 2%. */
const pct1 = (x: number | null) => (x === null ? "–" : `${(x * 100).toFixed(1)}%`);

function AdaptiveReason({ label, arms }: { label: string; arms: ArmView[] }) {
  const lead = [...arms].sort((a, b) => b.pBest - a.pBest)[0];
  const total = arms.reduce((n, a) => n + a.shown, 0);
  return (
    <section className="min-w-0 bg-surface px-5 py-4 lg:last:odd:col-span-full">
      <h3 className="text-[14px] font-semibold text-fg">“{label}”</h3>
      <p className="mt-0.5 text-[12.5px] text-muted">
        {total ? `${integer(total)} times shown. ` : "Not shown yet: every candidate starts even. "}
        {lead && total ? `${lead.label} leads with a ${pct1(lead.pBest)} chance of keeping the most MRR.` : null}
      </p>
      <table className="mt-3 w-full table-fixed text-[13px]">
        <caption className="sr-only">Candidates for “{label}”</caption>
        <thead>
          <tr className="text-left text-muted label">
            <th scope="col" className="w-[44%] py-1.5 pr-4 font-normal">
              Offer
            </th>
            <th scope="col" className="py-1.5 pr-2 text-right font-normal">
              Shown
            </th>
            <th scope="col" className="py-1.5 pr-2 text-right font-normal">
              Taken
            </th>
            <th scope="col" className="hidden py-1.5 pr-2 text-right font-normal sm:table-cell">
              Rate
            </th>
            <th scope="col" className="hidden py-1.5 pr-2 text-right font-normal sm:table-cell">
              <abbr title="Share of a year's MRR kept per showing: what the sampler rewards" className="no-underline">
                MRR kept
              </abbr>
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              <span className="max-sm:hidden">Chance it is best</span>
              <abbr title="Chance it is best" className="no-underline sm:hidden">
                Best
              </abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {arms.map((a) => (
            <tr key={a.offerId} className="border-t border-border">
              <td className="py-2 pr-4">
                <span className="block truncate font-medium text-fg">{a.label}</span>
                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                  <span className={cn("block h-full rounded-full", a === lead && total ? "bg-[var(--chart-recovered)]" : "bg-border-strong")} style={{ width: `${Math.max(3, a.pBest * 100)}%` }} />
                </span>
              </td>
              <td className="py-2 pr-2 text-right num">{integer(a.shown)}</td>
              <td className="py-2 pr-2 text-right num">{integer(a.accepted)}</td>
              <td className="hidden py-2 pr-2 text-right num sm:table-cell">{pct1(a.rate)}</td>
              <td className="hidden py-2 pr-2 text-right num sm:table-cell">{pct1(a.keptRate)}</td>
              <td className="py-2 text-right font-semibold num">{pct1(a.pBest)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
