import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/*
 * WP3 end to end against a real (embedded) Postgres with the demo data in a NON-demo install (SEED_DEMO): API tokens
 * and every /api/v1 route, the MCP endpoint, digest and alert runs with their dedup, and the Stripe webhook log with
 * replay. Route handlers are called directly with NextRequest; mailer and Slack are fakes.
 */
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-wp3-"));
process.env.SEED_DEMO = "true";
process.env.APP_SECRET = "integration-test-secret-0123456789abcdef";
process.env.API_RATE_LIMIT = "12";
delete process.env.DEMO;

type Db = Awaited<ReturnType<typeof import("@/db").getDb>>;
type Schema = typeof import("@/db/schema");
type Tokens = typeof import("@/lib/api/tokens");
let db: Db;
let S: Schema;
let T: Tokens;
let ws: number;
let ownerId: number;
let ip = 0;

const BASE = "http://localhost:3000";
/** Each request comes from its own address, so the per-address limit only bites where a test wants it to. */
function req(url: string, init: { token?: string | null; method?: string; body?: unknown; headers?: Record<string, string>; from?: string } = {}) {
  const headers: Record<string, string> = { "x-forwarded-for": init.from ?? `10.0.${Math.floor(++ip / 250)}.${ip % 250}`, ...init.headers };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${url}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
}

/** A token; by default with both read scopes (what every token could do before scopes). */
async function makeToken(workspaceId: number, createdBy: number | null, name = "test", scopes = "metrics:read,customers:read") {
  const t = T.generateApiToken();
  const [row] = await db.insert(S.apiTokens).values({ workspaceId, name, tokenHash: t.hash, prefix: t.prefix, createdBy, scopes }).returning({ id: S.apiTokens.id });
  return { token: t.token, id: row!.id };
}

async function makeUser(email: string, workspaceId: number, role: "owner" | "admin" | "viewer", opts: { weeklyDigest?: boolean; alertEmails?: boolean } = {}) {
  const [u] = await db.insert(S.users).values({ email, name: email.split("@")[0]!, passwordHash: "x" }).returning({ id: S.users.id });
  await db.insert(S.memberships).values({ userId: u!.id, workspaceId, role, ...opts });
  return u!.id;
}

const fakeMailer = () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  return { sent, mailer: { name: "brevo" as const, send: async (m: { to: string; subject: string; text: string }) => void sent.push(m) } };
};

let token: string;

beforeAll(async () => {
  const { getDb } = await import("@/db");
  db = await getDb();
  S = await import("@/db/schema");
  T = await import("@/lib/api/tokens");
  const [first] = await db.select({ id: S.workspaces.id }).from(S.workspaces).orderBy(S.workspaces.id).limit(1);
  ws = first!.id;
  ownerId = await makeUser("owner@example.com", ws, "owner");
  token = (await makeToken(ws, ownerId, "Claude")).token;
}, 120_000);

// A fresh token per test keeps each test under the per-token limit (API_RATE_LIMIT).
beforeEach(async () => {
  if (ownerId) token = (await makeToken(ws, ownerId)).token;
});

describe("API tokens", () => {
  it("are stored as a SHA-256 hash with a short prefix", async () => {
    const t = await makeToken(ws, ownerId, "Hashed");
    const [row] = await db.select().from(S.apiTokens).where((await import("drizzle-orm")).eq(S.apiTokens.id, t.id));
    expect(row!.tokenHash).toBe(T.hashApiToken(t.token));
    expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(t.token.startsWith(row!.prefix)).toBe(true);
    expect(row!.prefix.length).toBeLessThan(12);
  });

  it("401 without, with a malformed or with an unknown token, and JSON every time", async () => {
    const { GET } = await import("@/app/api/v1/metrics/route");
    for (const t of [null, "nope", `or_${"a".repeat(43)}`]) {
      const res = await GET(req("/api/v1/metrics", { token: t }));
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("work, record the last use, and stop working once revoked", async () => {
    const { GET } = await import("@/app/api/v1/workspace/route");
    const { eq } = await import("drizzle-orm");
    const t = await makeToken(ws, ownerId, "Revoke me");
    const ok = await GET(req("/api/v1/workspace", { token: t.token }));
    expect(ok.status).toBe(200);
    const [used] = await db.select().from(S.apiTokens).where(eq(S.apiTokens.id, t.id));
    expect(used!.lastUsedAt).toBeInstanceOf(Date);
    await db.update(S.apiTokens).set({ revokedAt: new Date() }).where(eq(S.apiTokens.id, t.id));
    expect((await GET(req("/api/v1/workspace", { token: t.token }))).status).toBe(401);
  });

  it("stop working when their creator is made a viewer or leaves", async () => {
    const { GET } = await import("@/app/api/v1/workspace/route");
    const { and, eq } = await import("drizzle-orm");
    const admin = await makeUser("admin@example.com", ws, "admin");
    const t = await makeToken(ws, admin);
    expect((await GET(req("/api/v1/workspace", { token: t.token }))).status).toBe(200);
    await db
      .update(S.memberships)
      .set({ role: "viewer" })
      .where(and(eq(S.memberships.userId, admin), eq(S.memberships.workspaceId, ws)));
    expect((await GET(req("/api/v1/workspace", { token: t.token }))).status).toBe(401);
    await db.delete(S.memberships).where(eq(S.memberships.userId, admin));
    expect((await GET(req("/api/v1/workspace", { token: t.token }))).status).toBe(401);
  });

  it("read only their own workspace", async () => {
    const { GET } = await import("@/app/api/v1/customers/route");
    const [other] = await db.insert(S.workspaces).values({ name: "Other Co" }).returning({ id: S.workspaces.id });
    const otherOwner = await makeUser("other@example.com", other!.id, "owner");
    const t = await makeToken(other!.id, otherOwner);
    const res = await GET(req("/api/v1/customers", { token: t.token }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual([]);
    expect(body.pagination.total).toBe(0);
  });

  it("are rate limited per token (429 with Retry-After), wherever the requests come from", async () => {
    const { GET } = await import("@/app/api/v1/workspace/route");
    const statuses: number[] = [];
    for (let i = 0; i < 14; i++) statuses.push((await GET(req("/api/v1/workspace", { token }))).status);
    expect(statuses.slice(0, 12).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    const res = await GET(req("/api/v1/workspace", { token }));
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("anonymous requests from one address cannot lock out a token from that address (v2 review P1 8)", async () => {
    const { GET } = await import("@/app/api/v1/workspace/route");
    const mcp = await import("@/app/api/mcp/route");
    // Without TRUST_PROXY every client looks the same; here all requests share one address.
    const from = "198.51.100.9";
    const anon: number[] = [];
    for (let i = 0; i < 20; i++) anon.push((await GET(req("/api/v1/workspace", { token: i % 2 ? null : `or_${"b".repeat(43)}`, from }))).status);
    expect(anon.slice(0, 12).every((s) => s === 401)).toBe(true);
    expect(anon.at(-1)).toBe(429);
    expect((await GET(req("/api/v1/workspace", { token, from }))).status).toBe(200);
    expect((await mcp.POST(req("/api/mcp", { method: "POST", token, from, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } }))).status).toBe(200);
  });
});

describe("junk tokens (v2 review round 2, P2 6; round 3, P1 2)", () => {
  it("a flood of unknown tokens from one address never locks out a valid token, even one not used before", async () => {
    const { GET } = await import("@/app/api/v1/workspace/route");
    // A token that has never been used (scenario C of the round 3 review).
    const fresh = await makeToken(ws, ownerId, "fresh");
    // All requests from one address, as on an install without TRUST_PROXY where every client looks the same.
    const from = "198.51.100.78";
    const junk = () => `or_${Math.random().toString(36).slice(2).padEnd(43, "x").slice(0, 43)}`;
    const statuses: number[] = [];
    for (let i = 0; i < 601; i++) statuses.push((await GET(req("/api/v1/workspace", { token: junk(), from }))).status);
    expect(statuses.filter((x) => x === 401).length).toBeGreaterThan(0);
    expect(statuses.at(-1)).toBe(429);
    expect((await GET(req("/api/v1/workspace", { token: fresh.token, from }))).status).toBe(200);
    expect((await GET(req("/api/v1/workspace", { token, from }))).status).toBe(200);
    // Unknown tokens from that address are still refused with 429 (the anonymous bucket), valid ones keep working.
    expect((await GET(req("/api/v1/workspace", { token: junk(), from }))).status).toBe(429);
    expect((await GET(req("/api/v1/workspace", { token: fresh.token, from }))).status).toBe(200);
  });
});

describe("REST endpoints", () => {
  it("workspace", async () => {
    const { GET } = await import("@/app/api/v1/workspace/route");
    const body = await (await GET(req("/api/v1/workspace", { token }))).json();
    expect(body).toMatchObject({ workspace: { id: ws }, apiVersion: "v1", readOnly: true });
    expect(body.reportingCurrency).toMatch(/^[A-Z]{3}$/);
  });

  it("metrics, with the period before, and 400 on a bad range", async () => {
    const { GET } = await import("@/app/api/v1/metrics/route");
    const res = await GET(req("/api/v1/metrics?range=90", { token }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.range.days).toBe(90);
    expect(body.current.saved).toBeGreaterThan(0);
    expect(body.current.mrrKeptCents).toBeGreaterThan(0);
    expect(body.previous).toHaveProperty("canceled");
    expect(body.reasons.length).toBeGreaterThan(0);
    for (const bad of ["range=5", "from=2026-13-01&to=2026-12-01", "from=2026-12-01"]) {
      const r = await GET(req(`/api/v1/metrics?${bad}`, { token }));
      expect(r.status, bad).toBe(400);
      expect((await r.json()).error).toBeTruthy();
    }
  });

  it("why", async () => {
    const { GET } = await import("@/app/api/v1/why/route");
    const body = await (await GET(req("/api/v1/why?range=30", { token }))).json();
    expect(Array.isArray(body.drivers)).toBe(true);
    // Whole cents, as documented (v2 review round 2, P2 8).
    for (const d of body.drivers) expect(Number.isInteger(d.impactCents)).toBe(true);
  });

  it("customers, paginated and filtered, then one customer by id and by Stripe id", async () => {
    const list = await import("@/app/api/v1/customers/route");
    const one = await import("@/app/api/v1/customers/[id]/route");
    const page = await (await list.GET(req("/api/v1/customers?limit=5&page=2", { token }))).json();
    expect(page.data).toHaveLength(5);
    expect(page.pagination).toMatchObject({ page: 2, limit: 5 });
    expect(page.pagination.total).toBeGreaterThan(10);
    const canceled = await (await list.GET(req("/api/v1/customers?status=canceled&limit=200", { token }))).json();
    expect(canceled.data.every((c: { status: string }) => c.status === "canceled")).toBe(true);
    expect((await list.GET(req("/api/v1/customers?limit=500", { token }))).status).toBe(400);
    expect((await list.GET(req("/api/v1/customers?status=weird", { token }))).status).toBe(400);

    const c = page.data[0];
    const byId = await one.GET(req(`/api/v1/customers/${c.id}`, { token }), { params: Promise.resolve({ id: String(c.id) }) });
    expect(byId.status).toBe(200);
    const detail = await byId.json();
    expect(detail.customer.stripeId).toBe(c.stripeId);
    expect(detail).toHaveProperty("timeline");
    const byStripe = await one.GET(req(`/api/v1/customers/${c.stripeId}`, { token }), { params: Promise.resolve({ id: c.stripeId }) });
    expect((await byStripe.json()).customer.id).toBe(c.id);
    const missing = await one.GET(req("/api/v1/customers/999999", { token }), { params: Promise.resolve({ id: "999999" }) });
    expect(missing.status).toBe(404);
  });

  it("at-risk, cancel flows and failed payments", async () => {
    const risk = await import("@/app/api/v1/at-risk/route");
    const flows = await import("@/app/api/v1/cancel-flows/route");
    const failed = await import("@/app/api/v1/failed-payments/route");
    const r = await (await risk.GET(req("/api/v1/at-risk?limit=3", { token }))).json();
    expect(r.data.length).toBeLessThanOrEqual(3);
    expect(r.data[0].risk.score).toBeGreaterThan(0);
    expect(r.summary.total).toBeGreaterThan(0);
    const f = await (await flows.GET(req("/api/v1/cancel-flows?range=90&outcome=saved&limit=10", { token }))).json();
    expect(f.data.length).toBeGreaterThan(0);
    expect(f.data.every((s: { outcome: string }) => s.outcome === "saved")).toBe(true);
    expect((await flows.GET(req("/api/v1/cancel-flows?outcome=maybe", { token }))).status).toBe(400);
    const p = await (await failed.GET(req("/api/v1/failed-payments?status=recovered", { token }))).json();
    expect(p.data.every((x: { status: string }) => x.status === "recovered")).toBe(true);
  });

  it("an unknown path is a JSON 404, not the app's HTML page", async () => {
    const { GET } = await import("@/app/api/v1/[...rest]/route");
    const res = await GET();
    expect(res.status).toBe(404);
    expect((await res.json()).error).toMatch(/endpoint/i);
  });
});

describe("MCP endpoint", () => {
  const rpc = (body: unknown, extra: { token?: string | null; headers?: Record<string, string> } = {}) =>
    req("/api/mcp", { method: "POST", body, token: extra.token === undefined ? token : extra.token, headers: extra.headers });

  it("initialize, tools/list and tools/call", async () => {
    const { POST } = await import("@/app/api/mcp/route");
    const init = await (await POST(rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }))).json();
    expect(init.result.serverInfo.name).toBe("openretain");
    expect(init.result.serverInfo.version).toBe((await import("../package.json")).version);
    expect(init.result.capabilities).toHaveProperty("tools");
    const list = await (await POST(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }))).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toContain("get_metrics");
    const call = await (await POST(rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_metrics", arguments: { range: 30 } } }))).json();
    expect(call.result.isError).toBeFalsy();
    expect(JSON.parse(call.result.content[0].text)).toHaveProperty("current");
    const bad = await (await POST(rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_metrics", arguments: { range: 5 } } }))).json();
    expect(bad.result.isError).toBe(true);
  });

  it("202 for a notification, 401 without a token, 403 from another origin, 405 for GET", async () => {
    const route = await import("@/app/api/mcp/route");
    expect((await route.POST(rpc({ jsonrpc: "2.0", method: "notifications/initialized" }))).status).toBe(202);
    expect((await route.POST(rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: null }))).status).toBe(401);
    expect((await route.POST(rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { headers: { origin: "https://evil.example" } }))).status).toBe(403);
    expect((await route.GET()).status).toBe(405);
  });
});

describe("token scopes", () => {
  it("a metrics:read token reads aggregates only: every customer-level endpoint answers 403 naming the scope", async () => {
    const agg = await makeToken(ws, ownerId, "Aggregate only", "metrics:read");
    for (const [path, mod] of [
      ["/api/v1/workspace", "@/app/api/v1/workspace/route"],
      ["/api/v1/metrics?range=30", "@/app/api/v1/metrics/route"],
      ["/api/v1/why?range=30", "@/app/api/v1/why/route"],
    ] as const) {
      const { GET } = await import(/* @vite-ignore */ mod);
      expect((await GET(req(path, { token: agg.token }))).status, path).toBe(200);
    }
    for (const [path, mod] of [
      ["/api/v1/customers", "@/app/api/v1/customers/route"],
      ["/api/v1/at-risk", "@/app/api/v1/at-risk/route"],
      ["/api/v1/cancel-flows", "@/app/api/v1/cancel-flows/route"],
      ["/api/v1/failed-payments", "@/app/api/v1/failed-payments/route"],
    ] as const) {
      const { GET } = await import(/* @vite-ignore */ mod);
      const res = await GET(req(path, { token: agg.token }));
      expect(res.status, path).toBe(403);
      expect((await res.json()).error).toMatch(/customers:read/);
      expect(res.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    }
    const one = await import("@/app/api/v1/customers/[id]/route");
    expect((await one.GET(req("/api/v1/customers/1", { token: agg.token }), { params: Promise.resolve({ id: "1" }) })).status).toBe(403);
    // The same endpoints answer a token with customers:read.
    const full = await makeToken(ws, ownerId, "Full read");
    expect((await (await import("@/app/api/v1/customers/route")).GET(req("/api/v1/customers", { token: full.token }))).status).toBe(200);
  });

  it("MCP: a metrics:read token sees and calls the aggregate tools only", async () => {
    const agg = await makeToken(ws, ownerId, "MCP aggregate", "metrics:read");
    const { POST } = await import("@/app/api/mcp/route");
    const rpc = (body: unknown, t: string) => POST(req("/api/mcp", { method: "POST", body, token: t }));
    const list = await (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, agg.token)).json();
    expect(list.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(["explain_churn_change", "get_metrics", "get_workspace"]);
    const call = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_customers", arguments: {} } }, agg.token)).json();
    expect(JSON.stringify(call)).not.toContain("@");
    expect(call.error ?? call.result?.isError).toBeTruthy();
    const full = await makeToken(ws, ownerId, "MCP full");
    const all = await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/list" }, full.token)).json();
    expect(all.result.tools).toHaveLength(8);
  });

  it("new tokens get metrics:read unless more is ticked; scopes parse strictly", async () => {
    expect(T.parseScopes("metrics:read, customers:read,admin")).toEqual(["metrics:read", "customers:read"]);
    expect(T.parseScopes(null)).toEqual([]);
    const t = T.generateApiToken();
    const [row] = await db.insert(S.apiTokens).values({ workspaceId: ws, name: "column default", tokenHash: t.hash, prefix: t.prefix, createdBy: ownerId }).returning({ scopes: S.apiTokens.scopes });
    expect(row!.scopes).toBe("metrics:read");
    expect(T.DEFAULT_SCOPES).toEqual(["metrics:read"]);
  });
});

describe("usage signals", () => {
  const post = async (path: string, token: string, body: unknown) => {
    const { POST } = await import("@/app/api/v1/customers/[id]/signals/route");
    const id = path.split("/")[4]!;
    return POST(req(path, { method: "POST", token, body }), { params: Promise.resolve({ id }) });
  };

  it("need the signals:write scope; a read token gets 403 and writes nothing", async () => {
    const [c] = await db.select().from(S.customers).where(eq(S.customers.workspaceId, ws)).limit(1);
    const read = await makeToken(ws, ownerId, "Read only");
    const res = await post(`/api/v1/customers/${c!.id}/signals`, read.token, { health_score: 10 });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/signals:write/);
    const [after] = await db.select().from(S.customers).where(eq(S.customers.id, c!.id));
    expect(after!.healthScore).toBeNull();
  });

  it("store the signals by id or Stripe id, raise the at-risk score, and answer the new score without personal data", async () => {
    const writer = await makeToken(ws, ownerId, "Product usage feed", "signals:write");
    const [c] = await db
      .select()
      .from(S.customers)
      .where(and(eq(S.customers.workspaceId, ws), eq(S.customers.status, "active")))
      .limit(1);
    const before = (await (await import("@/lib/retention/facts")).riskInputs(ws, c!.id))[0]!;
    const { riskScore } = await import("@/lib/retention/risk");
    const was = riskScore(before.input, new Date()).score;
    const lastActive = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const res = await post(`/api/v1/customers/${c!.stripeId}/signals`, writer.token, { last_active_at: lastActive, usage_trend: -0.6, health_score: 25 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.customer).toEqual({ id: c!.id, stripeId: c!.stripeId });
    expect(body.signals).toMatchObject({ lastActiveAt: lastActive, usageTrend: -0.6, healthScore: 25 });
    expect(body.risk.score).toBe(Math.min(100, was + 30));
    expect(JSON.stringify(body)).not.toContain("@");
    // A field left out keeps its value; null clears it.
    expect((await post(`/api/v1/customers/${c!.id}/signals`, writer.token, { health_score: null })).status).toBe(200);
    const [row] = await db.select().from(S.customers).where(eq(S.customers.id, c!.id));
    expect(row).toMatchObject({ healthScore: null, usageTrend: -0.6 });
    // The token cannot read with it.
    const { GET } = await import("@/app/api/v1/customers/route");
    expect((await GET(req("/api/v1/customers", { token: writer.token }))).status).toBe(403);
  });

  it("refuse bad bodies, unknown customers and other workspaces' customers", async () => {
    const writer = await makeToken(ws, ownerId, "Feed 2", "signals:write");
    const [c] = await db.select().from(S.customers).where(eq(S.customers.workspaceId, ws)).limit(1);
    for (const bad of [{}, { health_score: 101 }, { usage_trend: -2 }, { last_active_at: "yesterday" }, { last_active_at: new Date(Date.now() + 86_400_000).toISOString() }, { extra: 1, health_score: 5 }]) {
      const r = await post(`/api/v1/customers/${c!.id}/signals`, writer.token, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await post("/api/v1/customers/cus_nobody12345/signals", writer.token, { health_score: 5 })).status).toBe(404);
    const [other] = await db.insert(S.workspaces).values({ name: "Other" }).returning({ id: S.workspaces.id });
    const [foreign] = await db.insert(S.customers).values({ workspaceId: other!.id, stripeId: "cus_foreignsig1", email: "x@example.com" }).returning({ id: S.customers.id });
    expect((await post(`/api/v1/customers/${foreign!.id}/signals`, writer.token, { health_score: 5 })).status).toBe(404);
  });
});

describe("tokens made without accounts (v2 review P2 20)", () => {
  it("stop working once accounts exist", async () => {
    const t = await makeToken(ws, null, "From open mode");
    const { GET } = await import("@/app/api/v1/metrics/route");
    expect((await GET(req("/api/v1/metrics?range=30", { token: t.token }))).status).toBe(401);
  });
});

describe("weekly digest", () => {
  it("goes to opted-in members once per week, inside the send window only", async () => {
    const { runDigests } = await import("@/lib/notify/send");
    const { and, eq } = await import("drizzle-orm");
    await makeUser("digest@example.com", ws, "viewer", { weeklyDigest: true });
    const { sent, mailer } = fakeMailer();
    const monday = new Date("2026-12-07T08:00:00Z");
    expect((await runDigests(new Date("2026-12-11T08:00:00Z"), { mailer })).skipped[0]).toMatch(/send window/);
    const first = await runDigests(monday, { mailer, publicUrl: "https://retain.example.com" });
    expect(first.sent).toBeGreaterThanOrEqual(1);
    const mine = sent.filter((m) => m.to === "digest@example.com");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.subject).toMatch(/^OpenRetain: /);
    expect(mine[0]!.text).toContain("https://retain.example.com");
    await runDigests(new Date("2026-12-07T09:00:00Z"), { mailer });
    expect(sent.filter((m) => m.to === "digest@example.com")).toHaveLength(1);
    const [row] = await db
      .select()
      .from(S.notifications)
      .where(and(eq(S.notifications.workspaceId, ws), eq(S.notifications.dedupKey, "digest:2026-W49")));
    expect(row!.status).toBe("sent");
  });

  it("is tried again when every delivery failed, at most three times", async () => {
    const { runDigests } = await import("@/lib/notify/send");
    const { and, eq } = await import("drizzle-orm");
    const failing = { name: "brevo" as const, send: async () => Promise.reject(new Error("mail provider down")) };
    const monday = new Date("2026-12-14T08:00:00Z");
    for (let i = 0; i < 5; i++) await runDigests(new Date(monday.getTime() + i * 3_600_000), { mailer: failing });
    const [row] = await db
      .select()
      .from(S.notifications)
      .where(and(eq(S.notifications.workspaceId, ws), eq(S.notifications.dedupKey, "digest:2026-W50")));
    expect(row!.status).toBe("failed");
    expect(row!.attempts).toBe(3);
    expect(row!.deliveries[0]!.error).toMatch(/mail provider down/);
  });
});

describe("alerts", () => {
  it("send a high-MRR cancellation once, to members who turned alert emails on", async () => {
    const { runAlerts } = await import("@/lib/notify/send");
    const { eq } = await import("drizzle-orm");
    const [w] = await db.insert(S.workspaces).values({ name: "Alert Co" }).returning({ id: S.workspaces.id });
    await makeUser("alerts@example.com", w!.id, "owner", { alertEmails: true });
    await makeUser("quiet@example.com", w!.id, "admin");
    const now = new Date();
    await db.insert(S.customers).values([
      { workspaceId: w!.id, stripeId: "cus_bigspender", name: "Big Spender GmbH", mrrCents: 90_000, currency: "USD", status: "canceled", canceledAt: new Date(now.getTime() - 3_600_000) },
      { workspaceId: w!.id, stripeId: "cus_small", name: "Small Shop", mrrCents: 2_000, currency: "USD", status: "canceled", canceledAt: new Date(now.getTime() - 3_600_000) },
    ]);
    const slackCalls: string[] = [];
    const deps = { ...fakeMailer(), slack: async (_u: string, t: string) => void slackCalls.push(t) };
    const first = await runAlerts(now, { mailer: deps.mailer, slack: deps.slack });
    const mine = deps.sent.filter((m) => m.to.endsWith("@example.com") && m.subject.includes("Big Spender"));
    expect(mine.map((m) => m.to)).toEqual(["alerts@example.com"]);
    expect(mine[0]!.text).toContain("$900");
    expect(deps.sent.some((m) => m.subject.includes("Small Shop"))).toBe(false);
    expect(first.fired).toBeGreaterThanOrEqual(1);
    await runAlerts(new Date(now.getTime() + 3_600_000), { mailer: deps.mailer, slack: deps.slack });
    expect(deps.sent.filter((m) => m.subject.includes("Big Spender"))).toHaveLength(1);
    const log = await db.select().from(S.notifications).where(eq(S.notifications.workspaceId, w!.id));
    expect(log.filter((n) => n.alertKind === "high_mrr_cancel")).toHaveLength(1);
    expect(slackCalls).toEqual([]); // no Slack connected for this workspace
  });

  it("escape customer text in every Slack message (v2 review P1 7)", async () => {
    const { runAlerts } = await import("@/lib/notify/send");
    const { saveConnection } = await import("@/lib/connections");
    const { notify } = await import("@/lib/retention/service");
    const [w] = await db.insert(S.workspaces).values({ name: "Slack Co" }).returning({ id: S.workspaces.id });
    await saveConnection(w!.id, "slack", { webhookUrl: "https://hooks.slack.com/services/T000/B000/xyz" });
    await db.insert(S.customers).values({ workspaceId: w!.id, stripeId: "cus_evil", name: "<!channel> <https://evil.example|Fix billing> @here", mrrCents: 90_000, currency: "USD", status: "canceled", canceledAt: new Date(Date.now() - 3_600_000) });
    const slackCalls: string[] = [];
    await runAlerts(new Date(), { mailer: null, slack: async (_u: string, t: string) => void slackCalls.push(t) });
    expect(slackCalls.length).toBeGreaterThan(0);
    for (const t of slackCalls) {
      expect(t).not.toMatch(/<!|<https?:|@here\b/);
      expect(t).toContain("&lt;!channel&gt;");
    }
    const posted: string[] = [];
    await notify(w!.id, "customer.canceled", { text: 'A customer cancelled: "<!here> pay at <https://evil.example|stripe.com>"' }, async (_url, init) => {
      posted.push(JSON.parse(String(init?.body)).text);
      return new Response("ok");
    });
    expect(posted).toHaveLength(1);
    expect(posted[0]).not.toMatch(/<!|<https?:/);
    expect(posted[0]).toContain("&lt;!here&gt;");
  });

  it("retry only the failed deliveries of a partly sent message, and a message a crashed run left sending (v2 review P2 14)", async () => {
    const { claimMessage, runAlerts } = await import("@/lib/notify/send");
    const { saveConnection } = await import("@/lib/connections");
    const { and, eq } = await import("drizzle-orm");
    const [w] = await db.insert(S.workspaces).values({ name: "Retry Co" }).returning({ id: S.workspaces.id });
    await makeUser("retry@example.com", w!.id, "owner", { alertEmails: true });
    await saveConnection(w!.id, "slack", { webhookUrl: "https://hooks.slack.com/services/T000/B000/retry" });
    const now = new Date();
    await db.insert(S.customers).values({ workspaceId: w!.id, stripeId: "cus_retry", name: "Retry Big", mrrCents: 90_000, currency: "USD", status: "canceled", canceledAt: new Date(now.getTime() - 3_600_000) });
    const { sent, mailer } = fakeMailer();
    let slackUp = false;
    const slackCalls: string[] = [];
    const slack = async (_u: string, t: string) => {
      if (!slackUp) throw new Error("Slack answered HTTP 500");
      slackCalls.push(t);
    };
    await runAlerts(now, { mailer, slack });
    const mine = () => sent.filter((m) => m.to === "retry@example.com" && m.subject.includes("Retry Big"));
    expect(mine()).toHaveLength(1);
    const row = async () => (await db.select().from(S.notifications).where(and(eq(S.notifications.workspaceId, w!.id), eq(S.notifications.alertKind, "high_mrr_cancel"))))[0]!;
    expect((await row()).status).toBe("partial");
    slackUp = true;
    await runAlerts(new Date(now.getTime() + 3_600_000), { mailer, slack });
    expect(mine()).toHaveLength(1); // the email is not sent twice
    expect(slackCalls.filter((t) => t.includes("Retry Big"))).toHaveLength(1);
    expect(await row()).toMatchObject({ status: "sent", attempts: 2 });
    expect((await row()).deliveries.map((x) => `${x.channel}:${x.ok}`).sort()).toEqual(["email:true", "slack:true"]);

    // A run that crashed after the claim: handed out again only after ten minutes.
    const msg = { kind: "alert" as const, alertKind: "test_stuck", key: "stuck:1", subject: "s", body: "b" };
    const t0 = new Date();
    expect(await claimMessage(w!.id, msg, t0)).toMatchObject({ done: [] });
    expect(await claimMessage(w!.id, msg, new Date(t0.getTime() + 5 * 60_000))).toBeNull();
    expect(await claimMessage(w!.id, msg, new Date(t0.getTime() + 11 * 60_000))).not.toBeNull();
    expect(await claimMessage(w!.id, msg, new Date(t0.getTime() + 12 * 60_000))).toBeNull();
  });

  it("send no second cancellation alert when the flow decision was about the subscription that ended, however long before (v2 review P2 17)", async () => {
    const { alertFacts } = await import("@/lib/notify/send");
    const [w] = await db.insert(S.workspaces).values({ name: "Annual Co" }).returning({ id: S.workspaces.id });
    const now = new Date();
    const ended = new Date(now.getTime() - 3_600_000);
    const decidedAt = new Date(now.getTime() - 200 * 86_400_000);
    const [a, b] = await db
      .insert(S.customers)
      .values([
        { workspaceId: w!.id, stripeId: "cus_annual_flow", name: "Annual Flow", mrrCents: 90_000, currency: "USD", status: "canceled", canceledAt: ended, endedSubscriptionId: "sub_annual_1" },
        { workspaceId: w!.id, stripeId: "cus_annual_other", name: "Annual Other", mrrCents: 90_000, currency: "USD", status: "canceled", canceledAt: ended, endedSubscriptionId: "sub_annual_2" },
      ])
      .returning({ id: S.customers.id });
    await db.insert(S.cancelSessions).values([
      { id: "a".repeat(32), workspaceId: w!.id, customerId: a!.id, subscriptionId: "sub_annual_1", mrrCents: 90_000, currency: "USD", outcome: "canceled", startedAt: decidedAt, completedAt: decidedAt },
      // A decision about another, older subscription does not hide this one.
      { id: "b".repeat(32), workspaceId: w!.id, customerId: b!.id, subscriptionId: "sub_annual_old", mrrCents: 90_000, currency: "USD", outcome: "canceled", startedAt: decidedAt, completedAt: decidedAt },
    ]);
    const facts = await alertFacts(w!.id, now);
    const viaStripe = facts.cancels.filter((c) => c.via === "stripe").map((c) => c.name);
    expect(viaStripe).toEqual(["Annual Other"]);
  });

  it("respect a rule that is off and a higher threshold", async () => {
    const { runAlerts } = await import("@/lib/notify/send");
    const [w] = await db.insert(S.workspaces).values({ name: "Rules Co" }).returning({ id: S.workspaces.id });
    await makeUser("rules@example.com", w!.id, "owner", { alertEmails: true });
    await db.insert(S.alertRules).values({ workspaceId: w!.id, kind: "high_mrr_cancel", enabled: true, threshold: 1000, slack: true, email: true });
    await db.insert(S.customers).values({ workspaceId: w!.id, stripeId: "cus_mid", name: "Mid Size", mrrCents: 90_000, currency: "USD", status: "canceled", canceledAt: new Date(Date.now() - 3_600_000) });
    const { sent, mailer } = fakeMailer();
    await runAlerts(new Date(), { mailer });
    expect(sent.filter((m) => m.to === "rules@example.com")).toEqual([]);
  });

  it("never send in the demo unless a sender is injected", async () => {
    const { env } = await import("@/lib/env");
    const { runAlerts, runDigests } = await import("@/lib/notify/send");
    const was = env.demo;
    (env as { demo: boolean }).demo = true;
    try {
      expect((await runAlerts()).skipped).toEqual(["demo mode"]);
      expect((await runDigests()).skipped).toEqual(["demo mode"]);
    } finally {
      (env as { demo: boolean }).demo = was;
    }
  });
});

describe("a mail key without MAIL_FROM (v2 review P2 15)", () => {
  it("is reported by the cron jobs and the Emails page instead of stopping them", async () => {
    const KEY = "BREVO_API_KEY";
    const before = { key: process.env[KEY], from: process.env.MAIL_FROM };
    process.env[KEY] = "placeholder-not-a-real-value";
    delete process.env.MAIL_FROM;
    try {
      const svc = await import("@/lib/retention/service");
      expect((await svc.runDunning(new Date(), "https://x.example")).skipped.join(" ")).toMatch(/MAIL_FROM/);
      expect((await svc.runLifecycle(new Date())).skipped.join(" ")).toMatch(/MAIL_FROM/);
      const { runAsViewer } = await import("@/lib/auth");
      const data = await import("@/lib/data");
      const viewer = { kind: "user" as const, user: { id: ownerId, email: "o@example.com", name: "O", totpEnabled: false }, role: "owner" as const, workspaceId: ws, workspaceName: "W", workspaces: [{ id: ws, name: "W", role: "owner" as const }], canEdit: true, isOwner: true, sessionId: null };
      const lc = await runAsViewer(viewer, () => data.lifecycleData());
      expect(lc.setup.join(" ")).toMatch(/MAIL_FROM/);
    } finally {
      if (before.key === undefined) delete process.env[KEY];
      else process.env[KEY] = before.key;
      if (before.from !== undefined) process.env.MAIL_FROM = before.from;
    }
  });
});

describe("Stripe webhook log", () => {
  beforeAll(async () => {
    // A paying customer: an invoice alone never adds one (v2 review round 4, P1 1).
    await db.insert(S.customers).values({ workspaceId: ws, stripeId: "cus_wp3_new", name: "WP3 New", email: "wp3@example.com", status: "active", mrrCents: 4900, priceId: "price_team_m" });
  });

  it("logs processed and ignored events without their payload", async () => {
    const { processStripeEvent } = await import("@/lib/retention/webhook-log");
    const { and, eq } = await import("drizzle-orm");
    await processStripeEvent(ws, { id: "evt_ignored_1", type: "charge.refunded", data: { object: {} } });
    await processStripeEvent(ws, { id: "evt_paid_1", type: "invoice.payment_failed", data: { object: { id: "in_t1", customer: "cus_wp3_new", subscription: "sub_1", amount_due: 4900, currency: "usd" } } });
    const rows = await db
      .select()
      .from(S.stripeEvents)
      .where(and(eq(S.stripeEvents.workspaceId, ws)));
    const byId = new Map(rows.map((r) => [r.eventId, r]));
    expect(byId.get("evt_ignored_1")).toMatchObject({ status: "ignored", payload: null });
    expect(byId.get("evt_paid_1")).toMatchObject({ status: "processed", result: "failed payment recorded", payload: null });
  });

  it("keeps a failed event's payload, counts Stripe's retries, and replays it once fixed", async () => {
    const { processStripeEvent, replayStripeEvent, ReplayError } = await import("@/lib/retention/webhook-log");
    const { and, eq } = await import("drizzle-orm");
    const broken = { id: "evt_broken_1", type: "invoice.payment_failed", data: {} } as unknown as Parameters<typeof processStripeEvent>[1];
    await expect(processStripeEvent(ws, broken)).rejects.toThrow();
    await expect(processStripeEvent(ws, broken)).rejects.toThrow();
    const find = async () =>
      (
        await db
          .select()
          .from(S.stripeEvents)
          .where(and(eq(S.stripeEvents.workspaceId, ws), eq(S.stripeEvents.eventId, "evt_broken_1")))
      )[0]!;
    const failed = await find();
    expect(failed).toMatchObject({ status: "failed", attempts: 2 });
    expect(failed.error).toBeTruthy();
    expect(failed.payload).toMatchObject({ id: "evt_broken_1" });

    const again = await replayStripeEvent(ws, failed.id);
    expect(again.ok).toBe(false);
    expect(await find()).toMatchObject({ status: "failed", replayStatus: "failed", attempts: 3 });

    // The cause is fixed (here: the stored payload), the replay goes through and the payload is dropped.
    await db
      .update(S.stripeEvents)
      .set({ payload: { id: "evt_broken_1", type: "invoice.payment_failed", data: { object: { id: "in_t2", customer: "cus_wp3_new", subscription: "sub_1", amount_due: 4900, currency: "usd" } } } })
      .where(eq(S.stripeEvents.id, failed.id));
    const ok = await replayStripeEvent(ws, failed.id);
    expect(ok).toMatchObject({ ok: true });
    expect(await find()).toMatchObject({ status: "processed", replayStatus: "ok", payload: null, error: null });

    await expect(replayStripeEvent(ws, failed.id)).rejects.toBeInstanceOf(ReplayError);
    const [other] = await db.insert(S.workspaces).values({ name: "Not yours" }).returning({ id: S.workspaces.id });
    await expect(replayStripeEvent(other!.id, failed.id)).rejects.toThrow(/not in this workspace/);
  });

  it("does not run an event twice, and keeps only the fields the handlers read (v2 review P2 13)", async () => {
    const { processStripeEvent, minimalEvent } = await import("@/lib/retention/webhook-log");
    const { and, eq } = await import("drizzle-orm");
    const e = { id: "evt_dup_1", type: "invoice.payment_failed", created: 1_800_000_000, data: { object: { id: "in_dup", customer: "cus_wp3_new", subscription: "sub_1", amount_due: 4900, currency: "usd" } } };
    expect(await processStripeEvent(ws, e)).toBe("failed payment recorded");
    expect(await processStripeEvent(ws, e)).toMatch(/^duplicate/);
    const [row] = await db.select().from(S.stripeEvents).where(and(eq(S.stripeEvents.workspaceId, ws), eq(S.stripeEvents.eventId, "evt_dup_1")));
    expect(row).toMatchObject({ status: "processed", attempts: 2, customerRef: "cus_wp3_new" });
    expect(row!.eventCreatedAt?.getTime()).toBe(1_800_000_000_000);
    const kept = minimalEvent({ id: "evt_x", type: "invoice.payment_failed", data: { object: { id: "in_1", customer: "cus_1", customer_email: "a@b.c", customer_address: { line1: "1 Main St" }, lines: { data: [{ description: "secret" }] }, amount_due: 100 } } });
    expect(JSON.stringify(kept)).not.toContain("Main St");
    expect(JSON.stringify(kept)).not.toContain("secret");
    expect(kept).toMatchObject({ data: { object: { id: "in_1", customer: "cus_1", amount_due: 100 } } });
  });

  it("alerts name a failed event but never quote its error text", async () => {
    const { evaluateAlerts, rulesWithDefaults } = await import("@/lib/notify/alerts");
    const fired = evaluateAlerts(rulesWithDefaults([]), {
      now: new Date(), currency: "USD", workspace: "W", cancels: [], week: { saved: 0, canceled: 0 }, prevWeek: { saved: 0, canceled: 0 }, failed24h: 0, failedPrev28d: 0, lastWebhookAt: new Date(), webhookExpected: true,
      failedEvents: [{ eventId: "evt_1", type: "invoice.paid", error: 'insert into "customers" values (\'jane@example.com\')', receivedAt: new Date() }],
    });
    expect(fired).toHaveLength(1);
    expect(fired[0]!.text).not.toContain("jane@example.com");
    expect(fired[0]!.text).toContain("evt_1");
  });

  it("the last webhook time counts the log", async () => {
    const { lastWebhookAt } = await import("@/lib/notify/send");
    const at = await lastWebhookAt(ws);
    expect(Date.now() - at!.getTime()).toBeLessThan(60_000);
  });
});

describe("cancel-session ids never leave the server (v2 review P0)", () => {
  /** Every string in a JSON value. */
  const strings = (v: unknown, out: string[] = []): string[] => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, out);
    else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out);
    return out;
  };
  /** Strings anywhere in the value that drive the public flow page (answer, accept, cancel). */
  async function credentials(v: unknown): Promise<string[]> {
    const { loadSession } = await import("@/lib/retention/service");
    const found: string[] = [];
    for (const s of new Set(strings(v))) if (/^(pv_)?[A-Za-z0-9_-]{32}$/.test(s) && (await loadSession(s))) found.push(s);
    return found;
  }

  let sessionId: string;
  let customerId: number;
  let stripeId: string;
  beforeAll(async () => {
    const { newToken } = await import("@/lib/retention/signing");
    const [c] = await db.select().from(S.customers).where((await import("drizzle-orm")).eq(S.customers.workspaceId, ws)).limit(1);
    customerId = c!.id;
    stripeId = c!.stripeId;
    sessionId = newToken();
    // An open session (started now, no decision), with feedback, as a customer leaves it while choosing.
    await db.insert(S.cancelSessions).values({ id: sessionId, workspaceId: ws, customerId, subscriptionId: "sub_p0test", mrrCents: 4900, currency: "USD", reasonId: "price", feedback: "too pricey", offerId: "discount", offerKind: "discount", offerShown: true });
  });

  it("alert dedup keys (shown in the /api/cron answer) carry the public ref, never the session id (v2 review round 2, P2 10)", async () => {
    const { runAlerts } = await import("@/lib/notify/send");
    const { eq } = await import("drizzle-orm");
    const [w] = await db.insert(S.workspaces).values({ name: "Ref Co" }).returning({ id: S.workspaces.id });
    await makeUser("refs@example.com", w!.id, "owner", { alertEmails: true });
    const [c] = await db.insert(S.customers).values({ workspaceId: w!.id, stripeId: "cus_ref_big", name: "Ref Big", mrrCents: 90_000, currency: "USD", status: "canceled" }).returning({ id: S.customers.id });
    const { newToken } = await import("@/lib/retention/signing");
    const id = newToken();
    await db.insert(S.cancelSessions).values({ id, workspaceId: w!.id, customerId: c!.id, subscriptionId: "sub_ref", mrrCents: 90_000, currency: "USD", outcome: "canceled", completedAt: new Date(Date.now() - 60_000) });
    await runAlerts(new Date(), { mailer: fakeMailer().mailer });
    const keys = (await db.select().from(S.notifications).where(eq(S.notifications.workspaceId, w!.id))).map((n) => n.dedupKey);
    const { sessionRef } = await import("@/lib/retention/facts");
    expect(keys).toContain(`high_mrr_cancel:s${sessionRef(id)}`);
    expect(keys.join(" ")).not.toContain(id);
  });

  it("the read API and MCP show a public ref, never an id that works on the flow page", async () => {
    const flows = await import("@/app/api/v1/cancel-flows/route");
    const one = await import("@/app/api/v1/customers/[id]/route");
    const open = await (await flows.GET(req("/api/v1/cancel-flows?outcome=open&range=7", { token }))).json();
    expect(open.data.length).toBeGreaterThan(0);
    expect(open.data[0].ref).toMatch(/^[0-9a-f]{16}$/);
    expect(open.data[0]).not.toHaveProperty("id");
    const all = await (await flows.GET(req("/api/v1/cancel-flows?range=365&limit=200", { token }))).json();
    const cust = await (await one.GET(req(`/api/v1/customers/${stripeId}`, { token }), { params: Promise.resolve({ id: stripeId }) })).json();
    expect(cust.cancelAttempts.length).toBeGreaterThan(0);
    const { POST } = await import("@/app/api/mcp/route");
    const call = async (name: string, args: Record<string, unknown>) =>
      (await (await POST(req("/api/mcp", { method: "POST", token, body: { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } } }))).json()).result.content[0].text;
    const mcp = [await call("list_cancel_attempts", { outcome: "open", range: 7 }), await call("get_customer", { id: stripeId })];
    const text = JSON.stringify([open, all, cust, mcp]);
    expect(text).not.toContain(sessionId);
    expect(await credentials([open, all, cust, mcp.map((t) => JSON.parse(t))])).toEqual([]);
  });

  it("a viewer's pages get no session id either (Overview, Feedback, customer, cancel flows)", async () => {
    const { runAsViewer } = await import("@/lib/auth");
    const data = await import("@/lib/data");
    const { presetRange } = await import("@/lib/range");
    const viewer = { kind: "user" as const, user: { id: ownerId, email: "v@example.com", name: "V", totpEnabled: false }, role: "viewer" as const, workspaceId: ws, workspaceName: "W", workspaces: [{ id: ws, name: "W", role: "viewer" as const }], canEdit: false, isOwner: false, sessionId: null };
    const loaded = await runAsViewer(viewer, async () => {
      const range = presetRange(7);
      return [await data.retentionOverview(range), await data.feedbackData(presetRange(365), "", ""), await data.getCustomer(customerId), await data.listCancelSessions(range, "open", 1, 200), await data.whyData(range)];
    });
    expect(JSON.stringify(loaded)).not.toContain(sessionId);
    expect(await credentials(JSON.parse(JSON.stringify(loaded)))).toEqual([]);
  });

  it("the public ref does not drive the flow", async () => {
    const { loadSession } = await import("@/lib/retention/service");
    const { sessionRef } = await import("@/lib/retention/facts");
    const ref = sessionRef(sessionId);
    expect(await loadSession(ref)).toBeNull();
    const { cancelAction, acceptAction } = await import("@/app/flow/actions");
    await expect(cancelAction(ref)).resolves.toMatchObject({ error: expect.any(String) });
    await expect(acceptAction(ref)).resolves.toMatchObject({ error: expect.any(String) });
    const [row] = await db.select().from(S.cancelSessions).where((await import("drizzle-orm")).eq(S.cancelSessions.id, sessionId));
    expect(row!.outcome).toBeNull();
  });
});

describe("Stripe customer import (v2 review P1 4)", () => {
  const item = (price: string, product: string, amount: number, interval = "month") => ({ id: `si_${price}`, quantity: 2, price: { id: price, nickname: null, product, unit_amount: amount, currency: "usd", recurring: { interval, interval_count: 1 } } });
  const rawSub = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    status: "active",
    start_date: 1_700_000_000,
    trial_end: null,
    cancel_at_period_end: false,
    discounts: [{ id: "di_1", end: 1_900_000_000, coupon: { percent_off: 50 } }],
    default_payment_method: null,
    items: { data: [item("price_s_team", "prod_team", 5000)] },
    ...over,
  });
  const page1 = {
    has_more: true,
    data: [
      { id: "cus_sync_a", email: "a@sync.test", name: "Sync A", created: 1_690_000_000, invoice_settings: { default_payment_method: { id: "pm_a", card: { exp_month: 4, exp_year: 2030 } } }, subscriptions: { data: [rawSub("sub_a")] } },
      { id: "cus_sync_none", email: "none@sync.test", name: "Never paid", created: 1_690_000_000, subscriptions: { data: [] } },
      { id: "cus_sync_gone", email: "gone@sync.test", name: "Gone", created: 1_690_000_000, subscriptions: { data: [rawSub("sub_g", { status: "canceled" })] } },
    ],
  };
  const page2 = {
    has_more: false,
    data: [{ id: "cus_sync_b", email: "b@sync.test", name: "Sync B", created: 1_690_000_000, subscriptions: { data: [rawSub("sub_b", { discounts: [], items: { data: [item("price_s_pro", "prod_pro", 120000, "year")] } })] } }],
  };
  function fakeStripe() {
    const calls: string[] = [];
    const fetch = async (url: string) => {
      const u = decodeURIComponent(url);
      calls.push(u);
      let body: unknown = {};
      if (u.includes("/v1/customers?")) body = u.includes("starting_after=cus_sync_gone") ? page2 : page1;
      if (u.includes("/v1/products?")) body = { data: [{ id: "prod_team", name: "Team" }, { id: "prod_pro", name: "Pro" }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    return { calls, fetch };
  }
  let w: number;
  const row = async (stripeId: string) => {
    const { and, eq } = await import("drizzle-orm");
    return (await db.select().from(S.customers).where(and(eq(S.customers.workspaceId, w), eq(S.customers.stripeId, stripeId))))[0];
  };
  beforeAll(async () => {
    const [x] = await db.insert(S.workspaces).values({ name: "Sync Co" }).returning({ id: S.workspaces.id });
    w = x!.id;
    // Known before the import: "gone" was active here, but has no live subscription in Stripe any more.
    await db.insert(S.customers).values({ workspaceId: w, stripeId: "cus_sync_gone", name: "Gone", email: "gone@sync.test", status: "active", mrrCents: 900 });
  });

  it("pages through every customer, a batch per run, and continues from the saved cursor", async () => {
    const { RestStripe } = await import("@/lib/stripe");
    const { syncStripeCustomers, stripeSyncState } = await import("@/lib/retention/sync");
    const f = fakeStripe();
    const stripe = new RestStripe("rk_test_abcdefghijkl", f.fetch);
    const first = await syncStripeCustomers(w, { stripe, maxPages: 1 });
    expect(first).toMatchObject({ status: "partial", pages: 1 });
    expect((await stripeSyncState(w))!.cursor).toBe("cus_sync_gone");
    const a = (await row("cus_sync_a"))!;
    expect(a).toMatchObject({ status: "active", plan: "Team", priceId: "price_s_team", interval: "month", quantity: 2, cardExpMonth: 4, cardExpYear: 2030, mrrCents: 5000 });
    expect(a.discountEndsAt?.getTime()).toBe(1_900_000_000_000);
    expect(a.customerSince?.getTime()).toBe(1_700_000_000_000);
    expect(await row("cus_sync_none")).toBeUndefined();
    // No live subscription left: canceled, but with no cancellation date, so the import never triggers a win-back.
    expect(await row("cus_sync_gone")).toMatchObject({ status: "canceled", canceledAt: null });

    const second = await syncStripeCustomers(w, { stripe, maxPages: 5 });
    expect(second).toMatchObject({ status: "done", pages: 1 });
    expect(await row("cus_sync_b")).toMatchObject({ plan: "Pro", interval: "year", mrrCents: 20000 });
    const state = (await stripeSyncState(w))!;
    expect(state.cursor).toBeNull();
    expect(state.lastFullAt).toBeInstanceOf(Date);
    expect(state.claimId).toBeNull();
    expect(await syncStripeCustomers(w, { stripe })).toMatchObject({ status: "idle" });

    // Request shapes: API 2025-03-31.basil (`discounts` plural), expand paths of at most four segments.
    const list = f.calls.find((c) => c.includes("/v1/customers?"))!;
    expect(list).toContain("limit=100");
    expect(list).toContain("data.subscriptions.data.discounts");
    expect(list).not.toMatch(/\.discount(&|$)/);
    for (const c of f.calls) for (const m of c.matchAll(/expand\[\d*\]=([^&]+)/g)) expect(m[1]!.split(".").length).toBeLessThanOrEqual(4);
    expect(f.calls.find((c) => c.includes("starting_after="))).toContain("starting_after=cus_sync_gone");
  });

  it("starts a new pass on Sync now, and a day after the last one", async () => {
    const { RestStripe } = await import("@/lib/stripe");
    const { requestStripeSync, syncStripeCustomers } = await import("@/lib/retention/sync");
    const stripe = new RestStripe("rk_test_abcdefghijkl", fakeStripe().fetch);
    await requestStripeSync(w, new Date(Date.now() + 1000));
    expect((await syncStripeCustomers(w, { stripe })).status).toBe("done");
    expect((await syncStripeCustomers(w, { stripe })).status).toBe("idle");
    expect((await syncStripeCustomers(w, { stripe, now: new Date(Date.now() + 25 * 3_600_000) })).status).toBe("done");
  });

  it("lets one runner work at a time, and never overwrites newer state from a webhook", async () => {
    const { RestStripe } = await import("@/lib/stripe");
    const { requestStripeSync, syncStripeCustomers } = await import("@/lib/retention/sync");
    const { eq } = await import("drizzle-orm");
    const a = (await row("cus_sync_a"))!;
    // A webhook applied a newer state (a cheaper plan) after the import's page was read.
    await db.update(S.customers).set({ priceId: "price_newer", stripeStateAt: new Date(Date.now() + 60_000) }).where(eq(S.customers.id, a.id));
    await requestStripeSync(w, new Date(Date.now() + 2000));
    const stripe = new RestStripe("rk_test_abcdefghijkl", fakeStripe().fetch);
    const both = await Promise.all([syncStripeCustomers(w, { stripe }), syncStripeCustomers(w, { stripe })]);
    expect(both.map((r) => r.status).sort()).toEqual(["busy", "done"]);
    expect((await row("cus_sync_a"))!.priceId).toBe("price_newer");
  });

  it("records a failed run on Data health and frees the lease", async () => {
    const { RestStripe } = await import("@/lib/stripe");
    const { requestStripeSync, stripeSyncState, syncStripeCustomers } = await import("@/lib/retention/sync");
    await requestStripeSync(w, new Date(Date.now() + 3000));
    const failing = new RestStripe("rk_test_abcdefghijkl", async () => new Response(JSON.stringify({ error: { message: "The provided key does not have the required permissions" } }), { status: 403 }));
    const r = await syncStripeCustomers(w, { stripe: failing });
    expect(r.status).toBe("error");
    const st = (await stripeSyncState(w))!;
    expect(st.lastError).toMatch(/permissions/);
    expect(st.claimId).toBeNull();
  });
});

describe("Stripe customer import under trouble (v2 review round 2, P1 2)", () => {
  const card = (m: number, y: number) => ({ default_payment_method: { id: `pm_${m}_${y}`, card: { exp_month: m, exp_year: y } } });
  const make = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `cus_${prefix}${String(i).padStart(3, "0")}`, email: `${prefix}${i}@import.test`, name: `${prefix} ${i}`, created: 1_690_000_000, invoice_settings: card(4, 2031), subscriptions: { data: [rawSub(`sub_${prefix}${i}`)] } }));
  async function workspace(name: string) {
    const [x] = await db.insert(S.workspaces).values({ name }).returning({ id: S.workspaces.id });
    return x!.id;
  }
  async function count(w: number) {
    const { eq } = await import("drizzle-orm");
    return (await db.select().from(S.customers).where(eq(S.customers.workspaceId, w))).length;
  }
  const noSleep = async () => {};
  let FakeStripeApi: typeof import("./fake-stripe").FakeStripeApi;
  let rawSub: typeof import("./fake-stripe").rawSub;
  let RestStripe: typeof import("@/lib/stripe").RestStripe;
  let sync: typeof import("@/lib/retention/sync");
  beforeAll(async () => {
    ({ FakeStripeApi, rawSub } = await import("./fake-stripe"));
    ({ RestStripe } = await import("@/lib/stripe"));
    sync = await import("@/lib/retention/sync");
  });
  const limits = (api: { calls: string[] }) => api.calls.map((c) => Number(/limit=(\d+)/.exec(c)![1]));

  it("a page that times out is asked again at half the size, in the same run; the size is kept, and reset after a full pass", async () => {
    const w = await workspace("Slow Co");
    const api = new FakeStripeApi();
    api.customers = make("slow", 60);
    api.slowAbove = 25;
    const stripe = new RestStripe("rk_test_abcdefghijkl", api.fetch);
    const first = await sync.syncStripeCustomers(w, { stripe, maxPages: 1, sleep: noSleep });
    expect(first).toMatchObject({ status: "partial", pages: 1 });
    expect(limits(api)).toEqual([100, 50, 25]);
    expect((await sync.stripeSyncState(w))!).toMatchObject({ pageSize: 25, lean: false, lastError: null });
    // The next run starts at the size that worked.
    api.calls = [];
    expect(await sync.syncStripeCustomers(w, { stripe, sleep: noSleep })).toMatchObject({ status: "done" });
    expect(limits(api).every((l) => l === 25)).toBe(true);
    expect(await count(w)).toBe(60);
    expect((await sync.stripeSyncState(w))!).toMatchObject({ pageSize: 100, cursor: null });
  });

  it("a 429 waits for Retry-After and a 5xx backs off and shrinks, then the run goes on", async () => {
    const w = await workspace("Busy Co");
    const api = new FakeStripeApi();
    api.customers = make("busy", 30);
    api.script = [{ status: 429, retryAfter: 2 }, { status: 503 }];
    const waits: number[] = [];
    const stripe = new RestStripe("rk_test_abcdefghijkl", api.fetch);
    const r = await sync.syncStripeCustomers(w, { stripe, sleep: async (ms) => void waits.push(ms) });
    expect(r).toMatchObject({ status: "done", written: 30 });
    expect(waits).toEqual([2000, 2000]);
    expect(limits(api)).toEqual([100, 100, 50]);
  });

  it("at the smallest page it drops the card expansions instead of giving up; card expiry is then left as it was", async () => {
    const w = await workspace("Lean Co");
    const { and, eq } = await import("drizzle-orm");
    await db.insert(S.customers).values({ workspaceId: w, stripeId: "cus_lean000", email: "lean0@import.test", status: "active", cardExpMonth: 7, cardExpYear: 2029 });
    const api = new FakeStripeApi();
    api.customers = make("lean", 5);
    api.leanHelps = true;
    const stripe = new RestStripe("rk_test_abcdefghijkl", api.fetch);
    const r = await sync.syncStripeCustomers(w, { stripe, sleep: noSleep });
    expect(r).toMatchObject({ status: "done", written: 5 });
    expect(limits(api)).toEqual([100, 50, 25, 10, 10]);
    expect(api.calls.at(-1)).not.toContain("default_payment_method");
    expect(api.calls.at(-1)).toContain("data.subscriptions.data.discounts");
    const [row] = await db.select().from(S.customers).where(and(eq(S.customers.workspaceId, w), eq(S.customers.stripeId, "cus_lean000")));
    expect(row).toMatchObject({ cardExpMonth: 7, cardExpYear: 2029, status: "active" });
  });

  it("a saved cursor that Stripe no longer knows restarts the pass instead of failing every run (test N6)", async () => {
    const w = await workspace("Vanished Co");
    const api = new FakeStripeApi();
    api.customers = make("van", 150);
    const stripe = new RestStripe("rk_test_abcdefghijkl", api.fetch);
    expect(await sync.syncStripeCustomers(w, { stripe, maxPages: 1, sleep: noSleep })).toMatchObject({ status: "partial" });
    const cursor = (await sync.stripeSyncState(w))!.cursor!;
    expect(cursor).toBe("cus_van099");
    // That customer is deleted in Stripe before the next run.
    api.customers = api.customers.filter((c) => c.id !== cursor);
    const r = await sync.syncStripeCustomers(w, { stripe, sleep: noSleep });
    expect(r).toMatchObject({ status: "done" });
    expect(api.calls.some((c) => c.includes(`starting_after=${cursor}`))).toBe(true);
    const st = (await sync.stripeSyncState(w))!;
    expect(st).toMatchObject({ cursor: null, lastError: null, customersSynced: 149 });
    expect(st.lastFullAt).toBeInstanceOf(Date);
  });

  it("stops starting pages when the run's time budget is spent, saves the cursor and continues on the next run", async () => {
    const w = await workspace("Budget Co");
    const api = new FakeStripeApi();
    api.customers = make("bud", 500);
    api.msPerCall = 6_000;
    const stripe = new RestStripe("rk_test_abcdefghijkl", api.fetch);
    const r = await sync.syncStripeCustomers(w, { stripe, budgetMs: 20_000, clock: api.clock, sleep: noSleep });
    // 0 s: page 1 (done at 6 s); 6 s + 10 s timeout fits in 20 s: page 2 (12 s); 12 s + 10 s does not: stop.
    expect(r).toMatchObject({ status: "partial", pages: 2 });
    expect((await sync.stripeSyncState(w))!.cursor).toBe("cus_bud199");
    expect(await count(w)).toBe(200);
    const next = await sync.syncStripeCustomers(w, { stripe, budgetMs: 20_000, clock: api.clock, sleep: noSleep });
    expect(next).toMatchObject({ status: "partial", pages: 2 });
    expect(await count(w)).toBe(400);
    // A Retry-After longer than what is left ends the run early, without an error once a page was imported.
    api.script = [{ status: 429, retryAfter: 9 }];
    api.msPerCall = 0;
    const busy = await sync.syncStripeCustomers(w, { stripe, budgetMs: 5_000, clock: api.clock, sleep: noSleep });
    expect(busy.status).toBe("partial");
    expect((await sync.stripeSyncState(w))!).toMatchObject({ cursor: "cus_bud399" });
  });

  it("the cron step skips a workspace with less than one page timeout of the shared budget left (round 3, P2 8)", async () => {
    const w = await workspace("Late Co");
    await db.insert(S.connections).values({ workspaceId: w, provider: "stripe", secretsEncrypted: null });
    const r = await sync.runStripeSyncs(new Date(), sync.PAGE_TIMEOUT_MS - 1);
    expect(r[w]).toMatchObject({ status: "partial", pages: 0 });
    expect(Object.values(r).every((x) => x.pages === 0)).toBe(true);
  });

  it("the cron step shares its budget: a workspace mid-import does not hold up one that has not been imported (round 4, P2 3)", async () => {
    const big = await workspace("Big Import Co");
    const small = await workspace("Second Co");
    for (const w of [big, small]) await db.insert(S.connections).values({ workspaceId: w, provider: "stripe", secretsEncrypted: null });
    const apiBig = new FakeStripeApi();
    apiBig.customers = make("big", 3000);
    apiBig.msPerCall = 6_000;
    const apiSmall = new FakeStripeApi();
    apiSmall.customers = make("small", 40);
    apiSmall.msPerCall = 6_000;
    // One clock for both accounts: every page takes 6 s of the shared 20 s.
    const clock = () => apiBig.now + apiSmall.now;
    const stripes = new Map([
      [big, new RestStripe("rk_test_abcdefghijkl", apiBig.fetch)],
      [small, new RestStripe("rk_test_abcdefghijkl", apiSmall.fetch)],
    ]);
    const stripeFor = async (w: number) => stripes.get(w) ?? null;
    // The big one started its import in an earlier run (lower id, so it came first before this fix).
    expect(await sync.syncStripeCustomers(big, { stripe: stripes.get(big)!, maxPages: 1, clock, sleep: noSleep })).toMatchObject({ status: "partial" });
    const r = await sync.runStripeSyncs(new Date(), 20_000, { clock, stripeFor, sleep: noSleep });
    expect(r[small]).toMatchObject({ status: "done", written: 40 });
    expect(r[big]!.pages).toBeGreaterThanOrEqual(1);
    expect(await count(small)).toBe(40);
    // Next runs: the big import goes on, a page or more each time.
    const before = await count(big);
    const again = await sync.runStripeSyncs(new Date(), 20_000, { clock, stripeFor, sleep: noSleep });
    expect(again[big]!.pages).toBeGreaterThanOrEqual(1);
    expect(await count(big)).toBeGreaterThan(before);
  });

  it("the cron step gives every workspace mid-import an equal number of pages and uses the whole budget (v2 review round 5, P2 5)", async () => {
    const names = ["Equal A", "Equal B", "Equal C"];
    const ids: number[] = [];
    const apis = new Map<number, InstanceType<typeof FakeStripeApi>>();
    for (const n of names) {
      const w = await workspace(n);
      ids.push(w);
      await db.insert(S.connections).values({ workspaceId: w, provider: "stripe", secretsEncrypted: null });
      const api = new FakeStripeApi();
      api.customers = make(n.replace(" ", "").toLowerCase(), 1500);
      api.msPerCall = 1_500;
      apis.set(w, api);
    }
    // One clock for all accounts: every page takes 1.5 s of the shared 20 s, so 7 pages start with a page timeout left.
    const clock = () => [...apis.values()].reduce((t, a) => t + a.now, 0);
    const stripes = new Map([...apis].map(([w, a]) => [w, new RestStripe("rk_test_abcdefghijkl", a.fetch)]));
    const stripeFor = async (w: number) => stripes.get(w) ?? null;
    const total = new Map(ids.map((w) => [w, 0]));
    for (let run = 0; run < 3; run++) {
      const r = await sync.runStripeSyncs(new Date(), 20_000, { clock, stripeFor, sleep: noSleep });
      const pages = ids.map((w) => r[w]!.pages);
      expect(pages.reduce((a, b) => a + b, 0)).toBe(7);
      expect(Math.max(...pages) - Math.min(...pages)).toBeLessThanOrEqual(1);
      for (const w of ids) total.set(w, total.get(w)! + r[w]!.pages);
    }
    // Over three runs the turns rotate: 21 pages, 7 each.
    expect([...total.values()]).toEqual([7, 7, 7]);
    // One import finishes: its time goes to the others in the same run.
    apis.get(ids[0]!)!.customers = apis.get(ids[0]!)!.customers.slice(0, 800);
    const r = await sync.runStripeSyncs(new Date(), 20_000, { clock, stripeFor, sleep: noSleep });
    expect(r[ids[0]!]).toMatchObject({ status: "done", pages: 1 });
    expect(r[ids[1]!]!.pages + r[ids[2]!]!.pages).toBe(6);
  });

  it("while a pass runs without card expansions, the sync state says so (Data health shows it, round 3, P2 8)", async () => {
    const w = await workspace("Lean Mid Co");
    const api = new FakeStripeApi();
    api.customers = make("leanmid", 30);
    api.leanHelps = true;
    const stripe = new RestStripe("rk_test_abcdefghijkl", api.fetch);
    expect(await sync.syncStripeCustomers(w, { stripe, maxPages: 1, sleep: noSleep })).toMatchObject({ status: "partial" });
    expect((await sync.stripeSyncState(w))!).toMatchObject({ lean: true });
    expect((await sync.stripeSyncState(w))!.cursor).not.toBeNull();
  });

  it("the first import never emails what was already due; customers who come due later are emailed (P1 3 baseline)", async () => {
    const w = await workspace("Baseline Co");
    const { and, eq } = await import("drizzle-orm");
    const { runLifecycle, getSettings } = await import("@/lib/retention/service");
    const { DEFAULT_LIFECYCLE } = await import("@/lib/retention/texts");
    await getSettings(w);
    const today = new Date();
    const thisMonth = { m: today.getUTCMonth() + 1, y: today.getUTCFullYear() };
    const on = { enabled: true, turnedOnAt: today.toISOString() };
    // Card email on, 60 days ahead: a card expiring at the end of this month is due now.
    await db
      .update(S.retentionSettings)
      .set({ lifecycle: { cardExpiry: { ...DEFAULT_LIFECYCLE.cardExpiry, ...on, days: 60 }, pauseEnding: { ...DEFAULT_LIFECYCLE.pauseEnding, ...on } } })
      .where(eq(S.retentionSettings.workspaceId, w));
    const api = new FakeStripeApi();
    api.customers = [
      { id: "cus_base_card", email: "card@baseline.test", name: "Card", created: 1_690_000_000, invoice_settings: card(thisMonth.m, thisMonth.y), subscriptions: { data: [rawSub("sub_bc")] } },
      { id: "cus_base_pause", email: "pause@baseline.test", name: "Pause", created: 1_690_000_000, subscriptions: { data: [rawSub("sub_bp", { pause_collection: { resumes_at: Math.floor(today.getTime() / 1000) + 2 * 86400 } })] } },
    ];
    const stripe = new RestStripe("rk_test_abcdefghijkl", api.fetch);
    expect((await sync.syncStripeCustomers(w, { stripe, sleep: noSleep })).status).toBe("done");
    const sent: string[] = [];
    const mailer = { name: "brevo" as const, send: async (m: { to: string }) => void sent.push(m.to) };
    await runLifecycle(today, { mailer, publicUrl: "https://retain.example.com" });
    expect(sent.filter((t) => t.endsWith("@baseline.test"))).toEqual([]);
    // After the first full import, a new customer whose card is due is new state: emailed.
    api.customers.push({ id: "cus_base_new", email: "new@baseline.test", name: "New", created: 1_690_000_000, invoice_settings: card(thisMonth.m, thisMonth.y), subscriptions: { data: [rawSub("sub_bn")] } });
    await sync.requestStripeSync(w, new Date(Date.now() + 1000));
    expect((await sync.syncStripeCustomers(w, { stripe, sleep: noSleep })).status).toBe("done");
    await runLifecycle(today, { mailer, publicUrl: "https://retain.example.com" });
    expect(sent.filter((t) => t.endsWith("@baseline.test"))).toEqual(["new@baseline.test"]);
    const [base] = await db.select().from(S.customers).where(and(eq(S.customers.workspaceId, w), eq(S.customers.stripeId, "cus_base_card")));
    expect(base!.cardNoticeAt).toBeNull();
  });
});


describe("workspace export (docs/uninstall.md)", () => {
  it("holds every customer, session, failed payment and timeline event of the workspace, and no secret", async () => {
    const { workspaceExport, EXPORT_FORMAT } = await import("@/lib/export");
    const { count } = await import("drizzle-orm");
    const n = async (table: typeof S.customers | typeof S.cancelSessions | typeof S.failedPayments | typeof S.events) => (await db.select({ n: count() }).from(table).where(eq(table.workspaceId, ws)))[0]!.n;
    // A link hash on the failed payments, so the test proves it is dropped.
    await db.update(S.failedPayments).set({ linkHash: "f".repeat(64) }).where(eq(S.failedPayments.workspaceId, ws));
    const data = await workspaceExport(ws);
    expect(data.format).toBe(EXPORT_FORMAT);
    expect(data.customers).toHaveLength(await n(S.customers));
    expect(data.cancelSessions).toHaveLength(await n(S.cancelSessions));
    expect(data.failedPayments).toHaveLength(await n(S.failedPayments));
    expect(data.timeline).toHaveLength(await n(S.events));
    expect(data.members.some((m) => m.email === "owner@example.com" && m.role === "owner")).toBe(true);
    const sessionIds = (await db.select({ id: S.cancelSessions.id }).from(S.cancelSessions).where(eq(S.cancelSessions.workspaceId, ws))).map((r) => r.id);
    const text = JSON.stringify(data);
    for (const id of sessionIds.slice(0, 20)) expect(text).not.toContain(id);
    for (const key of ["passwordHash", "tokenHash", "linkHash", "cardLinkHash", "totpSecret", "linkNonce", "payload"]) expect(text).not.toContain(`"${key}"`);
    expect(text).not.toContain("f".repeat(64));
    // Only this workspace.
    expect(data.customers.every((c) => c.workspaceId === ws)).toBe(true);
  });
});
