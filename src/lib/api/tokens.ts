import { createHash, randomBytes } from "node:crypto";

/*
 * Read-only API tokens. Pure helpers (unit-tested in tests/api.test.ts); the database side is in route.ts.
 * A token is "or_" + 32 random bytes in base64url (43 characters). It is shown once; only its SHA-256 is stored,
 * so a leaked database cannot be turned into working tokens.
 */

export const TOKEN_PREFIX = "or_";

/**
 * What a token may do (docs/api.md, "Scopes"):
 * - metrics:read: aggregate numbers only (workspace, metrics, why churn changed): no customer, email or invoice.
 * - customers:read: customer-level data too (customers, at-risk customers, cancel attempts, failed payments).
 * - signals:write: post usage and health signals for customers (POST /api/v1/customers/:id/signals), nothing else.
 * New tokens get metrics:read unless more is ticked. Tokens made before scopes existed keep metrics:read and
 * customers:read (what they could do then); the demo's public token reads both.
 */
export const SCOPES = ["metrics:read", "customers:read", "signals:write"] as const;
export type Scope = (typeof SCOPES)[number];
export const DEFAULT_SCOPES: readonly Scope[] = ["metrics:read"];
/** What a token made before scopes existed could do. */
export const LEGACY_SCOPES: readonly Scope[] = ["metrics:read", "customers:read"];

export const SCOPE_LABELS: Record<Scope, string> = {
  "metrics:read": "Aggregate metrics",
  "customers:read": "Customer-level data",
  "signals:write": "Write usage signals",
};

/** The scopes stored for a token ("metrics:read,customers:read"); unknown names are dropped. */
export function parseScopes(stored: string | null | undefined): Scope[] {
  return (stored ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is Scope => (SCOPES as readonly string[]).includes(s));
}

export const hasScope = (scopes: readonly Scope[], needed: Scope) => scopes.includes(needed);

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
