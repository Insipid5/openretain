import { PageHeader } from "@/components/shell/page-header";
import { SafetyForm } from "@/components/safety-forms";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { brand } from "@/config/brand";
import { KILL_SWITCHES } from "@/db/schema";
import { requireViewer } from "@/lib/auth";
import { getSettings } from "@/lib/retention/service";
import { KILL_LABELS, safetyOf } from "@/lib/retention/safety";

export const dynamic = "force-dynamic";
export const metadata = { title: "Safety" };

export default async function SafetyPage() {
  const v = await requireViewer();
  const settings = await getSettings(v.workspaceId);
  const safety = safetyOf(settings);
  const stored = settings.safety ?? {};
  const offNow = KILL_SWITCHES.filter((k) => safety.off[k]);
  return (
    <>
      <PageHeader
        editable
        title="Safety"
        description="Shadow mode, a kill switch per feature, and where customers cancel when OpenRetain will not. Each change takes effect on the next request and is written to the audit log."
      />
      {safety.shadow || offNow.length ? (
        <Notice tone="warn" role="status" className="mb-5" data-testid="safety-status">
          {safety.shadow ? "Shadow mode is on: nothing is written to Stripe and no customer email is sent. " : ""}
          {offNow.length ? `Switched off: ${offNow.map((k) => KILL_LABELS[k].label.toLowerCase()).join(", ")}.` : ""}
        </Notice>
      ) : null}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel>
          <PanelHeader title="Switches" description="For a trial next to your current tool, or to stop one feature at once without a deploy." />
          <PanelBody>
            <SafetyForm
              readOnly={!v.canEdit}
              shadow={Boolean(stored.shadowMode)}
              shadowForced={safety.env.shadow}
              fallbackUrl={stored.fallbackUrl ?? ""}
              switches={KILL_SWITCHES.map((k) => ({ key: k, ...KILL_LABELS[k], off: Boolean(stored.off?.[k]), forced: safety.env.off.includes(k) }))}
            />
          </PanelBody>
        </Panel>
        <div className="grid min-w-0 content-start gap-5">
          <Panel>
            <PanelHeader title="From the server" />
            <PanelBody className="grid gap-3 text-[13.5px] text-fg-2">
              <p>
                The same switches work from the environment for every workspace, and win over this page: <code>OPENRETAIN_SHADOW_MODE=true</code>, and{" "}
                <code>OPENRETAIN_KILL=cancel_flow,cancel_offers,recovery_emails,payment_banner,lifecycle_emails</code> (or <code>all</code>). Restart to apply.
              </p>
              <p>
                <a href={`${brand.repo}/blob/main/docs/operations.md#emergency-rollback`} target="_blank" rel="noreferrer" className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                  Emergency rollback steps ↗
                </a>
              </p>
            </PanelBody>
          </Panel>
        </div>
      </div>
    </>
  );
}
