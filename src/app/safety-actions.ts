"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { horizonOf, MAX_HORIZON_MONTHS, MIN_HORIZON_MONTHS, VALUE_HORIZON_MONTHS } from "@/lib/retention/bandit";
import { KILL_SWITCHES, retentionSettings, type Guardrails, type SafetySettings } from "@/db/schema";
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

const optInt = (min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((v) => (v === "" ? undefined : Number(v)))
    .pipe(z.number().int(`use a whole number from ${min} to ${max}`).min(min).max(max).optional());

/** Offer guardrails (the Safety page): limits on who gets an offer and how much one may give away. */
export async function saveGuardrailsAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const get = (k: string) => String(form.get(k) ?? "");
    const cooldownDays = optInt(0, 730).parse(get("cooldownDays")) ?? 365;
    const minTenureDays = optInt(0, 3650).parse(get("minTenureDays"));
    const maxPercentOff = optInt(1, 100).parse(get("maxPercentOff"));
    const maxDiscountMonths = optInt(1, 36).parse(get("maxDiscountMonths"));
    const mrr = get("minMrr").trim();
    const minMrrCents = mrr === "" ? undefined : Math.round(z.number().min(0).max(1_000_000).parse(Number(mrr)) * 100);
    const plans = get("plans")
      .split(",")
      .map((p) => p.trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 50);
    const guardrails: Guardrails = {
      cooldownDays,
      ...(minTenureDays ? { minTenureDays } : {}),
      ...(plans.length ? { plans } : {}),
      ...(minMrrCents ? { minMrrCents } : {}),
      ...(maxPercentOff ? { maxPercentOff } : {}),
      ...(maxDiscountMonths ? { maxDiscountMonths } : {}),
    };
    const { before } = await patchSafety(v.workspaceId, (s) => ({ ...s, guardrails }));
    await audit(v, "guardrails.saved", JSON.stringify({ before: before.guardrails ?? null, after: guardrails }).slice(0, 500));
    return { ok: true, message: "Saved. The limits apply to the next offer chosen or accepted." };
  } catch (err) {
    return fail(err);
  }
}

/** Holdout groups (the Safety page): percent of cancel attempts and of failed payments OpenRetain leaves alone. */
export async function saveHoldoutAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const cancelPct = optInt(0, 50).parse(String(form.get("cancelPct") ?? "")) ?? 0;
    const recoveryPct = optInt(0, 50).parse(String(form.get("recoveryPct") ?? "")) ?? 0;
    const { before } = await patchSafety(v.workspaceId, (s) => ({ ...s, holdout: { cancelPct, recoveryPct } }));
    await audit(v, "holdout.saved", `cancel ${before.holdout?.cancelPct ?? 0}% -> ${cancelPct}%, recovery ${before.holdout?.recoveryPct ?? 0}% -> ${recoveryPct}%`);
    revalidatePath("/flows");
    revalidatePath("/recovery");
    return { ok: true, message: cancelPct || recoveryPct ? `Saved. Holdouts: ${cancelPct}% of cancel attempts, ${recoveryPct}% of failed payments.` : "Saved. Holdouts are off." };
  } catch (err) {
    return fail(err);
  }
}

/** The value horizon (the Safety page, Measurement): months over which an offer's cost is weighed against what it keeps. */
export async function saveHorizonAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const months = optInt(MIN_HORIZON_MONTHS, MAX_HORIZON_MONTHS).parse(String(form.get("valueHorizonMonths") ?? "")) ?? VALUE_HORIZON_MONTHS;
    const { before } = await patchSafety(v.workspaceId, (s) => ({ ...s, valueHorizonMonths: months }));
    await audit(v, "value_horizon.saved", `${horizonOf(before)} -> ${months} months`);
    revalidatePath("/flows");
    revalidatePath("/");
    return { ok: true, message: `Saved. Offers are weighed over ${months} months from the next decision on; past decisions keep the share they were recorded with.` };
  } catch (err) {
    return fail(err);
  }
}
