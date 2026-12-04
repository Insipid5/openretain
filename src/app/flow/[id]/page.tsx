import type { Metadata } from "next";
import { CancelFlow } from "@/components/cancel-flow";
import { isPreview, loadSession } from "@/lib/retention/service";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cancel subscription", robots: { index: false, follow: false } };

export default async function FlowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = await loadSession(id);
  if (!loaded) {
    return (
      <main className="flow-page">
        <section className="flow-card" role="alert">
          <h1>This link is not valid</h1>
          <p className="muted">Open the cancel page again from your account settings.</p>
        </section>
      </main>
    );
  }
  const { session, content, settings, expired } = loaded;
  const finished = session.outcome === "saved" || session.outcome === "canceled" ? session.outcome : null;
  const style = settings.accent ? ({ "--accent": settings.accent } as React.CSSProperties) : undefined;
  return (
    <main className="flow-page" style={style}>
      <CancelFlow
        sessionId={id}
        brandName={settings.brandName}
        texts={content.texts}
        reasons={content.reasons.map(({ id, label, followUp }) => ({ id, label, followUp: Boolean(followUp) }))}
        oneClickCancel={settings.oneClickCancel}
        poweredBy={settings.poweredBy}
        preview={isPreview(id)}
        expired={expired && !finished}
        finished={finished}
        supportEmail={settings.supportEmail}
      />
    </main>
  );
}
