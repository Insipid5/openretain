import "server-only";
import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { apiTokens, memberships, workspaces } from "@/db/schema";
import { runAsViewer, usersExist, type Viewer } from "@/lib/auth";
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

const g = globalThis as unknown as { __apiLimiter?: RateLimiter; __apiLookups?: RateLimiter; __apiValid?: Map<string, number> };
const limiter = (g.__apiLimiter ??= new RateLimiter(env.apiRateLimit));
/** Token lookups that found nothing, per address: past this many a minute, only recently valid tokens are looked up. */
const lookups = (g.__apiLookups ??= new RateLimiter(env.apiRateLimit * 5));
/** Hashes of tokens that verified in the last 10 minutes (so a flood of junk tokens cannot lock them out). */
const recentlyValid = (g.__apiValid ??= new Map<string, number>());
const VALID_TTL_MS = 10 * 60_000;

/** Looks a token up, unless its address has sent too many unknown tokens lately and this one was not valid recently. */
async function lookupToken(token: string, address: string): Promise<VerifiedToken | null> {
  const hash = hashApiToken(token);
  const now = Date.now();
  const known = (recentlyValid.get(hash) ?? 0) > now;
  if (!known && lookups.blocked(address).blocked) return null;
  const verified = await verifyApiToken(token);
  if (!verified) {
    lookups.take(address);
    return null;
  }
  if (recentlyValid.size > 10_000) for (const [k, until] of recentlyValid) if (until <= now) recentlyValid.delete(k);
  recentlyValid.set(hash, now + VALID_TTL_MS);
  return verified;
}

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
 * Bearer-token access for /api/v1 and /api/mcp. Two separate buckets: a request with a valid token is counted per token
 * (the SHA-256 of the token), never per address, so anonymous traffic from the same address (or from every client, when
 * TRUST_PROXY is unset and all requests look like "unknown") cannot lock a token out. A request without a token or with
 * a wrong one is counted per client address in the anonymous bucket, so guessing tokens stays slow. The shape check
 * keeps junk away from the database; a well-formed token costs one indexed lookup, until its address has sent five
 * times the limit of unknown tokens in a minute (then only tokens valid in the last 10 minutes are looked up). On the
 * public demo, whose one documented token every visitor shares, a valid token is counted
 * per token AND address, so one visitor cannot use up the limit for everyone. The handler runs as the token's
 * read-only viewer.
 */
export async function withApiAuth(req: NextRequest, handler: (token: VerifiedToken) => Promise<Response>): Promise<Response> {
  const token = bearerToken(req.headers);
  const address = clientKey(req.headers);
  const verified = token ? await lookupToken(token, address) : null;
  if (!verified) {
    const anon = limiter.take(`anon:${address}`);
    if (!anon.ok) return jsonError(429, "Too many requests. Try again shortly.", { "Retry-After": String(anon.retryAfterSec) });
    if (!token) return jsonError(401, UNAUTHORIZED, { "WWW-Authenticate": 'Bearer realm="openretain"' });
    return jsonError(401, "Invalid or revoked API token.", { "WWW-Authenticate": 'Bearer realm="openretain", error="invalid_token"' });
  }
  const byToken = limiter.take(env.demo ? `token:${hashApiToken(token!)}:${address}` : `token:${hashApiToken(token!)}`);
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

/** Tests: whether an address has used up its lookups of unknown tokens for this minute. */
export function lookupsBlocked(address: string): boolean {
  return lookups.blocked(address).blocked;
}
