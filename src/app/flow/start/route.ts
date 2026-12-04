import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { RateLimiter } from "@/lib/rate-limit";
import { FlowError, startSession } from "@/lib/retention/service";

export const dynamic = "force-dynamic";

const limiter = new RateLimiter(30);

function page(status: number, title: string, body: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${esc(title)}</title><body style="font:16px system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#1D2B40"><h1 style="font-size:20px">${esc(title)}</h1><p>${esc(body)}</p></body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

/**
 * Entry point of the embed script and of hosted cancel links:
 * /flow/start?w=<workspace public id>&c=<cus_...>&h=<hmac hex>[&s=<sub_...>][&locale=de]
 * Verifies the signature, reads the customer from Stripe, picks the flow and redirects to the flow page.
 */
export async function GET(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!limiter.take(ip).ok) return page(429, "Too many requests", "Wait a minute and try again.");
  const q = req.nextUrl.searchParams;
  try {
    const id = await startSession({
      publicId: q.get("w") ?? "",
      customer: q.get("c") ?? "",
      subscription: q.get("s"),
      hash: q.get("h"),
      locale: q.get("locale") || req.headers.get("accept-language"),
    });
    return NextResponse.redirect(new URL(`/flow/${id}`, env.publicUrl ?? req.nextUrl.origin), 303);
  } catch (err) {
    if (err instanceof FlowError) return page(err.status, "We couldn't open the cancel page", err.message);
    console.error(`[flow/start] ${err instanceof Error ? err.message : err}`);
    return page(502, "We couldn't open the cancel page", "The billing system did not answer. Please try again in a minute.");
  }
}
