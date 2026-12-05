import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { MAIL_WEBHOOK_PROVIDERS, parseBrevo, parseGeneric, parseResend, verifySvix, type MailEvent, type MailWebhookProvider } from "@/lib/mail-events";
import { recordMailEvents } from "@/lib/suppressions";

export const dynamic = "force-dynamic";

/**
 * Bounce and complaint reports from the mail provider (docs/email-deliverability.md). Resend: Svix signature with
 * RESEND_WEBHOOK_SECRET. Brevo and generic: Authorization: Bearer MAIL_WEBHOOK_SECRET. Off (503) without the secret.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!MAIL_WEBHOOK_PROVIDERS.includes(provider as MailWebhookProvider)) return NextResponse.json({ error: "Unknown provider" }, { status: 404 });
  const raw = await req.text();
  if (raw.length > 256_000) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  if (provider === "resend") {
    if (!env.resendWebhookSecret) return NextResponse.json({ error: "Set RESEND_WEBHOOK_SECRET to receive Resend's reports." }, { status: 503 });
    const ok = verifySvix(raw, { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") }, env.resendWebhookSecret);
    if (!ok) return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  } else {
    if (!env.mailWebhookSecret) return NextResponse.json({ error: "Set MAIL_WEBHOOK_SECRET to receive bounce reports." }, { status: 503 });
    const header = req.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token || !safeEqual(token, env.mailWebhookSecret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const list: MailEvent[] = provider === "resend" ? parseResend(payload, req.headers.get("svix-id")) : provider === "brevo" ? parseBrevo(payload) : parseGeneric(payload);
  const r = await recordMailEvents(provider, list);
  return NextResponse.json({ received: list.length, ...r });
}
