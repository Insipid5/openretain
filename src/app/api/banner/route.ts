import { NextResponse, type NextRequest } from "next/server";
import { clientKey } from "@/lib/login-throttle";
import { publicOrigin } from "@/lib/public-url";
import { RateLimiter } from "@/lib/rate-limit";
import { paymentStatus } from "@/lib/retention/service";

export const dynamic = "force-dynamic";

const limiter = new RateLimiter(60);

const HEADERS = { "cache-control": "no-store", "access-control-allow-origin": "*", vary: "origin" };

/**
 * The payment banner of embed.js and <PaymentBanner/>: GET /api/banner?w=<workspace public id>&c=<cus_...>&h=<hmac hex>
 * Answers { failing: false } unless the id is signed with the workspace's embed secret and that customer has a failed
 * payment that is still open; then { failing: true, amount, url } with the update-card link of the recovery emails.
 */
export async function GET(req: NextRequest) {
  const limited = limiter.take(clientKey(req.headers));
  if (!limited.ok) return NextResponse.json({ failing: false }, { status: 429, headers: { ...HEADERS, "retry-after": String(limited.retryAfterSec) } });
  const q = req.nextUrl.searchParams;
  try {
    const s = await paymentStatus({ publicId: q.get("w") ?? "", customer: q.get("c") ?? "", hash: q.get("h") });
    if (!s.failing) return NextResponse.json({ failing: false }, { headers: HEADERS });
    const { path, ...rest } = s;
    return NextResponse.json({ ...rest, url: `${publicOrigin(req.headers)}${path}` }, { headers: HEADERS });
  } catch (err) {
    console.error(`[banner] ${err instanceof Error ? err.message : err}`);
    return NextResponse.json({ failing: false }, { headers: HEADERS });
  }
}
