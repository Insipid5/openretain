import { describe, expect, it } from "vitest";
import { bearerToken, generateApiToken, hashApiToken, looksLikeApiToken } from "@/lib/api/tokens";
import { evaluateAlerts, isoWeek, rulesWithDefaults, type AlertFacts } from "@/lib/notify/alerts";
import { buildDigest, lastWeek } from "@/lib/notify/digest";
import { handleMcpBody, handleMcpMessage, ToolInputError, type McpTool } from "@/lib/mcp/protocol";
import { RateLimiter } from "@/lib/rate-limit";
import type { Overview } from "@/lib/retention/metrics";

const H = (auth?: string) => ({ get: (n: string) => (n === "authorization" ? (auth ?? null) : null) });

describe("API tokens", () => {
  it("are random, shown once and stored as a SHA-256 hash", () => {
    const a = generateApiToken();
    const b = generateApiToken();
    expect(a.token).toMatch(/^or_[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashApiToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).not.toContain(a.token.slice(3, 12));
    expect(a.token.startsWith(a.prefix)).toBe(true);
    expect(a.prefix.length).toBeLessThan(12);
  });
  it("checks the shape before any lookup", () => {
    expect(looksLikeApiToken(generateApiToken().token)).toBe(true);
    for (const bad of ["", "or_short", "om_" + "a".repeat(43), "or_" + "a".repeat(43) + "!", null, undefined]) expect(looksLikeApiToken(bad)).toBe(false);
  });
  it("reads only the Authorization header", () => {
    expect(bearerToken(H("Bearer or_abc"))).toBe("or_abc");
    expect(bearerToken(H("bearer   or_abc  "))).toBe("or_abc");
    expect(bearerToken(H("Basic xyz"))).toBeNull();
    expect(bearerToken(H())).toBeNull();
  });
});

describe("rate limiter", () => {
  it("allows the limit per window, then asks to retry", () => {
    let t = 0;
    const l = new RateLimiter(3, 60_000, () => t);
    expect([1, 2, 3].map(() => l.take("a").ok)).toEqual([true, true, true]);
    const over = l.take("a");
    expect(over.ok).toBe(false);
    expect(over.retryAfterSec).toBe(60);
    expect(l.take("b").ok).toBe(true);
    t = 60_000;
    expect(l.take("a").ok).toBe(true);
  });
});

const now = new Date("2026-12-07T09:00:00Z"); // a Monday
const facts = (over: Partial<AlertFacts> = {}): AlertFacts => ({
  now,
  currency: "USD",
  workspace: "Acme",
  cancels: [],
  week: { saved: 30, canceled: 40 },
  prevWeek: { saved: 35, canceled: 35 },
  failed24h: 1,
  failedPrev28d: 56,
  lastWebhookAt: new Date(now.getTime() - 3_600_000),
  webhookExpected: true,
  failedEvents: [],
  ...over,
});

describe("alerts", () => {
  const rules = rulesWithDefaults([]);
  it("are all on by default with their thresholds", () => {
    expect(rules.map((r) => [r.kind, r.enabled, r.threshold])).toEqual([
      ["high_mrr_cancel", true, 250],
      ["save_rate_drop", true, 25],
      ["failed_payment_spike", true, 2],
      ["webhook_silent", true, 72],
      ["webhook_failed", true, null],
    ]);
  });
  it("fire nothing on a quiet, healthy week", () => {
    expect(evaluateAlerts(rules, facts())).toEqual([]);
  });
  it("report a high-MRR cancellation once per cancellation, and skip small ones and unconverted money", () => {
    const f = facts({
      cancels: [
        { ref: "s1", customerId: 1, name: "Big Co", mrrCents: 29_900, at: now, via: "flow", reason: "It is too expensive" },
        { ref: "s2", customerId: 2, name: "Small Co", mrrCents: 2_900, at: now, via: "flow" },
        { ref: "e3:1", customerId: 3, name: "Odd Co", mrrCents: null, at: now, via: "stripe" },
      ],
    });
    const fired = evaluateAlerts(rules, f);
    expect(fired.map((a) => a.key)).toEqual(["high_mrr_cancel:s1"]);
    expect(fired[0]!.subject).toBe("Big Co cancelled ($299/mo)");
    expect(fired[0]!.text).toContain("It is too expensive");
  });
  it("report a save-rate drop at most once a week, and only with enough decisions", () => {
    const low = evaluateAlerts(rules, facts({ week: { saved: 2, canceled: 18 } }));
    expect(low.map((a) => a.key)).toEqual([`save_rate_drop:${isoWeek(now)}`]);
    expect(low[0]!.text).toContain("10%"); // 2 of 20 stayed
    expect(evaluateAlerts(rules, facts({ week: { saved: 1, canceled: 8 } }))).toEqual([]);
  });
  it("report a failed-payment spike against the 4-week average, once a day", () => {
    // 56 in the 4 weeks before is 2 a day; 4 is exactly twice that
    expect(evaluateAlerts(rules, facts({ failed24h: 4, failedPrev28d: 56 })).map((a) => a.key)).toEqual(["failed_payment_spike:2026-12-07"]);
    expect(evaluateAlerts(rules, facts({ failed24h: 3, failedPrev28d: 56 }))).toEqual([]);
  });
  it("count a spike only from 3 failures and the multiplier", () => {
    const fired = evaluateAlerts(rules, facts({ failed24h: 5, failedPrev28d: 56 }));
    expect(fired.map((a) => a.key)).toEqual(["failed_payment_spike:2026-12-07"]);
    expect(evaluateAlerts(rules, facts({ failed24h: 2, failedPrev28d: 0 }))).toEqual([]);
  });
  it("report a silent webhook once per silence (the key is the last event's time)", () => {
    const last = new Date(now.getTime() - 80 * 3_600_000);
    // 72 hours by default (v2 review P2 16): a quiet day is not an alert.
    expect(evaluateAlerts(rules, facts({ lastWebhookAt: new Date(now.getTime() - 30 * 3_600_000) })).filter((a) => a.kind === "webhook_silent")).toEqual([]);
    const fired = evaluateAlerts(rules, facts({ lastWebhookAt: last }));
    expect(fired.map((a) => a.key)).toEqual([`webhook_silent:${last.toISOString()}`]);
    expect(evaluateAlerts(rules, facts({ lastWebhookAt: last, webhookExpected: false }))).toEqual([]);
  });
  it("report failed Stripe events one by one, at most five per run", () => {
    const failedEvents = Array.from({ length: 7 }, (_, i) => ({ eventId: `evt_${i}`, type: "invoice.paid", error: "boom", receivedAt: now }));
    expect(evaluateAlerts(rules, facts({ failedEvents })).map((a) => a.key)).toEqual(["evt_0", "evt_1", "evt_2", "evt_3", "evt_4"].map((e) => `webhook_failed:${e}`));
  });
  it("respect switched-off rules and changed thresholds", () => {
    const custom = rulesWithDefaults([
      { kind: "high_mrr_cancel", threshold: 500, enabled: true },
      { kind: "webhook_failed", enabled: false },
    ]);
    const f = facts({ cancels: [{ ref: "s1", customerId: 1, name: "Big Co", mrrCents: 29_900, at: now, via: "flow" }], failedEvents: [{ eventId: "evt_1", type: "x", error: null, receivedAt: now }] });
    expect(evaluateAlerts(custom, f)).toEqual([]);
  });
});

describe("weekly digest", () => {
  it("covers the last full Monday-to-Sunday week (UTC)", () => {
    const w = lastWeek(new Date("2026-12-09T15:00:00Z")); // Wednesday
    expect(w.from.toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(w.key).toBe("2026-W49");
    expect(lastWeek(new Date("2026-12-07T00:30:00Z")).key).toBe("2026-W49");
    expect(lastWeek(new Date("2026-12-06T23:30:00Z")).key).toBe("2026-W48");
    expect(isoWeek(new Date("2027-01-01T12:00:00Z"))).toBe("2026-W53");
  });
  it("says saves, cancels, MRR kept, recovered, top reasons and at-risk against the previous week", () => {
    const o = (x: Partial<Overview>): Overview => ({
      sessions: 0,
      saved: 0,
      canceled: 0,
      abandoned: 0,
      saveRate: null,
      holdoutDecided: 0,
      savedMrrCents: 0,
      lostMrrCents: 0,
      failed: 0,
      recovered: 0,
      lost: 0,
      open: 0,
      recoveryRate: null,
      holdoutClosed: 0,
      recoveredCents: 0,
      byCause: { openretain: { count: 0, cents: 0 }, stripe_retry: { count: 0, cents: 0 }, other: { count: 0, cents: 0 } },
      atRiskCents: 0,
      unconverted: [],
      ...x,
    });
    const { subject, text } = buildDigest({
      appName: "OpenRetain",
      workspace: "Acme",
      currency: "USD",
      week: lastWeek(now),
      current: o({ saved: 12, canceled: 18, saveRate: 0.4, savedMrrCents: 312_000, lostMrrCents: 200_000, recovered: 4, recoveredCents: 39_600, failed: 9, byCause: { openretain: { count: 1, cents: 9_900 }, stripe_retry: { count: 3, cents: 29_700 }, other: { count: 0, cents: 0 } } }),
      previous: o({ saved: 10, canceled: 20, saveRate: 1 / 3, savedMrrCents: 260_000, lostMrrCents: 220_000, recovered: 2, recoveredCents: 19_800, failed: 7 }),
      topReasons: [{ label: "It is too expensive", count: 12, saved: 5, share: 0.4 }],
      atRisk: { total: 37, high: 6, highMrrCents: 120_000 },
      url: "https://retain.example.com",
    });
    expect(subject).toBe("OpenRetain: 12 saved, 18 cancelled, $3,120 MRR kept (Nov 30 – Dec 6, 2026)");
    expect(text).toMatch(/^Saves\s+12\s+\+2 vs previous week$/m);
    expect(text).toMatch(/^Cancellations\s+18\s+−2$/m);
    expect(text).toMatch(/^Save rate\s+40%\s+\+6\.7 pts$/m);
    expect(text).toMatch(/^MRR kept\s+\$3,120\s+\+20%$/m);
    expect(text).toMatch(/^Recovered\s+\$396 \(4\)\s+\+100%$/m);
    // Only the recoveries that followed an OpenRetain email or card update count as OpenRetain's (gap B).
    expect(text).toMatch(/^ {2}by OpenRetain\s+\$99\.00 \(1\)\s+new$/m);
    expect(text).toMatch(/^ {2}Stripe retry\s+\$297 \(3\)$/m);
    expect(text).not.toMatch(/^ {2}other/m);
    expect(text).toMatch(/^At risk now\s+37 customers\s+6 high/m);
    expect(text).toContain("1. It is too expensive");
    expect(text).toContain("https://retain.example.com");
  });
});

describe("MCP protocol", () => {
  const tools: McpTool[] = [
    {
      name: "echo",
      title: "Echo",
      description: "Echoes",
      inputSchema: { type: "object", properties: { x: { type: "string" } } },
      handler: async (a) => {
        if (a.x === "bad") throw new ToolInputError("x is bad");
        if (a.x === "boom") throw new Error("database password in here");
        return { x: a.x };
      },
    },
  ];
  const info = { name: "openretain", version: "1" };
  it("negotiates the protocol version", async () => {
    const r = (await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, tools, info)) as { result: { protocolVersion: string; capabilities: unknown } };
    expect(r.result.protocolVersion).toBe("2025-06-18");
    const r2 = (await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }, tools, info)) as { result: { protocolVersion: string } };
    expect(r2.result.protocolVersion).toBe("2025-11-25");
  });
  it("lists tools as read-only and calls them", async () => {
    const list = (await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, tools, info)) as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } };
    expect(list.result.tools[0]).toMatchObject({ name: "echo", annotations: { readOnlyHint: true } });
    const call = (await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo", arguments: { x: "hi" } } }, tools, info)) as { result: { structuredContent: unknown; isError: boolean } };
    expect(call.result).toMatchObject({ structuredContent: { x: "hi" }, isError: false });
  });
  it("returns input errors to the model and hides internal ones", async () => {
    const bad = (await handleMcpMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "echo", arguments: { x: "bad" } } }, tools, info)) as { result: { content: { text: string }[]; isError: boolean } };
    expect(bad.result).toMatchObject({ isError: true, content: [{ text: "x is bad" }] });
    const boom = (await handleMcpMessage({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "echo", arguments: { x: "boom" } } }, tools, info)) as { result: { content: { text: string }[] } };
    expect(boom.result.content[0]!.text).not.toContain("password");
  });
  it("answers JSON-RPC errors, skips notifications and caps batches", async () => {
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, tools, info)).toBeNull();
    expect(await handleMcpMessage({ jsonrpc: "2.0", id: 6, method: "nope" }, tools, info)).toMatchObject({ error: { code: -32601 } });
    expect(await handleMcpMessage({ id: 7 }, tools, info)).toMatchObject({ error: { code: -32600 } });
    expect(await handleMcpMessage({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "missing" } }, tools, info)).toMatchObject({ error: { code: -32602 } });
    expect(await handleMcpBody(Array.from({ length: 21 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" })), tools, info)).toMatchObject({ error: { code: -32600 } });
  });
});
