import "server-only";
import { createHmac } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { webhookDeliveries } from "@/db/schema";
import { connectionSecrets } from "@/lib/connections";
import { safeFetch, type FetchLike } from "@/lib/outbound";

/*
 * Outgoing webhooks (Connections › Webhook) with retries. Every message is stored first, then sent at once; a try that
 * gets no answer or a non-2xx answer is retried by /api/cron with exponential backoff (1 minute, then 4, 16, 64 minutes,
 * about 4 hours, then every 12 hours) until it is delivered or MAX_ATTEMPTS tries have failed. A lease (claimedUntil)
 * makes overlapping runs send a message once. The body is the same on every try (same `created`), re-signed with the
 * current secret, with X-OpenRetain-Delivery (the message id) so the receiver can drop duplicates. Data health shows
 * the log. A broken endpoint never blocks a customer's cancel flow: the first try has a short timeout and never throws.
 */

export const MAX_ATTEMPTS = 8;
const MINUTE = 60_000;
const LEASE_MS = 5 * MINUTE;
const FIRST_TRY_TIMEOUT_MS = 5_000;
const RETRY_TIMEOUT_MS = 15_000;

/** Wait before try number `attempt + 1`, after `attempt` failed tries: 1, 4, 16, 64, 256 minutes, then 12 hours. */
export function backoffMs(attempt: number): number {
  return Math.min(MINUTE * 4 ** Math.max(0, attempt - 1), 12 * 60 * MINUTE);
}

export function signBody(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export interface DeliveryDeps {
  fetch?: FetchLike;
  now?: Date;
}

type Row = typeof webhookDeliveries.$inferSelect;

/** Stores a webhook message for the workspace's endpoint and makes the first try. Returns the row id, or null without an endpoint. */
export async function enqueueWebhook(workspaceId: number, type: string, data: Record<string, unknown>, deps: DeliveryDeps = {}): Promise<number | null> {
  const hook = await connectionSecrets(workspaceId, "webhook");
  if (!hook.url) return null;
  const now = deps.now ?? new Date();
  const body = JSON.stringify({ type, created: now.toISOString(), data });
  const db = await getDb();
  const [row] = await db.insert(webhookDeliveries).values({ workspaceId, type, body, nextAttemptAt: now, createdAt: now }).returning();
  await attempt(row!, { ...deps, now }, FIRST_TRY_TIMEOUT_MS);
  return row!.id;
}

/** One try of one message, under a lease. Records the result and the next try (or gives up). Never throws. */
async function attempt(row: Row, deps: DeliveryDeps, timeoutMs: number): Promise<"delivered" | "retry" | "failed" | "busy"> {
  const db = await getDb();
  const now = deps.now ?? new Date();
  const [claimed] = await db
    .update(webhookDeliveries)
    .set({ claimedUntil: new Date(now.getTime() + LEASE_MS) })
    .where(and(eq(webhookDeliveries.id, row.id), eq(webhookDeliveries.status, "pending"), or(isNull(webhookDeliveries.claimedUntil), lt(webhookDeliveries.claimedUntil, now))))
    .returning();
  if (!claimed) return "busy";
  const tries = claimed.attempts + 1;
  let status: number | null = null;
  let error: string | null = null;
  try {
    const hook = await connectionSecrets(row.workspaceId, "webhook");
    if (!hook.url) throw new Error("No webhook endpoint is set any more (Connections › Webhook).");
    const res = await (deps.fetch ?? safeFetch({}, timeoutMs))(hook.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-openretain-signature": signBody(hook.signingSecret ?? "", claimed.body),
        "x-openretain-delivery": String(claimed.id),
        "x-openretain-attempt": String(tries),
      },
      body: claimed.body,
    });
    status = res.status;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (err) {
    error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  }
  const done = error === null;
  const giveUp = !done && tries >= MAX_ATTEMPTS;
  await db
    .update(webhookDeliveries)
    .set({
      attempts: tries,
      lastStatus: status,
      lastError: error,
      status: done ? "delivered" : giveUp ? "failed" : "pending",
      deliveredAt: done ? now : null,
      nextAttemptAt: done || giveUp ? null : new Date(now.getTime() + backoffMs(tries)),
      claimedUntil: null,
    })
    .where(eq(webhookDeliveries.id, claimed.id));
  return done ? "delivered" : giveUp ? "failed" : "retry";
}

export interface RetryResult {
  delivered: number;
  retrying: number;
  failed: number;
}

/** Retries the messages that are due, oldest first (called by /api/cron). */
export async function runWebhookRetries(deps: DeliveryDeps = {}, limit = 200): Promise<RetryResult> {
  const now = deps.now ?? new Date();
  const db = await getDb();
  const due = await db
    .select()
    .from(webhookDeliveries)
    .where(and(eq(webhookDeliveries.status, "pending"), lte(webhookDeliveries.nextAttemptAt, now), or(isNull(webhookDeliveries.claimedUntil), lt(webhookDeliveries.claimedUntil, now))))
    .orderBy(asc(webhookDeliveries.nextAttemptAt))
    .limit(limit);
  const out: RetryResult = { delivered: 0, retrying: 0, failed: 0 };
  for (const row of due) {
    const r = await attempt(row, { ...deps, now }, RETRY_TIMEOUT_MS);
    if (r === "delivered") out.delivered++;
    else if (r === "retry") out.retrying++;
    else if (r === "failed") out.failed++;
  }
  return out;
}

/** Data health: "Retry now" on a failed or waiting message puts it back in the queue for an immediate try. */
export async function retryDeliveryNow(workspaceId: number, id: number, deps: DeliveryDeps = {}) {
  const db = await getDb();
  const now = deps.now ?? new Date();
  const [row] = await db
    .update(webhookDeliveries)
    .set({ status: "pending", nextAttemptAt: now, attempts: sql`least(${webhookDeliveries.attempts}, ${MAX_ATTEMPTS - 1})` })
    .where(and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.workspaceId, workspaceId), inArray(webhookDeliveries.status, ["pending", "failed"])))
    .returning();
  if (!row) return null;
  return attempt(row, { ...deps, now }, RETRY_TIMEOUT_MS);
}

/** The delivery log of a workspace, newest first. */
export async function deliveryLog(workspaceId: number, limit = 50) {
  const db = await getDb();
  return db
    .select({
      id: webhookDeliveries.id,
      type: webhookDeliveries.type,
      status: webhookDeliveries.status,
      attempts: webhookDeliveries.attempts,
      lastStatus: webhookDeliveries.lastStatus,
      lastError: webhookDeliveries.lastError,
      nextAttemptAt: webhookDeliveries.nextAttemptAt,
      createdAt: webhookDeliveries.createdAt,
      deliveredAt: webhookDeliveries.deliveredAt,
    })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.workspaceId, workspaceId))
    .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
    .limit(limit);
}

/** Delivered and given-up messages go after 30 days. */
export async function pruneDeliveries(now = new Date()) {
  const db = await getDb();
  await db.delete(webhookDeliveries).where(and(inArray(webhookDeliveries.status, ["delivered", "failed"]), lt(webhookDeliveries.createdAt, new Date(now.getTime() - 30 * 24 * 60 * MINUTE))));
}
