import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runJobs, type Job } from "@/lib/jobs";
import { pruneLogs, runAlerts, runDigests } from "@/lib/notify/send";
import { runDunning, runLifecycle } from "@/lib/retention/service";
import { pruneDeliveries, runWebhookRetries } from "@/lib/notify/webhooks";
import { runStripeSyncs } from "@/lib/retention/sync";
import { reencryptSecrets } from "@/lib/connections";
import { pruneMailEvents } from "@/lib/suppressions";

export const dynamic = "force-dynamic";

/** The jobs of one run, in order. */
function cronJobs(): Job[] {
  return [
    // The import first, so the lifecycle emails and the alerts see every Stripe customer.
    { name: "stripe-sync", run: () => runStripeSyncs() },
    { name: "dunning", run: () => runDunning() },
    { name: "lifecycle", run: () => runLifecycle() },
    { name: "digest", run: () => runDigests() },
    { name: "alerts", run: () => runAlerts() },
    { name: "webhook-retries", run: () => runWebhookRetries() },
    // During an APP_SECRET rotation: move stored secrets to the new one (nothing to do otherwise).
    ...(process.env.APP_SECRET_PREVIOUS ? [{ name: "secrets", run: () => reencryptSecrets() }] : []),
    {
      name: "prune",
      run: async () => {
        await pruneLogs();
        await pruneDeliveries();
        await pruneMailEvents();
      },
    },
  ];
}

/**
 * Scheduled job endpoint: imports Stripe customers (a batch per run), sends due recovery emails, card-expiry,
 * pause-ending and win-back emails, the weekly digest and alerts, and retries outgoing webhooks. Off (503) without
 * CRON_SECRET; 401 without the right bearer token. One run at a time (a lease in the database): a call while another
 * runs answers 200 with skipped: true. A job that fails is recorded (Data health, Scheduled jobs), the jobs after it
 * still run, and the call answers 500 so the scheduler shows the failure.
 */
async function handle(req: NextRequest) {
  if (!env.cronSecret) return NextResponse.json({ error: "Set CRON_SECRET to enable scheduled jobs." }, { status: 503 });
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !safeEqual(token, env.cronSecret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const out = await runJobs(cronJobs());
  if (out.skipped) return NextResponse.json({ ok: true, skipped: true, reason: out.reason, heldUntil: out.heldUntil?.toISOString() ?? null });
  const r = out.results;
  const body = {
    ok: out.failed.length === 0,
    ran: ["stripe-sync", "dunning", "lifecycle", "digest", "alerts", "webhook-retries"],
    ...(out.failed.length ? { failed: out.failed } : {}),
    sync: r["stripe-sync"],
    dunning: r.dunning,
    lifecycle: r.lifecycle,
    digest: r.digest,
    alerts: r.alerts,
    webhooks: r["webhook-retries"],
    ...(r.secrets ? { secrets: r.secrets } : {}),
  };
  return NextResponse.json(body, { status: out.failed.length ? 500 : 200 });
}

export const GET = handle;
export const POST = handle;
