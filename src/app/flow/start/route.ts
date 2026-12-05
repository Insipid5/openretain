import { NextResponse, type NextRequest } from "next/server";
import { clientKey } from "@/lib/login-throttle";
import { seeOther } from "@/lib/public-url";
import { RateLimiter } from "@/lib/rate-limit";
import { formatMoney } from "@/lib/retention/mrr";
import { ChooseSubscription, fallbackFor, FlowError, startSession, type SubscriptionChoice } from "@/lib/retention/service";

export const dynamic = "force-dynamic";

const limiter = new RateLimiter(30);

function page(status: number, title: string, body: string, fallbackUrl?: string | null) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  // The fallback link leaves the modal (target _top): a billing portal does not let itself be framed.
  const link = fallbackUrl && /^https:\/\//.test(fallbackUrl) ? `<p><a data-fallback href="${esc(fallbackUrl)}" target="_top" rel="noopener" style="color:#1D2B40;font-weight:600">Cancel in the billing portal</a></p>` : "";
  return new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${esc(title)}</title><body style="font:16px system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#1D2B40"><h1 style="font-size:20px">${esc(title)}</h1><p>${esc(body)}</p>${link}</body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * "Which subscription do you want to cancel?": the link named none and the customer has several. Each choice opens
 * this route again with the same signed link and `s` (the signature still binds the customer, and the subscription
 * must be one of theirs). Inside the embed's modal it tells the page it loaded, so the fallback timer stops.
 */
function choosePage(query: URLSearchParams, choices: SubscriptionChoice[]) {
  const per: Record<string, string> = { month: "month", year: "year", week: "week", day: "day" };
  const items = choices
    .map((c) => {
      const q = new URLSearchParams(query);
      q.set("s", c.id);
      const seats = c.quantity > 1 ? ` · ${c.quantity} seats` : "";
      const held = c.status === "active" || c.status === "trialing" || c.status === "past_due" ? "" : ` · ${c.status}`;
      return `<li><a data-subscription="${esc(c.id)}" href="/flow/start?${esc(q.toString())}" style="display:block;padding:12px 14px;border:1px solid #CBD2DC;border-radius:10px;color:#1D2B40;text-decoration:none"><b>${esc(c.plan || "Subscription")}</b><br><span style="font-size:14px;color:#55627A">${esc(formatMoney(c.mrrCents, c.currency))} a month${seats}${held}${c.interval && c.interval !== "month" ? ` · billed per ${esc(per[c.interval] ?? c.interval)}` : ""}</span></a></li>`;
    })
    .join("");
  const ready = `<script>try{if(window.parent!==window){window.parent.postMessage({source:"openretain",event:"ready"},"*");document.getElementById("keep").hidden=false;}}catch(e){}</script>`;
  return new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Which subscription?</title><body style="font:16px system-ui;max-width:32rem;margin:10vh auto;padding:0 1rem;color:#1D2B40;background:#fff"><h1 style="font-size:20px">Which subscription do you want to cancel?</h1><p>You have ${choices.length} subscriptions. Pick one; the others stay as they are.</p><ul data-choose-subscription style="list-style:none;padding:0;display:grid;gap:10px">${items}</ul><p><button id="keep" hidden type="button" onclick="window.parent.postMessage({source:'openretain',event:'close'},'*')" style="border:0;background:none;color:#55627A;text-decoration:underline;font:inherit;cursor:pointer;padding:0">Keep my subscriptions</button></p>${ready}</body>`,
    { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

/**
 * Entry point of the embed script and of hosted cancel links:
 * /flow/start?w=<workspace public id>&c=<cus_...>&h=<hmac hex>[&s=<sub_...>][&locale=de]
 * Verifies the signature, reads the customer from Stripe, picks the flow and redirects to the flow page.
 */
export async function GET(req: NextRequest) {
  const ip = clientKey(req.headers);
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
    return seeOther(`/flow/${id}`);
  } catch (err) {
    if (err instanceof ChooseSubscription) return choosePage(q, err.choices);
    if (err instanceof FlowError) return page(err.status, "We couldn't open the cancel page", err.message, err.fallbackUrl);
    console.error(`[flow/start] ${err instanceof Error ? err.message : err}`);
    return page(502, "We couldn't open the cancel page", "The billing system did not answer. Please try again in a minute.", await fallbackFor(q.get("w") ?? ""));
  }
}
