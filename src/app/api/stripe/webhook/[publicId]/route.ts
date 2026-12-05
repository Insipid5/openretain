import { NextResponse, type NextRequest } from "next/server";
import { workspaceForWebhook } from "@/lib/retention/service";
import { processStripeEvent } from "@/lib/retention/webhook-log";
import { verifyStripeSignature } from "@/lib/stripe";

export const dynamic = "force-dynamic";

/**
 * Stripe webhook endpoint, one per workspace. Signature-checked over the raw body; 400 on a bad signature so Stripe shows it.
 * Every signed event lands in the webhook log (Data health), with its payload kept while it has failed so it can be replayed.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params;
  const ws = await workspaceForWebhook(publicId);
  if (!ws) return NextResponse.json({ error: "Unknown workspace" }, { status: 404 });
  if (!ws.webhookSecret) return NextResponse.json({ error: "Paste the webhook signing secret in Connections first." }, { status: 400 });
  const raw = await req.text();
  if (raw.length > 512_000) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  if (!verifyStripeSignature(raw, req.headers.get("stripe-signature"), ws.webhookSecret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const result = await processStripeEvent(ws.workspaceId, event);
    return NextResponse.json({ received: true, result });
  } catch (err) {
    console.error(`[stripe webhook] ${event?.type}: ${err instanceof Error ? err.message : err}`);
    // 500 makes Stripe retry later.
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
