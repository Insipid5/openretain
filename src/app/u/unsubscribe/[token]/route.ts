import type { NextRequest } from "next/server";
import { clientKey } from "@/lib/login-throttle";
import { seeOther } from "@/lib/public-url";
import { RateLimiter } from "@/lib/rate-limit";
import { FlowError, isUnsubscribeToken, unsubscribe } from "@/lib/retention/service";

export const dynamic = "force-dynamic";

const limiter = new RateLimiter(20);

/**
 * The unsubscribe link of marketing (win-back) emails. GET only asks (mail scanners open every link, and must not
 * unsubscribe anyone); POST unsubscribes: from the confirmation page, or straight from the mail app's own
 * "Unsubscribe" button (List-Unsubscribe-Post: List-Unsubscribe=One-Click, RFC 8058), which expects a plain 200.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return seeOther(`/u/done?state=unsubscribe&t=${encodeURIComponent(token)}`);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const body = await req.text().catch(() => "");
  const oneClick = /List-Unsubscribe=One-Click/i.test(body);
  // The signature is checked first (an HMAC, no database): a valid link is never rate limited, so junk from the same
  // address (or from every client, without TRUST_PROXY) cannot block a real unsubscribe. Only invalid links count.
  if (!isUnsubscribeToken(token)) {
    if (!limiter.take(clientKey(req.headers)).ok) return oneClick ? new Response("Too many requests", { status: 429 }) : seeOther("/u/done?state=busy");
    return oneClick ? new Response("Not found", { status: 404 }) : seeOther("/u/done?state=invalid");
  }
  try {
    const { publicId } = await unsubscribe(token);
    return oneClick ? new Response("Unsubscribed", { status: 200 }) : seeOther(`/u/done?state=unsubscribed&w=${encodeURIComponent(publicId)}`);
  } catch (err) {
    if (!(err instanceof FlowError)) console.error(`[unsubscribe] ${err instanceof Error ? err.message : err}`);
    return oneClick ? new Response("Not found", { status: 404 }) : seeOther("/u/done?state=invalid");
  }
}
