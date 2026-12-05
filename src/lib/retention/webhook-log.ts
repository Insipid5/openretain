import "server-only";
import { and, eq, sql } from "drizzle-orm";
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
const statusOf = (result: string): WebhookStatus => (/^ignored\b/.test(result) || result === "unknown customer" ? "ignored" : "processed");

/** Runs one verified event and logs it. Returns the handler's result, or rethrows its error (the route answers 500 so Stripe retries). */
export async function processStripeEvent(workspaceId: number, event: StripeEvent, now = new Date()): Promise<string> {
  const db = await getDb();
  const eventId = typeof event.id === "string" && event.id ? event.id.slice(0, 120) : `noid_${now.getTime()}`;
  const type = typeof event.type === "string" ? event.type.slice(0, 120) : "unknown";
  const log = async (status: WebhookStatus, result: string | null, error: string | null, payload: Record<string, unknown> | null) => {
    await db
      .insert(stripeEvents)
      .values({ workspaceId, eventId, type, status, result, error, payload, receivedAt: now })
      .onConflictDoUpdate({
        target: [stripeEvents.workspaceId, stripeEvents.eventId],
        set: { status, result, error, payload, receivedAt: now, attempts: sql`${stripeEvents.attempts} + 1` },
      });
  };
  try {
    const result = await handleStripeEvent(workspaceId, event);
    await log(statusOf(result), result, null, null);
    return result;
  } catch (err) {
    await log("failed", null, clip(err instanceof Error ? err.message : String(err)), event as unknown as Record<string, unknown>).catch((e) => console.error("[stripe webhook] log:", e));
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
  try {
    const result = await handleStripeEvent(workspaceId, row.payload as unknown as StripeEvent);
    await db
      .update(stripeEvents)
      .set({ status: statusOf(result), result, error: null, payload: null, replayedAt: now, replayStatus: "ok", attempts: sql`${stripeEvents.attempts} + 1` })
      .where(eq(stripeEvents.id, row.id));
    return { ok: true, message: `Replayed: ${result}.` };
  } catch (err) {
    const error = clip(err instanceof Error ? err.message : String(err));
    await db.update(stripeEvents).set({ error, replayedAt: now, replayStatus: "failed", attempts: sql`${stripeEvents.attempts} + 1` }).where(eq(stripeEvents.id, row.id));
    return { ok: false, message: `The replay failed again: ${error}` };
  }
}
