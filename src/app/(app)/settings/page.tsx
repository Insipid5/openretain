import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { CurrencyForm, WorkspaceForm } from "@/components/forms";
import { ThemePicker } from "@/components/theme-picker";
import { getDb } from "@/db";
import { workspaces } from "@/db/schema";
import { requireViewer } from "@/lib/auth";
import { currencyStatus, getInstance } from "@/lib/data";
import { env } from "@/lib/env";
import { isThemeMode, MODE_COOKIE, PICKER_ENABLED, resolveTheme, THEME_COOKIE } from "@/themes/registry";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const v = await requireViewer();
  const [inst, fx] = await Promise.all([getInstance(), currencyStatus()]);
  const db = await getDb();
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, v.workspaceId));
  const jar = await cookies();
  const mode = jar.get(MODE_COOKIE)?.value;
  const rates = Object.entries(inst.fxRates)
    .map(([c, r]) => `${c}=${r}`)
    .join(", ");
  return (
    <>
      <h1>Settings</h1>
      {PICKER_ENABLED ? (
        <section className="panel">
          <h2>Appearance</h2>
          <ThemePicker theme={resolveTheme(jar.get(THEME_COOKIE)?.value, inst.theme, env.defaultTheme)} mode={isThemeMode(mode) ? mode : "system"} canSetDefault={v.isOwner} />
        </section>
      ) : null}
      <section className="panel">
        <h2>Currency</h2>
        <p className="muted small">
          Each workspace and each connected account keeps its own currency. Totals are converted into {fx.reporting}
          {fx.used.length ? ` (in use: ${fx.used.join(", ")})` : ""}.{fx.missing.length ? ` Missing rates: ${fx.missing.join(", ")}.` : ""}
        </p>
        <CurrencyForm currency={ws?.currency ?? "USD"} reporting={inst.reportingCurrency} rates={rates} isOwner={v.isOwner} readOnly={!v.canEdit} />
      </section>
      {env.multiWorkspace && v.isOwner ? (
        <section className="panel">
          <h2>Workspaces</h2>
          <p className="muted small">One per store, client or team. Members are invited per workspace.</p>
          <WorkspaceForm />
        </section>
      ) : null}
    </>
  );
}
