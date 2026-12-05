import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/*
 * Outgoing webhooks with retries (gap E): stored, sent at once, retried with exponential backoff by the cron run until
 * delivered or given up, once per message even when runs overlap, and re-signed with the current secret.
 */
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-hooks-"));
process.env.APP_SECRET = "webhook-test-secret-0123456789abcdef0123";
delete process.env.DEMO;

type W = typeof import("@/lib/notify/webhooks");
let W: W;
let ws: number;
const MIN = 60_000;

interface Call {
  url: string;
  headers: Record<string, string>;
  body: string;
}
/** An endpoint that answers with the next status of `answers` (a thrown error for "down"), then 200. */
function endpoint(answers: (number | "down")[]) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: { headers?: Record<string, string> | Headers; body?: string }) => {
    calls.push({ url, headers: init?.headers as Record<string, string>, body: String(init?.body) });
    const a = answers.shift() ?? 200;
    if (a === "down") throw new Error("connect ECONNREFUSED");
    return new Response(a === 204 ? null : "ok", { status: a });
  };
  return { calls, fetch };
}

beforeAll(async () => {
  W = await import("@/lib/notify/webhooks");
  const { getDb } = await import("@/db");
  const S = await import("@/db/schema");
  const db = await getDb();
  const [w] = await db.insert(S.workspaces).values({ name: "Hooks Co" }).returning({ id: S.workspaces.id });
  ws = w!.id;
  const { saveConnection } = await import("@/lib/connections");
  await saveConnection(ws, "webhook", { url: "https://hooks.example.com/openretain", signingSecret: "first-secret-0123456789" });
}, 60_000);

const row = async (id: number) => {
  const { getDb } = await import("@/db");
  const S = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  return (await (await getDb()).select().from(S.webhookDeliveries).where(eq(S.webhookDeliveries.id, id)))[0]!;
};

describe("outgoing webhook retries", () => {
  it("backs off 1, 4, 16, 64 minutes, about 4 hours, then 12 hours", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => W.backoffMs(n) / MIN)).toEqual([1, 4, 16, 64, 256, 720, 720]);
  });

  it("delivers at once when the endpoint answers 2xx, signed, with a delivery id", async () => {
    const ep = endpoint([204]);
    const id = (await W.enqueueWebhook(ws, "customer.saved", { text: "Saved", mrr_cents: 4900 }, { fetch: ep.fetch }))!;
    const r = await row(id);
    expect(r.status).toBe("delivered");
    expect(r.attempts).toBe(1);
    expect(ep.calls[0]!.headers["x-openretain-delivery"]).toBe(String(id));
    expect(ep.calls[0]!.headers["x-openretain-signature"]).toBe(W.signBody("first-secret-0123456789", ep.calls[0]!.body));
    expect(JSON.parse(ep.calls[0]!.body)).toMatchObject({ type: "customer.saved", data: { mrr_cents: 4900 } });
  });

  it("retries a failed message on schedule with the same body until it is delivered", async () => {
    const t0 = new Date("2026-12-05T10:00:00Z");
    const ep = endpoint([503, "down", 500]);
    const id = (await W.enqueueWebhook(ws, "payment.recovered", { text: "Recovered", amount_cents: 9900 }, { fetch: ep.fetch, now: t0 }))!;
    let r = await row(id);
    expect(r).toMatchObject({ status: "pending", attempts: 1, lastStatus: 503, lastError: "HTTP 503" });
    expect(r.nextAttemptAt!.getTime() - t0.getTime()).toBe(1 * MIN);
    // Not due yet: nothing is sent.
    expect(await W.runWebhookRetries({ fetch: ep.fetch, now: new Date(t0.getTime() + 30_000) })).toEqual({ delivered: 0, retrying: 0, failed: 0 });
    const t1 = new Date(t0.getTime() + 2 * MIN);
    expect((await W.runWebhookRetries({ fetch: ep.fetch, now: t1 })).retrying).toBe(1);
    r = await row(id);
    expect(r).toMatchObject({ attempts: 2, lastStatus: null, lastError: "connect ECONNREFUSED" });
    expect(r.nextAttemptAt!.getTime() - t1.getTime()).toBe(4 * MIN);
    const t2 = new Date(t1.getTime() + 5 * MIN);
    await W.runWebhookRetries({ fetch: ep.fetch, now: t2 });
    expect((await row(id)).nextAttemptAt!.getTime() - t2.getTime()).toBe(16 * MIN);
    // The secret changed in between: the next try is signed with the new one, over the same body.
    const { saveConnection } = await import("@/lib/connections");
    await saveConnection(ws, "webhook", { url: "https://hooks.example.com/openretain", signingSecret: "second-secret-0123456789" });
    expect((await W.runWebhookRetries({ fetch: ep.fetch, now: new Date(t2.getTime() + 17 * MIN) })).delivered).toBe(1);
    r = await row(id);
    expect(r).toMatchObject({ status: "delivered", attempts: 4, lastError: null, nextAttemptAt: null });
    expect(new Set(ep.calls.map((c) => c.body)).size).toBe(1);
    expect(ep.calls.map((c) => c.headers["x-openretain-attempt"])).toEqual(["1", "2", "3", "4"]);
    expect(ep.calls.at(-1)!.headers["x-openretain-signature"]).toBe(W.signBody("second-secret-0123456789", ep.calls[0]!.body));
  });

  it("gives up after the last try, and Retry now sends it again", async () => {
    let now = new Date("2026-12-06T10:00:00Z");
    const ep = endpoint(Array(W.MAX_ATTEMPTS).fill(500));
    const id = (await W.enqueueWebhook(ws, "customer.canceled", { text: "Cancelled" }, { fetch: ep.fetch, now }))!;
    for (let i = 1; i < W.MAX_ATTEMPTS; i++) {
      now = new Date(now.getTime() + W.backoffMs(i) + 1000);
      await W.runWebhookRetries({ fetch: ep.fetch, now });
    }
    expect(await row(id)).toMatchObject({ status: "failed", attempts: W.MAX_ATTEMPTS, nextAttemptAt: null });
    expect(ep.calls).toHaveLength(W.MAX_ATTEMPTS);
    expect(await W.retryDeliveryNow(ws, id, { fetch: endpoint([200]).fetch, now })).toBe("delivered");
    expect((await row(id)).status).toBe("delivered");
    // Another workspace cannot retry it, and a delivered one is not sent again.
    expect(await W.retryDeliveryNow(ws + 999, id)).toBeNull();
    expect(await W.retryDeliveryNow(ws, id)).toBeNull();
    const log = await W.deliveryLog(ws);
    expect(log.map((d) => d.type)).toContain("customer.canceled");
  });

  it("sends a message once when two runs overlap", async () => {
    const t0 = new Date("2026-12-07T10:00:00Z");
    const first = endpoint([500]);
    const id = (await W.enqueueWebhook(ws, "customer.saved", { text: "Saved" }, { fetch: first.fetch, now: t0 }))!;
    const slow = endpoint([]);
    const later = new Date(t0.getTime() + 2 * MIN);
    await Promise.all([W.runWebhookRetries({ fetch: slow.fetch, now: later }), W.runWebhookRetries({ fetch: slow.fetch, now: later })]);
    expect(slow.calls).toHaveLength(1);
    expect((await row(id)).status).toBe("delivered");
  });

  it("stores nothing without an endpoint", async () => {
    const { getDb } = await import("@/db");
    const S = await import("@/db/schema");
    const [w] = await (await getDb()).insert(S.workspaces).values({ name: "No hook" }).returning({ id: S.workspaces.id });
    expect(await W.enqueueWebhook(w!.id, "customer.saved", { text: "x" })).toBeNull();
  });
});
