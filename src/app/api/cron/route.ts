import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runDunning, runLifecycle } from "@/lib/retention/service";

export const dynamic = "force-dynamic";

/** Scheduled job endpoint: sends due recovery emails, then card-expiry, pause-ending and win-back emails. Off (503) without CRON_SECRET; 401 without the right bearer token. */
async function handle(req: NextRequest) {
  if (!env.cronSecret) return NextResponse.json({ error: "Set CRON_SECRET to enable scheduled jobs." }, { status: 503 });
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !safeEqual(token, env.cronSecret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const dunning = await runDunning();
  const lifecycle = await runLifecycle();
  return NextResponse.json({ ok: true, ran: ["dunning", "lifecycle"], dunning, lifecycle });
}

export const GET = handle;
export const POST = handle;
