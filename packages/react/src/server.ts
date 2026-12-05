import { createHmac, randomBytes } from "node:crypto";

export interface LinkTokenOptions {
  /** Stripe subscription id (sub_…): the flow then acts on that subscription only. */
  subscription?: string;
  /** How long the token works, in seconds (default 3600; OpenRetain refuses more than 7 days). */
  ttlSeconds?: number;
}

/**
 * A link token for a customer (recommended): scoped to the customer and optionally one subscription, expiring, and
 * with a random nonce, so it opens one cancel session and cannot be replayed after the customer decided. Pass it as
 * `hash` to <CancelButton>, <PaymentBanner> or the embed script. Make a fresh one each time you render the page.
 */
export function signLinkToken(secret: string, customer: string, options: LinkTokenOptions = {}): string {
  if (!secret) throw new Error("OpenRetain: pass the embed secret (sk_ret_…) from the Install page, e.g. process.env.OPENRETAIN_SECRET.");
  if (!/^cus_[A-Za-z0-9]+$/.test(customer)) throw new Error(`OpenRetain: customer must be a Stripe customer id, cus_… (got "${customer}")`);
  if (options.subscription && !/^sub_[A-Za-z0-9]+$/.test(options.subscription)) throw new Error(`OpenRetain: subscription must be a Stripe subscription id, sub_… (got "${options.subscription}")`);
  const ttl = Math.floor(options.ttlSeconds ?? 3600);
  if (!(ttl > 0 && ttl <= 7 * 86400)) throw new Error("OpenRetain: ttlSeconds must be between 1 and 604800 (7 days).");
  const claims = { c: customer, ...(options.subscription ? { s: options.subscription } : {}), e: Math.floor(Date.now() / 1000) + ttl, n: randomBytes(16).toString("base64url") };
  const body = "t1." + Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

/**
 * Deprecated: prefer signLinkToken. The legacy hash for a customer: HMAC-SHA256 (hex) of the Stripe customer id with your workspace's embed secret (sk_ret_…,
 * Install page). Run it on your server and pass the result to <CancelButton hash>; never send the secret to the browser.
 */
export function signCustomer(secret: string, customer: string): string {
  if (!secret) throw new Error("OpenRetain: pass the embed secret (sk_ret_…) from the Install page, e.g. process.env.OPENRETAIN_SECRET.");
  if (!/^cus_[A-Za-z0-9]+$/.test(customer)) throw new Error(`OpenRetain: customer must be a Stripe customer id, cus_… (got "${customer}")`);
  return createHmac("sha256", secret).update(customer).digest("hex");
}
