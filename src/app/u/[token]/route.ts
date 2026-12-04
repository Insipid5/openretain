import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { RateLimiter } from "@/lib/rate-limit";
import { FlowError, updateCardUrl } from "@/lib/retention/service";

export const dynamic = "force-dynamic";

const limiter = new RateLimiter(20);

/** The link in recovery emails: sends the customer to a fresh Stripe page to update their card. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const base = env.publicUrl ?? req.nextUrl.origin;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!limiter.take(ip).ok) return NextResponse.redirect(new URL("/u/done?state=busy", base), 303);
  try {
    const url = await updateCardUrl(token, `${base}/u/done`);
    if (!url.startsWith("https://billing.stripe.com/") && !url.startsWith(base)) throw new Error("Unexpected redirect target");
    return NextResponse.redirect(url, 303);
  } catch (err) {
    const state = err instanceof FlowError ? (err.status === 410 ? "settled" : "invalid") : "error";
    if (!(err instanceof FlowError)) console.error(`[update-card] ${err instanceof Error ? err.message : err}`);
    return NextResponse.redirect(new URL(`/u/done?state=${state}`, base), 303);
  }
}
