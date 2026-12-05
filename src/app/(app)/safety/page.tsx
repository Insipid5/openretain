import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { GuardrailsForm, HoldoutForm, HorizonForm, SafetyForm } from "@/components/safety-forms";
import { horizonOf } from "@/lib/retention/bandit";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { brand } from "@/config/brand";
import { KILL_SWITCHES } from "@/db/schema";
import { requireViewer } from "@/lib/auth";
import { getSettings, safetyFor } from "@/lib/retention/service";
import { cooldownDays, describeGuardrails } from "@/lib/retention/guardrails";
import { KILL_LABELS } from "@/lib/retention/safety";

export const dynamic = "force-dynamic";
export const metadata = { title: "Safety" };

export default async function SafetyPage() {
  const v = await requireViewer();
  const settings = await getSettings(v.workspaceId);
  const safety = await safetyFor(settings);
  const stored = settings.safety ?? {};
  const offNow = KILL_SWITCHES.filter((k) => safety.off[k]);
  const g = stored.guardrails;
  const str = (n: number | undefined) => (n ? String(n) : "");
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
          {safety.keyOff.length ? (
            <span data-testid="safety-key-off">
              {" "}
              Only a read-only Stripe key is saved, so {safety.keyOff.map((k) => KILL_LABELS[k].label.toLowerCase()).join(", ")} stay off until a write key is added under <Link href="/connections">Connections</Link>.
            </span>
          ) : null}
        </Notice>
      ) : null}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 content-start gap-5">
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
          <Panel>
            <PanelHeader title="Holdout groups" description="Measure what OpenRetain adds: a random share of customers gets nothing from it, and the results are compared." />
            <PanelBody>
              <HoldoutForm readOnly={!v.canEdit} cancelPct={stored.holdout?.cancelPct ?? 0} recoveryPct={stored.holdout?.recoveryPct ?? 0} />
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="Value horizon" description="How many months of MRR an offer's cost is weighed against: a projection, replaced in part by observed stays once there is enough history." />
            <PanelBody>
              <HorizonForm readOnly={!v.canEdit} months={horizonOf(stored)} />
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="Offer guardrails" description="Who gets a save offer, and how much one may give away, whatever the flows say." />
            <PanelBody>
              <GuardrailsForm
                readOnly={!v.canEdit}
                values={{
                  cooldownDays: cooldownDays(g),
                  minTenureDays: str(g?.minTenureDays),
                  plans: (g?.plans ?? []).join(", "),
                  minMrr: g?.minMrrCents ? (g.minMrrCents / 100).toFixed(2) : "",
                  maxPercentOff: str(g?.maxPercentOff),
                  maxDiscountMonths: str(g?.maxDiscountMonths),
                }}
              />
            </PanelBody>
          </Panel>
        </div>
        <div className="grid min-w-0 content-start gap-5">
          <Panel>
            <PanelHeader title="In force now" />
            <PanelBody>
              <ul className="grid list-disc gap-1.5 pl-5 text-[13.5px] text-fg-2" data-testid="guardrails-summary">
                {describeGuardrails(g).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </PanelBody>
          </Panel>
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
