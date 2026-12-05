import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { jobLocks, jobRuns } from "@/db/schema";

/*
 * Scheduled jobs (/api/cron) under a lease: two overlapping calls (a slow run and the next tick, or two schedulers
 * pointed at the same install) never run the jobs twice. Each job is timed and recorded in job_runs; a job that throws
 * is recorded and the others still run. Data health and /api/health/jobs read the records (docs/operations.md).
 */

/** The jobs every /api/cron call runs, in order. The secret re-encryption runs only during an APP_SECRET rotation. */
export const CRON_JOBS = ["stripe-sync", "dunning", "lifecycle", "digest", "alerts", "webhook-retries", "prune"] as const;
export const JOB_LABELS: Record<string, string> = {
  "stripe-sync": "Stripe customer import",
  dunning: "Recovery emails",
  lifecycle: "Lifecycle emails",
  digest: "Weekly digest",
  alerts: "Alerts",
  "webhook-retries": "Outgoing webhook retries",
  secrets: "Secret re-encryption",
  prune: "Log pruning",
};

/** How long a run holds the lease: renewed after every job, so only a run that hangs or crashes lets it lapse. */
export const LEASE_MS = 15 * 60_000;
const LOCK = "cron";
const KEEP_DAYS = 30;

/** Hours without a finished run after which a job is late (JOB_STALE_HOURS, default 3: the job is meant to run hourly). */
export function staleHours(): number {
  const n = Number(process.env.JOB_STALE_HOURS);
  return Number.isFinite(n) && n >= 1 ? n : 3;
}

/** Takes the lease `name` for `holder` when it is free or has expired. True when this holder now has it. */
export async function acquireLease(name: string, holder: string, ttlMs = LEASE_MS, now = new Date()): Promise<boolean> {
  const db = await getDb();
  const expiresAt = new Date(now.getTime() + ttlMs);
  const rows = await db
    .insert(jobLocks)
    .values({ name, holder, acquiredAt: now, expiresAt })
    .onConflictDoUpdate({ target: jobLocks.name, set: { holder, acquiredAt: now, expiresAt }, setWhere: lt(jobLocks.expiresAt, now) })
    .returning({ holder: jobLocks.holder });
  return rows[0]?.holder === holder;
}

/** Extends a lease this holder still has. False when it was lost (expired and taken by another run). */
export async function renewLease(name: string, holder: string, ttlMs = LEASE_MS, now = new Date()): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(jobLocks)
    .set({ expiresAt: new Date(now.getTime() + ttlMs) })
    .where(and(eq(jobLocks.name, name), eq(jobLocks.holder, holder)))
    .returning({ name: jobLocks.name });
  return rows.length > 0;
}

export async function releaseLease(name: string, holder: string): Promise<void> {
  const db = await getDb();
  await db.delete(jobLocks).where(and(eq(jobLocks.name, name), eq(jobLocks.holder, holder)));
}

export async function leaseHolder(name: string) {
  const db = await getDb();
  const [row] = await db.select().from(jobLocks).where(eq(jobLocks.name, name));
  return row ?? null;
}

export interface Job {
  name: string;
  run: () => Promise<unknown>;
}

export type CronOutcome =
  | { skipped: true; reason: string; heldUntil: Date | null }
  | { skipped: false; runId: string; results: Record<string, unknown>; failed: { job: string; error: string }[] };

/**
 * Runs `jobs` in order under the cron lease. Another run in progress: nothing runs (skipped). Every job gets a
 * job_runs row with its duration and error; a failing job does not stop the ones after it.
 */
export async function runJobs(jobs: Job[], opts: { holder?: string; ttlMs?: number; clock?: () => Date } = {}): Promise<CronOutcome> {
  const clock = opts.clock ?? (() => new Date());
  const holder = opts.holder ?? randomUUID();
  const ttl = opts.ttlMs ?? LEASE_MS;
  if (!(await acquireLease(LOCK, holder, ttl, clock()))) {
    const held = await leaseHolder(LOCK);
    return { skipped: true, reason: "Another run of the scheduled jobs is in progress.", heldUntil: held?.expiresAt ?? null };
  }
  const db = await getDb();
  const results: Record<string, unknown> = {};
  const failed: { job: string; error: string }[] = [];
  try {
    for (const job of jobs) {
      const startedAt = clock();
      const [row] = await db.insert(jobRuns).values({ job: job.name, runId: holder, startedAt }).returning({ id: jobRuns.id });
      let error: string | null = null;
      try {
        results[job.name] = await job.run();
      } catch (err) {
        error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
        failed.push({ job: job.name, error });
        console.error(`[cron] ${job.name} failed:`, err);
      }
      const finishedAt = clock();
      await db
        .update(jobRuns)
        .set({ finishedAt, durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()), ok: error === null, error })
        .where(eq(jobRuns.id, row!.id));
      // Lost the lease (this run hung past it and another took over): leave the remaining jobs to that run.
      if (!(await renewLease(LOCK, holder, ttl, finishedAt))) {
        failed.push({ job: "lease", error: "The lease expired during the run; the remaining jobs were left to the next run." });
        break;
      }
    }
    await db.delete(jobRuns).where(lt(jobRuns.startedAt, new Date(clock().getTime() - KEEP_DAYS * 86_400_000)));
  } finally {
    await releaseLease(LOCK, holder);
  }
  return { skipped: false, runId: holder, results, failed };
}

export interface JobRunRow {
  job: string;
  startedAt: Date;
  finishedAt: Date | null;
  durationMs: number | null;
  ok: boolean | null;
  error: string | null;
}

export type JobState = "ok" | "late" | "failing" | "running" | "never";
export interface JobHealth {
  job: string;
  label: string;
  state: JobState;
  lastStartedAt: Date | null;
  lastFinishedAt: Date | null;
  lastDurationMs: number | null;
  lastError: string | null;
  /** Runs and failures in the last 24 hours. */
  runs24h: number;
  failures24h: number;
}

/**
 * The state of each scheduled job from its recent runs (newest first or in any order):
 * never (no run recorded), failing (its last run threw, or never finished), late (no run started for `stale` hours),
 * running (started within the lease time and not finished yet), else ok.
 */
export function jobHealth(rows: JobRunRow[], now = new Date(), stale = staleHours(), jobs: readonly string[] = CRON_JOBS): JobHealth[] {
  const dayAgo = now.getTime() - 86_400_000;
  return jobs.map((job) => {
    const mine = rows.filter((r) => r.job === job).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    const last = mine[0];
    const recent = mine.filter((r) => r.startedAt.getTime() >= dayAgo);
    const base = {
      job,
      label: JOB_LABELS[job] ?? job,
      lastStartedAt: last?.startedAt ?? null,
      lastFinishedAt: last?.finishedAt ?? null,
      lastDurationMs: last?.durationMs ?? null,
      lastError: last?.error ?? null,
      runs24h: recent.length,
      failures24h: recent.filter((r) => r.ok === false || (!r.finishedAt && now.getTime() - r.startedAt.getTime() > LEASE_MS)).length,
    };
    if (!last) return { ...base, state: "never" as const };
    const age = now.getTime() - last.startedAt.getTime();
    if (!last.finishedAt) {
      if (age <= LEASE_MS) return { ...base, state: "running" as const };
      return { ...base, state: "failing" as const, lastError: "Started and never finished (the process stopped or timed out)." };
    }
    if (last.ok === false) return { ...base, state: "failing" as const };
    if (age > stale * 3_600_000) return { ...base, state: "late" as const };
    return { ...base, state: "ok" as const };
  });
}

/** The scheduled jobs' health from the last 7 days of job_runs. Install-wide. */
export async function scheduledJobs(now = new Date()) {
  const db = await getDb();
  const rows = await db
    .select({ job: jobRuns.job, startedAt: jobRuns.startedAt, finishedAt: jobRuns.finishedAt, durationMs: jobRuns.durationMs, ok: jobRuns.ok, error: jobRuns.error })
    .from(jobRuns)
    .where(gte(jobRuns.startedAt, new Date(now.getTime() - 7 * 86_400_000)))
    .orderBy(desc(jobRuns.startedAt))
    .limit(2000);
  const stale = staleHours();
  const jobs = jobHealth(rows, now, stale);
  return { jobs, staleHours: stale, healthy: jobs.every((j) => j.state === "ok" || j.state === "running") };
}
