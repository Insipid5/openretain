import "server-only";
import { env } from "./env";
import { trustedProxies } from "./login-throttle";

type HeaderBag = { get(name: string): string | null };

/**
 * The address customers and Stripe should use to reach this install.
 * PUBLIC_URL wins. Without it: X-Forwarded-Host/Proto only behind a trusted proxy (TRUST_PROXY), else the Host header.
 * A request's own address (req.nextUrl.origin) is never used: inside Docker it is the container's localhost.
 */
export function publicOrigin(h: HeaderBag): string {
  if (env.publicUrl) return env.publicUrl;
  const first = (v: string | null) => v?.split(",")[0]?.trim() || null;
  const proxied = trustedProxies() > 0;
  const host = (proxied && first(h.get("x-forwarded-host"))) || h.get("host") || "localhost:3000";
  const local = /^(localhost|127\.|\[::1\])/.test(host);
  const proto = (proxied && first(h.get("x-forwarded-proto"))) || (local ? "http" : "https");
  return `${proto}://${host}`;
}

/** A 303 to a path on this install, with a relative Location so no host is ever guessed. */
export function seeOther(path: string): Response {
  return new Response(null, { status: 303, headers: { location: path, "cache-control": "no-store" } });
}
