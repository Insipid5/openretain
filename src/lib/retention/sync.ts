import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { connections, stripeSync } from "@/db/schema";
import { env } from "@/lib/env";
import { OutboundError } from "@/lib/outbound";
import { StripeError, type CustomerPage, type StripeApi } from "@/lib/stripe";
import { applyFreshCustomer, baselineLifecycle, stripeFor } from "./service";

/*
 * The Stripe customer import. Without it, OpenRetain would only know customers who opened a cancel flow or failed a
 * payment, so the at-risk list and the card-expiry and pause emails would miss everyone else. A pass pages through
 * every Stripe customer (each with its live subscriptions, default card, pause and discounts) and writes them with
 * applyFreshCustomer, the same code the webhooks use:
 * - incremental and time-boxed: the cursor (last customer id) is saved after every page, and one run stops starting
 *   pages once its time budget (RUN_BUDGET_MS) is spent, so a backfill spreads over several cron runs without ever
 *   holding the /api/cron request for long, and continues where it stopped, also after a crash;
 * - resilient: a timeout or a 5xx halves the page (100, 50, 25, 10, then without the card expansions) and tries again
 *   in the same run; a 429 waits for Retry-After; the working size is kept on the row for the next run; a cursor Stripe
 *   no longer knows (the customer was deleted between two runs) restarts the pass instead of failing every run;
 * - race-safe: a lease (claim id + expiry) lets one runner work per workspace; a page read before a newer read never
 *   overwrites it (customers.stripe_state_at);
 * - fair: the cron step shares its budget among the connected workspaces, one page each in turn, longest-waiting
 *   first, so a large import in one workspace never holds up the others (see runStripeSyncs);
 * - periodic: a new pass starts a day after the last one finished, or at once after "Sync now" on Data health;
 * - silent: it never starts a win-back (customers it finds without a live subscription keep their cancellation date),
 *   and in the first pass (before any full import) it marks the card-expiry and pause emails already due as handled,
 *   so connecting Stripe never mails the customer base about state that existed before (see baselineLifecycle).
 */

/** Page sizes, largest first: a timeout or a 5xx moves one step down. */
export const PAGE_SIZES = [100, 50, 25, 10] as const;
export const PAGE_SIZE = PAGE_SIZES[0];
/** Time one run may spend importing; the cron route shares it across workspaces. */
export const RUN_BUDGET_MS = 20_000;
/** Timeout of one page request. A page is only started when it can finish inside the budget. */
export const PAGE_TIMEOUT_MS = 10_000;
/** Longest wait for a Retry-After inside one run. */
const MAX_WAIT_MS = 10_000;
/** Failed attempts in a row before a run gives up (the next run tries again). */
const MAX_FAILURES = 6;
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

export interface SyncOptions {
  now?: Date;
  /** Upper bound on pages in this run (tests, Sync now); the time budget usually stops a run first. */
  maxPages?: number;
  budgetMs?: number;
  stripe?: StripeApi | null;
  /** Tests: a fake clock and sleep. */
  clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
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

type Row = typeof stripeSync.$inferSelect;
/** A pass is in progress, was asked for, or is due. */
function due(row: Row, now: Date) {
  const inPass = row.cursor !== null;
  const requested = Boolean(row.requestedAt && (!row.lastFullAt || row.requestedAt > row.lastFullAt));
  const stale = !row.lastFullAt || now.getTime() - row.lastFullAt.getTime() >= RESYNC_AFTER_MS;
  return inPass || requested || stale;
}

type Failure = { kind: "rate"; waitMs: number } | { kind: "shrink"; waitMs: number } | { kind: "cursor" } | { kind: "fatal" };

/** What to do about a failed page. */
function classify(err: unknown, cursor: string | null, failures: number): Failure {
  const backoff = Math.min(MAX_WAIT_MS, 1000 * 2 ** failures);
  if (err instanceof StripeError) {
    if (err.status === 429) return { kind: "rate", waitMs: err.retryAfterSec !== null ? Math.min(MAX_WAIT_MS, err.retryAfterSec * 1000) : backoff };
    if (err.status >= 500) return { kind: "shrink", waitMs: err.retryAfterSec !== null ? Math.min(MAX_WAIT_MS, err.retryAfterSec * 1000) : backoff };
    // An unknown starting_after: Stripe answers 400 (resource_missing) when the cursor's customer was deleted.
    if (cursor && (err.status === 400 || err.status === 404) && (err.code === "resource_missing" || /starting_after|no such customer/i.test(err.message))) return { kind: "cursor" };
    return { kind: "fatal" };
  }
  // No answer in time, a cut connection or a page over the 1 MB response cap: a smaller page is the cure.
  if (err instanceof OutboundError || (err instanceof Error && /timed out|socket|ECONNRESET|ETIMEDOUT|too large/i.test(err.message))) return { kind: "shrink", waitMs: 0 };
  return { kind: "fatal" };
}

/** Runs the import for one workspace, when a pass is due or in progress, until the pass ends or the time budget is spent. */
export async function syncStripeCustomers(workspaceId: number, opts: SyncOptions = {}): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const clock = opts.clock ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = clock() + (opts.budgetMs ?? RUN_BUDGET_MS);
  const maxPages = opts.maxPages ?? Number.POSITIVE_INFINITY;
  const stripe = opts.stripe !== undefined ? opts.stripe : await stripeFor(workspaceId, "read");
  if (!stripe || stripe.mode === "demo") return { status: "skipped", written: 0, pages: 0, message: "Stripe is not connected." };
  const db = await getDb();
  const row = await ensureRow(workspaceId);
  if (!due(row, now)) return { status: "idle", written: 0, pages: 0, message: "Up to date." };

  // The lease: only the runner whose claim id is on the row may move the cursor.
  const claimId = randomUUID();
  const [claimed] = await db
    .update(stripeSync)
    .set({ claimId, claimedUntil: new Date(now.getTime() + LEASE_MS) })
    .where(and(eq(stripeSync.workspaceId, workspaceId), or(isNull(stripeSync.claimedUntil), lt(stripeSync.claimedUntil, now))))
    .returning();
  if (!claimed) return { status: "busy", written: 0, pages: 0, message: "Another run is importing right now." };
  const mine = and(eq(stripeSync.workspaceId, workspaceId), eq(stripeSync.claimId, claimId));

  let written = 0;
  let pages = 0;
  try {
    // Decided on the claimed row: a run that waited on another one must not restart a pass that one just finished.
    if (!due(claimed, now)) return { status: "idle", written: 0, pages: 0, message: "Up to date." };
    let cursor = claimed.cursor;
    let synced = claimed.customersSynced;
    if (cursor === null) {
      synced = 0;
      await db.update(stripeSync).set({ startedAt: now, customersSynced: 0 }).where(mine);
    }
    // The first pass, before any full import: what it finds is the state that existed before Stripe was connected.
    const baseline = !claimed.lastFullAt;
    let size: number = PAGE_SIZES.includes(claimed.pageSize as (typeof PAGE_SIZES)[number]) ? claimed.pageSize : PAGE_SIZE;
    let lean = claimed.lean;
    let failures = 0;
    let restarted = false;
    let tried = 0;
    const products = new Map<string, string>();
    const partial = (why: string): SyncResult => ({ status: "partial", written, pages, message: `Imported ${synced} customers so far; ${why}` });
    for (; pages < maxPages; ) {
      if (tried > 0 && clock() + PAGE_TIMEOUT_MS > deadline) return partial("the next scheduled run continues.");
      tried++;
      const readAt = new Date();
      let page: CustomerPage;
      try {
        page = await stripe.listCustomers(cursor, size, products, { lean, timeoutMs: PAGE_TIMEOUT_MS });
      } catch (err) {
        const f = classify(err, cursor, failures);
        failures++;
        if (f.kind === "fatal" || failures > MAX_FAILURES) throw err;
        if (f.kind === "cursor") {
          if (restarted) throw err;
          // The saved cursor is gone from Stripe: start the pass again from the first page.
          restarted = true;
          cursor = null;
          synced = 0;
          await db.update(stripeSync).set({ cursor: null, startedAt: new Date(), customersSynced: 0 }).where(mine);
          continue;
        }
        if (f.kind === "shrink") {
          const i = PAGE_SIZES.indexOf(size as (typeof PAGE_SIZES)[number]);
          if (i >= 0 && i < PAGE_SIZES.length - 1) size = PAGE_SIZES[i + 1]!;
          else if (!lean) lean = true;
          else if (f.waitMs === 0) throw err;
          await db.update(stripeSync).set({ pageSize: size, lean }).where(mine);
        }
        if (clock() + f.waitMs + PAGE_TIMEOUT_MS > deadline) {
          const why = err instanceof Error ? err.message.slice(0, 200) : "Stripe did not answer";
          // No page at all in this run is worth a line on Data health; a slow spell after progress is not.
          await db.update(stripeSync).set({ lastError: pages === 0 ? `Stripe was slow or busy: ${why}` : null }).where(mine);
          return partial(`Stripe was slow or busy (${why}); the next scheduled run continues.`);
        }
        if (f.waitMs > 0) await sleep(f.waitMs);
        continue;
      }
      failures = 0;
      pages++;
      let n = 0;
      const live: number[] = [];
      for (const info of page.customers) {
        const r = await applyFreshCustomer(workspaceId, info, readAt);
        if (r.kind === "live" || r.kind === "ended") n++;
        if (r.kind === "live") live.push(r.id);
      }
      if (baseline && live.length) await baselineLifecycle(workspaceId, live, now);
      written += n;
      synced += n;
      const finished = !page.hasMore || !page.lastId;
      cursor = finished ? null : page.lastId;
      const [still] = await db
        .update(stripeSync)
        .set({
          cursor,
          customersSynced: synced,
          claimedUntil: new Date(Date.now() + LEASE_MS),
          lastError: null,
          // A finished pass goes back to full pages: the slow spell may be over.
          ...(finished ? { lastFullAt: new Date(), requestedAt: null, pageSize: PAGE_SIZE, lean: false } : {}),
        })
        .where(mine)
        .returning({ id: stripeSync.workspaceId });
      if (!still) return { status: "busy", written, pages, message: "Another run took over the import." };
      if (finished) return { status: "done", written, pages, message: `Import finished: ${synced} customers with a subscription.` };
    }
    return partial("the next scheduled run continues.");
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    await db.update(stripeSync).set({ lastError: message }).where(mine);
    return { status: "error", written, pages, message };
  } finally {
    await db.update(stripeSync).set({ claimId: null, claimedUntil: null, lastRunAt: new Date() }).where(mine);
  }
}

/**
 * The cron step: every workspace with a saved Stripe connection, inside one shared time budget. One workspace's long
 * import must not starve the others, so the workspaces take turns one page at a time (round robin, the one that ran
 * longest ago first, never run before all) until the budget is spent or every import is done. Pages are shared
 * equally, and time a workspace does not use (up to date, not connected, finished) goes to the ones still importing.
 * Only a page that can finish inside the budget (one page timeout) is started. A turn that fails is retried inside a
 * share of what is left, so one slow or rate-limited account cannot spend the others' time either.
 */
export async function runStripeSyncs(
  now = new Date(),
  budgetMs = RUN_BUDGET_MS,
  opts: { clock?: () => number; stripeFor?: (workspaceId: number) => Promise<StripeApi | null>; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Record<number, SyncResult>> {
  if (env.demo) return {};
  const clock = opts.clock ?? Date.now;
  const db = await getDb();
  const list = await db
    .select({ ws: connections.workspaceId })
    .from(connections)
    .leftJoin(stripeSync, eq(stripeSync.workspaceId, connections.workspaceId))
    .where(eq(connections.provider, "stripe"))
    .orderBy(sql`${stripeSync.lastRunAt} asc nulls first`, asc(connections.workspaceId));
  const out: Record<number, SyncResult> = {};
  const deadline = clock() + budgetMs;
  const stripes = new Map<number, StripeApi | null>();
  let active = list.map((r) => r.ws);
  while (active.length) {
    const next: number[] = [];
    for (const [i, ws] of active.entries()) {
      const left = deadline - clock();
      // Less than one page's timeout left: a page could overrun the budget, so the rest waits for the next run.
      if (left < PAGE_TIMEOUT_MS) {
        for (const rest of active.slice(i)) out[rest] ??= { status: "partial", written: 0, pages: 0, message: "Out of time in this run; the next scheduled run continues." };
        return out;
      }
      const share = Math.max(PAGE_TIMEOUT_MS, Math.floor(left / (active.length - i + next.length)));
      if (opts.stripeFor && !stripes.has(ws)) stripes.set(ws, await opts.stripeFor(ws));
      const r = await syncStripeCustomers(ws, {
        now,
        budgetMs: Math.min(left, share),
        maxPages: 1,
        clock,
        ...(opts.stripeFor ? { stripe: stripes.get(ws) ?? null } : {}),
        ...(opts.sleep ? { sleep: opts.sleep } : {}),
      });
      const before = out[ws];
      // A workspace that had pages earlier in this run and is up to date now: the run finished its pass.
      out[ws] = before ? { ...r, status: r.status === "idle" ? before.status : r.status, written: before.written + r.written, pages: before.pages + r.pages } : r;
      // Another turn only after a page that leaves more to import.
      if (r.status === "partial" && r.pages > 0) next.push(ws);
    }
    active = next;
  }
  return out;
}

/** What Data health shows about the import. */
export async function stripeSyncState(workspaceId: number) {
  const db = await getDb();
  const [row] = await db.select().from(stripeSync).where(eq(stripeSync.workspaceId, workspaceId));
  return row ?? null;
}
