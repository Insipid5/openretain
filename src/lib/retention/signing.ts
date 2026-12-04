import { createHmac, randomBytes } from "node:crypto";
import { safeEqual } from "@/lib/crypto";

/*
 * Signed cancel-flow links. Your backend signs the Stripe customer id with the workspace's embed secret
 * (HMAC-SHA256, hex), the browser passes customer + hash to the embed script or the hosted link, and
 * OpenRetain refuses any customer id whose hash does not match. The secret is derived from APP_SECRET and
 * the workspace's public id, so rotating the public id invalidates every old secret and link.
 */

export function newPublicId(): string {
  return `ws_${randomBytes(9).toString("base64url")}`;
}

export function embedSecret(appSecret: string, publicId: string): string {
  return "sk_ret_" + createHmac("sha256", appSecret).update(`embed:${publicId}`).digest("base64url").slice(0, 40);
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
