import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";

/** The subset of fetch the app uses, so tests can pass a fake. */
export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string> | Headers; body?: string }) => Promise<Response>;

/**
 * Outbound requests to user-supplied URLs (webhooks, API base URLs, LLM endpoints). Guards against
 * server-side request forgery: only http(s), no credentials in the URL, no redirects,
 * a timeout and a response size cap, and every address the host resolves to is
 * checked at connect time, so DNS tricks cannot reach private networks.
 */

export class OutboundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OutboundError";
  }
}

export interface OutboundPolicy {
  /** Exact host names allowed (lower case). When set, any other host is refused. */
  allowHosts?: readonly string[];
  /** Allow plain http (only for local services such as Ollama). */
  allowHttp?: boolean;
  /** Allow loopback and private-network addresses (only for local services such as Ollama). Cloud metadata addresses stay blocked. */
  allowPrivate?: boolean;
}

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((n, part) => n * 256 + Number(part), 0);
}

const V4_BLOCKS: [string, number, "private" | "metadata"][] = [
  ["0.0.0.0", 8, "private"],
  ["10.0.0.0", 8, "private"],
  ["100.64.0.0", 10, "private"],
  ["127.0.0.0", 8, "private"],
  ["169.254.0.0", 16, "metadata"],
  ["172.16.0.0", 12, "private"],
  ["192.0.0.0", 24, "private"],
  ["192.168.0.0", 16, "private"],
  ["198.18.0.0", 15, "private"],
  ["224.0.0.0", 3, "metadata"], // multicast, reserved and broadcast: never useful
];

/** The eight 16-bit groups of an IPv6 address (zone id dropped, embedded dotted IPv4 allowed), or null. */
export function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)?.[1];
  if (dotted) {
    if (isIP(dotted) !== 4) return null;
    const n = v4ToInt(dotted);
    s = s.slice(0, -dotted.length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (h: string) => (h ? h.split(":") : []);
  const head = part(halves[0]!);
  const tail = halves.length === 2 ? part(halves[1]!) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const all = [...head, ...Array<string>(fill).fill("0"), ...tail];
  if (all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

/** "metadata" for link-local and reserved ranges (always blocked), "private" for loopback and LANs, null for public. */
export function addressClass(ip: string): "private" | "metadata" | null {
  const version = isIP(ip);
  if (version === 4) {
    const n = v4ToInt(ip);
    for (const [base, bits, cls] of V4_BLOCKS) {
      const mask = (0xffffffff << (32 - bits)) >>> 0;
      if (((n & mask) >>> 0) === ((v4ToInt(base) & mask) >>> 0)) return cls;
    }
    return null;
  }
  if (version === 6) {
    const groups = v6Groups(ip);
    if (!groups) return "metadata";
    const zero = (from: number, to: number) => groups.slice(from, to).every((g) => g === 0);
    const v4 = `${groups[6]! >> 8}.${groups[6]! & 255}.${groups[7]! >> 8}.${groups[7]! & 255}`;
    // IPv4-mapped (::ffff:a.b.c.d, also written ::ffff:7f00:1), IPv4-translated (::ffff:0:a.b.c.d)
    // and the old IPv4-compatible form (::a.b.c.d): judge the embedded IPv4 address.
    if (zero(0, 5) && groups[5] === 0xffff) return addressClass(v4);
    if (zero(0, 4) && groups[4] === 0xffff && groups[5] === 0) return addressClass(v4);
    if (zero(0, 7) && groups[7]! <= 1) return "private"; // :: and ::1
    if (zero(0, 6)) return addressClass(v4);
    const first = groups[0]!;
    if ((first & 0xffc0) === 0xfe80) return "metadata"; // link-local fe80::/10
    if ((first & 0xfe00) === 0xfc00) return "private"; // unique local fc00::/7
    if ((first & 0xff00) === 0xff00) return "metadata"; // multicast
    if ((first === 0x64 && groups[1] === 0xff9b) || first === 0x2002) return "private"; // NAT64 / 6to4 can embed private v4
    return null;
  }
  return "metadata";
}

function allowedAddress(ip: string, policy: OutboundPolicy): boolean {
  const cls = addressClass(ip);
  if (cls === null) return true;
  return cls === "private" && Boolean(policy.allowPrivate);
}

const PRIVATE_SUFFIXES = ["localhost", "local", "internal", "lan", "home.arpa"];

/** Validates a URL against the policy without any network access. */
export function checkOutboundUrl(raw: string, policy: OutboundPolicy = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OutboundError("That is not a valid URL.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && policy.allowHttp)) {
    throw new OutboundError(policy.allowHttp ? "Use an http:// or https:// URL." : "Use an https:// URL.");
  }
  if (url.username || url.password) throw new OutboundError("Remove the user name and password from the URL.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (policy.allowHosts && !policy.allowHosts.includes(host)) {
    throw new OutboundError(`The URL must be on ${policy.allowHosts.join(" or ")}.`);
  }
  if (isIP(host) && !allowedAddress(host, policy)) throw new OutboundError("That address is on a private or reserved network.");
  const privateName = PRIVATE_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
  if (privateName && !policy.allowPrivate) throw new OutboundError("That host is on a private network.");
  return url;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_BYTES = 1_000_000;

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * fetch-compatible client for user-supplied URLs. Uses node:http(s) with a DNS lookup
 * hook that refuses private addresses, follows no redirects, and stops after 1 MB.
 */
export function safeFetch(policy: OutboundPolicy = {}, timeoutMs = DEFAULT_TIMEOUT_MS, resolve: typeof dnsLookup = dnsLookup): FetchLike {
  return async (input, init = {}) => {
    const url = checkOutboundUrl(input, policy);
    const mod = url.protocol === "https:" ? await import("node:https") : await import("node:http");
    const lookup = (hostname: string, options: { all?: boolean }, cb: LookupCallback) => {
      resolve(hostname, { all: true }, (err, addresses) => {
        if (err) return cb(err, []);
        const bad = addresses.find((a) => !allowedAddress(a.address, policy));
        if (bad) return cb(new OutboundError(`${hostname} resolves to a private or reserved address.`), []);
        if (options.all) return cb(null, addresses);
        cb(null, addresses[0]!.address, addresses[0]!.family);
      });
    };
    const headers = new Headers(init.headers);
    const body = typeof init.body === "string" ? init.body : undefined;
    return new Promise<Response>((resolve, reject) => {
      const req = mod.request(url, { method: init.method ?? "GET", headers: Object.fromEntries(headers), lookup, timeout: timeoutMs }, (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_BYTES) return void req.destroy(new OutboundError("The response was too large."));
          chunks.push(c);
        });
        res.on("end", () => {
          const status = res.statusCode ?? 502;
          const resHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") resHeaders.set(k, v);
          const noBody = status === 204 || status === 304;
          resolve(new Response(noBody ? null : Buffer.concat(chunks), { status: Math.max(200, Math.min(status, 599)), headers: resHeaders }));
        });
        res.on("error", reject);
      });
      req.on("timeout", () => req.destroy(new OutboundError("The request timed out.")));
      req.on("error", reject);
      if (body) req.write(body);
      req.end();
    });
  };
}
