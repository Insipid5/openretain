import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { getDb } from "@/db";
import { connections, stripeSync } from "@/db/schema";
import { env } from "@/lib/env";
import type { StripeApi } from "@/lib/stripe";
import { applyFreshCustomer, stripeFor } from "./service";

/*
 * The Stripe customer import. Without it, OpenRetain would only know customers who opened a cancel flow or failed a
 * payment, so the at-risk list and the card-expiry and pause emails would miss everyone else. A pass pages through
 * every Stripe customer (100 a page, each with its live subscriptions, default card, pause and discounts) and writes
 * them with applyFreshCustomer, the same code the webhooks use:
 * - incremental: the cursor (last customer id) is saved after every page, so a pass spreads over several cron runs
 *   (PAGES_PER_RUN pages each) and continues where it stopped, also after a crash;
 * - race-safe: a lease (claim id + expiry) lets one runner work per workspace; a page read before a newer webhook
 *   never overwrites it (customers.stripe_state_at);
 * - periodic: a new pass starts a day after the last one finished, or at once after "Sync now" on Data health;
 * - it never starts a win-back: customers it finds without a live subscription keep their cancellation date.
 */

export const PAGES_PER_RUN = 10;
export const PAGE_SIZE = 100;
/** A new full pass after this long. */
export const RESYNC_AFTER_MS = 24 * 3_600_000;
const LEASE_MS = 5 * 60_000;

export type SyncStatus = "done" | "partial" | "idle" | "busy" | "skipped" | "error";

export interface SyncResult {
  status: SyncStatus;
  /** Customers written in this run. */
  written: number;
  pages: number;
  message: string;
}

async function ensureRow(workspaceId: number) {
  const db = await getDb();
  await db.insert(stripeSync).values({ workspaceId }).onConflictDoNothing();
  return (await db.select().from(stripeSync).where(eq(stripeSync.workspaceId, workspaceId)))[0]!;
}

/** Asks for a new pass on the next run (Data health > Sync now). */
export async function requestStripeSync(workspaceId: number, now = new Date()) {
  await ensureRow(workspaceId);
  const db = await getDb();
  await db.update(stripeSync).set({ requestedAt: now }).where(eq(stripeSync.workspaceId, workspaceId));
}

/** Runs up to `maxPages` pages of the import for one workspace, when a pass is due or in progress. */
export async function syncStripeCustomers(workspaceId: number, opts: { now?: Date; maxPages?: number; stripe?: StripeApi | null } = {}): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const maxPages = opts.maxPages ?? PAGES_PER_RUN;
  const stripe = opts.stripe !== undefined ? opts.stripe : await stripeFor(workspaceId);
  if (!stripe || stripe.mode === "demo") return { status: "skipped", written: 0, pages: 0, message: "Stripe is not connected." };
  const db = await getDb();
  const row = await ensureRow(workspaceId);
  const inPass = row.cursor !== null;
  const requested = Boolean(row.requestedAt && (!row.lastFullAt || row.requestedAt > row.lastFullAt));
  const stale = !row.lastFullAt || now.getTime() - row.lastFullAt.getTime() >= RESYNC_AFTER_MS;
  if (!inPass && !requested && !stale) return { status: "idle", written: 0, pages: 0, message: "Up to date." };

  // The lease: only the runner whose claim id is on the row may move the cursor.
  const claimId = randomUUID();
  const [claimed] = await db
    .update(stripeSync)
    .set({ claimId, claimedUntil: new Date(now.getTime() + LEASE_MS), ...(inPass ? {} : { startedAt: now, customersSynced: 0 }) })
    .where(and(eq(stripeSync.workspaceId, workspaceId), or(isNull(stripeSync.claimedUntil), lt(stripeSync.claimedUntil, now))))
    .returning();
  if (!claimed) return { status: "busy", written: 0, pages: 0, message: "Another run is importing right now." };

  let cursor = claimed.cursor;
  let written = 0;
  let pages = 0;
  const products = new Map<string, string>();
  try {
    for (; pages < maxPages; ) {
      const readAt = new Date();
      const page = await stripe.listCustomers(cursor, PAGE_SIZE, products);
      pages++;
      let n = 0;
      for (const info of page.customers) {
        const r = await applyFreshCustomer(workspaceId, info, readAt);
        if (r.kind === "live" || r.kind === "ended") n++;
      }
      written += n;
      const finished = !page.hasMore || !page.lastId;
      cursor = finished ? null : page.lastId;
      const [still] = await db
        .update(stripeSync)
        .set({
          cursor,
          customersSynced: claimed.customersSynced + written,
          claimedUntil: new Date(Date.now() + LEASE_MS),
          lastError: null,
          ...(finished ? { lastFullAt: new Date(), requestedAt: null } : {}),
        })
        .where(and(eq(stripeSync.workspaceId, workspaceId), eq(stripeSync.claimId, claimId)))
        .returning({ id: stripeSync.workspaceId });
      if (!still) return { status: "busy", written, pages, message: "Another run took over the import." };
      if (finished) return { status: "done", written, pages, message: `Import finished: ${claimed.customersSynced + written} customers with a subscription.` };
    }
    return { status: "partial", written, pages, message: `Imported ${claimed.customersSynced + written} customers so far; the next scheduled run continues.` };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    await db.update(stripeSync).set({ lastError: message }).where(and(eq(stripeSync.workspaceId, workspaceId), eq(stripeSync.claimId, claimId)));
    return { status: "error", written, pages, message };
  } finally {
    await db
      .update(stripeSync)
      .set({ claimId: null, claimedUntil: null, lastRunAt: new Date() })
      .where(and(eq(stripeSync.workspaceId, workspaceId), eq(stripeSync.claimId, claimId)));
  }
}

/** The cron step: every workspace with a saved Stripe connection. */
export async function runStripeSyncs(now = new Date()): Promise<Record<number, SyncResult>> {
  if (env.demo) return {};
  const db = await getDb();
  const list = await db.select({ ws: connections.workspaceId }).from(connections).where(eq(connections.provider, "stripe")).orderBy(asc(connections.workspaceId));
  const out: Record<number, SyncResult> = {};
  for (const { ws } of list) out[ws] = await syncStripeCustomers(ws, { now });
  return out;
}

/** What Data health shows about the import. */
export async function stripeSyncState(workspaceId: number) {
  const db = await getDb();
  const [row] = await db.select().from(stripeSync).where(eq(stripeSync.workspaceId, workspaceId));
  return row ?? null;
}
