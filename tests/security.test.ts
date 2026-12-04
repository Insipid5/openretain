import { describe, expect, it } from "vitest";
import { productionConfigErrors } from "@/lib/config-check";
import { clientKey, LoginThrottle, trustedProxies } from "@/lib/login-throttle";
import { cookieSecure } from "@/lib/cookie";
import { isPrivateAddress, parseSafeUrl } from "@/lib/safe-url";

describe("SSRF-safe URL input", () => {
  it("accepts public https hosts", () => {
    expect(parseSafeUrl("api.acme.io").origin).toBe("https://api.acme.io");
    expect(parseSafeUrl("my-store.myshopify.com", [".myshopify.com"]).hostname).toBe("my-store.myshopify.com");
  });
  it("rejects internal, non-https, ported, credentialed and off-list hosts", () => {
    for (const bad of ["http://api.acme.io", "127.0.0.1", "https://10.0.0.5/x", "localhost:3000", "https://api.acme.io:8443",
                       "https://user:pw@api.acme.io", "https://[::1]/", "intranet"]) {
      expect(() => parseSafeUrl(bad), bad).toThrow();
    }
    expect(() => parseSafeUrl("my-store.myshopify.com.evil.io", [".myshopify.com"])).toThrow();
  });
  it("classifies private addresses", () => {
    for (const ip of ["10.1.2.3", "192.168.0.1", "172.20.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
  });
});

describe("login throttle", () => {
  const opts = { freeFailures: 2, baseDelayMs: 1000, maxDelayMs: 4000, globalFailures: 5, globalDelayMs: 500, windowMs: 60_000 };
  /** A fake clock: sleeping moves time forward and records each wait. */
  function clock() {
    const c = { t: 0, waits: [] as number[], now: () => c.t, sleep: async (ms: number) => void (c.waits.push(ms), (c.t += ms)) };
    return c;
  }

  it("slows a client down progressively after a few failures, up to a cap", () => {
    const t = new LoginThrottle({ ...opts, globalFailures: 100 }, clock());
    const delays = [];
    for (let i = 0; i < 6; i++) {
      delays.push(t.delayFor("a", 0));
      t.fail("a", 0);
    }
    expect(delays).toEqual([0, 0, 1000, 2000, 4000, 4000]);
    expect(t.delayFor("b", 0)).toBe(0);
    expect(t.delayFor("a", 60_000)).toBe(0);
  });

  it("never refuses: an attacker's failures only delay the admin, who still gets in", async () => {
    const c = clock();
    const t = new LoginThrottle(opts, c);
    for (let i = 0; i < 50; i++) t.fail("unknown", 0);
    const turn = await t.enter("unknown");
    expect(turn.waitedMs).toBe(4000 + 500);
    t.succeed("unknown");
    turn.done();
    expect(t.delayFor("unknown")).toBe(500);
  });

  it("adds a small overall delay once many addresses have failed, without locking anyone out", () => {
    const t = new LoginThrottle(opts, clock());
    for (let i = 0; i < 5; i++) t.fail(`ip${i}`, 0);
    expect(t.delayFor("fresh", 1)).toBe(500);
  });

  it("queues parallel attempts from one address so they cannot skip the delay", async () => {
    const c = clock();
    const t = new LoginThrottle(opts, c);
    t.fail("a", 0);
    t.fail("a", 0);
    const attempt = async () => {
      const turn = await t.enter("a");
      t.fail("a");
      turn.done();
      return turn.waitedMs;
    };
    const waits = await Promise.all([attempt(), attempt(), attempt()]);
    expect(waits).toEqual([1000, 2000, 4000]);
  });

  it("a success clears the client", () => {
    const t = new LoginThrottle(opts, clock());
    for (let i = 0; i < 4; i++) t.fail("a", 0);
    t.succeed("a");
    expect(t.delayFor("a", 0)).toBe(0);
  });

  it("reads the client address according to TRUST_PROXY", () => {
    const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
    expect(trustedProxies(undefined)).toBe(0);
    expect(trustedProxies("false")).toBe(0);
    expect(trustedProxies("true")).toBe(1);
    expect(trustedProxies("2")).toBe(2);
    expect(trustedProxies("nonsense")).toBe(0);
    // No proxy: Next.js put the connection address there.
    expect(clientKey(h({ "x-forwarded-for": "203.0.113.9" }), 0)).toBe("203.0.113.9");
    // One proxy appended the real address after whatever the client sent.
    expect(clientKey(h({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }), 1)).toBe("203.0.113.9");
    // CDN + proxy: the client is second from the right.
    expect(clientKey(h({ "x-forwarded-for": "6.6.6.6, 203.0.113.9, 198.51.100.1" }), 2)).toBe("203.0.113.9");
    expect(clientKey(h({ "x-real-ip": "5.6.7.8" }), 1)).toBe("5.6.7.8");
    expect(clientKey(h({ "x-real-ip": "5.6.7.8" }), 0)).toBe("unknown");
    expect(clientKey(h({}), 0)).toBe("unknown");
  });
});

describe("session cookie Secure flag", () => {
  it("follows the request protocol unless COOKIE_SECURE is set", () => {
    expect(cookieSecure("https", undefined)).toBe(true);
    expect(cookieSecure("https,http", undefined)).toBe(true);
    expect(cookieSecure("http", undefined)).toBe(false);
    expect(cookieSecure(null, undefined)).toBe(false);
    expect(cookieSecure("http", "true")).toBe(true);
    expect(cookieSecure("https", "false")).toBe(false);
  });
});

describe("production config", () => {
  it("refuses production without APP_SECRET or with a short password", () => {
    expect(productionConfigErrors({ NODE_ENV: "production" })).toHaveLength(1);
    expect(productionConfigErrors({ NODE_ENV: "production", APP_SECRET: "x".repeat(44), ADMIN_PASSWORD: "short" })).toHaveLength(1);
    expect(productionConfigErrors({ NODE_ENV: "production", APP_SECRET: "x".repeat(44), ADMIN_PASSWORD: "long enough password" })).toEqual([]);
    expect(productionConfigErrors({ NODE_ENV: "production", DEMO: "true" })).toEqual([]);
  });
});
