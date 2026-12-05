import { eq } from "drizzle-orm";
import { CurrencyForm, WorkspaceForm } from "@/components/forms";
import { PageHeader } from "@/components/shell/page-header";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { ThemePicker } from "@/components/theme-picker";
import { getDb } from "@/db";
import { workspaces } from "@/db/schema";
import { requireViewer } from "@/lib/auth";
import { currencyStatus, getInstance } from "@/lib/data";
import { env } from "@/lib/env";
import { brand } from "@/config/brand";
import { PICKER_ENABLED } from "@/themes/registry";
import { currentTheme } from "@/themes/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const v = await requireViewer();
  const [inst, fx, { theme, mode }] = await Promise.all([getInstance(), currencyStatus(), currentTheme()]);
  const db = await getDb();
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, v.workspaceId));
  const rates = Object.entries(inst.fxRates)
    .map(([c, r]) => `${c}=${r}`)
    .join(", ");
  return (
    <>
      <PageHeader editable title="Settings" description="Appearance for this browser, currencies for reports, workspaces, and an export of everything." />
      <div className="grid gap-5">
        {PICKER_ENABLED ? (
          <Panel>
            <PanelHeader title="Appearance" description="Each theme has its own signature: Stamp prints a retention slip, Harbor moors it in a buoy, Pulse puts it on a monitor." />
            <PanelBody>
              <ThemePicker theme={theme} mode={mode} canSetDefault={v.isOwner} />
            </PanelBody>
          </Panel>
        ) : null}
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel>
            <PanelHeader
              title="Currency"
              description={
                <>
                  Each workspace and each connected account keeps its own currency. Totals are converted into {fx.reporting}
                  {fx.used.length ? ` (in use: ${fx.used.join(", ")})` : ""}.{fx.missing.length ? ` Missing rates: ${fx.missing.join(", ")}.` : ""}
                </>
              }
            />
            <PanelBody>
              <CurrencyForm currency={ws?.currency ?? "USD"} reporting={inst.reportingCurrency} rates={rates} isOwner={v.isOwner} readOnly={!v.canEdit} />
            </PanelBody>
          </Panel>
          {env.multiWorkspace && v.isOwner ? (
            <Panel>
              <PanelHeader title="Workspaces" description="One per store, client or team. Members are invited per workspace." />
              <PanelBody>
                <WorkspaceForm />
              </PanelBody>
            </Panel>
          ) : null}
        </div>
        <Panel id="export" className="scroll-mt-6" data-testid="workspace-export">
          <PanelHeader
            title="Export everything"
            description="Every customer, cancel-flow session, answer, offer, failed payment, timeline event, flow and setting of this workspace in one JSON file. Keys, secrets and link hashes are left out. Use it to keep a copy, move to another tool, or before you uninstall."
          />
          <PanelBody>
            <p className="text-[13.5px] text-fg-2">
              {v.canEdit ? (
                <a href="/api/export?kind=workspace" download className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                  Download the workspace export (JSON)
                </a>
              ) : (
                "Owners and admins can download it."
              )}{" "}
              <a href={`${brand.repo}/blob/main/docs/uninstall.md`} target="_blank" rel="noreferrer" className="underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                Uninstalling OpenRetain ↗
              </a>
            </p>
          </PanelBody>
        </Panel>
      </div>
    </>
  );
}
