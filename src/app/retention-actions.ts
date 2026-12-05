"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { ADAPTIVE, flows, OFFER_KINDS, retentionSettings } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireAdmin, requireOwner, requireViewer } from "@/lib/auth";
import { RateLimiter } from "@/lib/rate-limit";
import { getSettings, startPreview } from "@/lib/retention/service";
import { newPublicId } from "@/lib/retention/signing";
import { DEFAULT_OFFERS, DEFAULT_REASONS, DEFAULT_TEXTS, lifecycleOf } from "@/lib/retention/texts";
import type { ActionState } from "./actions";

function fail(err: unknown): ActionState {
  if (err instanceof z.ZodError) {
    const i = err.issues[0]!;
    return { error: `${i.path.join(".") || "Form"}: ${i.message}` };
  }
  return { error: err instanceof Error ? err.message : "Something went wrong." };
}

const id = z.string().trim().regex(/^[a-z0-9-]{1,32}$/, "use lower-case letters, digits and dashes");
const text = (max: number) => z.string().trim().max(max);

const offerSchema = z
  .object({
    id,
    kind: z.enum(OFFER_KINDS),
    title: text(120).min(1, "give the offer a title"),
    body: text(400),
    percentOff: z.number().int().min(1).max(100).optional(),
    durationMonths: z.number().int().min(1).max(36).optional(),
    pauseMonths: z.number().int().min(1).max(12).optional(),
    priceId: z.string().trim().regex(/^price_[A-Za-z0-9_]{3,64}$/, "a Stripe price id starts with price_").optional(),
    priceLabel: text(60).optional(),
    trialDays: z.number().int().min(1).max(90).optional(),
    contactUrl: z.string().trim().url().startsWith("https://", "use an https:// link").optional(),
  })
  .superRefine((o, ctx) => {
    const need = { discount: ["percentOff", "durationMonths"], pause: ["pauseMonths"], switch_plan: ["priceId"], extend_trial: ["trialDays"], contact: ["contactUrl"] }[o.kind] as (keyof typeof o)[];
    for (const k of need) if (o[k] === undefined) ctx.addIssue({ code: "custom", path: [k], message: `required for a ${o.kind.replace("_", " ")} offer` });
  });

const flowSchema = z
  .object({
    name: text(80).min(1, "give the flow a name"),
    status: z.enum(["active", "draft"]),
    weight: z.number().int().min(0).max(100),
    segment: z.object({
      plans: z.array(text(80)).max(20).optional(),
      intervals: z.array(z.enum(["month", "year"])).optional(),
      minMrr: z.number().min(0).optional(),
      maxMrr: z.number().min(0).optional(),
      minTenureDays: z.number().int().min(0).optional(),
      maxTenureDays: z.number().int().min(0).optional(),
    }),
    texts: z.object({
      title: text(120).min(1),
      question: text(200).min(1),
      followUpLabel: text(200),
      keepButton: text(60).min(1),
      cancelButton: text(60).min(1),
      savedMessage: text(300),
      canceledMessage: text(300),
    }),
    reasons: z
      .array(
        z.object({
          id,
          label: text(120).min(1, "every answer needs a label"),
          offerId: z.string().max(32).optional(),
          candidates: z.array(z.string().max(32)).max(4).optional(),
          followUp: z.boolean().optional(),
        }),
      )
      .min(1, "add at least one answer")
      .max(12),
    offers: z.array(offerSchema).max(8),
    defaultOfferId: z.string().max(32).nullable(),
    translations: z.record(z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/, "locale like de or pt-BR"), z.record(z.string().max(80), text(400))),
  })
  .superRefine((f, ctx) => {
    const ids = new Set(f.offers.map((o) => o.id));
    if (ids.size !== f.offers.length) ctx.addIssue({ code: "custom", path: ["offers"], message: "two offers share an id" });
    if (new Set(f.reasons.map((r) => r.id)).size !== f.reasons.length) ctx.addIssue({ code: "custom", path: ["reasons"], message: "two answers share an id" });
    for (const r of f.reasons) {
      if (r.offerId === ADAPTIVE) {
        const c = r.candidates ?? [];
        if (c.length < 2 || c.length > 4) ctx.addIssue({ code: "custom", path: ["reasons", r.id], message: "an adaptive answer needs 2 to 4 candidate offers" });
        if (new Set(c).size !== c.length) ctx.addIssue({ code: "custom", path: ["reasons", r.id], message: "lists the same candidate twice" });
        for (const o of c) if (!ids.has(o)) ctx.addIssue({ code: "custom", path: ["reasons", r.id], message: `has a missing candidate offer "${o}"` });
      } else if (r.offerId && r.offerId !== "none" && !ids.has(r.offerId)) ctx.addIssue({ code: "custom", path: ["reasons", r.id], message: `points to a missing offer "${r.offerId}"` });
    }
    if (f.defaultOfferId && !ids.has(f.defaultOfferId)) ctx.addIssue({ code: "custom", path: ["defaultOfferId"], message: "points to a missing offer" });
    const s = f.segment;
    if (s.minMrr != null && s.maxMrr != null && s.minMrr > s.maxMrr) ctx.addIssue({ code: "custom", path: ["segment", "minMrr"], message: "is above the maximum" });
  });

export type FlowInput = z.infer<typeof flowSchema>;

/** Saves the flow editor (the client sends the whole flow as JSON in `payload`). */
export async function saveFlowAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const flowId = Number(form.get("flowId"));
    const data = flowSchema.parse(JSON.parse(String(form.get("payload") ?? "{}")));
    const db = await getDb();
    const res = await db
      .update(flows)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(flows.id, flowId), eq(flows.workspaceId, v.workspaceId)))
      .returning({ id: flows.id });
    if (!res.length) return { error: "Flow not found." };
    await audit(v, "flow.saved", data.name);
    revalidatePath("/flows");
    revalidatePath(`/flows/${flowId}`);
    return { ok: true, message: data.status === "active" ? "Saved. The flow is live for matching customers." : "Saved as a draft." };
  } catch (err) {
    if (err instanceof SyntaxError) return { error: "The form could not be read. Reload the page and try again." };
    return fail(err);
  }
}

export async function createFlowAction(form: FormData) {
  const v = await requireAdmin();
  const db = await getDb();
  const copyOf = Number(form.get("copyOf") || 0);
  let values;
  if (copyOf) {
    const [src] = await db.select().from(flows).where(and(eq(flows.id, copyOf), eq(flows.workspaceId, v.workspaceId)));
    if (!src) throw new Error("Flow not found.");
    // An A/B variant: same segment, draft, traffic split evenly once activated.
    values = { ...src, id: undefined, name: `${src.name} (variant B)`, status: "draft" as const, weight: 50, createdAt: new Date(), updatedAt: new Date() };
  } else {
    values = { workspaceId: v.workspaceId, name: "New cancel flow", status: "draft" as const, weight: 50, segment: {}, texts: DEFAULT_TEXTS, reasons: DEFAULT_REASONS, offers: DEFAULT_OFFERS, defaultOfferId: "discount", translations: {} };
  }
  const [row] = await db.insert(flows).values(values).returning({ id: flows.id });
  await audit(v, copyOf ? "flow.variant" : "flow.created", String(row!.id));
  revalidatePath("/flows");
  redirect(`/flows/${row!.id}`);
}

export async function deleteFlowAction(form: FormData) {
  const v = await requireAdmin();
  const flowId = Number(form.get("flowId"));
  const db = await getDb();
  await db.delete(flows).where(and(eq(flows.id, flowId), eq(flows.workspaceId, v.workspaceId)));
  await audit(v, "flow.deleted", String(flowId));
  revalidatePath("/flows");
  redirect("/flows");
}

const previewLimit = new RateLimiter(30);

/** Opens a flow as a customer would see it. Nothing is charged or cancelled; works in the read-only demo too. */
export async function previewFlowAction(form: FormData) {
  const v = await requireViewer();
  if (!previewLimit.take(`${v.workspaceId}:${v.sessionId ?? "demo"}`).ok) throw new Error("Too many previews. Wait a minute.");
  const flowId = Number(form.get("flowId"));
  const locale = String(form.get("locale") ?? "en").slice(0, 5);
  const sid = await startPreview(v.workspaceId, flowId, /^[a-z]{2}(-[A-Z]{2})?$/.test(locale) ? locale : "en");
  redirect(`/flow/${sid}`);
}

const settingsSchema = z.object({
  brandName: text(60),
  accent: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a hex colour like #B07D1A")]),
  supportEmail: z.union([z.literal(""), z.string().trim().email()]),
  oneClickCancel: z.boolean(),
  poweredBy: z.boolean(),
});

export async function saveBrandingAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const d = settingsSchema.parse({
      brandName: String(form.get("brandName") ?? ""),
      accent: String(form.get("accent") ?? ""),
      supportEmail: String(form.get("supportEmail") ?? ""),
      oneClickCancel: form.get("oneClickCancel") === "on",
      poweredBy: form.get("poweredBy") === "on",
    });
    await getSettings(v.workspaceId);
    const db = await getDb();
    await db
      .update(retentionSettings)
      .set({ ...d, accent: d.accent || null, supportEmail: d.supportEmail || null, updatedAt: new Date() })
      .where(eq(retentionSettings.workspaceId, v.workspaceId));
    await audit(v, "branding.saved");
    revalidatePath("/install");
    return { ok: true, message: "Saved." };
  } catch (err) {
    return fail(err);
  }
}

const dunningSchema = z.object({
  enabled: z.boolean(),
  steps: z
    .array(z.object({ day: z.number().int().min(0).max(60), subject: text(150).min(1, "every email needs a subject"), body: text(4000).min(1, "every email needs a body") }))
    .max(6)
    .refine((s) => new Set(s.map((x) => x.day)).size === s.length, "two emails are on the same day")
    .refine((s) => s.every((x) => x.body.includes("{link}")), "every email body needs {link}, the update-card link"),
});

export async function saveDunningAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const d = dunningSchema.parse(JSON.parse(String(form.get("payload") ?? "{}")));
    await getSettings(v.workspaceId);
    const db = await getDb();
    await db
      .update(retentionSettings)
      .set({ dunningEnabled: d.enabled, dunningSteps: [...d.steps].sort((a, b) => a.day - b.day), updatedAt: new Date() })
      .where(eq(retentionSettings.workspaceId, v.workspaceId));
    await audit(v, "dunning.saved", `${d.steps.length} emails`);
    revalidatePath("/recovery");
    return { ok: true, message: d.enabled ? "Saved. Emails go out on the next scheduled run." : "Saved. Recovery emails are off." };
  } catch (err) {
    if (err instanceof SyntaxError) return { error: "The form could not be read. Reload the page and try again." };
    return fail(err);
  }
}

/** New public id: the embed secret changes with it, so every old signed link stops working. */
export async function rotateKeysAction(): Promise<ActionState> {
  try {
    const v = await requireOwner();
    await getSettings(v.workspaceId);
    const db = await getDb();
    await db.update(retentionSettings).set({ publicId: newPublicId(), updatedAt: new Date() }).where(eq(retentionSettings.workspaceId, v.workspaceId));
    await audit(v, "keys.rotated");
    revalidatePath("/install");
    return { ok: true, message: "Rotated. Update the workspace id and secret in your app, and the webhook URL in Stripe." };
  } catch (err) {
    return fail(err);
  }
}

/** Days the previous embed secret keeps working after a rotation of the secret alone. */
const EMBED_KEY_GRACE_DAYS = 7;

/**
 * New embed secret, same workspace id: the previous secret keeps working for 7 days, so your server can switch over
 * without a moment where links fail. The webhook URL does not change.
 */
export async function rotateEmbedSecretAction(): Promise<ActionState> {
  try {
    const v = await requireOwner();
    const s = await getSettings(v.workspaceId);
    const db = await getDb();
    await db
      .update(retentionSettings)
      .set({ embedKeyVersion: s.embedKeyVersion + 1, previousKeyUntil: new Date(Date.now() + EMBED_KEY_GRACE_DAYS * 86_400_000), updatedAt: new Date() })
      .where(eq(retentionSettings.workspaceId, v.workspaceId));
    await audit(v, "embed_secret.rotated", `version ${s.embedKeyVersion + 1}`);
    revalidatePath("/install");
    return { ok: true, message: `Rotated. Put the new secret on your server; the previous one keeps working for ${EMBED_KEY_GRACE_DAYS} days.` };
  } catch (err) {
    return fail(err);
  }
}

/** Legacy customer hashes (HMAC of the customer id alone): on while your app still sends them, off once it sends link tokens. */
export async function saveLegacyHashesAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const on = form.get("legacyHashes") === "on";
    await getSettings(v.workspaceId);
    const db = await getDb();
    await db.update(retentionSettings).set({ legacyHashes: on, updatedAt: new Date() }).where(eq(retentionSettings.workspaceId, v.workspaceId));
    await audit(v, "legacy_hashes.saved", on ? "on" : "off");
    revalidatePath("/install");
    return { ok: true, message: on ? "Saved. Legacy hashes still open the cancel flow." : "Saved. Only signed link tokens open the cancel flow now." };
  } catch (err) {
    return fail(err);
  }
}

const lifecycleEmail = z.object({
  enabled: z.boolean(),
  days: z.number().int().min(1).max(90),
  subject: text(150).min(1, "every email needs a subject"),
  body: text(4000).min(1, "every email needs a body"),
});

const lifecycleSchema = z
  .object({
    cardExpiry: lifecycleEmail.refine((e) => e.body.includes("{link}"), "the card-expiry email needs {link}, the update-card link"),
    pauseEnding: lifecycleEmail.extend({ days: z.number().int().min(1).max(30) }),
    winback: lifecycleEmail.extend({
      days: z.number().int().min(1).max(365),
      url: z.union([z.literal(""), z.string().trim().url().startsWith("https://", "use an https:// link")]).optional(),
      percentOff: z.number().int().min(0).max(100),
      durationMonths: z.number().int().min(1).max(36),
      address: text(300).optional(),
    }),
  })
  .superRefine((l, ctx) => {
    if (l.winback.enabled && !l.winback.body.includes("{link}")) ctx.addIssue({ code: "custom", path: ["winback", "body"], message: "needs {link}, the comeback link" });
    if (l.winback.enabled && !l.winback.body.includes("{unsubscribe}")) ctx.addIssue({ code: "custom", path: ["winback", "body"], message: "needs {unsubscribe}, the one-click unsubscribe link (it is a marketing email)" });
    if (l.winback.enabled && !l.winback.address?.trim()) ctx.addIssue({ code: "custom", path: ["winback", "address"], message: "needs your postal address: marketing email must carry the sender's address" });
  });

/** Card-expiry, pause-ending and win-back emails (the Emails page). */
export async function saveLifecycleAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const d = lifecycleSchema.parse(JSON.parse(String(form.get("payload") ?? "{}")));
    const before = lifecycleOf((await getSettings(v.workspaceId)).lifecycle);
    const db = await getDb();
    // turnedOnAt records the admin's choice: kept while the email stays on, set when it is turned on, dropped when off.
    const at = new Date().toISOString();
    const stamp = <E extends { enabled: boolean }>(e: E, was: { enabled: boolean; turnedOnAt?: string }) => ({ ...e, turnedOnAt: e.enabled ? (was.enabled && was.turnedOnAt ? was.turnedOnAt : at) : undefined });
    const lifecycle = {
      cardExpiry: stamp(d.cardExpiry, before.cardExpiry),
      pauseEnding: stamp(d.pauseEnding, before.pauseEnding),
      winback: stamp({ ...d.winback, url: d.winback.url || undefined, address: d.winback.address?.trim() || undefined }, before.winback),
    };
    await db.update(retentionSettings).set({ lifecycle, updatedAt: new Date() }).where(eq(retentionSettings.workspaceId, v.workspaceId));
    const on = [d.cardExpiry.enabled && "card expiry", d.pauseEnding.enabled && "pause ending", d.winback.enabled && "win-back"].filter(Boolean);
    await audit(v, "lifecycle.saved", on.join(", ") || "all off");
    revalidatePath("/emails");
    return { ok: true, message: on.length ? `Saved. ${on.join(", ")} emails go out on the next scheduled run.` : "Saved. Lifecycle emails are off." };
  } catch (err) {
    if (err instanceof SyntaxError) return { error: "The form could not be read. Reload the page and try again." };
    return fail(err);
  }
}
