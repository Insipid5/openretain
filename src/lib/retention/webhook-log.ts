import "server-only";
import { and, eq, gt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { stripeEvents, type WebhookStatus } from "@/db/schema";
import { handleStripeEvent, type StripeEvent } from "./service";

/*
 * The Stripe webhook log (Data health). Every signed event is written once per event id; Stripe's retries and replays
 * from Data health update the same row. The payload is stored only while an event has failed, so it can be replayed
 * after the cause is fixed, and is dropped once it goes through: processed events keep type, result and times only.
 */

const ERROR_MAX = 500;
const clip = (s: string) => (s.length > ERROR_MAX ? `${s.slice(0, ERROR_MAX - 1)}…` : s);
const statusOf = (result: string): WebhookStatus => (/^(ignored|duplicate)\b/.test(result) || result === "unknown customer" ? "ignored" : "processed");

/** Only the fields the handlers read: a failed event's stored payload keeps no more customer data than it needs. */
const KEEP = ["id", "object", "customer", "subscription", "parent", "amount_due", "currency", "customer_email", "customer_name", "billing_reason", "status", "ended_at", "pause_collection", "end", "payments"];
export function minimalEvent(event: StripeEvent): Record<string, unknown> {
  const raw = event.data?.object;
  // A malformed event stays malformed (a replay fails the same way until the cause is fixed).
  if (!raw || typeof raw !== "object") return { id: event.id, type: event.type, data: {} };
  const o = raw as Record<string, unknown>;
  const object: Record<string, unknown> = {};
  for (const k of KEEP) if (o[k] !== undefined) object[k] = o[k];
  // Only the failure messages of an invoice: the payment intent or error object can carry the card holder's details.
  const pi = o.payment_intent as { last_payment_error?: { message?: unknown } | null } | string | null | undefined;
  if (typeof pi === "string") object.payment_intent = pi;
  else if (pi && typeof pi === "object") object.payment_intent = { last_payment_error: { message: pi.last_payment_error?.message } };
  const fin = o.last_finalization_error as { message?: unknown } | null | undefined;
  if (fin && typeof fin === "object") object.last_finalization_error = { message: fin.message };
  const card = o.card as { exp_month?: unknown; exp_year?: unknown } | undefined;
  if (card && typeof card === "object") object.card = { exp_month: card.exp_month, exp_year: card.exp_year };
  const items = (o.items as { data?: { id?: unknown; quantity?: unknown; price?: { id?: unknown; unit_amount?: unknown; currency?: unknown; recurring?: unknown } }[] } | undefined)?.data;
  if (Array.isArray(items)) object.items = { data: items.map((i) => ({ id: i.id, quantity: i.quantity, price: { id: i.price?.id, unit_amount: i.price?.unit_amount, currency: i.price?.currency, recurring: i.price?.recurring } })) };
  return { id: event.id, type: event.type, ...(typeof event.created === "number" ? { created: event.created } : {}), data: { object } };
}

const customerOf = (event: StripeEvent) => {
  const c = (event.data?.object as Record<string, unknown> | undefined)?.customer;
  return typeof c === "string" ? c.slice(0, 120) : null;
};

/**
 * Runs one verified event and logs it. Returns the handler's result, or rethrows its error (the route answers 500 so
 * Stripe retries). A second delivery of an event that already went through is logged and not run again (no duplicate
 * timeline rows, no second invoice retry).
 */
export async function processStripeEvent(workspaceId: number, event: StripeEvent, now = new Date()): Promise<string> {
  const db = await getDb();
  const eventId = typeof event.id === "string" && event.id ? event.id.slice(0, 120) : `noid_${now.getTime()}`;
  const type = typeof event.type === "string" ? event.type.slice(0, 120) : "unknown";
  const eventCreatedAt = typeof event.created === "number" ? new Date(event.created * 1000) : null;
  const customerRef = customerOf(event);
  const [seen] = await db
    .select({ id: stripeEvents.id, status: stripeEvents.status, result: stripeEvents.result })
    .from(stripeEvents)
    .where(and(eq(stripeEvents.workspaceId, workspaceId), eq(stripeEvents.eventId, eventId)));
  if (seen && seen.status !== "failed") {
    await db.update(stripeEvents).set({ attempts: sql`${stripeEvents.attempts} + 1` }).where(eq(stripeEvents.id, seen.id));
    return `duplicate: ${seen.result ?? "already handled"}`;
  }
  const log = async (status: WebhookStatus, result: string | null, error: string | null, payload: Record<string, unknown> | null) => {
    await db
      .insert(stripeEvents)
      .values({ workspaceId, eventId, type, status, result, error, payload, receivedAt: now, eventCreatedAt, customerRef })
      .onConflictDoUpdate({
        target: [stripeEvents.workspaceId, stripeEvents.eventId],
        set: { status, result, error, payload, receivedAt: now, eventCreatedAt, customerRef, attempts: sql`${stripeEvents.attempts} + 1` },
      });
  };
  try {
    const result = await handleStripeEvent(workspaceId, event);
    await log(statusOf(result), result, null, null);
    return result;
  } catch (err) {
    await log("failed", null, clip(err instanceof Error ? err.message : String(err)), minimalEvent(event)).catch((e) => console.error("[stripe webhook] log:", e));
    throw err;
  }
}

export class ReplayError extends Error {}

/** Runs a failed event again from its stored payload (Data health › Replay). Callers check that the viewer may edit. */
export async function replayStripeEvent(workspaceId: number, logId: number, now = new Date()): Promise<{ ok: boolean; message: string }> {
  const db = await getDb();
  const [row] = await db.select().from(stripeEvents).where(and(eq(stripeEvents.id, logId), eq(stripeEvents.workspaceId, workspaceId)));
  if (!row) throw new ReplayError("That event is not in this workspace's log.");
  if (row.status !== "failed") throw new ReplayError("Only failed events can be replayed; this one went through.");
  if (!row.payload) throw new ReplayError("No payload is stored for this event. Resend it from the Stripe dashboard instead.");
  // A newer event about the same customer went through since: the handler keeps the newer state (subscription events
  // read the customer from Stripe again, others are skipped when older than the customer's row), and the admin is told.
  const [newer] =
    row.customerRef && row.eventCreatedAt
      ? await db
          .select({ id: stripeEvents.id })
          .from(stripeEvents)
          .where(and(eq(stripeEvents.workspaceId, workspaceId), eq(stripeEvents.customerRef, row.customerRef), eq(stripeEvents.status, "processed"), gt(stripeEvents.eventCreatedAt, row.eventCreatedAt)))
          .limit(1)
      : [];
  try {
    const result = await handleStripeEvent(workspaceId, row.payload as unknown as StripeEvent);
    await db
      .update(stripeEvents)
      .set({ status: statusOf(result), result, error: null, payload: null, replayedAt: now, replayStatus: "ok", attempts: sql`${stripeEvents.attempts} + 1` })
      .where(eq(stripeEvents.id, row.id));
    return { ok: true, message: `Replayed: ${result}.${newer ? " A newer event for this customer was processed since; the newer state was kept." : ""}` };
  } catch (err) {
    const error = clip(err instanceof Error ? err.message : String(err));
    await db.update(stripeEvents).set({ error, replayedAt: now, replayStatus: "failed", attempts: sql`${stripeEvents.attempts} + 1` }).where(eq(stripeEvents.id, row.id));
    return { ok: false, message: `The replay failed again: ${error}` };
  }
}
