import "server-only";
import { createHash, createHmac } from "node:crypto";
import { and, asc, eq, gte, isNotNull, isNull, like, lte, ne, or } from "drizzle-orm";
import { getDb } from "@/db";
import { cancelSessions, customers, events, failedPayments, flows, retentionSettings, workspaces, type Offer } from "@/db/schema";
import { appSecret, env } from "@/lib/env";
import { connectionSecrets } from "@/lib/connections";
import { getMailer } from "@/lib/mail";
import { safeFetch } from "@/lib/outbound";
import { DemoStripe, RestStripe, type CustomerInfo, type StripeApi, type SubscriptionInfo } from "@/lib/stripe";
import { formatMoney } from "./mrr";
import { pickFlow } from "./segment";
import { embedSecret, newPublicId, newToken, STRIPE_ID, verifyCustomer } from "./signing";
import { DEFAULT_DUNNING, dueStep, fillTemplate, localize, offerSummary, pickLocale } from "./texts";
import { tagFeedback } from "./themes";

export class FlowError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "FlowError";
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

export function secretFor(publicId: string): string {
  return embedSecret(appSecret(), publicId);
}

async function settingsByPublicId(publicId: string) {
  if (!/^ws_[A-Za-z0-9_-]{6,40}$/.test(publicId)) return null;
  const db = await getDb();
  const [row] = await db.select().from(retentionSettings).where(eq(retentionSettings.publicId, publicId));
  return row ?? null;
}

export async function stripeFor(workspaceId: number): Promise<StripeApi | null> {
  if (env.demo) return new DemoStripe();
  const s = await connectionSecrets(workspaceId, "stripe");
  return s.secretKey ? new RestStripe(s.secretKey) : null;
}

/* ----------------------------------------------------------------------------------------------- customers */

export async function upsertCustomer(workspaceId: number, c: Pick<CustomerInfo, "id" | "email" | "name" | "createdAt">, sub?: SubscriptionInfo | null, status?: string) {
  const db = await getDb();
  const data = {
    email: c.email,
    name: c.name,
    plan: sub?.plan ?? null,
    interval: sub?.interval ?? null,
    mrrCents: sub?.mrrCents ?? 0,
    currency: sub?.currency ?? "USD",
    status: status ?? sub?.status ?? "active",
    customerSince: sub?.startedAt ?? c.createdAt,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(customers)
    .values({ workspaceId, stripeId: c.id, ...data })
    .onConflictDoUpdate({ target: [customers.workspaceId, customers.stripeId], set: data })
    .returning({ id: customers.id });
  return row!.id;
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
  if (!verifyCustomer(secretFor(settings.publicId), input.customer, input.hash)) {
    throw new FlowError("The customer hash does not match. Sign the customer id with your embed secret on your server.", 401);
  }
  const ws = settings.workspaceId;
  const stripe = await stripeFor(ws);
  if (!stripe) throw new FlowError("Stripe is not connected for this workspace yet.", 503);
  const info = await stripe.customer(input.customer);
  const sub = input.subscription ? info.subscriptions.find((s) => s.id === input.subscription) : info.subscriptions.find((s) => !s.cancelAtPeriodEnd);
  if (!sub) throw new FlowError("This customer has no active subscription to cancel.", 404);
  const customerId = await upsertCustomer(ws, info, sub);
  const db = await getDb();
  const all = await db.select().from(flows).where(eq(flows.workspaceId, ws)).orderBy(asc(flows.id));
  const flow = pickFlow(all, { priceId: sub.priceId, plan: sub.plan, interval: sub.interval, mrrCents: sub.mrrCents, tenureDays: Math.floor((Date.now() - sub.startedAt.getTime()) / DAY) }, rnd);
  const id = newToken();
  const locale = flow ? pickLocale(Object.keys(flow.translations), input.locale) : "en";
  await db.insert(cancelSessions).values({
    id,
    workspaceId: ws,
    flowId: flow?.id ?? null,
    customerId,
    subscriptionId: sub.id,
    locale,
    mrrCents: sub.mrrCents,
    currency: sub.currency,
    test: stripe.mode !== "live",
  });
  await addEvent(ws, customerId, "flow_opened", flow ? `Flow "${flow.name}"` : "No active flow: plain cancel confirmation", sub.mrrCents, sub.currency);
  return id;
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
  return { session: s, flow, content, settings, expired };
}

async function openSession(sessionId: string) {
  const loaded = await loadSession(sessionId);
  if (!loaded) throw new FlowError("This cancel link is not valid.", 404);
  if ((loaded.session.outcome && loaded.session.outcome !== "abandoned") || loaded.session.completedAt) throw new FlowError("This cancel flow is already finished.", 409);
  if (loaded.expired) throw new FlowError("This cancel link has expired. Open it again from your account page.", 410);
  return loaded;
}

/** Saves the survey answer; returns the offer to show next (or null: go to the cancel confirmation). */
export async function answer(sessionId: string, reasonId: string, feedback: string): Promise<Offer | null> {
  const { session, content } = await openSession(sessionId);
  const reason = content.reasons.find((r) => r.id === reasonId);
  if (!reason) throw new FlowError("Pick one of the answers.");
  const text = feedback.trim().slice(0, 2000) || null;
  const offerId = reason.offerId === "none" ? null : (reason.offerId || (await defaultOfferId(session.flowId)));
  let offer = offerId ? content.offers.find((o) => o.id === offerId) ?? null : null;
  if (offer && !isPreview(sessionId) && (await tookOfferRecently(session.customerId, offer.kind))) offer = null;
  const db = await getDb();
  await db
    .update(cancelSessions)
    .set({ reasonId, feedback: text, themes: tagFeedback(text), offerId: offer?.id ?? null, offerKind: offer?.kind ?? null, offerShown: Boolean(offer) })
    .where(eq(cancelSessions.id, sessionId));
  if (!isPreview(sessionId)) await addEvent(session.workspaceId, session.customerId, "survey_answered", `${reason.label}${text ? `: "${text.slice(0, 140)}"` : ""}`);
  return offer;
}

/** Discounts, pauses and trial extensions: at most one of each kind per customer a year, or a customer could stay on them forever. */
export const ONCE_A_YEAR_KINDS = ["discount", "pause", "extend_trial"];
const OFFER_COOLDOWN_MS = 365 * DAY;

/** True when another session of this customer took (or is right now taking) an offer of this kind within a year. */
async function tookOfferRecently(customerId: number | null, kind: string, exceptSessionId?: string): Promise<boolean> {
  if (!customerId || !ONCE_A_YEAR_KINDS.includes(kind)) return false;
  const db = await getDb();
  const [hit] = await db
    .select({ id: cancelSessions.id })
    .from(cancelSessions)
    .where(
      and(
        eq(cancelSessions.customerId, customerId),
        eq(cancelSessions.offerKind, kind),
        gte(cancelSessions.startedAt, new Date(Date.now() - OFFER_COOLDOWN_MS)),
        // A claim still in progress counts only while it is fresh: a crash between claim and finish must not block the offer for a year.
        or(eq(cancelSessions.outcome, "saved"), and(isNull(cancelSessions.outcome), isNotNull(cancelSessions.completedAt), gte(cancelSessions.completedAt, new Date(Date.now() - 10 * 60_000)))),
        exceptSessionId ? ne(cancelSessions.id, exceptSessionId) : undefined,
      ),
    )
    .limit(1);
  return Boolean(hit);
}

async function defaultOfferId(flowId: number | null): Promise<string | null> {
  if (!flowId) return null;
  const db = await getDb();
  const [f] = await db.select({ d: flows.defaultOfferId }).from(flows).where(eq(flows.id, flowId));
  return f?.d ?? null;
}

/** The customer accepted the offer: apply it in Stripe and count the save. Returns a message for the done screen. */
export async function acceptOffer(sessionId: string): Promise<{ contactUrl?: string }> {
  const { session, content } = await openSession(sessionId);
  const offer = content.offers.find((o) => o.id === session.offerId);
  if (!offer) throw new FlowError("There is no offer to accept on this step.");
  await claim(sessionId);
  // Checked again after the claim: several cancel pages opened at once must not each grant the same offer.
  if (!isPreview(sessionId) && (await tookOfferRecently(session.customerId, offer.kind, sessionId))) {
    await unclaim(sessionId);
    throw new FlowError("This offer was already used. You can still keep your plan or cancel.", 409);
  }
  // MRR saved: what stays billed after the offer. Pauses and trials resume at full price; a "talk to us" click changes nothing in Stripe, so it adds no MRR.
  let kept = offer.kind === "contact" ? 0 : session.mrrCents;
  if (!isPreview(sessionId)) try {
    const stripe = await stripeFor(session.workspaceId);
    if (!stripe) throw new FlowError("Stripe is not connected.", 503);
    const sub = session.subscriptionId!;
    switch (offer.kind) {
      case "discount":
        await stripe.applyDiscount(sub, clamp(offer.percentOff ?? 20, 1, 100), clamp(offer.durationMonths ?? 1, 1, 36));
        kept = Math.round(session.mrrCents * (1 - clamp(offer.percentOff ?? 20, 1, 100) / 100));
        break;
      case "pause":
        await stripe.pause(sub, clamp(offer.pauseMonths ?? 1, 1, 12));
        break;
      case "switch_plan": {
        if (!offer.priceId) throw new FlowError("This offer has no plan to switch to.");
        const info = await stripe.customer((await stripeCustomerOf(session.customerId))!);
        const item = info.subscriptions.find((s) => s.id === sub)?.itemId;
        if (!item) throw new FlowError("The subscription was not found in Stripe.", 404);
        await stripe.switchPlan(sub, item, offer.priceId);
        const after = await stripe.customer((await stripeCustomerOf(session.customerId))!).catch(() => null);
        kept = after?.subscriptions.find((s) => s.id === sub)?.mrrCents ?? kept;
        break;
      }
      case "extend_trial":
        await stripe.extendTrial(sub, clamp(offer.trialDays ?? 14, 1, 90));
        break;
      case "contact":
        break;
    }
  } catch (err) {
    await unclaim(sessionId);
    throw err;
  }
  await finish(sessionId, "saved", kept);
  if (!isPreview(sessionId)) {
    await addEvent(session.workspaceId, session.customerId, "saved", `Accepted: ${offerSummary(offer)}`, kept, session.currency);
    void notify(session.workspaceId, "customer.saved", {
      text: `Saved a customer (${formatMoney(session.mrrCents, session.currency)}/mo): ${offerSummary(offer)}`,
      session: sessionId,
      offer: offer.kind,
      mrr_cents: session.mrrCents,
      currency: session.currency,
    });
  }
  return offer.kind === "contact" ? { contactUrl: offer.contactUrl } : {};
}

/** The customer confirmed the cancellation: cancel at period end in Stripe. */
export async function confirmCancel(sessionId: string): Promise<void> {
  const { session } = await openSession(sessionId);
  await claim(sessionId);
  if (!isPreview(sessionId)) try {
    const stripe = await stripeFor(session.workspaceId);
    if (!stripe) throw new FlowError("Stripe is not connected.", 503);
    await stripe.cancelAtPeriodEnd(session.subscriptionId!);
  } catch (err) {
    await unclaim(sessionId);
    throw err;
  }
  await finish(sessionId, "canceled");
  if (!isPreview(sessionId)) {
    await addEvent(session.workspaceId, session.customerId, "canceled", "Cancelled at period end", session.mrrCents, session.currency);
    void notify(session.workspaceId, "customer.canceled", {
      text: `A customer cancelled (${formatMoney(session.mrrCents, session.currency)}/mo)${session.feedback ? `: "${session.feedback.slice(0, 200)}"` : ""}`,
      session: sessionId,
      reason: session.reasonId,
      mrr_cents: session.mrrCents,
      currency: session.currency,
    });
  }
}

/**
 * Takes the session for one decision. Two requests at once (a double click, or accept in one tab and cancel in
 * another) race here: only the first gets the row, so Stripe is called once and only one outcome is recorded.
 */
async function claim(sessionId: string) {
  const db = await getDb();
  const got = await db
    .update(cancelSessions)
    .set({ completedAt: new Date() })
    .where(and(eq(cancelSessions.id, sessionId), isNull(cancelSessions.completedAt), or(isNull(cancelSessions.outcome), eq(cancelSessions.outcome, "abandoned"))))
    .returning({ id: cancelSessions.id });
  if (!got.length) throw new FlowError("This cancel flow is already finished.", 409);
}

async function unclaim(sessionId: string) {
  const db = await getDb();
  await db.update(cancelSessions).set({ completedAt: null }).where(and(eq(cancelSessions.id, sessionId), isNull(cancelSessions.outcome)));
}

async function finish(sessionId: string, outcome: "saved" | "canceled", keptMrrCents?: number) {
  const db = await getDb();
  await db.update(cancelSessions).set({ outcome, completedAt: new Date(), keptMrrCents: keptMrrCents ?? null }).where(eq(cancelSessions.id, sessionId));
}

async function stripeCustomerOf(customerId: number | null): Promise<string | null> {
  if (!customerId) return null;
  const db = await getDb();
  const [c] = await db.select({ s: customers.stripeId }).from(customers).where(eq(customers.id, customerId));
  return c?.s ?? null;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

/* ----------------------------------------------------------------------------------------------- notifications */

export function signBody(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/** Slack and webhook notifications. Never throws: a broken webhook must not break a customer's cancel flow. */
export async function notify(workspaceId: number, type: string, payload: { text: string } & Record<string, unknown>) {
  if (env.demo) return;
  try {
    const slack = await connectionSecrets(workspaceId, "slack");
    if (slack.webhookUrl) {
      await safeFetch({ allowHosts: ["hooks.slack.com"] })(slack.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: payload.text }),
      });
    }
  } catch (err) {
    console.warn(`[notify] Slack: ${err instanceof Error ? err.message : err}`);
  }
  try {
    const hook = await connectionSecrets(workspaceId, "webhook");
    if (hook.url) {
      const body = JSON.stringify({ type, created: new Date().toISOString(), data: payload });
      await safeFetch()(hook.url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-openretain-signature": signBody(hook.signingSecret ?? "", body) },
        body,
      });
    }
  } catch (err) {
    console.warn(`[notify] webhook: ${err instanceof Error ? err.message : err}`);
  }
}

/* ----------------------------------------------------------------------------------------------- Stripe webhooks */

interface StripeEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" ? v : 0);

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
      if (!str(o.subscription) && !parent?.subscription_details?.subscription) return "ignored: not a subscription invoice";
      const customerId = (await customerIdByStripe(workspaceId, customerStripe)) ?? (await upsertCustomer(workspaceId, { id: customerStripe, email: str(o.customer_email), name: str(o.customer_name), createdAt: new Date() }, null, "past_due"));
      const amount = num(o.amount_due);
      const currency = (str(o.currency) ?? "usd").toUpperCase();
      const charge = o.last_finalization_error as { message?: string } | undefined;
      const inserted = await db
        .insert(failedPayments)
        .values({ workspaceId, customerId, invoiceId: str(o.id)!, amountCents: amount, currency, failureReason: charge?.message ?? null })
        .onConflictDoNothing()
        .returning({ id: failedPayments.id });
      if (inserted.length) await addEvent(workspaceId, customerId, "payment_failed", `Invoice ${str(o.id)}`, amount, currency);
      return inserted.length ? "failed payment recorded" : "already recorded";
    }
    case "invoice.paid": {
      const invoiceId = str(o.id);
      if (!invoiceId) return "ignored";
      const [fp] = await db
        .update(failedPayments)
        .set({ status: "recovered", resolvedAt: new Date() })
        .where(and(eq(failedPayments.workspaceId, workspaceId), eq(failedPayments.invoiceId, invoiceId), eq(failedPayments.status, "open")))
        .returning();
      if (!fp) return "paid invoice (not a tracked failure)";
      await addEvent(workspaceId, fp.customerId, "payment_recovered", `Invoice ${invoiceId}`, fp.amountCents, fp.currency);
      await notify(workspaceId, "payment.recovered", { text: `Recovered a failed payment of ${formatMoney(fp.amountCents, fp.currency)}`, invoice: invoiceId, amount_cents: fp.amountCents, currency: fp.currency });
      return "recovered";
    }
    case "customer.subscription.deleted": {
      if (!customerStripe) return "ignored";
      const cid = await customerIdByStripe(workspaceId, customerStripe);
      if (!cid) return "unknown customer";
      await db.update(customers).set({ status: "canceled", updatedAt: new Date() }).where(eq(customers.id, cid));
      const lost = await db
        .update(failedPayments)
        .set({ status: "lost", resolvedAt: new Date() })
        .where(and(eq(failedPayments.customerId, cid), eq(failedPayments.status, "open")))
        .returning({ id: failedPayments.id });
      await addEvent(workspaceId, cid, "subscription_ended", lost.length ? "Ended after failed payments" : "Subscription ended");
      return "subscription ended";
    }
    case "customer.subscription.updated": {
      if (!customerStripe) return "ignored";
      const cid = await customerIdByStripe(workspaceId, customerStripe);
      if (!cid) return "unknown customer";
      await db.update(customers).set({ status: str(o.status) ?? "active", updatedAt: new Date() }).where(eq(customers.id, cid));
      return "status updated";
    }
    case "payment_method.attached": {
      // A new card: retry every open failed invoice of this customer now, instead of waiting for the next retry.
      if (!customerStripe) return "ignored";
      const cid = await customerIdByStripe(workspaceId, customerStripe);
      if (!cid) return "unknown customer";
      const open = await db.select().from(failedPayments).where(and(eq(failedPayments.customerId, cid), eq(failedPayments.status, "open")));
      if (!open.length) return "no open invoices";
      const stripe = await stripeFor(workspaceId);
      if (!stripe) return "stripe not connected";
      await addEvent(workspaceId, cid, "card_updated", "New payment method; retrying open invoices");
      let paid = 0;
      for (const fp of open) if (await stripe.payInvoice(fp.invoiceId).catch(() => false)) paid++;
      return `retried ${open.length}, paid ${paid}`;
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

/** The update-card token of a failed payment: derived, so every email for it carries the same working link. */
function cardToken(failedPaymentId: number): string {
  return createHmac("sha256", appSecret()).update(`card:${failedPaymentId}`).digest("base64url").slice(0, 32);
}

async function settleFailedPayment(workspaceId: number, invoiceId: string, status: "recovered" | "lost", at = new Date()) {
  const db = await getDb();
  const [fp] = await db
    .update(failedPayments)
    .set({ status, resolvedAt: at })
    .where(and(eq(failedPayments.workspaceId, workspaceId), eq(failedPayments.invoiceId, invoiceId), eq(failedPayments.status, "open")))
    .returning();
  if (fp) await addEvent(workspaceId, fp.customerId, status === "recovered" ? "payment_recovered" : "payment_lost", `Invoice ${invoiceId}`, fp.amountCents, fp.currency);
  return fp ?? null;
}

/** Sends the dunning emails that are due. Called by /api/cron (hourly is plenty). */
export async function runDunning(now = new Date(), publicUrl = env.publicUrl): Promise<DunningResult> {
  const result: DunningResult = { sent: 0, skipped: [] };
  if (env.demo) return { sent: 0, skipped: ["demo mode"] };
  const mailer = getMailer();
  if (!mailer) return { sent: 0, skipped: ["no mail key: set BREVO_API_KEY or RESEND_API_KEY and MAIL_FROM"] };
  if (!publicUrl) return { sent: 0, skipped: ["PUBLIC_URL is not set, so the update-card link cannot be built"] };
  const db = await getDb();
  const open = await db
    .select({ fp: failedPayments, email: customers.email, name: customers.name })
    .from(failedPayments)
    .leftJoin(customers, eq(customers.id, failedPayments.customerId))
    .where(and(eq(failedPayments.status, "open"), lte(failedPayments.failedAt, now)));
  const settingsCache = new Map<number, Awaited<ReturnType<typeof getSettings>>>();
  for (const { fp, email, name } of open) {
    const settings = settingsCache.get(fp.workspaceId) ?? (await getSettings(fp.workspaceId));
    settingsCache.set(fp.workspaceId, settings);
    if (!settings.dunningEnabled) continue;
    if (!email) {
      result.skipped.push(`${fp.invoiceId}: customer has no email`);
      continue;
    }
    const days = Math.floor((now.getTime() - fp.failedAt.getTime()) / DAY);
    const step = dueStep(settings.dunningSteps, days, fp.emailsSent);
    if (step === null) continue;
    const tpl = [...settings.dunningSteps].sort((a, b) => a.day - b.day)[step]!;
    // Stripe does not promise event order: ask for the invoice before emailing, and close rows that are settled.
    const stripe = await stripeFor(fp.workspaceId);
    const status = stripe ? await stripe.invoiceStatus(fp.invoiceId).catch(() => "open") : "open";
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

/** The update-card link from a dunning email: a fresh Stripe page for this customer, valid for 14 days. */
export async function updateCardUrl(token: string, returnUrl: string): Promise<string> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw new FlowError("This link is not valid.", 404);
  const db = await getDb();
  const [row] = await db
    .select({ fp: failedPayments, stripeId: customers.stripeId })
    .from(failedPayments)
    .innerJoin(customers, eq(customers.id, failedPayments.customerId))
    .where(eq(failedPayments.linkHash, sha256(token)));
  if (!row) throw new FlowError("This link is not valid or was replaced by a newer email.", 404);
  if (row.fp.status !== "open") throw new FlowError("This payment is already settled. Thank you!", 410);
  if (row.fp.lastEmailAt && Date.now() - row.fp.lastEmailAt.getTime() > 14 * DAY) throw new FlowError("This link has expired.", 410);
  const stripe = await stripeFor(row.fp.workspaceId);
  if (!stripe) throw new FlowError("Payments are not connected.", 503);
  await addEvent(row.fp.workspaceId, row.fp.customerId, "update_card_opened", "Opened the update-card link");
  return stripe.updateCardUrl(row.stripeId, returnUrl);
}
