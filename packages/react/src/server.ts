import { createHmac } from "node:crypto";

/**
 * The hash for a customer: HMAC-SHA256 (hex) of the Stripe customer id with your workspace's embed secret (sk_ret_…,
 * Install page). Run it on your server and pass the result to <CancelButton hash>; never send the secret to the browser.
 */
export function signCustomer(secret: string, customer: string): string {
  if (!secret) throw new Error("OpenRetain: pass the embed secret (sk_ret_…) from the Install page, e.g. process.env.OPENRETAIN_SECRET.");
  if (!/^cus_[A-Za-z0-9]+$/.test(customer)) throw new Error(`OpenRetain: customer must be a Stripe customer id, cus_… (got "${customer}")`);
  return createHmac("sha256", secret).update(customer).digest("hex");
}
