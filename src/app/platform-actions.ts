"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { ALERT_KINDS, alertRules, apiTokens, memberships, retentionSettings } from "@/db/schema";
import { SCOPES, generateApiToken } from "@/lib/api/tokens";
import { audit } from "@/lib/audit";
import { isDemo, ReadOnlyError, requireAdmin, requireViewer } from "@/lib/auth";
import { ALERT_DEFAULTS } from "@/lib/notify/alerts";
import { sendTestDigest } from "@/lib/notify/send";
import { retryDeliveryNow } from "@/lib/notify/webhooks";
import { getSettings } from "@/lib/retention/service";
import { replayStripeEvent, ReplayError } from "@/lib/retention/webhook-log";
import { requestStripeSync, syncStripeCustomers } from "@/lib/retention/sync";
import { connectionSecrets } from "@/lib/connections";
import { RestStripe } from "@/lib/stripe";
import { READ_KEY_PERMISSIONS, STRIPE_KEY_PERMISSIONS } from "@/lib/stripe-requirements";
import type { ActionState } from "./actions";

function fail(err: unknown): ActionState {
  if (err instanceof z.ZodError) return { error: err.issues[0]?.message ?? "Invalid input." };
  return { error: err instanceof Error ? err.message : "Something went wrong." };
}

/* ------------------------------------------------------------------------------------------------ API tokens */

export interface TokenState extends ActionState {
  /** The new token, returned once and never stored in plain text. */
  token?: string;
}

/** Creates a read-only token for the current workspace. Owners and admins only; shown once, stored as a SHA-256. */
export async function createApiTokenAction(_: TokenState, form: FormData): Promise<TokenState> {
  try {
    const v = await requireAdmin();
    const name = z.string().trim().min(1, "Give the token a name, e.g. Claude or Metabase.").max(80, "At most 80 characters.").parse(form.get("name"));
    const db = await getDb();
    const open = await db.select({ id: apiTokens.id }).from(apiTokens).where(and(eq(apiTokens.workspaceId, v.workspaceId), isNull(apiTokens.revokedAt)));
    if (open.length >= 25) return { error: "This workspace has 25 active tokens. Revoke one you no longer use first." };
    // Aggregate metrics always; customer-level reads and signal writes only when ticked.
    const scopes = SCOPES.filter((s) => s === "metrics:read" || form.get(`scope:${s}`) === "on");
    const t = generateApiToken();
    await db.insert(apiTokens).values({ workspaceId: v.workspaceId, name, tokenHash: t.hash, prefix: t.prefix, createdBy: v.user?.id ?? null, scopes: scopes.join(",") });
    await audit(v, "api_token.created", `${name} (${scopes.join(", ")})`);
    revalidatePath("/developers");
    return { ok: true, message: "Copy the token now: it is shown only once.", token: t.token };
  } catch (err) {
    return fail(err);
  }
}

export async function revokeApiTokenAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const id = Number(form.get("id"));
    const db = await getDb();
    const done = await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, id), eq(apiTokens.workspaceId, v.workspaceId), isNull(apiTokens.revokedAt)))
      .returning({ name: apiTokens.name });
    if (!done.length) return { error: "That token is not an active token of this workspace." };
    await audit(v, "api_token.revoked", done[0]!.name);
    revalidatePath("/developers");
    return { ok: true, message: "Revoked. Requests with this token now get 401." };
  } catch (err) {
    return fail(err);
  }
}

/* ------------------------------------------------------------------------------------------------ digest and alerts */

/** Alert rules (on/off, threshold, Slack, email) and whether the digest also goes to Slack. Owners and admins. */
export async function saveAlertRulesAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const db = await getDb();
    const rows = ALERT_KINDS.map((kind) => {
      const d = ALERT_DEFAULTS[kind];
      let threshold: number | null = null;
      if (d.threshold !== null) {
        const raw = String(form.get(`threshold.${kind}`) ?? "").trim();
        threshold = raw === "" ? d.threshold : Number(raw);
        if (!Number.isFinite(threshold) || threshold < (d.min ?? 0) || threshold > (d.max ?? 1e9)) throw new Error(`${d.title}: the threshold must be between ${d.min} and ${d.max}.`);
      }
      return { workspaceId: v.workspaceId, kind, enabled: form.get(`enabled.${kind}`) === "on", threshold, slack: form.get(`slack.${kind}`) === "on", email: form.get(`email.${kind}`) === "on", updatedAt: new Date() };
    });
    for (const r of rows) {
      await db
        .insert(alertRules)
        .values(r)
        .onConflictDoUpdate({ target: [alertRules.workspaceId, alertRules.kind], set: { enabled: r.enabled, threshold: r.threshold, slack: r.slack, email: r.email, updatedAt: r.updatedAt } });
    }
    await getSettings(v.workspaceId);
    await db.update(retentionSettings).set({ digestSlack: form.get("digestSlack") === "on", updatedAt: new Date() }).where(eq(retentionSettings.workspaceId, v.workspaceId));
    await audit(v, "alerts.saved", rows.map((r) => `${r.kind}:${r.enabled ? "on" : "off"}`).join(" "));
    revalidatePath("/alerts");
    return { ok: true, message: "Saved. Rules are checked on every scheduled run." };
  } catch (err) {
    return fail(err);
  }
}

/** Each member's own opt-ins: the weekly digest and alert emails. Viewers may set their own; the demo saves nothing. */
export async function saveMyNotificationsAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    if (isDemo()) throw new ReadOnlyError();
    const v = await requireViewer();
    if (!v.user) return { error: "Emails go to team members. Turn on accounts (ADMIN_PASSWORD) to get the digest by email; Slack works without them." };
    const db = await getDb();
    const weeklyDigest = form.get("weeklyDigest") === "on";
    const alertEmails = form.get("alertEmails") === "on";
    await db.update(memberships).set({ weeklyDigest, alertEmails }).where(and(eq(memberships.userId, v.user.id), eq(memberships.workspaceId, v.workspaceId)));
    await audit(v, "notifications.saved", `digest ${weeklyDigest ? "on" : "off"}, alerts ${alertEmails ? "on" : "off"}`);
    revalidatePath("/alerts");
    return { ok: true, message: `Saved. ${weeklyDigest || alertEmails ? `Emails go to ${v.user.email}.` : "You get no emails from this workspace."}` };
  } catch (err) {
    return fail(err);
  }
}

/** Sends the digest preview now, to the signed-in admin's email or to Slack. */
export async function sendTestDigestAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const to = form.get("to") === "slack" ? { slack: true } : { email: v.user?.email };
    if (!to.slack && !to.email) return { error: "Sign in with an account to send a test email, or send it to Slack." };
    await sendTestDigest(v.workspaceId, to);
    revalidatePath("/alerts");
    return { ok: true, message: to.slack ? "Sent to Slack." : `Sent to ${to.email}.` };
  } catch (err) {
    return fail(err);
  }
}

/* ------------------------------------------------------------------------------------------------ data health */

/** Runs a failed Stripe event again from its stored payload. */
export async function replayEventAction(_: ActionState, form: FormData): Promise<ActionState> {
  let id: number;
  try {
    const v = await requireAdmin();
    id = Number(form.get("id"));
    if (!Number.isInteger(id) || id < 1) return { error: "Unknown event." };
    const r = await replayStripeEvent(v.workspaceId, id);
    await audit(v, "webhook.replayed", `event ${id}: ${r.ok ? "ok" : "failed"}`);
    revalidatePath("/data-health");
    if (!r.ok) return { error: r.message };
  } catch (err) {
    if (err instanceof ReplayError) return { error: err.message };
    return fail(err);
  }
  // The row leaves the Failed filter, and its button with it: the page says what happened instead.
  const status = String(form.get("status") ?? "");
  const q = new URLSearchParams({ ...(/^(failed|processed|ignored)$/.test(status) ? { status } : {}), replayed: String(id) });
  redirect(`/data-health?${q.toString()}#events`);
}

/* ------------------------------------------------------------------------------------------------ Stripe import and key */

/** Data health > Sync now: starts a new pass of the customer import and runs its first pages right away. Admins only. */
export async function syncStripeNowAction(): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    await requestStripeSync(v.workspaceId);
    const r = await syncStripeCustomers(v.workspaceId, { maxPages: 3, budgetMs: 10_000 });
    await audit(v, "stripe.sync", `${r.status}: ${r.written} customers`);
    revalidatePath("/data-health");
    if (r.status === "error" || r.status === "skipped") return { error: r.message };
    return { ok: true, message: r.message };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Data health > Check the key: one cheap read per permission each saved restricted key needs (the write key, and the
 * read-only key when there is one); names the missing ones. Admins only.
 */
export async function checkStripeKeyAction(): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const s = await connectionSecrets(v.workspaceId, "stripe");
    if (!s.secretKey && !s.readKey) return { error: "No Stripe key is saved yet. Add one under Connections." };
    const missing: string[] = [];
    const unknown: string[] = [];
    for (const [label, key, perms] of [
      ["write key", s.secretKey, STRIPE_KEY_PERMISSIONS],
      ["read-only key", s.readKey, READ_KEY_PERMISSIONS],
    ] as const) {
      if (!key) continue;
      const checks = await new RestStripe(key).checkPermissions(perms);
      missing.push(...checks.filter((c) => c.ok === false).map((c) => `${c.resource} (${c.access}, ${label})`));
      unknown.push(...checks.filter((c) => c.ok === null).map((c) => `${c.resource} (${label})`));
    }
    if (missing.length) return { error: `Missing: ${missing.join(", ")}. Edit the restricted key in Stripe and add them.${unknown.length ? ` Could not check: ${unknown.join(", ")}.` : ""}` };
    const which = s.secretKey && s.readKey ? "Both keys can" : s.readKey ? "The read-only key can" : "The key can";
    return {
      ok: true,
      message: `${which} read everything OpenRetain needs${unknown.length ? ` (could not check ${unknown.join(", ")})` : ""}. ${
        s.secretKey ? "Write access is checked by Stripe the first time an offer or link uses it." : "No write key is saved: the cancel flow, save offers, recovery and lifecycle emails and the payment banner are off."
      }`,
    };
  } catch (err) {
    return fail(err);
  }
}

/** Data health: send a waiting or given-up outgoing webhook again now. Owners and admins. */
export async function retryWebhookAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const id = Number(form.get("id"));
    if (!Number.isInteger(id) || id < 1) return { error: "Unknown message." };
    const r = await retryDeliveryNow(v.workspaceId, id);
    if (!r) return { error: "This message was already delivered." };
    await audit(v, "webhook.retried", `delivery ${id}: ${r}`);
    revalidatePath("/data-health");
    return r === "delivered" ? { ok: true, message: "Delivered." } : r === "busy" ? { ok: true, message: "Already being sent." } : { error: "Still failing; it is retried on schedule." };
  } catch (err) {
    return fail(err);
  }
}
