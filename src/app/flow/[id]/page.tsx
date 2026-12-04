import type { Metadata } from "next";
import { CancelFlow } from "@/components/cancel-flow";
import { isPreview, loadSession } from "@/lib/retention/service";
import { currentTheme } from "@/themes/server";
import { themeSlots } from "@/themes/slots";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cancel subscription", robots: { index: false, follow: false } };

/** White or near-black text on the workspace's accent, whichever reads better (WCAG contrast). */
function onColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const lin = (i: number) => {
    const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  return 1.05 / (l + 0.05) >= 4.5 ? "#fff" : "#111";
}

export default async function FlowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [loaded, { theme }] = await Promise.all([loadSession(id), currentTheme()]);
  // The customer-facing flow is always light (it is framed inside the customer's own app), in the theme's
  // light tokens: data-theme/data-mode on the wrapper re-declare them, whatever the admin's mode is.
  if (!loaded) {
    return (
      <main className="flow-page" data-theme={theme} data-mode="light">
        <section className="flow-card flow-done" role="alert">
          <h1>This link is not valid</h1>
          <p>Open the cancel page again from your account settings.</p>
        </section>
      </main>
    );
  }
  const { session, content, settings, expired } = loaded;
  const finished = session.outcome === "saved" || session.outcome === "canceled" ? session.outcome : null;
  const style = settings.accent ? ({ "--accent": settings.accent, "--on-accent": onColor(settings.accent) } as React.CSSProperties) : undefined;
  const { FlowAccent, KeptMark } = await themeSlots();
  return (
    <main className="flow-page" data-theme={theme} data-mode="light" style={style}>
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
        accent={<FlowAccent />}
        kept={<KeptMark />}
      />
    </main>
  );
}
