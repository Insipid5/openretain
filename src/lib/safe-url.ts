import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { addressClass } from "@/lib/outbound";

/**
 * SSRF-safe handling of URLs/hosts that users type in (round-1 review fix 29: a "shop domain" field let the
 * server POST a secret to any host:port). Rules:
 *   - https only, no credentials in the URL, no custom port
 *   - host must match an allow-list suffix when one is given (e.g. ".myshopify.com")
 *   - no IP literals, no localhost, and the DNS answer must not be a private/loopback/link-local address
 * Never echo the upstream response body back to the user either; log it server-side.
 * To FETCH a user-supplied URL use safeFetch() in src/lib/outbound.ts (checks every resolved address at connect time).
 */
export class UnsafeUrlError extends Error {}

/** Private, loopback, link-local, reserved, or an IPv4 address hidden in IPv6 (::ffff:7f00:1): one rule set, src/lib/outbound.ts. */
export function isPrivateAddress(ip: string): boolean {
  return addressClass(ip) !== null;
}

/** Synchronous shape check. Returns the normalised URL or throws UnsafeUrlError. */
export function parseSafeUrl(input: string, allowedSuffixes: string[] = []): URL {
  let raw = input.trim();
  if (!/^[a-z]+:\/\//i.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Not a valid URL.");
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:") throw new UnsafeUrlError("Only https:// URLs are allowed.");
  if (url.username || url.password) throw new UnsafeUrlError("URLs with credentials are not allowed.");
  if (url.port) throw new UnsafeUrlError("Custom ports are not allowed.");
  if (isIP(host.replace(/^\[|\]$/g, "")) || host === "localhost" || host.endsWith(".localhost") || !host.includes(".")) {
    throw new UnsafeUrlError("Use a public host name.");
  }
  if (allowedSuffixes.length && !allowedSuffixes.some((s) => host.endsWith(s.toLowerCase()) && host !== s.replace(/^\./, ""))) {
    throw new UnsafeUrlError(`Host must end with ${allowedSuffixes.join(" or ")}.`);
  }
  return url;
}

/** Full check including DNS: call right before the server makes the request. */
export async function assertSafeUrl(input: string, allowedSuffixes: string[] = []): Promise<URL> {
  const url = parseSafeUrl(input, allowedSuffixes);
  const addrs = await lookup(url.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new UnsafeUrlError("Host resolves to a private address.");
  return url;
}
