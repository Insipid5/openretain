import { createHash, randomBytes } from "node:crypto";

/*
 * Read-only API tokens. Pure helpers (unit-tested in tests/api.test.ts); the database side is in route.ts.
 * A token is "or_" + 32 random bytes in base64url (43 characters). It is shown once; only its SHA-256 is stored,
 * so a leaked database cannot be turned into working tokens.
 */

export const TOKEN_PREFIX = "or_";

/**
 * The public demo's documented token (docs/api.md). It works only when DEMO=true, where every number is generated;
 * a real install never accepts it.
 */
export const DEMO_API_TOKEN = "or_demo_read_only";

export function generateApiToken(): { token: string; hash: string; prefix: string } {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashApiToken(token), prefix: token.slice(0, 9) };
}

export function hashApiToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Cheap shape check before any database lookup, so junk never costs a query. */
export function looksLikeApiToken(value: string | null | undefined): value is string {
  return typeof value === "string" && /^or_[A-Za-z0-9_-]{40,60}$/.test(value);
}

/** The bearer token of `Authorization: Bearer …`, or null. Tokens are never read from the query string (they end up in logs). */
export function bearerToken(headers: { get(name: string): string | null }): string | null {
  const auth = headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)\s*$/i.exec(auth);
  return m ? m[1]! : null;
}
