import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { pruneLogs, runAlerts, runDigests } from "@/lib/notify/send";
import { runDunning, runLifecycle } from "@/lib/retention/service";
import { pruneDeliveries, runWebhookRetries } from "@/lib/notify/webhooks";
import { runStripeSyncs } from "@/lib/retention/sync";
import { reencryptSecrets } from "@/lib/connections";
import { pruneMailEvents } from "@/lib/suppressions";

export const dynamic = "force-dynamic";

/** Scheduled job endpoint: imports Stripe customers (a batch per run), sends due recovery emails, card-expiry, pause-ending and win-back emails, the weekly digest and alerts, and retries outgoing webhooks. Off (503) without CRON_SECRET; 401 without the right bearer token. */
async function handle(req: NextRequest) {
  if (!env.cronSecret) return NextResponse.json({ error: "Set CRON_SECRET to enable scheduled jobs." }, { status: 503 });
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !safeEqual(token, env.cronSecret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // The import first, so the lifecycle emails and the alerts see every Stripe customer.
  const sync = await runStripeSyncs();
  const dunning = await runDunning();
  const lifecycle = await runLifecycle();
  const digest = await runDigests();
  const alerts = await runAlerts();
  const webhooks = await runWebhookRetries();
  // During an APP_SECRET rotation: move stored secrets to the new one (nothing to do otherwise).
  const secrets = process.env.APP_SECRET_PREVIOUS ? await reencryptSecrets() : undefined;
  await pruneLogs();
  await pruneDeliveries();
  await pruneMailEvents();
  return NextResponse.json({ ok: true, ran: ["stripe-sync", "dunning", "lifecycle", "digest", "alerts", "webhook-retries"], sync, dunning, lifecycle, digest, alerts, webhooks, ...(secrets ? { secrets } : {}) });
}

export const GET = handle;
export const POST = handle;
