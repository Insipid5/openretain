"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { KILL_SWITCHES, retentionSettings, type SafetySettings } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/retention/service";
import type { ActionState } from "./actions";

function fail(err: unknown): ActionState {
  if (err instanceof z.ZodError) {
    const i = err.issues[0]!;
    return { error: `${i.path.join(".") || "Form"}: ${i.message}` };
  }
  return { error: err instanceof Error ? err.message : "Something went wrong." };
}

async function patchSafety(workspaceId: number, patch: (s: SafetySettings) => SafetySettings) {
  const settings = await getSettings(workspaceId);
  const next = patch(settings.safety ?? {});
  const db = await getDb();
  await db.update(retentionSettings).set({ safety: next, updatedAt: new Date() }).where(eq(retentionSettings.workspaceId, workspaceId));
  revalidatePath("/safety");
  return { before: settings.safety ?? {}, after: next };
}

const fallbackUrl = z.union([z.literal(""), z.string().trim().url("enter a full https:// address").startsWith("https://", "use an https:// link")]);

/** Shadow mode, the kill switches and the fallback cancel URL (the Safety page). Every change is in the audit log. */
export async function saveSafetyAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const url = fallbackUrl.parse(String(form.get("fallbackUrl") ?? "").trim());
    const shadow = form.get("shadowMode") === "on";
    const off = Object.fromEntries(KILL_SWITCHES.map((k) => [k, form.get(`off_${k}`) === "on"]));
    const { before } = await patchSafety(v.workspaceId, (s) => ({ ...s, shadowMode: shadow, off, fallbackUrl: url || undefined }));
    const changed = [
      Boolean(before.shadowMode) !== shadow && `shadow mode ${shadow ? "on" : "off"}`,
      ...KILL_SWITCHES.filter((k) => Boolean(before.off?.[k]) !== off[k]).map((k) => `${k} ${off[k] ? "off" : "on"}`),
      (before.fallbackUrl ?? "") !== url && "fallback URL",
    ].filter(Boolean);
    await audit(v, "safety.saved", changed.join(", ") || "no change");
    const stopped = KILL_SWITCHES.filter((k) => off[k]);
    return {
      ok: true,
      message: shadow ? "Saved. Shadow mode is on: nothing is written to Stripe and no customer email is sent." : stopped.length ? `Saved. Switched off: ${stopped.length} feature${stopped.length === 1 ? "" : "s"}.` : "Saved. Everything is on.",
    };
  } catch (err) {
    return fail(err);
  }
}
