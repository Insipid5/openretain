import { Copy, Eye, Trash2 } from "lucide-react";
import { notFound } from "next/navigation";
import { FlowEditor } from "@/components/flow-editor";
import { createFlowAction, deleteFlowAction, previewFlowAction } from "@/app/retention-actions";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireViewer } from "@/lib/auth";
import { getFlow } from "@/lib/data";
import { describeSegment } from "@/lib/retention/segment";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit flow" };

export default async function FlowPage({ params }: { params: Promise<{ id: string }> }) {
  const v = await requireViewer();
  const id = Number((await params).id);
  const flow = Number.isInteger(id) ? await getFlow(id) : null;
  if (!flow) notFound();
  const locales = ["en", ...Object.keys(flow.translations)];
  return (
    <>
      <PageHeader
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
      <FlowEditor
        flowId={flow.id}
        readOnly={!v.canEdit}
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
