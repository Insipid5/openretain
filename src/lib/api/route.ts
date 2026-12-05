import "server-only";
import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { apiTokens, memberships, workspaces } from "@/db/schema";
import { runAsViewer, type Viewer } from "@/lib/auth";
import { env } from "@/lib/env";
import { clientKey } from "@/lib/login-throttle";
import { RateLimiter } from "@/lib/rate-limit";
import { DEMO_API_TOKEN, bearerToken, hashApiToken, looksLikeApiToken } from "./tokens";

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
    return ws ? { id: 0, workspaceId: ws.id, workspaceName: ws.name } : null;
  }
  if (!looksLikeApiToken(token)) return null;
  const [row] = await db
    .select({ id: apiTokens.id, workspaceId: apiTokens.workspaceId, createdBy: apiTokens.createdBy, workspaceName: workspaces.name })
    .from(apiTokens)
    .innerJoin(workspaces, eq(workspaces.id, apiTokens.workspaceId))
    .where(and(eq(apiTokens.tokenHash, hashApiToken(token)), isNull(apiTokens.revokedAt)));
  if (!row) return null;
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
  return { id: row.id, workspaceId: row.workspaceId, workspaceName: row.workspaceName };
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
 * Bearer-token access for /api/v1 and /api/mcp. Requests are counted per client address before the token is looked
 * at (so guessing tokens is limited too) and per token after. The handler runs as the token's read-only viewer.
 */
export async function withApiAuth(req: NextRequest, handler: (token: VerifiedToken) => Promise<Response>): Promise<Response> {
  const byClient = limiter.take(`ip:${clientKey(req.headers)}`);
  if (!byClient.ok) return jsonError(429, "Too many requests. Try again shortly.", { "Retry-After": String(byClient.retryAfterSec) });
  const token = bearerToken(req.headers);
  if (!token) return jsonError(401, UNAUTHORIZED, { "WWW-Authenticate": 'Bearer realm="openretain"' });
  const verified = await verifyApiToken(token);
  if (!verified) return jsonError(401, "Invalid or revoked API token.", { "WWW-Authenticate": 'Bearer realm="openretain", error="invalid_token"' });
  const byToken = limiter.take(`token:${verified.id}:${verified.workspaceId}`);
  if (!byToken.ok) return jsonError(429, "Too many requests for this token. Try again shortly.", { "Retry-After": String(byToken.retryAfterSec) });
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
