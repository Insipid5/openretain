/**
 * In-memory brute-force protection for the single admin login.
 *
 * It slows guessing down instead of locking anyone out, so a stranger cannot
 * block the real admin, and the right password is always accepted:
 *
 * - Per client address: the first `freeFailures` wrong passwords in `windowMs`
 *   cost nothing extra; after that every attempt from that address waits
 *   `baseDelayMs`, doubling with each further failure up to `maxDelayMs`.
 *   Attempts from one address are queued and run one at a time, so firing many
 *   requests in parallel does not get around the delay.
 * - Overall: once `globalFailures` wrong passwords have arrived in `windowMs`
 *   from all addresses together, every attempt waits an extra `globalDelayMs`
 *   (not queued, so nobody is shut out).
 *
 * State lives in the server process and resets on restart, which is fine for a
 * single-instance, self-hosted app.
 */
export interface ThrottleOptions {
  freeFailures: number;
  baseDelayMs: number;
  maxDelayMs: number;
  globalFailures: number;
  globalDelayMs: number;
  windowMs: number;
}

export const DEFAULT_THROTTLE: ThrottleOptions = {
  freeFailures: 3,
  baseDelayMs: 1000,
  maxDelayMs: 30_000,
  globalFailures: 100,
  globalDelayMs: 2000,
  windowMs: 15 * 60 * 1000,
};

interface Bucket {
  failures: number;
  windowStart: number;
}

export interface ThrottleClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: ThrottleClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export class LoginThrottle {
  private readonly clients = new Map<string, Bucket>();
  private overall: Bucket = { failures: 0, windowStart: 0 };
  private readonly queues = new Map<string, Promise<void>>();
  private readonly opts: ThrottleOptions;

  constructor(
    opts: Partial<ThrottleOptions> = {},
    private readonly clock: ThrottleClock = realClock,
  ) {
    this.opts = { ...DEFAULT_THROTTLE, ...opts };
  }

  private fresh(b: Bucket | undefined, now: number): Bucket {
    return !b || now - b.windowStart >= this.opts.windowMs ? { failures: 0, windowStart: now } : b;
  }

  /** How long the next attempt from `client` waits before its password is checked. */
  delayFor(client: string, now = this.clock.now()): number {
    const c = this.fresh(this.clients.get(client), now);
    const g = this.fresh(this.overall, now);
    const over = c.failures - this.opts.freeFailures;
    const own = over < 0 ? 0 : Math.min(this.opts.maxDelayMs, this.opts.baseDelayMs * 2 ** over);
    const shared = g.failures >= this.opts.globalFailures ? this.opts.globalDelayMs : 0;
    return own + shared;
  }

  /**
   * Waits for this client's turn and its delay. Call `done()` after the password
   * has been checked and `fail()` or `succeed()` recorded, so the next queued
   * attempt sees the result.
   */
  async enter(client: string): Promise<{ waitedMs: number; done: () => void }> {
    const previous = this.queues.get(client) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const tail = previous.then(() => mine);
    this.queues.set(client, tail);
    await previous;
    const waitedMs = this.delayFor(client);
    if (waitedMs > 0) await this.clock.sleep(waitedMs);
    return {
      waitedMs,
      done: () => {
        release();
        if (this.queues.get(client) === tail) this.queues.delete(client);
      },
    };
  }

  fail(client: string, now = this.clock.now()) {
    const c = this.fresh(this.clients.get(client), now);
    c.failures += 1;
    this.clients.set(client, c);
    this.overall = this.fresh(this.overall, now);
    this.overall.failures += 1;
    // Keep the map small: drop expired buckets now and then.
    if (this.clients.size > 5000) {
      for (const [k, b] of this.clients) if (now - b.windowStart >= this.opts.windowMs) this.clients.delete(k);
    }
  }

  succeed(client: string) {
    this.clients.delete(client);
  }
}

/**
 * Number of reverse proxies in front of the app, from TRUST_PROXY:
 * unset, "false" or "0" → 0; "true" → 1; a number → that many.
 */
export function trustedProxies(value: string | undefined = process.env.TRUST_PROXY): number {
  if (!value || value === "false") return 0;
  if (value === "true") return 1;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * The client address used for the login throttle.
 *
 * Next.js fills X-Forwarded-For with the connection's address when a request
 * arrives without one; each reverse proxy appends the address it received the
 * request from. So with `proxies` trusted proxies in front, the client is the
 * entry that many places from the right (the last entry when there are none).
 * Entries further left were written by the client and are ignored.
 *
 * Without a proxy a client can still send its own X-Forwarded-For; the overall
 * slowdown in LoginThrottle covers that case.
 */
export function clientKey(headers: { get(name: string): string | null }, proxies = trustedProxies()): string {
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (chain.length === 0) return (proxies > 0 && headers.get("x-real-ip")?.trim()) || "unknown";
  return chain[Math.max(0, chain.length - Math.max(1, proxies))]!;
}
