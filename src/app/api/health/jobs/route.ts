import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { scheduledJobs } from "@/lib/jobs";

export const dynamic = "force-dynamic";

/**
 * Scheduled-job health for uptime monitors: 200 while every job ran within JOB_STALE_HOURS (default 3) and its last run
 * succeeded, 503 when one is late, failing or never ran, or CRON_SECRET is not set. Job names, states and times only:
 * no error text, no customer data. Point a monitor at it to be alerted when the scheduler stops (docs/operations.md).
 */
export async function GET() {
  try {
    const { jobs, staleHours, healthy } = await scheduledJobs();
    const ok = Boolean(env.cronSecret) && healthy;
    return NextResponse.json(
      {
        ok,
        ...(env.cronSecret ? {} : { reason: "CRON_SECRET is not set: scheduled jobs are off." }),
        staleHours,
        jobs: jobs.map((j) => ({ job: j.job, state: j.state, lastStartedAt: j.lastStartedAt?.toISOString() ?? null, lastDurationMs: j.lastDurationMs, failures24h: j.failures24h })),
      },
      { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
