import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/*
 * Scheduled jobs under a lease: two overlapping /api/cron calls run the jobs once, a crashed run's lease is taken over
 * once it expires, a failing job is recorded and the others still run, and job health turns late, failing or never.
 * Runs on PGlite, and on Postgres in CI (DATABASE_URL), where the two runs really are concurrent connections.
 */
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-jobs-"));
process.env.APP_SECRET = "jobs-test-secret-0123456789abcdef01234567";
process.env.CRON_SECRET = "cron-test-secret";
delete process.env.DEMO;
delete process.env.APP_SECRET_PREVIOUS;

type J = typeof import("@/lib/jobs");
let J: J;
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let S: typeof import("@/db/schema");
const MIN = 60_000;

beforeAll(async () => {
  J = await import("@/lib/jobs");
  db = await (await import("@/db")).getDb();
  S = await import("@/db/schema");
}, 120_000);

beforeEach(async () => {
  await db.delete(S.jobLocks);
  await db.delete(S.jobRuns);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe("scheduled jobs lease", () => {
  it("two concurrent runs: one runs every job once, the other is skipped and runs nothing", async () => {
    const calls: string[] = [];
    const gate = deferred();
    const started = deferred();
    const jobs = (who: string) => [
      {
        name: "dunning",
        run: async () => {
          calls.push(`${who}:dunning`);
          started.resolve();
          await gate.promise;
          return { sent: 1 };
        },
      },
      { name: "alerts", run: async () => void calls.push(`${who}:alerts`) },
    ];
    const first = J.runJobs(jobs("a"), { holder: "run-a" });
    await started.promise;
    const second = await J.runJobs(jobs("b"), { holder: "run-b" });
    expect(second.skipped).toBe(true);
    gate.resolve();
    const a = await first;
    expect(a.skipped).toBe(false);
    expect(calls).toEqual(["a:dunning", "a:alerts"]);
    const runs = await db.select().from(S.jobRuns);
    expect(runs.map((r) => r.job).sort()).toEqual(["alerts", "dunning"]);
    expect(runs.every((r) => r.runId === "run-a" && r.ok === true && r.finishedAt !== null)).toBe(true);
    // Released at the end: the next run goes ahead.
    expect(await J.leaseHolder("cron")).toBeNull();
    expect((await J.runJobs(jobs("c"), { holder: "run-c" })).skipped).toBe(false);
  });

  it("started at the same instant, exactly one of two runs takes the lease", async () => {
    let ran = 0;
    const slow = [{ name: "lifecycle", run: async () => void (ran++, await new Promise((r) => setTimeout(r, 50))) }];
    const out = await Promise.all([J.runJobs(slow, { holder: "x" }), J.runJobs(slow, { holder: "y" })]);
    expect(out.filter((o) => o.skipped)).toHaveLength(1);
    expect(ran).toBe(1);
  });

  it("a lease left by a crashed run is taken over once it expires, not before", async () => {
    const t0 = new Date("2026-12-01T10:00:00Z");
    expect(await J.acquireLease("cron", "crashed", 15 * MIN, t0)).toBe(true);
    expect(await J.acquireLease("cron", "next", 15 * MIN, new Date(t0.getTime() + 10 * MIN))).toBe(false);
    expect((await J.leaseHolder("cron"))!.holder).toBe("crashed");
    expect(await J.acquireLease("cron", "next", 15 * MIN, new Date(t0.getTime() + 16 * MIN))).toBe(true);
    expect((await J.leaseHolder("cron"))!.holder).toBe("next");
    // The crashed run cannot renew or release a lease it lost.
    expect(await J.renewLease("cron", "crashed")).toBe(false);
    await J.releaseLease("cron", "crashed");
    expect((await J.leaseHolder("cron"))!.holder).toBe("next");
  });

  it("a failing job is recorded with its error and the jobs after it still run", async () => {
    const out = await J.runJobs([
      { name: "stripe-sync", run: async () => ({ synced: 3 }) },
      {
        name: "dunning",
        run: async () => {
          throw new Error("mail provider down");
        },
      },
      { name: "digest", run: async () => ({ sent: 0 }) },
    ]);
    expect(out.skipped).toBe(false);
    if (out.skipped) return;
    expect(out.failed).toEqual([{ job: "dunning", error: "mail provider down" }]);
    expect(out.results["stripe-sync"]).toEqual({ synced: 3 });
    expect(out.results.digest).toEqual({ sent: 0 });
    const runs = await db.select().from(S.jobRuns);
    const byJob = Object.fromEntries(runs.map((r) => [r.job, r]));
    expect(byJob.dunning).toMatchObject({ ok: false, error: "mail provider down" });
    expect(byJob.digest).toMatchObject({ ok: true, error: null });
    expect(byJob.dunning!.durationMs).toBeGreaterThanOrEqual(0);
    const health = await J.scheduledJobs();
    expect(health.jobs.find((j) => j.job === "dunning")).toMatchObject({ state: "failing", lastError: "mail provider down", failures24h: 1 });
    expect(health.healthy).toBe(false);
  });

  it("a run that hangs past its lease stops once another run took over", async () => {
    let t = new Date("2026-12-01T10:00:00Z").getTime();
    const clock = () => new Date(t);
    const ran: string[] = [];
    const out = await J.runJobs(
      [
        {
          name: "stripe-sync",
          run: async () => {
            ran.push("stripe-sync");
            t += 20 * MIN; // hangs past the 15-minute lease...
            await J.acquireLease("cron", "other", 15 * MIN, clock()); // ...and the next tick takes it over
          },
        },
        { name: "dunning", run: async () => void ran.push("dunning") },
      ],
      { holder: "slow", clock },
    );
    expect(ran).toEqual(["stripe-sync"]);
    expect(out.skipped === false && out.failed.map((f) => f.job)).toEqual(["lease"]);
    expect((await J.leaseHolder("cron"))!.holder).toBe("other");
  });
});

describe("job health", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  const ago = (min: number) => new Date(now.getTime() - min * MIN);
  const row = (job: string, startedMinAgo: number, ok: boolean | null, finished = true) => ({
    job,
    startedAt: ago(startedMinAgo),
    finishedAt: finished ? ago(startedMinAgo - 1) : null,
    durationMs: finished ? 60_000 : null,
    ok,
    error: ok === false ? "boom" : null,
  });

  it("ok, late after JOB_STALE_HOURS, failing on an error or a run that never finished, running, never", () => {
    const h = J.jobHealth(
      [row("stripe-sync", 30, true), row("dunning", 4 * 60, true), row("lifecycle", 30, false), row("digest", 40, null, false), row("alerts", 5, null, false), row("alerts", 65, true)],
      now,
      3,
    );
    const state = Object.fromEntries(h.map((j) => [j.job, j.state]));
    expect(state).toEqual({ "stripe-sync": "ok", dunning: "late", lifecycle: "failing", digest: "failing", alerts: "running", "webhook-retries": "never", prune: "never" });
    expect(h.find((j) => j.job === "digest")!.lastError).toMatch(/never finished/);
    expect(h.find((j) => j.job === "alerts")!.runs24h).toBe(2);
  });

  it("the stale window comes from JOB_STALE_HOURS (default 3, at least 1)", () => {
    const old = process.env.JOB_STALE_HOURS;
    process.env.JOB_STALE_HOURS = "6";
    expect(J.staleHours()).toBe(6);
    expect(J.jobHealth([row("dunning", 4 * 60, true)], now, J.staleHours(), ["dunning"])[0]!.state).toBe("ok");
    process.env.JOB_STALE_HOURS = "0";
    expect(J.staleHours()).toBe(3);
    delete process.env.JOB_STALE_HOURS;
    expect(J.staleHours()).toBe(3);
    if (old !== undefined) process.env.JOB_STALE_HOURS = old;
  });
});

describe("Data health check", () => {
  const now = new Date();
  const h = (state: "ok" | "late" | "failing" | "never", job = "dunning") => ({ job, label: job, state, lastStartedAt: state === "never" ? null : now, lastFinishedAt: null, lastDurationMs: 10, lastError: null, runs24h: 1, failures24h: 0 });

  it("bad without CRON_SECRET or when a job failed, warns when one is late, ok when all ran", async () => {
    const { jobsCheck } = await import("@/lib/data");
    expect(jobsCheck(false, [h("ok")], 3).status).toBe("bad");
    expect(jobsCheck(true, [h("ok"), h("failing", "digest")], 3)).toMatchObject({ status: "bad", detail: expect.stringContaining("digest failed") });
    expect(jobsCheck(true, [h("ok"), h("late", "digest")], 3).status).toBe("warn");
    expect(jobsCheck(true, [h("never"), h("never", "digest")], 3).detail).toMatch(/No run recorded yet/);
    expect(jobsCheck(true, [h("late"), h("late", "digest")], 3).detail).toMatch(/more than 3 hours/);
    expect(jobsCheck(true, [h("ok"), h("ok", "digest")], 3)).toMatchObject({ status: "ok", fix: undefined });
  });
});

describe("/api/cron and /api/health/jobs", () => {
  const cron = (auth = "Bearer cron-test-secret") => new NextRequest("http://localhost:3000/api/cron", { method: "POST", headers: { authorization: auth } });

  it("a call while another run holds the lease is skipped; then a run records every job and health turns green", async () => {
    const { POST } = await import("@/app/api/cron/route");
    const health = (await import("@/app/api/health/jobs/route")).GET;
    expect((await health()).status).toBe(503); // never ran

    await J.acquireLease("cron", "someone-else");
    const skipped = await POST(cron());
    expect(skipped.status).toBe(200);
    expect(await skipped.json()).toMatchObject({ ok: true, skipped: true });
    expect(await db.select().from(S.jobRuns)).toHaveLength(0);
    await J.releaseLease("cron", "someone-else");

    const res = await POST(cron());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.ran).toEqual(["stripe-sync", "dunning", "lifecycle", "digest", "alerts", "webhook-retries"]);
    const jobs = (await db.select().from(S.jobRuns)).map((r) => r.job);
    expect(jobs).toEqual([...J.CRON_JOBS]);

    const h = await health();
    expect(h.status).toBe(200);
    const hb = await h.json();
    expect(hb.ok).toBe(true);
    expect(hb.jobs.map((j: { state: string }) => j.state)).toEqual(J.CRON_JOBS.map(() => "ok"));
    // Times and states only: no error text.
    expect(JSON.stringify(hb)).not.toMatch(/error/i);
  });

  it("still refuses a wrong token before touching the lease", async () => {
    const { POST } = await import("@/app/api/cron/route");
    expect((await POST(cron("Bearer wrong"))).status).toBe(401);
    expect(await J.leaseHolder("cron")).toBeNull();
  });
});
