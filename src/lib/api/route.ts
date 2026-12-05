import "server-only";
import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { apiTokens, memberships, workspaces } from "@/db/schema";
import { runAsViewer, usersExist, type Viewer } from "@/lib/auth";
import { env } from "@/lib/env";
import { clientKey } from "@/lib/login-throttle";
import { RateLimiter } from "@/lib/rate-limit";
import { DEMO_API_TOKEN, LEGACY_SCOPES, SCOPE_LABELS, bearerToken, hasScope, hashApiToken, looksLikeApiToken, parseScopes, type Scope } from "./tokens";

const NO_STORE = { "Cache-Control": "no-store" };

/** A bad query parameter: answered 400 with its message. */
export class ApiInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiInputError";
  }
}

/** Something the token's workspace does not have: answered 404. */
export class ApiNotFoundError extends Error {
  constructor(message = "Not found.") {
    super(message);
    this.name = "ApiNotFoundError";
  }
}

export function jsonError(status: number, error: string, headers: Record<string, string> = {}) {
  return NextResponse.json({ error }, { status, headers: { ...NO_STORE, ...headers } });
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

const g = globalThis as unknown as { __apiLimiter?: RateLimiter };
const limiter = (g.__apiLimiter ??= new RateLimiter(env.apiRateLimit));

export interface VerifiedToken {
  id: number;
  workspaceId: number;
  workspaceName: string;
  scopes: Scope[];
}

/**
 * The token's workspace, or null when the token is unknown or revoked, or when the person who created it is no longer
 * an owner or admin of that workspace (removed, or made a viewer). Checked on every request, so taking someone's rights
 * away also takes them from their tokens. Last use is recorded at most once a minute.
 */
export async function verifyApiToken(token: string, now = new Date()): Promise<VerifiedToken | null> {
  const db = await getDb();
  if (env.demo) {
    if (token !== DEMO_API_TOKEN) return null;
    const [ws] = await db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces).orderBy(asc(workspaces.id)).limit(1);
    return ws ? { id: 0, workspaceId: ws.id, workspaceName: ws.name, scopes: [...LEGACY_SCOPES] } : null;
  }
  if (!looksLikeApiToken(token)) return null;
  const [row] = await db
    .select({ id: apiTokens.id, workspaceId: apiTokens.workspaceId, createdBy: apiTokens.createdBy, scopes: apiTokens.scopes, workspaceName: workspaces.name })
    .from(apiTokens)
    .innerJoin(workspaces, eq(workspaces.id, apiTokens.workspaceId))
    .where(and(eq(apiTokens.tokenHash, hashApiToken(token)), isNull(apiTokens.revokedAt)));
  if (!row) return null;
  // Made before there were accounts: valid only while there still are none (they are revoked with the first owner).
  if (row.createdBy === null && (await usersExist())) return null;
  if (row.createdBy !== null) {
    const [m] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.userId, row.createdBy), eq(memberships.workspaceId, row.workspaceId)));
    if (!m || m.role === "viewer") return null;
  }
  await db
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(and(eq(apiTokens.id, row.id), or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, new Date(now.getTime() - 60_000)))));
  return { id: row.id, workspaceId: row.workspaceId, workspaceName: row.workspaceName, scopes: parseScopes(row.scopes) };
}

/** The read-only viewer an API request runs as: it sees one workspace and can change nothing. */
export function tokenViewer(t: VerifiedToken): Viewer {
  return {
    kind: env.demo ? "demo" : "api",
    user: null,
    role: "viewer",
    workspaceId: t.workspaceId,
    workspaceName: t.workspaceName,
    workspaces: [{ id: t.workspaceId, name: t.workspaceName, role: "viewer" }],
    canEdit: false,
    isOwner: false,
    sessionId: null,
  };
}

const UNAUTHORIZED = "Send a read-only API token: Authorization: Bearer or_… (create one under Setup › API & MCP).";

/**
 * Bearer-token access for /api/v1 and /api/mcp. Two separate buckets: a request with a valid token is counted per token
 * (the SHA-256 of the token), never per address, so anonymous traffic from the same address (or from every client, when
 * TRUST_PROXY is unset and all requests look like "unknown") cannot lock a token out. A request without a token or with
 * an unknown or revoked one is counted per client address in the anonymous bucket, so guessing tokens stays slow. Every
 * well-formed token is looked up by its hash (one indexed query, cheaper than the 401 it answers), however many unknown
 * tokens its address sent: a flood of junk tokens fills only the anonymous bucket and never stops a valid token. The
 * shape check keeps other junk away from the database. On the public demo, whose one documented token every visitor
 * shares, a valid token is counted per token AND address, so one visitor cannot use up the limit for everyone. The
 * handler runs as the token's read-only viewer.
 */
export async function withApiAuth(req: NextRequest, handler: (token: VerifiedToken) => Promise<Response>, scope: Scope | null = "metrics:read"): Promise<Response> {
  const token = bearerToken(req.headers);
  const address = clientKey(req.headers);
  const verified = token ? await verifyApiToken(token) : null;
  if (!verified) {
    const anon = limiter.take(`anon:${address}`);
    if (!anon.ok) return jsonError(429, "Too many requests. Try again shortly.", { "Retry-After": String(anon.retryAfterSec) });
    if (!token) return jsonError(401, UNAUTHORIZED, { "WWW-Authenticate": 'Bearer realm="openretain"' });
    return jsonError(401, "Invalid or revoked API token.", { "WWW-Authenticate": 'Bearer realm="openretain", error="invalid_token"' });
  }
  const byToken = limiter.take(env.demo ? `token:${hashApiToken(token!)}:${address}` : `token:${hashApiToken(token!)}`);
  if (!byToken.ok) return jsonError(429, "Too many requests for this token. Try again shortly.", { "Retry-After": String(byToken.retryAfterSec) });
  // The token is valid but not for this: 403, naming the scope it would need (docs/api.md, "Scopes").
  if (scope && !hasScope(verified.scopes, scope))
    return jsonError(403, `This token does not have the ${scope} scope (${SCOPE_LABELS[scope].toLowerCase()}). Create a token with it under Setup › API & MCP.`, {
      "WWW-Authenticate": `Bearer realm="openretain", error="insufficient_scope", scope="${scope}"`,
    });
  return runAsViewer(tokenViewer(verified), async () => {
    try {
      return await handler(verified);
    } catch (err) {
      if (err instanceof ApiInputError) return jsonError(400, err.message);
      if (err instanceof ApiNotFoundError) return jsonError(404, err.message);
      console.error("[api]", err);
      return jsonError(500, "Something went wrong. See the server log.");
    }
  });
}
