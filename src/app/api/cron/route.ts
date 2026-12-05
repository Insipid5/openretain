import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { pruneLogs, runAlerts, runDigests } from "@/lib/notify/send";
import { runDunning, runLifecycle } from "@/lib/retention/service";

export const dynamic = "force-dynamic";

/** Scheduled job endpoint: sends due recovery emails, card-expiry, pause-ending and win-back emails, the weekly digest and alerts. Off (503) without CRON_SECRET; 401 without the right bearer token. */
async function handle(req: NextRequest) {
  if (!env.cronSecret) return NextResponse.json({ error: "Set CRON_SECRET to enable scheduled jobs." }, { status: 503 });
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !safeEqual(token, env.cronSecret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const dunning = await runDunning();
  const lifecycle = await runLifecycle();
  const digest = await runDigests();
  const alerts = await runAlerts();
  await pruneLogs();
  return NextResponse.json({ ok: true, ran: ["dunning", "lifecycle", "digest", "alerts"], dunning, lifecycle, digest, alerts });
}

export const GET = handle;
export const POST = handle;
