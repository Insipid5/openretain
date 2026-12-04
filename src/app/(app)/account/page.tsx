import { PasswordForm, TotpSetup } from "@/components/forms";
import { PageHeader } from "@/components/shell/page-header";
import { CircleUser } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { brand } from "@/config/brand";
import { requireViewer } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Account" };

export default async function AccountPage() {
  const v = await requireViewer();
  if (!v.user) {
    return (
      <>
        <PageHeader title="Account" />
        <Panel>
          <EmptyState
            icon={<CircleUser />}
            title={v.kind === "demo" ? "The demo has no accounts" : "Accounts are off on this server"}
            action={
              v.kind === "demo" ? (
                <a href={brand.repo} target="_blank" rel="noreferrer" className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px]">
                  Deploy your own copy
                </a>
              ) : undefined
            }
          >
            {v.kind === "demo"
              ? "On your own install, this is where you change your password and turn on two-factor sign-in."
              : "Set ADMIN_PASSWORD and restart: the first sign-in creates the owner, who can invite admins and viewers."}
          </EmptyState>
        </Panel>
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
