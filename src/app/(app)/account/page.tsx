import { PasswordForm, TotpSetup } from "@/components/forms";
import { PageHeader } from "@/components/shell/page-header";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Account" };

export default async function AccountPage() {
  const v = await requireViewer();
  if (!v.user) {
    return (
      <>
        <PageHeader title="Account" />
        <Notice tone="neutral">Accounts are off on this server (demo or local development without ADMIN_PASSWORD).</Notice>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Account" description={`${v.user.email} · ${v.role} of ${v.workspaceName}`} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Two-factor sign-in" description="A code from an authenticator app at every sign-in." />
          <PanelBody>
            <TotpSetup enabled={v.user.totpEnabled} />
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader title="Password" />
          <PanelBody>
            <PasswordForm />
          </PanelBody>
        </Panel>
      </div>
    </>
  );
}
