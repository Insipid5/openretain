"use server";

import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { instance, memberships, workspaces } from "@/db/schema";
import { audit } from "@/lib/audit";
import { cookieOptions, requireAdmin, requireOwner, requireViewer, WORKSPACE_COOKIE } from "@/lib/auth";
import { ConnectionInputError, removeConnection, saveConnection } from "@/lib/connections";
import { env } from "@/lib/env";
import { CURRENCY_RE, parseRatesInput } from "@/lib/fx";
import { UnsafeUrlError } from "@/lib/safe-url";
import { isThemeId } from "@/themes/registry";

export interface ActionState {
  ok?: boolean;
  error?: string;
  message?: string;
  /** Shown once (an invitation link when no mail key is set, recovery codes). */
  secretOnce?: string[];
}

function fail(err: unknown): ActionState {
  if (err instanceof ConnectionInputError || err instanceof UnsafeUrlError) return { error: err.message };
  return { error: err instanceof Error ? err.message : "Something went wrong." };
}

/**
 * Saves a connection for the current workspace. Values are kept as typed; secrets left empty keep the saved
 * ones; URLs are SSRF-checked; secrets are encrypted. The provider id comes from a hidden field and is
 * checked against src/config/providers.json.
 */
export async function saveConnectionAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const provider = String(form.get("provider") ?? "");
    const fields = Object.fromEntries([...form.entries()].filter(([k]) => !k.startsWith("$")).map(([k, x]) => [k, String(x)]));
    await saveConnection(v.workspaceId, provider, fields);
    await audit(v, "connection.saved", provider);
    revalidatePath("/connections");
    return { ok: true, message: "Saved. Secrets are stored encrypted; leave a secret empty next time to keep it." };
  } catch (err) {
    return fail(err);
  }
}

export async function removeConnectionAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const provider = String(form.get("provider") ?? "");
    await removeConnection(v.workspaceId, provider);
    await audit(v, "connection.removed", provider);
    revalidatePath("/connections");
    return { ok: true, message: "Removed." };
  } catch (err) {
    return fail(err);
  }
}

/** The theme browsers get until they pick their own (owner only). */
export async function setDefaultThemeAction(theme: string): Promise<ActionState> {
  try {
    const v = await requireOwner();
    if (!isThemeId(theme)) return { error: "Unknown theme." };
    const db = await getDb();
    await db.insert(instance).values({ id: 1, theme }).onConflictDoUpdate({ target: instance.id, set: { theme, updatedAt: new Date() } });
    await audit(v, "theme.default", theme);
    return { ok: true, message: "Saved as the default for this install." };
  } catch (err) {
    return fail(err);
  }
}

/** Workspace currency, reporting currency and typed-in cross rates ("EUR=1.08, RSD=0.0092"). */
export async function saveCurrencyAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const currency = String(form.get("currency") ?? "").trim().toUpperCase();
    if (!CURRENCY_RE.test(currency)) return { error: "Use a 3-letter currency code, for example EUR." };
    const db = await getDb();
    await db.update(workspaces).set({ currency }).where(eq(workspaces.id, v.workspaceId));
    if (v.isOwner) {
      const reporting = String(form.get("reporting") ?? "").trim().toUpperCase();
      if (!CURRENCY_RE.test(reporting)) return { error: "Use a 3-letter code for the reporting currency." };
      const rates = parseRatesInput(String(form.get("rates") ?? ""));
      await db
        .insert(instance)
        .values({ id: 1, reportingCurrency: reporting, fxRates: rates, fxBase: reporting, fxSource: "manual", fxDate: new Date().toISOString().slice(0, 10) })
        .onConflictDoUpdate({
          target: instance.id,
          set: { reportingCurrency: reporting, fxRates: rates, fxBase: reporting, fxSource: "manual", fxDate: new Date().toISOString().slice(0, 10), updatedAt: new Date() },
        });
    }
    await audit(v, "currency.saved", currency);
    revalidatePath("/settings");
    return { ok: true, message: "Saved." };
  } catch (err) {
    return fail(err);
  }
}

/** Switches the workspace shown in this browser (only to one the viewer belongs to). */
export async function switchWorkspaceAction(form: FormData) {
  const v = await requireViewer();
  const id = Number(form.get("workspace"));
  if (!v.workspaces.some((w) => w.id === id)) return;
  (await cookies()).set(WORKSPACE_COOKIE, String(id), { ...(await cookieOptions(new Date(Date.now() + 365 * 864e5))), httpOnly: false });
  revalidatePath("/", "layout");
}

/** WORKSPACES=multi: the owner adds a workspace (a store, client or team) and owns it. */
export async function createWorkspaceAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireOwner();
    if (!env.multiWorkspace) return { error: "Set WORKSPACES=multi to use several workspaces." };
    const name = String(form.get("name") ?? "").trim().slice(0, 60);
    const currency = String(form.get("currency") ?? "USD").trim().toUpperCase();
    if (!name) return { error: "Give the workspace a name." };
    if (!CURRENCY_RE.test(currency)) return { error: "Use a 3-letter currency code." };
    const db = await getDb();
    const [ws] = await db.insert(workspaces).values({ name, currency }).returning({ id: workspaces.id });
    if (v.user) await db.insert(memberships).values({ userId: v.user.id, workspaceId: ws!.id, role: "owner" });
    await audit({ ...v, workspaceId: ws!.id }, "workspace.created", name);
    revalidatePath("/", "layout");
    return { ok: true, message: `Created ${name}. Switch to it in the menu.` };
  } catch (err) {
    return fail(err);
  }
}
