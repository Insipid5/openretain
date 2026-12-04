import { ConnectionForm } from "@/components/forms";
import { PROVIDERS } from "@/config/providers";
import { requireViewer } from "@/lib/auth";
import { listConnectionViews } from "@/lib/data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connections" };

export default async function ConnectionsPage() {
  const v = await requireViewer();
  const views = await listConnectionViews();
  return (
    <>
      <h1>Connections</h1>
      <p className="muted">Secrets are encrypted with AES-256-GCM and never shown again. Everything else you typed is kept, so a reconnect only asks for what changed.</p>
      {PROVIDERS.map((p) => {
        const view = views.find((x) => x.provider === p.id)!;
        return (
          <section className="panel" key={p.id} data-provider={p.id}>
            <h2>
              {p.name}
              <span className="badge">{view.status === "none" ? "Not connected" : "Saved"}</span>
            </h2>
            <p className="muted small">{p.description}</p>
            <ConnectionForm provider={p} values={view.values} savedSecrets={view.savedSecrets} readOnly={!v.canEdit} />
          </section>
        );
      })}
    </>
  );
}
