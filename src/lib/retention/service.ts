import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, isNull, like, lt, lte, ne, notLike, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ADAPTIVE, cancelSessions, customerPayments, customers, events, failedPayments, flows, retentionSettings, workspaces, type Offer, type Reason } from "@/db/schema";
import { appSecret, appSecrets, env } from "@/lib/env";
import { connectionSecrets } from "@/lib/connections";
import { getMailer, type Mailer } from "@/lib/mail";
import { safeFetch, type FetchLike } from "@/lib/outbound";
import { slackEscape } from "@/lib/notify/slack";
import { enqueueWebhook } from "@/lib/notify/webhooks";
import { cardOf, DemoStripe, laterPhases, LIVE_STATUSES, RestStripe, StripeError, type CustomerInfo, type StripeApi, type SubscriptionInfo, type WriteOpts } from "@/lib/stripe";
import { chooseAdaptive, horizonOf, keptShare, sessionValue } from "./bandit";
import { formatMoney, subscriptionMrrCents, type StripeItemLike } from "./mrr";
import { pickFlow } from "./segment";
import { embedSecret, isLinkToken, newPublicId, newToken, STRIPE_ID, verifyCustomer, verifyLinkToken } from "./signing";
import { cardExpiresAt, lifecycleDue, longDate } from "./lifecycle";
import { DEFAULT_DUNNING, dueStep, fillTemplate, lifecycleOf, localize, offerSummary, pickLocale, winbackBody } from "./texts";
import { tagFeedback } from "./themes";
import { sessionRef, stayFactors } from "./facts";
import { attributeRecovery, causeOf, RECOVERY_CAUSE_LABELS } from "./recovery";
import { NO_WRITE_KEY, safetyOf, withKeyAccess, type Safety } from "./safety";
import { keyAccess, type KeyAccess } from "@/lib/stripe-requirements";
import { cooldownDays, DEFAULT_COOLDOWN_DAYS, guardrailBlock } from "./guardrails";
import { inHoldout, liftOf, RECOVERY_WINDOW_DAYS, type Lift } from "./holdout";
import { outcomeOf } from "./metrics";
import { suppressedAmong } from "@/lib/suppressions";

export class FlowError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    /** Where the customer can cancel instead (the workspace's fallback URL), when OpenRetain will not do it. */
    readonly fallbackUrl: string | null = null,
  ) {
    super(message);
    this.name = "FlowError";
  }
}

/** A subscription the customer can pick on the "which subscription?" page. */
export interface SubscriptionChoice {
  id: string;
  plan: string | null;
  mrrCents: number;
  currency: string;
  interval: string | null;
  quantity: number;
  status: string;
}

/**
 * The link names no subscription and the customer has several that could be cancelled: OpenRetain does not pick one.
 * /flow/start shows the choices; each opens the flow again with that subscription (the same signed link, plus `s`).
 */
export class ChooseSubscription extends FlowError {
  constructor(readonly choices: SubscriptionChoice[]) {
    super("Choose the subscription to cancel.", 300);
    this.name = "ChooseSubscription";
  }
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const DAY = 86_400_000;

/* ----------------------------------------------------------------------------------------------- settings */

export async function getSettings(workspaceId: number) {
  const db = await getDb();
  const [row] = await db.select().from(retentionSettings).where(eq(retentionSettings.workspaceId, workspaceId));
  if (row) return row;
  const [ws] = await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId));
  await db
    .insert(retentionSettings)
    .values({ workspaceId, publicId: newPublicId(), brandName: ws?.name ?? "", dunningSteps: DEFAULT_DUNNING })
    .onConflictDoNothing();
  return (await db.select().from(retentionSettings).where(eq(retentionSettings.workspaceId, workspaceId)))[0]!;
}

/** The embed secret of a workspace at a key version (the Install page shows the current one). */
export function secretFor(publicId: string, version = 0): string {
  return embedSecret(appSecret(), publicId, version);
}


type SettingsRow = typeof retentionSettings.$inferSelect;

/** The embed secrets a signature may use now: the current version, and the previous one while its grace period lasts. */
export function acceptedSecrets(settings: Pick<SettingsRow, "publicId" | "embedKeyVersion" | "previousKeyUntil">, now = new Date()): string[] {
  const versions = [settings.embedKeyVersion];
  if (settings.embedKeyVersion > 0 && settings.previousKeyUntil && settings.previousKeyUntil > now) versions.push(settings.embedKeyVersion - 1);
  return appSecrets().flatMap((app) => versions.map((v) => embedSecret(app, settings.publicId, v)));
}

/** Legacy hashes are refused everywhere with LEGACY_LINK_HASHES=off, whatever a workspace's setting says. */
export const legacyHashesAllowed = (settings: Pick<SettingsRow, "legacyHashes">) => settings.legacyHashes && process.env.LEGACY_LINK_HASHES?.toLowerCase() !== "off";

export type Signed = { ok: true; legacy: boolean; subscription: string | null; nonce: string | null } | { ok: false; message: string };

/**
 * Checks the `hash` that came with a customer id: a link token (scoped to the customer and maybe one subscription,
 * expiring, with a nonce) or, while the workspace allows it, a legacy hash of the customer id. Records when a legacy
 * hash was last used (at most hourly).
 */
export async function checkSignature(settings: SettingsRow, customer: string, subscription: string | null | undefined, hash: string | null | undefined, now = new Date()): Promise<Signed> {
  const secrets = acceptedSecrets(settings, now);
  if (isLinkToken(hash)) {
    const r = verifyLinkToken(secrets, hash, Math.floor(now.getTime() / 1000));
    if (!r.ok) {
      const why = { malformed: "This link is not valid.", signature: "The link signature does not match. Sign it with your embed secret on your server.", expired: "This cancel link has expired. Open it again from your account page.", too_long: "This link is valid for longer than 7 days; sign it with a shorter expiry." }[r.reason];
      return { ok: false, message: why };
    }
    if (r.claims.c !== customer) return { ok: false, message: "The link was signed for another customer." };
    if (r.claims.s && subscription && r.claims.s !== subscription) return { ok: false, message: "The link was signed for another subscription." };
    return { ok: true, legacy: false, subscription: r.claims.s ?? subscription ?? null, nonce: r.claims.n };
  }
  if (!secrets.some((k) => verifyCustomer(k, customer, hash))) return { ok: false, message: "The customer hash does not match. Sign the customer id with your embed secret on your server." };
  if (!legacyHashesAllowed(settings)) return { ok: false, message: "This workspace accepts signed link tokens only. Update the signing code on your server (Install page)." };
  if (!settings.legacyHashUsedAt || now.getTime() - settings.legacyHashUsedAt.getTime() > 3_600_000) {
    const db = await getDb();
    await db.update(retentionSettings).set({ legacyHashUsedAt: now }).where(eq(retentionSettings.workspaceId, settings.workspaceId));
  }
  return { ok: true, legacy: true, subscription: subscription ?? null, nonce: null };
}

async function settingsByPublicId(publicId: string) {
  if (!/^ws_[A-Za-z0-9_-]{6,40}$/.test(publicId)) return null;
  const db = await getDb();
  const [row] = await db.select().from(retentionSettings).where(eq(retentionSettings.publicId, publicId));
  return row ?? null;
}

/** The workspace's fallback cancel URL (Safety page), for error pages; null when unknown or unset. */
export async function fallbackFor(publicId: string): Promise<string | null> {
  const row = await settingsByPublicId(publicId).catch(() => null);
  return row ? safetyOf(row).fallbackUrl : null;
}

/** Brand name and colour for the public result pages (/u/done?w=ws_...); null for an unknown id. */
export async function brandFor(publicId: string): Promise<{ brandName: string; accent: string | null } | null> {
  const row = await settingsByPublicId(publicId);
  return row ? { brandName: row.brandName, accent: row.accent } : null;
}

let stripeOverride: ((workspaceId: number) => StripeApi | null) | null = null;
/** Tests only: answer stripeFor with this (a fake with chosen customers) instead of the connection or DemoStripe. */
export function setStripeForTests(f: ((workspaceId: number) => StripeApi | null) | null) {
  stripeOverride = f;
}

let accessOverride: KeyAccess | null = null;
/** Tests only: answer stripeAccess with this (a read-only connection) while setStripeForTests serves the client. */
export function setKeyAccessForTests(a: KeyAccess | null) {
  accessOverride = a;
}

/**
 * The Stripe client of a workspace, least privilege. `need: "read"` (the import, webhook processing, checks before an
 * email, the reconciliation report) uses the read-only key when one is saved, else the write key. `need: "write"`
 * (offers, cancelling, card-update pages, retries, comeback checkouts) uses only the write key: null without one.
 */
export async function stripeFor(workspaceId: number, need: "read" | "write" = "write"): Promise<StripeApi | null> {
  if (stripeOverride) return need === "write" && accessOverride === "read" ? null : stripeOverride(workspaceId);
  if (env.demo) return new DemoStripe();
  const s = await connectionSecrets(workspaceId, "stripe");
  const key = need === "read" ? (s.readKey ?? s.secretKey) : s.secretKey;
  return key ? new RestStripe(key) : null;
}

/** Which Stripe keys the workspace has saved: "write", "read" (only the read-only key) or "none". */
export async function stripeAccess(workspaceId: number): Promise<KeyAccess> {
  if (accessOverride) return accessOverride;
  if (stripeOverride || env.demo) return "write";
  return keyAccess(Object.keys(await connectionSecrets(workspaceId, "stripe")));
}

/** safetyOf plus what the saved keys allow: with only a read-only key, the write features are off. */
export async function safetyFor(settings: Parameters<typeof safetyOf>[0] & { workspaceId: number }): Promise<Safety> {
  return withKeyAccess(safetyOf(settings), await stripeAccess(settings.workspaceId));
}

/* ----------------------------------------------------------------------------------------------- customers */

/**
 * Writes a customer as Stripe described it. `stateAt` is when that description was true (the API read, or an event's
 * created time): a row that already reflects a newer Stripe state is left alone, so a late event or a slow sync page
 * never undoes newer facts. Returns the row id either way.
 */
export async function upsertCustomer(
  workspaceId: number,
  c: Pick<CustomerInfo, "id" | "email" | "name" | "createdAt" | "card">,
  sub?: SubscriptionInfo | null,
  status?: string,
  stateAt?: Date,
) {
  const db = await getDb();
  const data = {
    email: c.email,
    name: c.name,
    plan: sub?.plan ?? null,
    priceId: sub?.priceId ?? null,
    interval: sub?.interval ?? null,
    // Lifecycle facts (at-risk score, card-expiry and pause emails), read where Stripe already answered for this customer.
    ...(c.card !== undefined ? { cardExpMonth: c.card?.expMonth ?? null, cardExpYear: c.card?.expYear ?? null } : {}),
    ...(sub ? { pauseResumesAt: sub.pauseResumesAt, discountEndsAt: sub.discountEndsAt } : {}),
    mrrCents: sub?.mrrCents ?? 0,
    currency: sub?.currency ?? "USD",
    status: status ?? sub?.status ?? "active",
    customerSince: sub?.startedAt ?? c.createdAt,
    ...(sub ? { quantity: sub.quantity } : {}),
    // A live subscription again: the old cancellation is over (a later one sets its own date).
    ...(sub && LIVE_STATUSES.includes(sub.status) ? { canceledAt: null, endedSubscriptionId: null } : {}),
    ...(stateAt ? { stripeStateAt: stateAt } : {}),
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(customers)
    .values({ workspaceId, stripeId: c.id, ...data })
    .onConflictDoUpdate({
      target: [customers.workspaceId, customers.stripeId],
      set: data,
      setWhere: stateAt ? or(isNull(customers.stripeStateAt), lte(customers.stripeStateAt, stateAt)) : undefined,
    })
    .returning({ id: customers.id });
  return row?.id ?? (await customerIdByStripe(workspaceId, c.id))!;
}

/** Paying (or about to pay) before held open after failed payments (unpaid, paused). */
const statusRank = (status: string) => (["active", "trialing", "past_due"].includes(status) ? 0 : 1);

/**
 * The subscription that describes a customer: among the live ones (LIVE_STATUSES), a paying one before one Stripe holds
 * open after failed payments, and one that is not cancelling at period end before one that is.
 */
export function mainSubscription(subs: SubscriptionInfo[]): SubscriptionInfo | null {
  const live = subs.filter((x) => LIVE_STATUSES.includes(x.status));
  return [...live].sort((a, b) => statusRank(a.status) - statusRank(b.status) || Number(a.cancelAtPeriodEnd) - Number(b.cancelAtPeriodEnd))[0] ?? null;
}

export type FreshResult =
  | { kind: "stale" }
  | { kind: "none" }
  | { kind: "live"; id: number; before: typeof customers.$inferSelect | null; sub: SubscriptionInfo }
  | { kind: "ended"; id: number; before: typeof customers.$inferSelect; dated: boolean };

/**
 * Applies what Stripe says about a customer right now (`info` from stripe.customer() or a sync page, read at `readAt`).
 * With a live subscription the customer is active (or trialing, past_due) whatever an older event said; with none left
 * a known customer becomes canceled. `ended` is when and which subscription ended (customer.subscription.deleted, or an
 * update whose payload is already canceled); without it (a sync) canceled_at is left as it was, so no win-back email is
 * ever triggered by an import. A real end always gets its date, also when an earlier read (an update event, the import)
 * already marked the customer canceled without one; repeating it changes nothing.
 * Customers that OpenRetain has never seen and that have no live subscription are not added.
 */
export async function applyFreshCustomer(workspaceId: number, info: CustomerInfo, readAt: Date, ended?: { at: Date; subscriptionId: string | null }): Promise<FreshResult> {
  const db = await getDb();
  const [before] = await db.select().from(customers).where(and(eq(customers.workspaceId, workspaceId), eq(customers.stripeId, info.id)));
  if (before?.stripeStateAt && before.stripeStateAt > readAt) return { kind: "stale" };
  const sub = mainSubscription(info.subscriptions);
  if (sub) {
    const id = await upsertCustomer(workspaceId, info, sub, sub.status, readAt);
    return { kind: "live", id, before: before ?? null, sub };
  }
  if (!before) return { kind: "none" };
  const alreadyCanceled = before.status === "canceled";
  // Dated by this end: a live customer, one canceled without a date, or a later end of another subscription.
  const dated = Boolean(
    ended && (!alreadyCanceled || !before.canceledAt || (before.endedSubscriptionId !== ended.subscriptionId && ended.at > before.canceledAt)),
  );
  await db
    .update(customers)
    .set({
      status: "canceled",
      canceledAt: dated ? ended!.at : before.canceledAt,
      endedSubscriptionId: dated ? ended!.subscriptionId : before.endedSubscriptionId,
      pauseResumesAt: null,
      discountEndsAt: null,
      email: info.email ?? before.email,
      name: info.name ?? before.name,
      stripeStateAt: readAt,
      updatedAt: new Date(),
    })
    .where(and(eq(customers.id, before.id), or(isNull(customers.stripeStateAt), lte(customers.stripeStateAt, readAt))));
  return { kind: "ended", id: before.id, before, dated };
}

async function customerIdByStripe(workspaceId: number, stripeId: string): Promise<number | null> {
  const db = await getDb();
  const [row] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.workspaceId, workspaceId), eq(customers.stripeId, stripeId)));
  return row?.id ?? null;
}

export async function addEvent(workspaceId: number, customerId: number | null, type: string, detail?: string, amountCents?: number, currency?: string) {
  const db = await getDb();
  await db.insert(events).values({ workspaceId, customerId, type, detail: detail ?? null, amountCents: amountCents ?? null, currency: currency ?? null });
}

/* ----------------------------------------------------------------------------------------------- cancel flow */

export interface StartInput {
  publicId: string;
  customer: string;
  subscription?: string | null;
  hash: string | null;
  locale?: string | null;
}

/** Starts a cancel session for a signed customer id. Returns the session id (the credential of the flow page). */
export async function startSession(input: StartInput, rnd: () => number = Math.random): Promise<string> {
  const settings = await settingsByPublicId(input.publicId);
  if (!settings) throw new FlowError("Unknown workspace. Check the data-workspace value of the embed script.", 404);
  if (!STRIPE_ID.test(input.customer) || !input.customer.startsWith("cus_")) throw new FlowError("Pass the Stripe customer id (cus_...).");
  if (input.subscription && (!STRIPE_ID.test(input.subscription) || !input.subscription.startsWith("sub_"))) throw new FlowError("Pass a Stripe subscription id (sub_...).");
  const safety = await safetyFor(settings);
  if (safety.off.cancelFlow) {
    throw new FlowError(
      safety.fallbackUrl ? "Cancelling here is paused right now. You can cancel in the billing portal instead." : `Cancelling here is paused right now.${settings.supportEmail ? ` Write to ${settings.supportEmail} and we will cancel for you.` : " Please contact support to cancel."}`,
      503,
      safety.fallbackUrl,
    );
  }
  const signed = await checkSignature(settings, input.customer, input.subscription, input.hash);
  if (!signed.ok) throw new FlowError(signed.message, 401);
  const ws = settings.workspaceId;
  const db = await getDb();
  // Replay protection: a link token opens one session. Opened again, it resumes that session while it is undecided.
  if (signed.nonce) {
    const resumed = await sessionForNonce(ws, signed.nonce);
    if (resumed) return resumed;
  }
  const stripe = await stripeFor(ws, "read");
  if (!stripe) throw new FlowError("Stripe is not connected for this workspace yet.", 503);
  const info = await stripe.customer(input.customer);
  const subscription = signed.subscription;
  // Several subscriptions and none named: the customer chooses. Never picked silently (by MRR or otherwise).
  if (!subscription) {
    const choices = cancelChoices(info.subscriptions);
    if (choices.length > 1)
      throw new ChooseSubscription(choices.map((s) => ({ id: s.id, plan: s.plan, mrrCents: s.mrrCents, currency: s.currency, interval: s.interval, quantity: s.quantity ?? 1, status: s.status })));
  }
  const sub = cancelTarget(info.subscriptions, subscription);
  if (!sub) throw new FlowError(subscription ? "This subscription is not a live subscription of this customer." : "This customer has no active subscription to cancel.", 404);
  const customerId = await upsertCustomer(ws, info, sub, undefined, new Date());
  const all = await db.select().from(flows).where(eq(flows.workspaceId, ws)).orderBy(asc(flows.id));
  const flow = pickFlow(all, { priceId: sub.priceId, plan: sub.plan, interval: sub.interval, mrrCents: sub.mrrCents, tenureDays: Math.floor((Date.now() - sub.startedAt.getTime()) / DAY) }, rnd);
  const id = newToken();
  const locale = flow ? pickLocale(Object.keys(flow.translations), input.locale) : "en";
  const inserted = await db
    .insert(cancelSessions)
    .values({
      id,
      workspaceId: ws,
      flowId: flow?.id ?? null,
      customerId,
      subscriptionId: sub.id,
      subscriptionScheduleId: sub.scheduleId ?? null,
      metered: Boolean(sub.metered),
      locale,
      mrrCents: sub.mrrCents,
      currency: sub.currency,
      test: stripe.mode !== "live",
      linkNonce: signed.nonce,
      shadow: safety.shadow,
      holdout: !safety.shadow && inHoldout(id, settings.safety?.holdout?.cancelPct),
    })
    .onConflictDoNothing()
    .returning({ id: cancelSessions.id });
  // Two opens of the same token at once: the other one won the nonce, so this one resumes its session.
  if (!inserted.length) {
    const resumed = signed.nonce ? await sessionForNonce(ws, signed.nonce) : null;
    if (resumed) return resumed;
    throw new FlowError("This cancel link was already used. Open it again from your account page.", 409);
  }
  await addEvent(ws, customerId, "flow_opened", flow ? `Flow "${flow.name}"` : "No active flow: plain cancel confirmation", sub.mrrCents, sub.currency);
  return id;
}

/**
 * The session a link token's nonce already opened: its id while it is undecided and not expired. A decided or
 * expired one means the link was used: refused, so a link cannot open a second decision.
 */
async function sessionForNonce(workspaceId: number, nonce: string): Promise<string | null> {
  const db = await getDb();
  const [s] = await db.select().from(cancelSessions).where(and(eq(cancelSessions.workspaceId, workspaceId), eq(cancelSessions.linkNonce, nonce)));
  if (!s) return null;
  if (s.outcome && s.outcome !== "abandoned") throw new FlowError("This cancel link was already used. Open it again from your account page.", 409);
  if (s.completedAt || Date.now() - s.startedAt.getTime() > SESSION_TTL_MS) throw new FlowError("This cancel link was already used. Open it again from your account page.", 409);
  return s.id;
}

/**
 * The subscriptions a customer could cancel (live, not already cancelling at period end), in the order the "which
 * subscription?" page lists them: paying ones (active, trialing, past_due) before ones held open (unpaid, paused),
 * then the highest MRR, then the oldest.
 */
export function cancelChoices(subs: SubscriptionInfo[]): SubscriptionInfo[] {
  return subs
    .filter((s) => LIVE_STATUSES.includes(s.status) && !s.cancelAtPeriodEnd)
    .sort((a, b) => statusRank(a.status) - statusRank(b.status) || b.mrrCents - a.mrrCents || a.startedAt.getTime() - b.startedAt.getTime());
}

/**
 * The subscription a cancel flow is about (docs/b2b.md). With a subscription id: that subscription, when it is one of
 * this signed customer's live subscriptions (an id of another customer's subscription is not found). Without one: the
 * customer's only subscription that could be cancelled (startSession asks the customer when there are several), else
 * null.
 */
export function cancelTarget(subs: SubscriptionInfo[], subscriptionId?: string | null): SubscriptionInfo | null {
  const live = subs.filter((s) => LIVE_STATUSES.includes(s.status));
  if (subscriptionId) return live.find((s) => s.id === subscriptionId) ?? null;
  const choices = cancelChoices(subs);
  return choices.length === 1 ? choices[0]! : null;
}

/**
 * Offers not shown for a subscription a schedule manages: each phase sets the price, the discounts and the trial, so
 * the next phase would undo a plan switch, a longer trial or a discount (or the offer would rewrite negotiated terms).
 * A pause (pause_collection) is not a phase setting and stays; so does a "talk to us" link.
 */
export const SCHEDULE_BLOCKED_KINDS = ["switch_plan", "extend_trial", "discount"];

/**
 * Offers never shown for a subscription with a usage-based (metered) item (docs/b2b.md, "Usage-based prices"). A pause
 * voids the invoices of the paused months, usage included; a longer trial moves billing, usage included; a plan switch
 * changes only the first item, which may be the metered one. Their cost depends on usage OpenRetain does not see, so it
 * can be neither weighed against the MRR kept nor capped by the guardrails. A discount (a coupon, which applies to the
 * usage lines as well and is capped in percent and months by the guardrails) and a "talk to us" link stay.
 */
export const METERED_BLOCKED_KINDS = ["pause", "switch_plan", "extend_trial"];

/** The offer kinds a cancel session may not get because of its subscription (a schedule, a metered item). */
export function blockedKindsOf(session: { subscriptionScheduleId: string | null; metered?: boolean | null }): Set<string> {
  return new Set<string>([...(session.subscriptionScheduleId ? SCHEDULE_BLOCKED_KINDS : []), ...(session.metered ? METERED_BLOCKED_KINDS : [])]);
}

/** An admin preview of a flow: no Stripe, nothing is charged or cancelled, not counted in metrics. */
export async function startPreview(workspaceId: number, flowId: number, locale = "en"): Promise<string> {
  const db = await getDb();
  const [flow] = await db.select().from(flows).where(and(eq(flows.id, flowId), eq(flows.workspaceId, workspaceId)));
  if (!flow) throw new FlowError("Flow not found.", 404);
  const id = `pv_${newToken()}`;
  // Previews are throwaway: keep the table small (the public demo creates one per visitor click).
  await db.delete(cancelSessions).where(and(like(cancelSessions.id, "pv_%"), lte(cancelSessions.startedAt, new Date(Date.now() - DAY))));
  await db.insert(cancelSessions).values({ id, workspaceId, flowId, locale, mrrCents: 9900, currency: "USD", test: true, subscriptionId: "sub_preview" });
  return id;
}

export const isPreview = (sessionId: string) => sessionId.startsWith("pv_");

const SESSION_ID = /^(pv_)?[A-Za-z0-9_-]{32}$/;
/** A flow page stays usable for 2 hours after it was opened. */
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export async function loadSession(sessionId: string) {
  if (!SESSION_ID.test(sessionId)) return null;
  const db = await getDb();
  const [s] = await db.select().from(cancelSessions).where(eq(cancelSessions.id, sessionId));
  if (!s) return null;
  const flow = s.flowId ? (await db.select().from(flows).where(eq(flows.id, s.flowId)))[0] ?? null : null;
  const settings = await getSettings(s.workspaceId);
  const content = flow ? localize(flow, s.locale) : localize({ texts: (await import("./texts")).DEFAULT_TEXTS, reasons: [], offers: [], translations: {} }, "en");
  const expired = Date.now() - s.startedAt.getTime() > SESSION_TTL_MS;
  return { session: s, flow, content, settings, expired, safety: await safetyFor(settings) };
}

async function openSession(sessionId: string) {
  const loaded = await loadSession(sessionId);
  if (!loaded) throw new FlowError("This cancel link is not valid.", 404);
  const s = loaded.session;
  // A claim left by a crashed decision (outcome never written) stops blocking after CLAIM_STALE_MS.
  const claimHeld = s.completedAt && !(s.outcome === null && Date.now() - s.completedAt.getTime() > CLAIM_STALE_MS);
  if ((s.outcome && s.outcome !== "abandoned") || claimHeld) throw new FlowError("This cancel flow is already finished.", 409);
  if (loaded.expired) throw new FlowError("This cancel link has expired. Open it again from your account page.", 410);
  return loaded;
}

/** Saves the survey answer; returns the offer to show next (or null: go to the cancel confirmation). */
export async function answer(sessionId: string, reasonId: string, feedback: string, rnd: () => number = Math.random): Promise<Offer | null> {
  const { session, content, safety } = await openSession(sessionId);
  const reason = content.reasons.find((r) => r.id === reasonId);
  if (!reason) throw new FlowError("Pick one of the answers.");
  // One answer per session: answering again (a reload, a second tab) gets the offer already chosen, so a customer
  // cannot try every answer for the best offer or re-roll an adaptive one. Previews may be answered again.
  if (session.reasonId && !isPreview(sessionId)) return session.offerShown && session.offerId ? content.offers.find((o) => o.id === session.offerId) ?? null : null;
  const text = feedback.trim().slice(0, 2000) || null;
  // The holdout group answers the survey and goes straight to the cancel confirmation (docs/experiments.md).
  if (session.holdout && !isPreview(sessionId)) {
    const db = await getDb();
    await db.update(cancelSessions).set({ reasonId, feedback: text, themes: tagFeedback(text), offerId: null, offerKind: null, offerShown: false }).where(eq(cancelSessions.id, sessionId));
    await addEvent(session.workspaceId, session.customerId, "survey_answered", `${reason.label}${text ? `: "${text.slice(0, 140)}"` : ""} (holdout group: no offer shown)`);
    return null;
  }
  let offer: Offer | null;
  let note = "";
  const guard = isPreview(sessionId) ? null : await guardOf(session);
  if (reason.offerId === ADAPTIVE) {
    offer = await adaptiveOffer(session, reason, content.offers, isPreview(sessionId), rnd, guard);
    if (!offer && guard) {
      const why = (reason.candidates ?? []).map((id) => content.offers.find((o) => o.id === id)).map((o) => (o ? guardrailBlock(guard.rails, o, guard.facts) : null)).find(Boolean);
      if (why) note = ` (no offer: ${why})`;
    }
  } else {
    const offerId = reason.offerId === "none" ? null : (reason.offerId || (await defaultOfferId(session.flowId)));
    offer = offerId ? content.offers.find((o) => o.id === offerId) ?? null : null;
    if (offer && guard && (await tookOfferRecently(session.customerId, offer.kind, undefined, guard.cooldownMs))) offer = null;
    if (offer && blockedKindsOf(session).has(offer.kind)) offer = null;
    const blocked = offer && guard ? guardrailBlock(guard.rails, offer, guard.facts) : null;
    if (blocked) {
      note = ` (no offer: ${blocked})`;
      offer = null;
    }
  }
  // Shadow mode records the offer it would have shown; with offers switched off (or in shadow mode) none is shown.
  if (offer && !isPreview(sessionId) && (session.shadow || safety.shadow || safety.off.cancelOffers)) {
    note = session.shadow || safety.shadow ? ` (shadow mode: would have offered ${offerSummary(offer)})` : " (save offers are switched off)";
    offer = null;
  }
  const db = await getDb();
  await db
    .update(cancelSessions)
    .set({ reasonId, feedback: text, themes: tagFeedback(text), offerId: offer?.id ?? null, offerKind: offer?.kind ?? null, offerShown: Boolean(offer) })
    .where(eq(cancelSessions.id, sessionId));
  if (!isPreview(sessionId)) await addEvent(session.workspaceId, session.customerId, "survey_answered", `${reason.label}${text ? `: "${text.slice(0, 140)}"` : ""}${note}`);
  return offer;
}

/**
 * Discounts, pauses and trial extensions: at most one of each kind per customer per cooldown (a year unless the
 * workspace's guardrails say otherwise), or a customer could stay on them forever.
 */
export const ONCE_A_YEAR_KINDS = ["discount", "pause", "extend_trial"];
const OFFER_COOLDOWN_MS = DEFAULT_COOLDOWN_DAYS * DAY;

/** The workspace's guardrails and the facts they are checked against, for one (non-preview) session. */
async function guardOf(session: { workspaceId: number; customerId: number | null; mrrCents: number }) {
  const settings = await getSettings(session.workspaceId);
  const rails = settings.safety?.guardrails;
  const db = await getDb();
  const [c] = session.customerId
    ? await db.select({ customerSince: customers.customerSince, plan: customers.plan, priceId: customers.priceId }).from(customers).where(eq(customers.id, session.customerId))
    : [];
  return {
    rails,
    cooldownMs: cooldownDays(rails) * DAY,
    facts: { customerSince: c?.customerSince ?? null, plan: c?.plan ?? null, priceId: c?.priceId ?? null, mrrCents: session.mrrCents },
  };
}

/** True when another session of this customer took (or is right now taking) an offer of this kind within the cooldown. */
async function tookOfferRecently(customerId: number | null, kind: string, exceptSessionId?: string, cooldownMs = OFFER_COOLDOWN_MS): Promise<boolean> {
  if (!customerId || !ONCE_A_YEAR_KINDS.includes(kind) || cooldownMs <= 0) return false;
  const db = await getDb();
  const [hit] = await db
    .select({ id: cancelSessions.id })
    .from(cancelSessions)
    .where(
      and(
        eq(cancelSessions.customerId, customerId),
        eq(cancelSessions.offerKind, kind),
        gte(cancelSessions.startedAt, new Date(Date.now() - cooldownMs)),
        // A claim still in progress counts only while it is fresh: a crash between claim and finish must not block the offer for a year.
        or(eq(cancelSessions.outcome, "saved"), and(isNull(cancelSessions.outcome), isNotNull(cancelSessions.completedAt), gte(cancelSessions.completedAt, new Date(Date.now() - 10 * 60_000)))),
        exceptSessionId ? ne(cancelSessions.id, exceptSessionId) : undefined,
      ),
    )
    .limit(1);
  return Boolean(hit);
}

/**
 * Per offer for one answer of one flow, from decided sessions (previews left out): accepts, declines and `value`,
 * the share of a year's MRR the taken ones kept (the sampler's reward, see keptShare).
 */
export async function armStats(flowId: number, reasonId: string, stay: Map<string, number> = new Map()): Promise<Map<string, { accepted: number; declined: number; value: number }>> {
  const db = await getDb();
  const [flow] = await db.select({ offers: flows.offers }).from(flows).where(eq(flows.id, flowId));
  const rows = await db
    .select({ offerId: cancelSessions.offerId, outcome: cancelSessions.outcome, keptShare: cancelSessions.keptShare, mrrCents: cancelSessions.mrrCents, keptMrrCents: cancelSessions.keptMrrCents })
    .from(cancelSessions)
    .where(and(eq(cancelSessions.flowId, flowId), eq(cancelSessions.reasonId, reasonId), eq(cancelSessions.offerShown, true), isNotNull(cancelSessions.offerId), notLike(cancelSessions.id, "pv_%")));
  const m = new Map<string, { accepted: number; declined: number; value: number }>();
  for (const r of rows) {
    if (r.outcome !== "saved" && r.outcome !== "canceled") continue;
    const st = m.get(r.offerId!) ?? { accepted: 0, declined: 0, value: 0 };
    if (r.outcome === "saved") st.accepted++;
    else st.declined++;
    const offer = flow?.offers.find((o) => o.id === r.offerId);
    // Observed save durability of this kind of offer (1 until enough saves are 90 days old): see durability.ts.
    st.value += sessionValue(r, offer) * (stay.get(offer?.kind ?? "") ?? 1);
    m.set(r.offerId!, st);
  }
  return m;
}

/** An "adaptive" answer: Thompson sampling over its candidate offers, skipping offers this customer may not get again. */
async function adaptiveOffer(
  session: { workspaceId: number; flowId: number | null; customerId: number | null; subscriptionScheduleId: string | null; metered?: boolean | null },
  reason: Reason,
  offers: Offer[],
  preview: boolean,
  rnd: () => number,
  guard: Awaited<ReturnType<typeof guardOf>> | null = null,
): Promise<Offer | null> {
  const candidates = (reason.candidates ?? []).map((id) => offers.find((o) => o.id === id)).filter((o): o is Offer => Boolean(o));
  if (!candidates.length) return null;
  const blockedKinds = blockedKindsOf(session);
  if (!preview) for (const kind of new Set(candidates.map((c) => c.kind))) if (await tookOfferRecently(session.customerId, kind, undefined, guard?.cooldownMs)) blockedKinds.add(kind);
  const stats = session.flowId ? await armStats(session.flowId, reason.id, await stayFactors(session.workspaceId, new Date(), horizonOf((await getSettings(session.workspaceId)).safety))) : new Map();
  const id = chooseAdaptive(candidates, stats, (c) => blockedKinds.has(c.kind) || Boolean(guard && guardrailBlock(guard.rails, c, guard.facts)), rnd);
  return candidates.find((c) => c.id === id) ?? null;
}

async function defaultOfferId(flowId: number | null): Promise<string | null> {
  if (!flowId) return null;
  const db = await getDb();
  const [f] = await db.select({ d: flows.defaultOfferId }).from(flows).where(eq(flows.id, flowId));
  return f?.d ?? null;
}

/** The customer accepted the offer: apply it in Stripe and count the save. Returns a message for the done screen. */
export async function acceptOffer(sessionId: string): Promise<{ contactUrl?: string }> {
  const { session, content, safety, settings } = await openSession(sessionId);
  const offer = content.offers.find((o) => o.id === session.offerId);
  if (!offer) throw new FlowError("There is no offer to accept on this step.");
  // Switched off (or shadow mode turned on) after the offer was shown: nothing is applied.
  if (!isPreview(sessionId) && (session.shadow || session.holdout || safety.shadow || safety.off.cancelOffers)) throw new FlowError("This offer is not available right now. You can keep your plan as it is, or cancel.", 409);
  // The guardrails are checked again: the flow or the limits may have changed while the offer was on screen.
  const guard = isPreview(sessionId) ? null : await guardOf(session);
  if (guard && guardrailBlock(guard.rails, offer, guard.facts)) throw new FlowError("This offer is not available right now. You can keep your plan as it is, or cancel.", 409);
  // Never shown for this subscription (schedule, metered item); refused here too, whatever the session says it showed.
  if (!isPreview(sessionId) && blockedKindsOf(session).has(offer.kind)) throw new FlowError("This offer is not available for this subscription. You can keep your plan as it is, or cancel.", 409);
  await claim(sessionId);
  // Checked again after the claim: several cancel pages opened at once must not each grant the same offer.
  if (guard && (await tookOfferRecently(session.customerId, offer.kind, sessionId, guard.cooldownMs))) {
    await unclaim(sessionId);
    throw new FlowError("This offer was already used. You can still keep your plan or cancel.", 409);
  }
  // Every Stripe write of this decision carries the same action id (idempotency keys, see WriteOpts): a retry after a
  // timeout or a crash is answered from Stripe's record of the first request instead of being applied twice.
  const w = actionOf(session);
  // MRR saved: what stays billed after the offer. Pauses and trials resume at full price; a "talk to us" click changes nothing in Stripe, so it adds no MRR.
  let kept = offer.kind === "contact" ? 0 : session.mrrCents;
  if (!isPreview(sessionId)) try {
    const stripe = await stripeFor(session.workspaceId);
    if (!stripe) throw new FlowError("Stripe is not connected.", 503);
    const sub = session.subscriptionId!;
    switch (offer.kind) {
      case "discount":
        await stripe.applyDiscount(sub, clamp(offer.percentOff ?? 20, 1, 100), clamp(offer.durationMonths ?? 1, 1, 36), w);
        kept = Math.round(session.mrrCents * (1 - clamp(offer.percentOff ?? 20, 1, 100) / 100));
        // Known now, without waiting for customer.discount.created: the at-risk score watches discounts that run out.
        if (session.customerId) await (await getDb()).update(customers).set({ discountEndsAt: addMonthsUtc(new Date(), clamp(offer.durationMonths ?? 1, 1, 36)), updatedAt: new Date() }).where(eq(customers.id, session.customerId));
        break;
      case "pause":
        await stripe.pause(sub, clamp(offer.pauseMonths ?? 1, 1, 12), w);
        break;
      case "switch_plan": {
        if (!offer.priceId) throw new FlowError("This offer has no plan to switch to.");
        const info = await stripe.customer((await stripeCustomerOf(session.customerId))!);
        const item = info.subscriptions.find((s) => s.id === sub)?.itemId;
        if (!item) throw new FlowError("The subscription was not found in Stripe.", 404);
        await stripe.switchPlan(sub, item, offer.priceId, w);
        const after = await stripe.customer((await stripeCustomerOf(session.customerId))!).catch(() => null);
        kept = after?.subscriptions.find((s) => s.id === sub)?.mrrCents ?? kept;
        break;
      }
      case "extend_trial":
        await stripe.extendTrial(sub, clamp(offer.trialDays ?? 14, 1, 90), w);
        break;
      case "contact":
        break;
    }
  } catch (err) {
    await unclaim(sessionId);
    throw err;
  }
  await finish(sessionId, "saved", kept, keptShare(offer, session.mrrCents, kept, horizonOf(settings.safety)));
  if (!isPreview(sessionId)) {
    await addEvent(session.workspaceId, session.customerId, "saved", `Accepted: ${offerSummary(offer)}`, kept, session.currency);
    void notify(session.workspaceId, "customer.saved", {
      text: `Saved a customer (${formatMoney(session.mrrCents, session.currency)}/mo): ${offerSummary(offer)}`,
      session: sessionRef(sessionId),
      offer: offer.kind,
      mrr_cents: session.mrrCents,
      currency: session.currency,
    });
  }
  return offer.kind === "contact" ? { contactUrl: offer.contactUrl } : {};
}

/**
 * The customer confirmed the cancellation: cancel at period end in Stripe. Returns the day the subscription
 * ends, so the last screen can say until when it stays active (a preview: a month from now, like its $99 plan).
 */
export async function confirmCancel(sessionId: string): Promise<Date | null> {
  const { session, safety } = await openSession(sessionId);
  await claim(sessionId);
  let endsAt: Date | null = null;
  if (isPreview(sessionId)) {
    endsAt = new Date();
    endsAt.setUTCMonth(endsAt.getUTCMonth() + 1);
  } else if (session.shadow || safety.shadow) {
    // Shadow mode: nothing is written to Stripe. The decision is recorded and the customer finishes in the fallback (see cancelHandoff).
    await (await getDb()).update(cancelSessions).set({ shadow: true }).where(eq(cancelSessions.id, sessionId));
    await addEvent(session.workspaceId, session.customerId, "shadow_action", `Shadow mode: would have cancelled ${session.subscriptionId} at period end; sent to ${safety.fallbackUrl ?? "the support address"} instead`);
  } else try {
    const stripe = await stripeFor(session.workspaceId);
    if (!stripe) throw new FlowError("Stripe is not connected.", 503);
    // Stripe refuses cancel_at_period_end on a subscription a schedule manages, and the schedule's next phase would
    // restart it: release the schedule first. The subscription keeps its current price, quantity and discounts to the
    // end of the period. The phases that had not started are read first and written to the customer's timeline, so
    // negotiated terms are on record and can be recreated if the customer stays after all (docs/b2b.md).
    const w = actionOf(session);
    let later: string[] | null = null;
    if (session.subscriptionScheduleId) {
      later = await stripe.scheduleSnapshot(session.subscriptionScheduleId).then((s) => laterPhases(s), () => null);
      await stripe.releaseSchedule(session.subscriptionScheduleId, w);
    }
    endsAt = await stripe.cancelAtPeriodEnd(session.subscriptionId!, w);
    if (session.subscriptionScheduleId)
      await addEvent(
        session.workspaceId,
        session.customerId,
        "schedule_released",
        `Released subscription schedule ${session.subscriptionScheduleId} to cancel at period end; current terms kept until then. ` +
          (later === null ? "Its phases could not be read from Stripe: check the schedule's history in Stripe." : later.length ? `Phases that had not started: ${later.join("; ")}.` : "No phase had yet to start."),
      );
  } catch (err) {
    await unclaim(sessionId);
    throw err;
  }
  await finish(sessionId, "canceled", undefined, 0);
  if (!isPreview(sessionId)) {
    await addEvent(session.workspaceId, session.customerId, "canceled", "Cancelled at period end", session.mrrCents, session.currency);
    void notify(session.workspaceId, "customer.canceled", {
      text: `A customer cancelled (${formatMoney(session.mrrCents, session.currency)}/mo)${session.feedback ? `: "${session.feedback.slice(0, 200)}"` : ""}`,
      session: sessionRef(sessionId),
      reason: session.reasonId,
      mrr_cents: session.mrrCents,
      currency: session.currency,
    });
  }
  return endsAt;
}

/**
 * The action id of a cancel session's Stripe writes: a hash of the session id (the session id itself is the flow
 * page's credential and never leaves the server), and the session's start as the decision time.
 */
export function actionOf(session: { id: string; startedAt: Date }): WriteOpts {
  return { actionId: `cs_${sha256(session.id).slice(0, 32)}`, at: session.startedAt };
}

/**
 * After a cancel in shadow mode: where the customer finishes cancelling (the fallback URL), or the support address.
 * null for a session that really cancelled.
 */
export async function cancelHandoff(sessionId: string): Promise<{ url: string | null; supportEmail: string | null } | null> {
  const loaded = await loadSession(sessionId);
  if (!loaded || !loaded.session.shadow || loaded.session.outcome !== "canceled") return null;
  return { url: loaded.safety.fallbackUrl, supportEmail: loaded.settings.supportEmail };
}

/**
 * Takes the session for one decision. Two requests at once (a double click, or accept in one tab and cancel in
 * another) race here: only the first gets the row, so Stripe is called once and only one outcome is recorded.
 */
/**
 * How long a decision in progress holds its session. A process that crashed between the Stripe write and recording the
 * outcome leaves the claim behind; after this the customer's next click takes it over, and the Stripe write is replayed
 * with the same idempotency key and action marker, so Stripe applies it once and the outcome is finally recorded.
 */
export const CLAIM_STALE_MS = 5 * 60_000;

async function claim(sessionId: string, now = new Date()) {
  const db = await getDb();
  const got = await db
    .update(cancelSessions)
    .set({ completedAt: now })
    .where(
      and(
        eq(cancelSessions.id, sessionId),
        or(
          and(isNull(cancelSessions.completedAt), or(isNull(cancelSessions.outcome), eq(cancelSessions.outcome, "abandoned"))),
          and(isNull(cancelSessions.outcome), lt(cancelSessions.completedAt, new Date(now.getTime() - CLAIM_STALE_MS))),
        ),
      ),
    )
    .returning({ id: cancelSessions.id });
  if (!got.length) throw new FlowError("This cancel flow is already finished.", 409);
}

async function unclaim(sessionId: string) {
  const db = await getDb();
  await db.update(cancelSessions).set({ completedAt: null }).where(and(eq(cancelSessions.id, sessionId), isNull(cancelSessions.outcome)));
}

/** `share`: the share of a year's MRR the decision kept, the adaptive sampler's reward (0 for a cancel). */
async function finish(sessionId: string, outcome: "saved" | "canceled", keptMrrCents: number | undefined, share: number) {
  const db = await getDb();
  await db.update(cancelSessions).set({ outcome, completedAt: new Date(), keptMrrCents: keptMrrCents ?? null, keptShare: share }).where(eq(cancelSessions.id, sessionId));
}

async function stripeCustomerOf(customerId: number | null): Promise<string | null> {
  if (!customerId) return null;
  const db = await getDb();
  const [c] = await db.select({ s: customers.stripeId }).from(customers).where(eq(customers.id, customerId));
  return c?.s ?? null;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

function addMonthsUtc(d: Date, months: number): Date {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + months);
  return x;
}

/* ----------------------------------------------------------------------------------------------- notifications */

export { signBody } from "@/lib/notify/webhooks";

/** Slack and webhook notifications (webhooks are logged and retried). Never throws: a broken webhook must not break a customer's cancel flow. */
export async function notify(workspaceId: number, type: string, payload: { text: string } & Record<string, unknown>, fetchSlack: FetchLike = safeFetch({ allowHosts: ["hooks.slack.com"] })) {
  if (env.demo) return;
  try {
    const slack = await connectionSecrets(workspaceId, "slack");
    if (slack.webhookUrl) {
      await fetchSlack(slack.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The text quotes the customer's survey answer: escaped, so it cannot ping the channel or hide a link.
        body: JSON.stringify({ text: slackEscape(payload.text) }),
      });
    }
  } catch (err) {
    console.warn(`[notify] Slack: ${err instanceof Error ? err.message : err}`);
  }
  try {
    // Stored first and retried with backoff by /api/cron when the endpoint does not answer 2xx (notify/webhooks.ts).
    await enqueueWebhook(workspaceId, type, payload);
  } catch (err) {
    console.warn(`[notify] webhook: ${err instanceof Error ? err.message : err}`);
  }
}

/* ----------------------------------------------------------------------------------------------- Stripe webhooks */

export interface StripeEvent {
  id: string;
  type: string;
  /** Unix seconds when Stripe created the event. */
  created?: number;
  data: { object: Record<string, unknown> };
}

/** When the event happened in Stripe (null for hand-made events without `created`). */
const eventTime = (ev: StripeEvent) => (typeof ev.created === "number" ? new Date(ev.created * 1000) : null);
/** The event's `created`, in whole seconds as Stripe sends it (null without one). */
const eventSec = (ev: StripeEvent) => (typeof ev.created === "number" && Number.isFinite(ev.created) ? Math.floor(ev.created) : null);

/*
 * Event order. Stripe does not promise it, so each kind of fact remembers the `created` time of the last event that set
 * it (customers.stripe_event_at: "sub", "card", "discount"). An event is stale only when an event of the same kind made
 * in a LATER second was applied: same-second events are applied (Stripe's clock has whole seconds), and the times of
 * API reads never count (a read and an event are not ordered by our server's clock).
 */
type EventKind = "sub" | "card" | "discount";
/** SQL: the row has applied no event of this kind made after `sec`. */
const notNewerThan = (kind: EventKind, sec: number) => sql`coalesce((${customers.stripeEventAt} ->> ${kind}::text)::bigint, 0) <= ${sec}`;
/** SQL: the event map with this kind moved forward to `sec` (never back). */
const eventBump = (kind: EventKind, sec: number) =>
  sql`coalesce(${customers.stripeEventAt}, '{}'::jsonb) || jsonb_build_object(${kind}::text, greatest(coalesce((${customers.stripeEventAt} ->> ${kind}::text)::bigint, 0), ${sec}::bigint))`;
/** An event of this kind made in a later second was already applied to the row. */
const supersededFor = (kind: EventKind, ev: StripeEvent, row: { stripeEventAt: Record<string, number> | null }) => {
  const sec = eventSec(ev);
  const last = row.stripeEventAt?.[kind];
  return sec !== null && typeof last === "number" && sec < last;
};
const STALE = "ignored: older than the customer's current state";

/** Updates one customer row from an event, unless a newer event of the same kind was applied first. false: stale. */
async function applyEventUpdate(customerId: number, kind: EventKind, ev: StripeEvent, set: Partial<typeof customers.$inferInsert>): Promise<boolean> {
  const db = await getDb();
  const sec = eventSec(ev);
  const rows = await db
    .update(customers)
    .set({ ...set, ...(sec !== null ? { stripeEventAt: eventBump(kind, sec) } : {}), updatedAt: new Date() })
    .where(and(eq(customers.id, customerId), sec !== null ? notNewerThan(kind, sec) : undefined))
    .returning({ id: customers.id });
  return rows.length > 0;
}

/**
 * Subscription statuses that are over: the payload of an update can already say so. `incomplete_expired` is not one:
 * a subscription whose first payment never went through (an abandoned checkout) was never live, so its expiry is not a
 * cancellation (see subscriptionEvent).
 */
const ENDED_STATUSES = ["canceled"];
const NEVER_STARTED = ["incomplete", "incomplete_expired"];

const str = (v: unknown) => (typeof v === "string" ? v : null);
/** A whole, non-negative amount from a payload (a malformed or negative one counts as 0). */
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);

/** Applies one Stripe event to the workspace. Unknown event types are ignored (200), so Stripe stops retrying. */
export async function handleStripeEvent(workspaceId: number, ev: StripeEvent): Promise<string> {
  const o = ev.data.object;
  const db = await getDb();
  const customerStripe = str(o.customer);
  switch (ev.type) {
    case "invoice.payment_failed": {
      if (!customerStripe || !str(o.id)) return "ignored: no customer";
      // Only subscription invoices (basil moved the subscription under parent.subscription_details).
      const parent = o.parent as { subscription_details?: { subscription?: string } } | undefined;
      const subscriptionId = str(o.subscription) ?? parent?.subscription_details?.subscription ?? null;
      if (!subscriptionId) return "ignored: not a subscription invoice";
      // The first invoice of a new subscription. From a payment form or a Checkout (default_incomplete) the subscription
      // stays incomplete and expires after 23 hours: nobody is a customer yet, so this is no failed payment to recover.
      // A subscription Stripe starts as active before its first invoice is paid (send_invoice, a schedule) is a live
      // customer whose first invoice can fail: with a key Stripe is asked, and only a live subscription counts.
      const firstInvoice = str(o.billing_reason) === "subscription_create";
      const customerId = await failedPaymentCustomer(workspaceId, customerStripe, subscriptionId, firstInvoice);
      if (typeof customerId === "string") return customerId;
      const amount = num(o.amount_due);
      const currency = (str(o.currency) ?? "usd").toUpperCase();
      // Why it failed: the payment intent's last_payment_error ("Your card was declined."). A payload with the payment
      // intent expanded has it; otherwise Stripe is asked (best effort), and last_finalization_error is the fallback.
      const pi = o.payment_intent as { last_payment_error?: { message?: string } | null } | string | null | undefined;
      const fromPayload = (pi && typeof pi === "object" ? pi.last_payment_error?.message : null) ?? null;
      const finalization = (o.last_finalization_error as { message?: string } | null | undefined)?.message ?? null;
      const inserted = await db
        .insert(failedPayments)
        .values({
          workspaceId,
          customerId,
          invoiceId: str(o.id)!,
          amountCents: amount,
          currency,
          failureReason: fromPayload ?? finalization,
          collectionMethod: str(o.collection_method),
          holdout: inHoldout(str(o.id)!, (await getSettings(workspaceId)).safety?.holdout?.recoveryPct),
        })
        .onConflictDoNothing()
        .returning({ id: failedPayments.id });
      if (inserted.length && !fromPayload) {
        const stripe = await stripeFor(workspaceId, "read").catch(() => null);
        const reason = stripe ? await stripe.paymentFailureReason(str(o.id)!).catch(() => null) : null;
        if (reason) await db.update(failedPayments).set({ failureReason: reason.slice(0, 500) }).where(eq(failedPayments.id, inserted[0]!.id));
      }
      if (inserted.length) await addEvent(workspaceId, customerId, "payment_failed", `Invoice ${str(o.id)}`, amount, currency);
      return inserted.length ? "failed payment recorded" : "already recorded";
    }
    case "invoice.paid": {
      const invoiceId = str(o.id);
      if (!invoiceId) return "ignored";
      const transitions = o.status_transitions as { paid_at?: number | null } | null | undefined;
      const paidAt = typeof transitions?.paid_at === "number" ? new Date(transitions.paid_at * 1000) : (eventTime(ev) ?? new Date());
      // What came in, for the realized revenue of saves (realized.ts). Customers OpenRetain does not know are skipped.
      const paidCid = customerStripe && num(o.amount_paid) > 0 ? await customerIdByStripe(workspaceId, customerStripe) : null;
      if (paidCid) {
        await db
          .insert(customerPayments)
          .values({ workspaceId, customerId: paidCid, kind: "paid", stripeId: invoiceId, amountCents: num(o.amount_paid), currency: (str(o.currency) ?? "usd").toUpperCase(), at: paidAt })
          .onConflictDoNothing();
      }
      const fp = await settleFailedPayment(workspaceId, invoiceId, "recovered", paidAt, { paidOutOfBand: o.paid_out_of_band === true, collectionMethod: str(o.collection_method) });
      if (!fp) return "paid invoice (not a tracked failure)";
      await notify(workspaceId, "payment.recovered", {
        text: `Recovered a failed payment of ${formatMoney(fp.amountCents, fp.currency)} (${RECOVERY_CAUSE_LABELS[causeOf(fp.recoveredBy)]})`,
        invoice: invoiceId,
        amount_cents: fp.amountCents,
        currency: fp.currency,
        recovered_by: fp.recoveredBy,
      });
      return "recovered";
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return subscriptionEvent(workspaceId, ev, customerStripe);
    case "customer.discount.created":
    case "customer.discount.updated":
    case "customer.discount.deleted": {
      // Discount objects carry their end; the at-risk score watches discounts that run out soon.
      if (!customerStripe || !str(o.subscription)) return "ignored";
      const [cust] = await db.select().from(customers).where(and(eq(customers.workspaceId, workspaceId), eq(customers.stripeId, customerStripe)));
      if (!cust) return "unknown customer";
      const end = ev.type === "customer.discount.deleted" || typeof o.end !== "number" ? null : new Date((o.end as number) * 1000);
      if (!(await applyEventUpdate(cust.id, "discount", ev, { discountEndsAt: end }))) return STALE;
      return end ? "discount end recorded" : "discount cleared";
    }
    case "payment_method.automatically_updated":
    case "payment_method.updated": {
      if (!customerStripe) return "ignored";
      const card = cardOf(o as Parameters<typeof cardOf>[0]);
      const [cust] = await db.select().from(customers).where(and(eq(customers.workspaceId, workspaceId), eq(customers.stripeId, customerStripe)));
      if (!cust || !card) return "ignored";
      if (!(await applyEventUpdate(cust.id, "card", ev, { cardExpMonth: card.expMonth, cardExpYear: card.expYear }))) return STALE;
      return "card expiry updated";
    }
    case "payment_method.attached": {
      // A new card: retry every open failed invoice of this customer now, instead of waiting for the next retry.
      if (!customerStripe) return "ignored";
      const cid = await customerIdByStripe(workspaceId, customerStripe);
      if (!cid) return "unknown customer";
      const card = cardOf(o as Parameters<typeof cardOf>[0]);
      if (card) await db.update(customers).set({ cardExpMonth: card.expMonth, cardExpYear: card.expYear, updatedAt: new Date() }).where(eq(customers.id, cid));
      // The recovery holdout group gets no retry from OpenRetain: Stripe's own retries charge the new card.
      const open = await db.select().from(failedPayments).where(and(eq(failedPayments.customerId, cid), eq(failedPayments.status, "open"), eq(failedPayments.holdout, false)));
      if (!open.length) return "no open invoices";
      // Evidence for the recovery's cause: a new card while the invoice was open, retried by OpenRetain right away.
      await db
        .update(failedPayments)
        .set({ cardUpdatedAt: eventTime(ev) ?? new Date() })
        .where(
          and(
            eq(failedPayments.customerId, cid),
            eq(failedPayments.status, "open"),
            eq(failedPayments.holdout, false),
            isNull(failedPayments.cardUpdatedAt),
            or(isNull(failedPayments.collectionMethod), ne(failedPayments.collectionMethod, "send_invoice")),
          ),
        );
      const stripe = await stripeFor(workspaceId);
      if (!stripe) return (await stripeAccess(workspaceId)) === "read" ? "no Stripe write key: open invoices are not retried (Stripe's own retries continue)" : "stripe not connected";
      if (safetyOf(await getSettings(workspaceId)).shadow) {
        await addEvent(workspaceId, cid, "card_updated", `New payment method; shadow mode: would have retried ${open.length} open invoice${open.length === 1 ? "" : "s"}`);
        return `shadow mode: would retry ${open.length}`;
      }
      await addEvent(workspaceId, cid, "card_updated", "New payment method; retrying open invoices");
      // A send_invoice invoice is paid by the customer on the invoice itself: a new card on file never charges it.
      const retry = open.filter((fp) => fp.collectionMethod !== "send_invoice");
      let paid = 0;
      // One payment attempt per invoice per card event: a re-delivered or replayed event is not charged twice.
      for (const fp of retry) if (await stripe.payInvoice(fp.invoiceId, { actionId: `pm_${ev.id}` }).catch(() => false)) paid++;
      return retry.length < open.length ? `retried ${retry.length}, paid ${paid}; ${open.length - retry.length} send_invoice left to the customer` : `retried ${open.length}, paid ${paid}`;
    }
    case "charge.refunded": {
      // amount_refunded is the charge's total refunded so far: a second partial refund raises it, a resend changes nothing.
      const chargeId = str(o.id);
      if (!chargeId || !customerStripe) return "ignored";
      const cid = await customerIdByStripe(workspaceId, customerStripe);
      if (!cid) return "unknown customer";
      const refunded = num(o.amount_refunded);
      if (!refunded) return "ignored: nothing refunded";
      await db
        .insert(customerPayments)
        .values({ workspaceId, customerId: cid, kind: "refund", stripeId: chargeId, amountCents: refunded, currency: (str(o.currency) ?? "usd").toUpperCase(), at: eventTime(ev) ?? new Date() })
        .onConflictDoUpdate({ target: [customerPayments.workspaceId, customerPayments.kind, customerPayments.stripeId], set: { amountCents: sql`greatest(${customerPayments.amountCents}, ${refunded})` } });
      return "refund recorded";
    }
    case "invoice.voided":
    case "invoice.marked_uncollectible": {
      const invoiceId = str(o.id);
      if (!invoiceId) return "ignored";
      return (await settleFailedPayment(workspaceId, invoiceId, "lost")) ? "marked lost" : "not a tracked failure";
    }
    default:
      return "ignored";
  }
}

/**
 * The customer row an invoice.payment_failed belongs to, or why the event is ignored. An invoice alone never makes a
 * row: a known live customer is used as it is; otherwise Stripe is asked (with a key), and only a subscription that
 * Stripe holds as live writes the customer, as Stripe describes them. Without a key an unknown (or ended) customer is
 * ignored: the payload cannot tell a declined sign-up from a paying customer.
 */
async function failedPaymentCustomer(workspaceId: number, customerStripe: string, subscriptionId: string, firstInvoice = false): Promise<number | string> {
  const FIRST = "ignored: first payment of a new subscription";
  const db = await getDb();
  const [row] = await db.select().from(customers).where(and(eq(customers.workspaceId, workspaceId), eq(customers.stripeId, customerStripe)));
  // A first invoice is about one new subscription: a customer live on another one says nothing about it, so Stripe is asked.
  if (!firstInvoice && row && LIVE_STATUSES.includes(row.status)) return row.id;
  const stripe = await stripeFor(workspaceId, "read");
  if (!stripe) return firstInvoice ? FIRST : row ? "ignored: the customer has no live subscription" : "ignored: unknown customer";
  // Errors propagate: the event is logged as failed and Stripe retries it.
  const info = await customerOrGone(stripe, customerStripe);
  if (!info.subscriptions.some((x) => x.id === subscriptionId && LIVE_STATUSES.includes(x.status))) return firstInvoice ? FIRST : "ignored: the subscription is not live (first payment not completed)";
  const r = await applyFreshCustomer(workspaceId, info, new Date());
  if (r.kind === "live") return r.id;
  return r.kind === "stale" && row ? row.id : "ignored: the subscription is not live (first payment not completed)";
}

/** The customer from Stripe; a customer deleted in Stripe reads as one with no subscription. Other errors propagate. */
async function customerOrGone(stripe: StripeApi, id: string): Promise<CustomerInfo> {
  try {
    return await stripe.customer(id);
  } catch (err) {
    if (err instanceof StripeError && err.status === 404) return { id, email: null, name: null, createdAt: new Date(), subscriptions: [] };
    throw err;
  }
}

/**
 * customer.subscription.created / updated / deleted. The payload says what one subscription looked like when the event
 * was made; Stripe does not promise order, and a customer can have several subscriptions (a plan change can end one and
 * start another). So the customer is read from Stripe again and written as it is NOW: canceled only when no live
 * subscription is left. With a key there is no event-order check at all: whatever the event, the answer is Stripe's
 * state now, so an event is never dropped as "older" (the read is ordered against other reads by applyFreshCustomer).
 * The event only adds what a read cannot know: when the subscription ended. Without a Stripe key the payload is used,
 * guarded by the created time of the last subscription event (see notNewerThan).
 */
async function subscriptionEvent(workspaceId: number, ev: StripeEvent, customerStripe: string | null): Promise<string> {
  if (!customerStripe) return "ignored";
  // A payload without a subscription id is malformed: it must not end (or start) anything, least of all without a key.
  if (!str(ev.data.object.id)) return "ignored: no subscription id";
  const db = await getDb();
  const o = ev.data.object;
  const [cust] = await db.select().from(customers).where(and(eq(customers.workspaceId, workspaceId), eq(customers.stripeId, customerStripe)));
  const payloadStatus = str(o.status) ?? "";
  // An abandoned checkout (incomplete, then incomplete_expired) never started: it is not a customer, and its expiry
  // dates no cancellation. With a key, a customer that Stripe holds no live subscription for is still marked canceled
  // (by the read), but without a date: when it was live before, its real subscription ended too, and that one's own
  // customer.subscription.deleted dates the cancellation, also when it comes after the expiry. Without a key the
  // payload of a subscription that never started changes nothing.
  const neverStarted = NEVER_STARTED.includes(payloadStatus);
  const payloadEnded = !neverStarted && (ev.type === "customer.subscription.deleted" || ENDED_STATUSES.includes(payloadStatus));
  const ended = payloadEnded ? { at: typeof o.ended_at === "number" ? new Date(o.ended_at * 1000) : (eventTime(ev) ?? new Date()), subscriptionId: str(o.id) } : undefined;
  const stripe = await stripeFor(workspaceId, "read");
  if (stripe) {
    // Errors propagate: the event is logged as failed and Stripe retries it.
    const readAt = new Date();
    const r = await applyFreshCustomer(workspaceId, await customerOrGone(stripe, customerStripe), readAt, ended);
    const sec = eventSec(ev);
    if (sec !== null && r.kind !== "none" && r.kind !== "stale") await db.update(customers).set({ stripeEventAt: eventBump("sub", sec) }).where(eq(customers.id, r.id));
    if (r.kind === "stale") return "ignored: a newer read of this customer was applied";
    if (r.kind === "none") return "ignored: no live subscription";
    if (r.kind === "ended") {
      if (r.before.status === "canceled") return r.dated ? "cancellation date recorded" : "already ended";
      // A row written by 0.2.0 for a checkout that never completed: no subscription ever ran, so nothing ended.
      // Nor did a row 0.2.0 wrote from a failed invoice alone (no price): only a subscription event or the import sets one.
      if ((NEVER_STARTED.includes(r.before.status) || !r.before.priceId) && !r.dated) return "ignored: subscription never started (first payment not completed)";
      const lost = await db
        .update(failedPayments)
        .set({ status: "lost", resolvedAt: new Date() })
        .where(and(eq(failedPayments.customerId, r.id), eq(failedPayments.status, "open")))
        .returning({ id: failedPayments.id });
      await addEvent(workspaceId, r.id, "subscription_ended", lost.length ? "Ended after failed payments" : "Subscription ended");
      return "subscription ended";
    }
    const { before, sub } = r;
    if (!before) {
      await addEvent(workspaceId, r.id, "subscription_started", `${sub.plan ?? "Subscription"} started`, sub.mrrCents, sub.currency);
      return "customer added";
    }
    if (before.status === "canceled") {
      await addEvent(workspaceId, r.id, "resubscribed", `Back on ${sub.plan ?? "a subscription"}`, sub.mrrCents, sub.currency);
      return "resubscribed";
    }
    if (before.priceId && sub.priceId && sub.priceId !== before.priceId && sub.mrrCents < before.mrrCents) {
      await addEvent(workspaceId, r.id, "downgraded", `Moved to a cheaper plan (${sub.plan ?? sub.priceId})`, sub.mrrCents, sub.currency);
      return "downgrade recorded";
    }
    return ev.type === "customer.subscription.deleted" ? "subscription ended; another subscription is still live" : "status updated";
  }
  // No Stripe key saved: the payload is all there is, ordered by the created time of the last subscription event.
  if (!cust) return "unknown customer";
  // The payload knows one subscription only: one that never started can neither end nor change this customer.
  if (neverStarted) return "ignored: subscription never started (first payment not completed)";
  if (supersededFor("sub", ev, cust)) return STALE;
  if (ended) {
    if (cust.status === "canceled" && cust.canceledAt && cust.endedSubscriptionId === ended.subscriptionId) return "already ended";
    if (!(await applyEventUpdate(cust.id, "sub", ev, { status: "canceled", canceledAt: ended.at, endedSubscriptionId: ended.subscriptionId, pauseResumesAt: null, discountEndsAt: null }))) return STALE;
    const lost = await db
      .update(failedPayments)
      .set({ status: "lost", resolvedAt: new Date() })
      .where(and(eq(failedPayments.customerId, cust.id), eq(failedPayments.status, "open")))
      .returning({ id: failedPayments.id });
    await addEvent(workspaceId, cust.id, "subscription_ended", lost.length ? "Ended after failed payments" : "Subscription ended");
    return "subscription ended";
  }
  const pause = o.pause_collection as { resumes_at?: number | null } | null | undefined;
  const items = (o.items as { data?: (StripeItemLike & { price: { id?: string } })[] } | undefined)?.data ?? [];
  // Webhook payloads carry discount ids only, so this MRR is before discounts: compare it with the list price we knew.
  // Only from amounts the payload really has: a malformed item is no downgrade to $0.
  const readable = items.length > 0 && items.every((i) => typeof i?.price?.unit_amount === "number" && Number.isFinite(i.price.unit_amount));
  const listMrr = readable ? subscriptionMrrCents(items, []) : null;
  const priceId = items[0]?.price.id ?? null;
  const downgraded = listMrr !== null && priceId !== null && cust.priceId !== null && priceId !== cust.priceId && listMrr < cust.mrrCents;
  const fresh = await applyEventUpdate(cust.id, "sub", ev, {
    status: str(o.status) ?? "active",
    pauseResumesAt: pause?.resumes_at ? new Date(pause.resumes_at * 1000) : null,
    ...(priceId ? { priceId } : {}),
    ...(downgraded ? { mrrCents: listMrr! } : {}),
    // Live again: the old cancellation is over.
    canceledAt: null,
    endedSubscriptionId: null,
  });
  if (!fresh) return STALE;
  if (downgraded) await addEvent(workspaceId, cust.id, "downgraded", `Moved to a cheaper plan (${priceId})`, listMrr!, cust.currency);
  return downgraded ? "downgrade recorded" : "status updated";
}

export async function workspaceForWebhook(publicId: string) {
  const s = await settingsByPublicId(publicId);
  if (!s) return null;
  const secrets = env.demo ? {} : await connectionSecrets(s.workspaceId, "stripe");
  return { workspaceId: s.workspaceId, webhookSecret: secrets.webhookSecret ?? null };
}

/* ----------------------------------------------------------------------------------------------- dunning */

export interface DunningResult {
  sent: number;
  skipped: string[];
}

/** The mailer, or why there is none (a mail key without MAIL_FROM is reported, not thrown: the other cron jobs still run). */
function mailerOrProblem(): { mailer: Mailer | null; problem: string } {
  try {
    return { mailer: getMailer(), problem: "no mail provider: set BREVO_API_KEY, RESEND_API_KEY or SMTP_URL, and MAIL_FROM" };
  } catch (err) {
    return { mailer: null, problem: err instanceof Error ? err.message : String(err) };
  }
}

/** The update-card token of a failed payment: derived, so every email for it carries the same working link. */
function cardToken(failedPaymentId: number): string {
  return createHmac("sha256", appSecret()).update(`card:${failedPaymentId}`).digest("base64url").slice(0, 32);
}

/**
 * Closes an open failed payment. A recovery records its cause (src/lib/retention/recovery.ts) from the evidence on the
 * row: emails sent, the update-card link opened, a new card added, and what the paid invoice says about itself.
 */
async function settleFailedPayment(
  workspaceId: number,
  invoiceId: string,
  status: "recovered" | "lost",
  at = new Date(),
  invoice: { paidOutOfBand?: boolean; collectionMethod?: string | null } = {},
) {
  const db = await getDb();
  const [open] = await db
    .select()
    .from(failedPayments)
    .where(and(eq(failedPayments.workspaceId, workspaceId), eq(failedPayments.invoiceId, invoiceId), eq(failedPayments.status, "open")));
  if (!open) return null;
  const why =
    status === "recovered"
      ? attributeRecovery({ emailsSent: open.emailsSent, linkOpenedAt: open.linkOpenedAt, cardUpdatedAt: open.cardUpdatedAt, paidAt: at, paidOutOfBand: invoice.paidOutOfBand, collectionMethod: invoice.collectionMethod ?? open.collectionMethod })
      : null;
  const [fp] = await db
    .update(failedPayments)
    .set({ status, resolvedAt: at, recoveredBy: why?.cause ?? null, recoveryEvidence: why?.evidence ?? null })
    .where(and(eq(failedPayments.id, open.id), eq(failedPayments.status, "open")))
    .returning();
  if (!fp) return null;
  const detail = why ? `Invoice ${invoiceId}: ${RECOVERY_CAUSE_LABELS[why.cause]}. ${why.evidence}.` : `Invoice ${invoiceId}`;
  await addEvent(workspaceId, fp.customerId, status === "recovered" ? "payment_recovered" : "payment_lost", detail, fp.amountCents, fp.currency);
  return fp;
}

/** Sends the dunning emails that are due. Called by /api/cron (hourly is plenty). */
export async function runDunning(now = new Date(), publicUrl = env.publicUrl, opts: { mailer?: Mailer | null } = {}): Promise<DunningResult> {
  const result: DunningResult = { sent: 0, skipped: [] };
  if (env.demo && !opts.mailer) return { sent: 0, skipped: ["demo mode"] };
  const { mailer, problem } = opts.mailer === undefined ? mailerOrProblem() : { mailer: opts.mailer, problem: "no mail key" };
  if (!mailer) return { sent: 0, skipped: [problem] };
  if (!publicUrl) return { sent: 0, skipped: ["PUBLIC_URL is not set, so the update-card link cannot be built"] };
  const db = await getDb();
  const open = await db
    .select({ fp: failedPayments, email: customers.email, name: customers.name })
    .from(failedPayments)
    .leftJoin(customers, eq(customers.id, failedPayments.customerId))
    .where(and(eq(failedPayments.status, "open"), lte(failedPayments.failedAt, now)));
  const settingsCache = new Map<number, Awaited<ReturnType<typeof getSettings>>>();
  const safetyCache = new Map<number, Safety>();
  // Addresses that bounced hard or complained get no more email (docs/email-deliverability.md).
  const suppressed = await suppressedAmong(open.map((o) => o.email));
  for (const { fp, email, name } of open) {
    const settings = settingsCache.get(fp.workspaceId) ?? (await getSettings(fp.workspaceId));
    settingsCache.set(fp.workspaceId, settings);
    if (!settings.dunningEnabled) continue;
    const safety = safetyCache.get(fp.workspaceId) ?? (await safetyFor(settings));
    safetyCache.set(fp.workspaceId, safety);
    if (fp.holdout || safety.shadow || safety.off.recoveryEmails) {
      if (dueStep(settings.dunningSteps, Math.floor((now.getTime() - fp.failedAt.getTime()) / DAY), fp.emailsSent, fp.lastEmailAt ? (now.getTime() - fp.lastEmailAt.getTime()) / DAY : null) !== null)
        result.skipped.push(
          `${fp.invoiceId}: ${fp.holdout ? "holdout group: no OpenRetain email" : safety.shadow ? "shadow mode: would send a recovery email" : safety.keyOff.includes("recoveryEmails") ? `recovery emails are off: ${NO_WRITE_KEY}` : "recovery emails are switched off"}`,
        );
      continue;
    }
    if (!email) {
      result.skipped.push(`${fp.invoiceId}: customer has no email`);
      continue;
    }
    const blocked = suppressed.get(email.toLowerCase());
    if (blocked) {
      result.skipped.push(`${fp.invoiceId}: ${blocked === "bounce" ? "the address bounced" : "the customer marked an email as spam"}, so it is suppressed`);
      continue;
    }
    const days = Math.floor((now.getTime() - fp.failedAt.getTime()) / DAY);
    const sinceLast = fp.lastEmailAt ? (now.getTime() - fp.lastEmailAt.getTime()) / DAY : null;
    const step = dueStep(settings.dunningSteps, days, fp.emailsSent, sinceLast);
    if (step === null) continue;
    const tpl = [...settings.dunningSteps].sort((a, b) => a.day - b.day)[step]!;
    // Stripe does not promise event order: ask for the invoice before emailing, and close rows that are settled.
    const stripe = await stripeFor(fp.workspaceId, "read");
    if (!stripe) {
      result.skipped.push(`${fp.invoiceId}: Stripe is not connected, so the invoice cannot be checked before emailing`);
      continue;
    }
    // A Stripe error is not "unpaid": skip this run (the next one asks again) instead of mailing a customer who paid.
    const status = await stripe.invoiceStatus(fp.invoiceId).catch(() => null);
    if (status === null) {
      result.skipped.push(`${fp.invoiceId}: Stripe did not answer; tried again next run`);
      continue;
    }
    if (status !== "open") {
      await settleFailedPayment(fp.workspaceId, fp.invoiceId, status === "paid" ? "recovered" : "lost", now);
      result.skipped.push(`${fp.invoiceId}: already ${status} in Stripe`);
      continue;
    }
    // Claim this step first: two overlapping cron runs must not send the same email twice.
    const claimed = await db
      .update(failedPayments)
      .set({ emailsSent: fp.emailsSent + 1, lastEmailAt: now })
      .where(and(eq(failedPayments.id, fp.id), eq(failedPayments.emailsSent, fp.emailsSent), eq(failedPayments.status, "open")))
      .returning({ id: failedPayments.id });
    if (!claimed.length) continue;
    // One stable link per failed payment, so the link in an earlier email keeps working.
    const token = cardToken(fp.id);
    const vars = { name: name || "there", amount: formatMoney(fp.amountCents, fp.currency), link: `${publicUrl}/u/${token}`, brand: settings.brandName || "us" };
    try {
      await mailer.send({ to: email, subject: fillTemplate(tpl.subject, vars), text: fillTemplate(tpl.body, vars) });
      await db.update(failedPayments).set({ linkHash: sha256(token) }).where(eq(failedPayments.id, fp.id));
      await addEvent(fp.workspaceId, fp.customerId, "dunning_email", `Email ${step + 1}: ${fillTemplate(tpl.subject, vars)}`);
      result.sent++;
    } catch (err) {
      await db.update(failedPayments).set({ emailsSent: fp.emailsSent }).where(and(eq(failedPayments.id, fp.id), eq(failedPayments.emailsSent, fp.emailsSent + 1)));
      result.skipped.push(`${fp.invoiceId}: ${err instanceof Error ? err.message : "send failed"}`);
    }
  }
  return result;
}

/** The update-card link from a dunning, card-expiry or pause email: a fresh Stripe page for this customer, valid for 14 (dunning) or 30 days. */
export async function updateCardUrl(token: string, returnUrl: string): Promise<string> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw new FlowError("This link is not valid.", 404);
  const db = await getDb();
  const [row] = await db
    .select({ fp: failedPayments, stripeId: customers.stripeId })
    .from(failedPayments)
    .innerJoin(customers, eq(customers.id, failedPayments.customerId))
    .where(eq(failedPayments.linkHash, sha256(token)));
  if (!row) {
    // A card-expiry or pause-ending email: the link belongs to the customer, not to a failed invoice.
    const [c] = await db.select().from(customers).where(eq(customers.cardLinkHash, sha256(token)));
    if (!c) throw new FlowError("This link is not valid or was replaced by a newer email.", 404);
    if (c.status === "canceled") throw new FlowError("This subscription has ended.", 410);
    if (!c.cardNoticeAt || Date.now() - c.cardNoticeAt.getTime() > 30 * DAY) throw new FlowError("This link has expired.", 410);
    const stripe = await stripeFor(c.workspaceId);
    if (!stripe) throw new FlowError("Payments are not connected.", 503);
    await addEvent(c.workspaceId, c.id, "update_card_opened", "Opened the update-card link");
    // A card-expiry or pause link opened while a payment is failing counts as evidence for that payment's recovery too.
    await db
      .update(failedPayments)
      .set({ linkOpenedAt: new Date() })
      .where(and(eq(failedPayments.customerId, c.id), eq(failedPayments.status, "open"), isNull(failedPayments.linkOpenedAt)));
    return stripe.updateCardUrl(c.stripeId, await withBrand(returnUrl, c.workspaceId));
  }
  if (row.fp.status !== "open") throw new FlowError("This payment is already settled. Thank you!", 410);
  if (row.fp.lastEmailAt && Date.now() - row.fp.lastEmailAt.getTime() > 14 * DAY) throw new FlowError("This link has expired.", 410);
  const stripe = await stripeFor(row.fp.workspaceId);
  if (!stripe) throw new FlowError("Payments are not connected.", 503);
  // The bank asks the customer to confirm this payment (SCA): a new card would not settle it, the invoice's page does.
  // A Stripe error here falls back to the card form, which is what the link did before.
  const confirm = await stripe.paymentActionUrl(row.fp.invoiceId).catch(() => null);
  await addEvent(row.fp.workspaceId, row.fp.customerId, "update_card_opened", confirm ? "Opened the payment link (the bank asked to confirm the payment)" : "Opened the update-card link");
  await db.update(failedPayments).set({ linkOpenedAt: new Date() }).where(and(eq(failedPayments.id, row.fp.id), isNull(failedPayments.linkOpenedAt)));
  return confirm ?? stripe.updateCardUrl(row.stripeId, await withBrand(returnUrl, row.fp.workspaceId));
}

export type PaymentStatus = { failing: false } | { failing: true; invoice: string; amountCents: number; currency: string; amount: string; path: string };

const NOT_FAILING: PaymentStatus = { failing: false };

/**
 * The in-app payment banner (embed.js OpenRetain.banner, <PaymentBanner/>): whether a signed customer has a failed
 * payment that is still open, with the same update-card link the recovery emails carry. Reads the database only, never
 * Stripe. A missing, unsigned or wrongly signed id, an unknown workspace or customer and a customer without a failing
 * payment all get the same answer, so the endpoint tells an outsider nothing.
 */
export async function paymentStatus(input: { publicId: string; customer: string; hash: string | null }, now = new Date()): Promise<PaymentStatus> {
  if (!input.publicId || !STRIPE_ID.test(input.customer) || !input.customer.startsWith("cus_")) return NOT_FAILING;
  const settings = await settingsByPublicId(input.publicId);
  if (!settings || !(await checkSignature(settings, input.customer, null, input.hash, now)).ok) return NOT_FAILING;
  const safety = await safetyFor(settings);
  if (safety.shadow || safety.off.paymentBanner) return NOT_FAILING;
  const db = await getDb();
  const [row] = await db
    .select({ fp: failedPayments })
    .from(failedPayments)
    .innerJoin(customers, eq(customers.id, failedPayments.customerId))
    .where(and(eq(failedPayments.workspaceId, settings.workspaceId), eq(customers.stripeId, input.customer), eq(failedPayments.status, "open")))
    .orderBy(sql`${failedPayments.failedAt} desc`)
    .limit(1);
  if (!row || row.fp.holdout) return NOT_FAILING;
  const fp = row.fp;
  // The link follows the email link's rule: it stops working 14 days after the last email, so the banner goes too.
  if (fp.lastEmailAt && now.getTime() - fp.lastEmailAt.getTime() > 14 * DAY) return NOT_FAILING;
  const token = cardToken(fp.id);
  if (!fp.linkHash) await db.update(failedPayments).set({ linkHash: sha256(token) }).where(and(eq(failedPayments.id, fp.id), isNull(failedPayments.linkHash)));
  return { failing: true, invoice: fp.invoiceId, amountCents: fp.amountCents, currency: fp.currency, amount: formatMoney(fp.amountCents, fp.currency), path: `/u/${token}` };
}

/** The result page after Stripe shows the workspace's brand: its public id rides along on the return URL. */
async function withBrand(returnUrl: string, workspaceId: number): Promise<string> {
  const { publicId } = await getSettings(workspaceId);
  return `${returnUrl}${returnUrl.includes("?") ? "&" : "?"}w=${encodeURIComponent(publicId)}`;
}

/* ----------------------------------------------------------------------------------------------- lifecycle emails */

export interface LifecycleResult {
  sent: { cardExpiry: number; pauseEnding: number; winback: number };
  skipped: string[];
}

/**
 * The unsubscribe link of marketing emails: "<customer id>.<HMAC>", so it needs no lookup table and cannot be guessed
 * for another customer. It does not expire: an old email's link must still work.
 */
export function unsubscribeToken(customerId: number): string {
  return `${customerId}.${createHmac("sha256", appSecret()).update(`unsubscribe:c:${customerId}`).digest("base64url").slice(0, 32)}`;
}

/** Checks an unsubscribe token's signature without touching the database (the route verifies before it rate-limits). */
export function isUnsubscribeToken(token: string): boolean {
  return customerOfUnsubscribeToken(token) !== null;
}

function customerOfUnsubscribeToken(token: string): number | null {
  const m = /^(\d{1,10})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m) return null;
  const id = Number(m[1]);
  // Old emails keep working while APP_SECRET is being rotated (APP_SECRET_PREVIOUS).
  for (const secret of appSecrets()) {
    const expected = `${id}.${createHmac("sha256", secret).update(`unsubscribe:c:${id}`).digest("base64url").slice(0, 32)}`;
    if (expected.length === token.length && timingSafeEqual(Buffer.from(expected), Buffer.from(token))) return id;
  }
  return null;
}

/** Records the opt-out of a valid unsubscribe link. Returns the workspace's public id (for the branded result page). */
export async function unsubscribe(token: string, now = new Date()): Promise<{ publicId: string }> {
  const id = customerOfUnsubscribeToken(token);
  if (id === null) throw new FlowError("This link is not valid.", 404);
  const db = await getDb();
  const [c] = await db.select({ id: customers.id, workspaceId: customers.workspaceId, email: customers.email, optOut: customers.marketingOptOutAt }).from(customers).where(eq(customers.id, id));
  if (!c) throw new FlowError("This link is not valid.", 404);
  if (!c.optOut) {
    await db.update(customers).set({ marketingOptOutAt: now }).where(and(eq(customers.id, id), isNull(customers.marketingOptOutAt)));
    await addEvent(c.workspaceId, c.id, "unsubscribed", "Unsubscribed from marketing emails");
  }
  // The opt-out belongs to the person: every customer row of the workspace with the same address (a second Stripe
  // customer, a new account later) is covered too. runLifecycle also checks the address at send time.
  if (c.email) {
    await db
      .update(customers)
      .set({ marketingOptOutAt: now })
      .where(and(eq(customers.workspaceId, c.workspaceId), sql`lower(${customers.email}) = ${c.email.toLowerCase()}`, isNull(customers.marketingOptOutAt)));
  }
  return { publicId: (await getSettings(c.workspaceId)).publicId };
}

/** The template with the unsubscribe placeholder, added at the end when a saved template has none. */
export function withUnsubscribe(body: string): string {
  return body.includes("{unsubscribe}") ? body : `${body.trimEnd()}\n\nNot interested? Unsubscribe from these emails: {unsubscribe}`;
}

/** Lower-cased addresses in a workspace that used an unsubscribe link. */
async function optedOutEmails(workspaceId: number): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db
    .select({ email: customers.email })
    .from(customers)
    .where(and(eq(customers.workspaceId, workspaceId), isNotNull(customers.marketingOptOutAt), isNotNull(customers.email)));
  return new Set(rows.map((r) => r.email!.toLowerCase()));
}

/**
 * The baseline of the first customer import: card-expiry and pause emails that are already due for customers it wrote
 * are marked as handled (the claim columns, without a send), so connecting Stripe never emails the customer base about
 * state that existed before. Cards and pauses that come due later are emailed then, if the email is on.
 */
export async function baselineLifecycle(workspaceId: number, customerIds: number[], now = new Date()) {
  if (!customerIds.length) return;
  const db = await getDb();
  const lc = lifecycleOf((await getSettings(workspaceId)).lifecycle);
  const rows = await db.select().from(customers).where(and(eq(customers.workspaceId, workspaceId), inArray(customers.id, customerIds)));
  for (const c of rows) {
    const due = lifecycleDue(c, { cardExpiry: lc.cardExpiry.days, pauseEnding: lc.pauseEnding.days, winback: lc.winback.days }, now);
    if (!due.card && !due.pause) continue;
    await db
      .update(customers)
      .set({ ...(due.card ? { cardNoticeFor: due.card } : {}), ...(due.pause ? { pauseNoticeFor: c.pauseResumesAt } : {}) })
      .where(eq(customers.id, c.id));
  }
}

/** How many customers each lifecycle email would reach on the next run, whether it is on or not (the Emails page). */
export async function lifecycleDueCounts(workspaceId: number, now = new Date()): Promise<{ cardExpiry: number; pauseEnding: number; winback: number }> {
  const db = await getDb();
  const lc = lifecycleOf((await getSettings(workspaceId)).lifecycle);
  const rows = await db
    .select()
    .from(customers)
    .where(
      and(
        eq(customers.workspaceId, workspaceId),
        isNotNull(customers.email),
        or(isNotNull(customers.cardExpYear), isNotNull(customers.pauseResumesAt), isNotNull(customers.canceledAt)),
      ),
    );
  const out = { cardExpiry: 0, pauseEnding: 0, winback: 0 };
  const optedOut = await optedOutEmails(workspaceId);
  for (const c of rows) {
    const due = lifecycleDue(c, { cardExpiry: lc.cardExpiry.days, pauseEnding: lc.pauseEnding.days, winback: lc.winback.days }, now, optedOut);
    if (due.card) out.cardExpiry++;
    if (due.pause) out.pauseEnding++;
    if (due.winback && !due.unsubscribed) out.winback++;
  }
  return out;
}

/** Derived per-customer tokens, so every email for the same customer carries the same working link. */
function customerToken(kind: "card" | "back", customerId: number): string {
  return createHmac("sha256", appSecret()).update(`${kind}:c:${customerId}`).digest("base64url").slice(0, 32);
}

/**
 * Card-expiry, pause-ending and win-back emails. Called by /api/cron next to runDunning. Each email is claimed with a
 * conditional update before it is sent (overlapping runs send it once) and the claim is undone when the send fails.
 * Never sends in the demo; tests inject a mailer (and get the production path otherwise).
 */
export async function runLifecycle(now = new Date(), opts: { mailer?: Mailer | null; publicUrl?: string | null } = {}): Promise<LifecycleResult> {
  const result: LifecycleResult = { sent: { cardExpiry: 0, pauseEnding: 0, winback: 0 }, skipped: [] };
  if (env.demo && !opts.mailer) return { ...result, skipped: ["demo mode"] };
  const fallback = opts.mailer === undefined ? mailerOrProblem() : { mailer: opts.mailer, problem: "no mail provider: set BREVO_API_KEY, RESEND_API_KEY or SMTP_URL, and MAIL_FROM" };
  const mailer = fallback.mailer;
  if (!mailer) return { ...result, skipped: [fallback.problem] };
  const publicUrl = opts.publicUrl === undefined ? env.publicUrl : opts.publicUrl;
  const db = await getDb();
  const all = await db.select().from(retentionSettings);
  const stripeCache = new Map<number, StripeApi | null>();
  for (const settings of all) {
    const lc = lifecycleOf(settings.lifecycle);
    if (!lc.cardExpiry.enabled && !lc.pauseEnding.enabled && !lc.winback.enabled) continue;
    const safety = await safetyFor(settings);
    if (safety.shadow || safety.off.lifecycleEmails) {
      result.skipped.push(
        `workspace ${settings.publicId}: ${safety.shadow ? "shadow mode: lifecycle emails are not sent" : safety.keyOff.includes("lifecycleEmails") ? `lifecycle emails are off: ${NO_WRITE_KEY}` : "lifecycle emails are switched off"}`,
      );
      continue;
    }
    const ws = settings.workspaceId;
    const brand = settings.brandName || "us";
    const rows = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.workspaceId, ws),
          isNotNull(customers.email),
          or(isNotNull(customers.cardExpYear), isNotNull(customers.pauseResumesAt), isNotNull(customers.canceledAt)),
        ),
      );
    const send = async (to: string, tpl: { subject: string; body: string }, vars: Record<string, string>, headers?: Record<string, string>) => {
      await mailer.send({ to, subject: fillTemplate(tpl.subject, vars), text: fillTemplate(tpl.body, vars), ...(headers ? { headers } : {}) });
      return fillTemplate(tpl.subject, vars);
    };
    const optedOut = lc.winback.enabled ? await optedOutEmails(ws) : new Set<string>();
    const days = { cardExpiry: lc.cardExpiry.days, pauseEnding: lc.pauseEnding.days, winback: lc.winback.days };
    const suppressed = await suppressedAmong(rows.map((r) => r.email));
    for (const c of rows) {
      const name = c.name || "there";
      const due = lifecycleDue(c, days, now, optedOut);
      const blocked = suppressed.get(c.email!.toLowerCase());
      if (blocked) {
        if ((lc.cardExpiry.enabled && due.card) || (lc.pauseEnding.enabled && due.pause) || (lc.winback.enabled && due.winback)) {
          result.skipped.push(`${c.stripeId}: ${blocked === "bounce" ? "the address bounced" : "the customer marked an email as spam"}, so it is suppressed`);
        }
        continue;
      }
      // Card expiry: N days before the card stops working.
      const key = lc.cardExpiry.enabled ? due.card : null;
      if (key) {
        if (!publicUrl) result.skipped.push(`${c.stripeId}: PUBLIC_URL is not set, so the update-card link cannot be built`);
        else {
          const claimed = await db
            .update(customers)
            .set({ cardNoticeFor: key, cardNoticeAt: now })
            .where(and(eq(customers.id, c.id), or(isNull(customers.cardNoticeFor), ne(customers.cardNoticeFor, key))))
            .returning({ id: customers.id });
          if (claimed.length) {
            const token = customerToken("card", c.id);
            const date = longDate(new Date(cardExpiresAt(c.cardExpMonth!, c.cardExpYear!).getTime() - DAY));
            try {
              const subject = await send(c.email!, lc.cardExpiry, { name, brand, link: `${publicUrl}/u/${token}`, date });
              await db.update(customers).set({ cardLinkHash: sha256(token) }).where(eq(customers.id, c.id));
              await addEvent(ws, c.id, "card_expiry_email", subject);
              result.sent.cardExpiry++;
            } catch (err) {
              await db.update(customers).set({ cardNoticeFor: c.cardNoticeFor, cardNoticeAt: c.cardNoticeAt }).where(eq(customers.id, c.id));
              result.skipped.push(`${c.stripeId}: ${err instanceof Error ? err.message : "send failed"}`);
            }
          }
        }
      }
      // Pause ending: N days before billing resumes.
      if (lc.pauseEnding.enabled && due.pause) {
        if (!publicUrl) result.skipped.push(`${c.stripeId}: PUBLIC_URL is not set, so the update-card link cannot be built`);
        else {
          const resumes = c.pauseResumesAt!;
          const claimed = await db
            .update(customers)
            .set({ pauseNoticeFor: resumes, cardNoticeAt: now })
            .where(and(eq(customers.id, c.id), or(isNull(customers.pauseNoticeFor), ne(customers.pauseNoticeFor, resumes))))
            .returning({ id: customers.id });
          if (claimed.length) {
            const token = customerToken("card", c.id);
            try {
              const subject = await send(c.email!, lc.pauseEnding, { name, brand, link: `${publicUrl}/u/${token}`, date: longDate(resumes) });
              await db.update(customers).set({ cardLinkHash: sha256(token) }).where(eq(customers.id, c.id));
              await addEvent(ws, c.id, "pause_reminder_email", subject);
              result.sent.pauseEnding++;
            } catch (err) {
              await db.update(customers).set({ pauseNoticeFor: c.pauseNoticeFor, cardNoticeAt: c.cardNoticeAt }).where(eq(customers.id, c.id));
              result.skipped.push(`${c.stripeId}: ${err instanceof Error ? err.message : "send failed"}`);
            }
          }
        }
      }
      // Win-back: N days after the subscription ended, only to a customer Stripe confirms has no live subscription now.
      if (lc.winback.enabled && due.winback) {
        if (due.unsubscribed) {
          result.skipped.push(`${c.stripeId}: unsubscribed from marketing emails`);
          continue;
        }
        if (!lc.winback.address?.trim()) {
          result.skipped.push(`${c.stripeId}: add your postal address to the win-back email under Emails (marketing email must carry one)`);
          continue;
        }
        if (!publicUrl) {
          result.skipped.push(`${c.stripeId}: PUBLIC_URL is not set, so the unsubscribe link of the win-back email cannot be built`);
          continue;
        }
        const stripe = stripeCache.has(ws) ? stripeCache.get(ws)! : await stripeFor(ws, "read");
        stripeCache.set(ws, stripe);
        if (!stripe) {
          result.skipped.push(`${c.stripeId}: Stripe is not connected, so the win-back cannot be checked against Stripe`);
          continue;
        }
        let info: CustomerInfo;
        try {
          info = await customerOrGone(stripe, c.stripeId);
        } catch (err) {
          result.skipped.push(`${c.stripeId}: Stripe did not answer (${err instanceof Error ? err.message : "error"}); tried again next run`);
          continue;
        }
        if (mainSubscription(info.subscriptions)) {
          await applyFreshCustomer(ws, info, new Date());
          result.skipped.push(`${c.stripeId}: has a live subscription in Stripe, no win-back`);
          continue;
        }
        const token = customerToken("back", c.id);
        const link = lc.winback.url || (publicUrl && c.priceId ? `${publicUrl}/u/back/${token}` : null);
        if (!link) {
          result.skipped.push(`${c.stripeId}: set a win-back URL, or PUBLIC_URL for the signed comeback link`);
          continue;
        }
        const claimed = await db
          .update(customers)
          .set({ winbackSentAt: now })
          .where(and(eq(customers.id, c.id), or(isNull(customers.winbackSentAt), lt(customers.winbackSentAt, c.canceledAt!))))
          .returning({ id: customers.id });
        if (!claimed.length) continue;
        try {
          // Marketing: a one-click unsubscribe link in the body and in the headers (RFC 2369 and RFC 8058).
          const unsub = `${publicUrl}/u/unsubscribe/${unsubscribeToken(c.id)}`;
          const subject = await send(
            c.email!,
            { subject: lc.winback.subject, body: winbackBody(lc.winback.body) },
            { name, brand, link, date: longDate(c.canceledAt!), unsubscribe: unsub, address: lc.winback.address!.trim() },
            { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
          );
          if (!lc.winback.url) await db.update(customers).set({ winbackLinkHash: sha256(token) }).where(eq(customers.id, c.id));
          await addEvent(ws, c.id, "winback_email", subject);
          result.sent.winback++;
        } catch (err) {
          await db.update(customers).set({ winbackSentAt: c.winbackSentAt }).where(eq(customers.id, c.id));
          result.skipped.push(`${c.stripeId}: ${err instanceof Error ? err.message : "send failed"}`);
        }
      }
    }
  }
  return result;
}

/** The signed link in a win-back email: a Stripe Checkout for the old price with the comeback coupon. Valid 30 days. */
export async function comebackUrl(token: string, returnUrl: string, cancelUrl = returnUrl): Promise<string> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw new FlowError("This link is not valid.", 404);
  const db = await getDb();
  const [c] = await db.select().from(customers).where(eq(customers.winbackLinkHash, sha256(token)));
  if (!c || !c.priceId) throw new FlowError("This link is not valid.", 404);
  if (c.status !== "canceled") throw new FlowError("You are already back. Welcome!", 410);
  if (!c.winbackSentAt || Date.now() - c.winbackSentAt.getTime() > 30 * DAY) throw new FlowError("This offer has expired.", 410);
  const settings = await getSettings(c.workspaceId);
  // Shadow mode writes nothing to Stripe: no comeback coupon or Checkout.
  if (safetyOf(settings).shadow) throw new FlowError("This offer is not available right now. Please try again later.", 503);
  const wb = lifecycleOf(settings.lifecycle).winback;
  const stripe = await stripeFor(c.workspaceId);
  if (!stripe) throw new FlowError("Payments are not connected.", 503);
  // The local status can be behind (a missed webhook): a customer who already came back must not start a second subscription.
  let info: CustomerInfo;
  try {
    info = await customerOrGone(stripe, c.stripeId);
  } catch {
    throw new FlowError("We could not reach the payment provider. Please try again in a minute.", 503);
  }
  if (mainSubscription(info.subscriptions)) {
    await applyFreshCustomer(c.workspaceId, info, new Date());
    throw new FlowError("You are already back. Welcome!", 410);
  }
  const db2 = await getDb();
  // One timeline row a day at most: mail scanners and repeated clicks open the link many times.
  const [recent] = await db2
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.customerId, c.id), eq(events.type, "winback_opened"), gte(events.at, new Date(Date.now() - DAY))))
    .limit(1);
  if (!recent) await addEvent(c.workspaceId, c.id, "winback_opened", "Opened the comeback link");
  const w = (u: string) => `${u}${u.includes("?") ? "&" : "?"}w=${encodeURIComponent(settings.publicId)}`;
  const { url, couponId } = await stripe.comebackCheckout(
    {
    customerId: c.stripeId,
    priceId: c.priceId,
    quantity: c.quantity,
    percentOff: clamp(wb.percentOff ?? 0, 0, 100),
    months: clamp(wb.durationMonths ?? 1, 1, 36),
    couponId: c.winbackCouponId,
    successUrl: w(returnUrl),
    cancelUrl: w(cancelUrl),
    },
    // One comeback coupon per win-back email, also when two opens race.
    { actionId: `wb_${c.id}_${c.winbackSentAt.getTime()}` },
  );
  if (couponId && couponId !== c.winbackCouponId) await db2.update(customers).set({ winbackCouponId: couponId }).where(eq(customers.id, c.id));
  return url;
}

export interface HoldoutSide {
  /** Holdout share set now, in percent (0: off). */
  pct: number;
  /** When the first item went into the holdout: the comparison starts there, so both groups cover the same time. */
  since: Date | null;
  lift: Lift | null;
  /** Items not counted yet (a cancel page still open, a failure younger than the recovery window). */
  pending: number;
}

/**
 * Holdout comparison per workspace (docs/experiments.md): cancel sessions shown no offer against the others ("kept":
 * the customer did not cancel in the flow), and failed payments OpenRetain left alone against the others ("recovered"),
 * from the first holdout item on. Previews and shadow-mode sessions are left out.
 */
export async function holdoutReport(workspaceId: number, now = new Date()): Promise<{ cancel: HoldoutSide; recovery: HoldoutSide }> {
  const db = await getDb();
  const settings = await getSettings(workspaceId);
  const [firstSession] = await db
    .select({ at: sql<Date | string | null>`min(${cancelSessions.startedAt})` })
    .from(cancelSessions)
    .where(and(eq(cancelSessions.workspaceId, workspaceId), eq(cancelSessions.holdout, true)));
  const [firstPayment] = await db
    .select({ at: sql<Date | string | null>`min(${failedPayments.failedAt})` })
    .from(failedPayments)
    .where(and(eq(failedPayments.workspaceId, workspaceId), eq(failedPayments.holdout, true)));
  const asDate = (x: Date | string | null | undefined) => (x ? new Date(x) : null);
  const sessionSince = asDate(firstSession?.at);
  const paymentSince = asDate(firstPayment?.at);

  const cancel: HoldoutSide = { pct: settings.safety?.holdout?.cancelPct ?? 0, since: sessionSince, lift: null, pending: 0 };
  if (sessionSince) {
    const rows = await db
      .select({ outcome: cancelSessions.outcome, startedAt: cancelSessions.startedAt, holdout: cancelSessions.holdout })
      .from(cancelSessions)
      .where(and(eq(cancelSessions.workspaceId, workspaceId), gte(cancelSessions.startedAt, sessionSince), eq(cancelSessions.shadow, false), notLike(cancelSessions.id, "pv_%")));
    const g = { treated: { n: 0, k: 0 }, holdout: { n: 0, k: 0 } };
    for (const r of rows) {
      const o = outcomeOf(r, now);
      if (o === "open") {
        cancel.pending++;
        continue;
      }
      const side = r.holdout ? g.holdout : g.treated;
      side.n++;
      if (o !== "canceled") side.k++;
    }
    cancel.lift = liftOf(g.treated, g.holdout);
  }

  const recovery: HoldoutSide = { pct: settings.safety?.holdout?.recoveryPct ?? 0, since: paymentSince, lift: null, pending: 0 };
  if (paymentSince) {
    const rows = await db
      .select({ status: failedPayments.status, failedAt: failedPayments.failedAt, holdout: failedPayments.holdout })
      .from(failedPayments)
      .where(and(eq(failedPayments.workspaceId, workspaceId), gte(failedPayments.failedAt, paymentSince)));
    const g = { treated: { n: 0, k: 0 }, holdout: { n: 0, k: 0 } };
    const cutoff = now.getTime() - RECOVERY_WINDOW_DAYS * DAY;
    for (const r of rows) {
      // Counted once settled, or once old enough that Stripe's retries are over: a young open failure is not yet lost.
      if (r.status === "open" && r.failedAt.getTime() > cutoff) {
        recovery.pending++;
        continue;
      }
      const side = r.holdout ? g.holdout : g.treated;
      side.n++;
      if (r.status === "recovered") side.k++;
    }
    recovery.lift = liftOf(g.treated, g.holdout);
  }
  return { cancel, recovery };
}
