import { createHmac, randomBytes } from "node:crypto";
import { safeEqual } from "@/lib/crypto";

/*
 * Signed customer links. Your backend signs with the workspace's embed secret, the browser passes the result to the
 * embed script or the hosted link as `hash` (the `h` parameter), and OpenRetain refuses anything it did not sign.
 *
 * - Link tokens (current): `t1.<claims>.<signature>`. The claims name the customer, optionally one subscription, an
 *   expiry (at most 7 days ahead) and a random nonce; the signature is HMAC-SHA256 over `t1.<claims>`. A token opens
 *   one cancel session: opening it again resumes that session while it is undecided, and is refused once it is
 *   decided (replay protection). See signLinkToken / verifyLinkToken.
 * - Legacy hashes (deprecated): HMAC-SHA256 hex of the customer id alone. No expiry, no subscription scope, no
 *   nonce; accepted while the workspace's "legacy hashes" setting is on.
 *
 * The secret is derived from APP_SECRET, the workspace's public id and a key version. Rotating the secret bumps the
 * version and keeps the previous one valid for a grace period; rotating the public id invalidates everything at once.
 */

export function newPublicId(): string {
  return `ws_${randomBytes(9).toString("base64url")}`;
}

/** The embed secret of a workspace. Version 0 is the original derivation, so secrets made before versions existed still match. */
export function embedSecret(appSecret: string, publicId: string, version = 0): string {
  const label = version > 0 ? `embed:${publicId}:v${version}` : `embed:${publicId}`;
  return "sk_ret_" + createHmac("sha256", appSecret).update(label).digest("base64url").slice(0, 40);
}

export function signCustomer(secret: string, customerId: string): string {
  return createHmac("sha256", secret).update(customerId).digest("hex");
}

export function verifyCustomer(secret: string, customerId: string, hash: string | null | undefined): boolean {
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return false;
  return safeEqual(signCustomer(secret, customerId), hash.toLowerCase());
}

export const STRIPE_ID = /^(cus|sub)_[A-Za-z0-9]{6,64}$/;

/** Random id for a cancel session or an update-card link: 24 bytes, URL-safe. */
export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

/* ----------------------------------------------------------------------------------------------- link tokens */

export const LINK_TOKEN_PREFIX = "t1.";
/** The longest a link token may live: an expiry further ahead is refused. */
export const MAX_LINK_TTL_SEC = 7 * 86_400;
/** Clock skew allowed between your server and OpenRetain. */
const SKEW_SEC = 120;

export interface LinkClaims {
  /** Stripe customer id. */
  c: string;
  /** Stripe subscription id, when the link is for one subscription only. */
  s?: string;
  /** Expiry, unix seconds. */
  e: number;
  /** Random nonce, 16 to 64 URL-safe characters. */
  n: string;
}

/** Makes a link token (your server does this; @openretain/react/server has the same function). */
export function signLinkToken(secret: string, claims: { customer: string; subscription?: string | null; expiresAt: number; nonce?: string }): string {
  const c: LinkClaims = { c: claims.customer, ...(claims.subscription ? { s: claims.subscription } : {}), e: Math.floor(claims.expiresAt), n: claims.nonce ?? randomBytes(16).toString("base64url") };
  const body = LINK_TOKEN_PREFIX + Buffer.from(JSON.stringify(c)).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

export const isLinkToken = (h: string | null | undefined): h is string => typeof h === "string" && h.startsWith(LINK_TOKEN_PREFIX);

export type LinkCheck = { ok: true; claims: LinkClaims } | { ok: false; reason: "malformed" | "signature" | "expired" | "too_long" };

/**
 * Checks a link token against the accepted secrets (the current one, and during a rotation the previous one).
 * Signature first, then the claims: an expired token and a token that would live longer than 7 days are refused.
 */
export function verifyLinkToken(secrets: string[], token: string, nowSec = Math.floor(Date.now() / 1000)): LinkCheck {
  const m = /^t1\.([A-Za-z0-9_-]{10,600})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return { ok: false, reason: "malformed" };
  const body = `${LINK_TOKEN_PREFIX}${m[1]}`;
  if (!secrets.some((k) => safeEqual(createHmac("sha256", k).update(body).digest("base64url"), m[2]!))) return { ok: false, reason: "signature" };
  let c: Partial<LinkClaims>;
  try {
    c = JSON.parse(Buffer.from(m[1]!, "base64url").toString("utf8")) as Partial<LinkClaims>;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof c.c !== "string" || !STRIPE_ID.test(c.c) || !c.c.startsWith("cus_")) return { ok: false, reason: "malformed" };
  if (c.s !== undefined && (typeof c.s !== "string" || !STRIPE_ID.test(c.s) || !c.s.startsWith("sub_"))) return { ok: false, reason: "malformed" };
  if (typeof c.n !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(c.n)) return { ok: false, reason: "malformed" };
  if (typeof c.e !== "number" || !Number.isFinite(c.e)) return { ok: false, reason: "malformed" };
  if (c.e < nowSec - SKEW_SEC) return { ok: false, reason: "expired" };
  if (c.e > nowSec + MAX_LINK_TTL_SEC + SKEW_SEC) return { ok: false, reason: "too_long" };
  return { ok: true, claims: c as LinkClaims };
}
