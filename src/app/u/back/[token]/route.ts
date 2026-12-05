import { NextResponse, type NextRequest } from "next/server";
import { clientKey } from "@/lib/login-throttle";
import { publicOrigin, seeOther } from "@/lib/public-url";
import { RateLimiter } from "@/lib/rate-limit";
import { comebackUrl, FlowError } from "@/lib/retention/service";

export const dynamic = "force-dynamic";

const limiter = new RateLimiter(20);

/** The signed link in win-back emails: a Stripe Checkout page that restarts the old plan with the comeback coupon. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const base = publicOrigin(req.headers);
  if (!limiter.take(clientKey(req.headers)).ok) return seeOther("/u/done?state=busy");
  try {
    const url = await comebackUrl(token, `${base}/u/done?state=back`, `${base}/u/done?state=back-cancel`);
    if (!url.startsWith("https://checkout.stripe.com/") && !url.startsWith(base)) throw new Error("Unexpected redirect target");
    return NextResponse.redirect(url, 303);
  } catch (err) {
    const state = err instanceof FlowError ? (err.status === 410 ? "settled" : "invalid") : "error";
    if (!(err instanceof FlowError)) console.error(`[comeback] ${err instanceof Error ? err.message : err}`);
    return seeOther(`/u/done?state=${state}`);
  }
}
