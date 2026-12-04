import Link from "next/link";
import { notFound } from "next/navigation";
import { FlowEditor } from "@/components/flow-editor";
import { createFlowAction, deleteFlowAction, previewFlowAction } from "@/app/retention-actions";
import { requireViewer } from "@/lib/auth";
import { getFlow } from "@/lib/data";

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
      <p className="small" style={{ margin: "0 0 8px" }}>
        <Link href="/flows">← Cancel flows</Link>
      </p>
      <div className="page-head">
        <h1>{flow.name}</h1>
        <div className="row">
          {locales.map((l) => (
            <form action={previewFlowAction} key={l}>
              <input type="hidden" name="flowId" value={flow.id} />
              <input type="hidden" name="locale" value={l} />
              <button type="submit" className="quiet">
                Preview{locales.length > 1 ? ` (${l})` : ""}
              </button>
            </form>
          ))}
          {v.canEdit ? (
            <form action={createFlowAction}>
              <input type="hidden" name="copyOf" value={flow.id} />
              <button type="submit" className="quiet">
                Create A/B variant
              </button>
            </form>
          ) : null}
        </div>
      </div>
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
        <form action={deleteFlowAction} style={{ marginTop: 24 }}>
          <input type="hidden" name="flowId" value={flow.id} />
          <button type="submit" className="quiet">
            Delete this flow
          </button>
        </form>
      ) : null}
    </>
  );
}
