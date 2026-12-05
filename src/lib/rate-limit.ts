/**
 * Fixed-window request counter per client, kept in the server process (one instance).
 * Used for the read-only API and MCP endpoint, where one address could otherwise
 * run expensive report queries without limit, on the public demo in particular.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether the client is already over the limit, without counting a request. */
  blocked(client: string): { blocked: boolean; retryAfterSec: number } {
    const now = this.now();
    const bucket = this.hits.get(client);
    if (!bucket || now - bucket.windowStart >= this.windowMs || bucket.count < this.limit) return { blocked: false, retryAfterSec: 0 };
    return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((bucket.windowStart + this.windowMs - now) / 1000)) };
  }

    /** Counts one request. `retryAfterSec` is set when the client is over the limit. */
  take(client: string): { ok: boolean; retryAfterSec: number } {
    const now = this.now();
    let bucket = this.hits.get(client);
    if (!bucket || now - bucket.windowStart >= this.windowMs) {
      bucket = { count: 0, windowStart: now };
      this.hits.set(client, bucket);
      if (this.hits.size > 10_000) for (const [k, b] of this.hits) if (now - b.windowStart >= this.windowMs) this.hits.delete(k);
    }
    bucket.count += 1;
    if (bucket.count <= this.limit) return { ok: true, retryAfterSec: 0 };
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((bucket.windowStart + this.windowMs - now) / 1000)) };
  }
}
