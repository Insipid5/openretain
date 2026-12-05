/*
 * What OpenRetain needs from a Stripe account, in ONE place. The Connections help (src/config/providers.json, through
 * src/config/providers.ts), the Install page, Data health's checks and the key check all read these lists, and
 * tests/stripe-requirements.test.ts checks that docs/webhooks.md lists exactly the same.
 * Pure: no server-only imports, so pages, tests and docs checks can use it.
 */

export interface WebhookEventSpec {
  type: string;
  /** What OpenRetain does with it (docs and the Install page). */
  does: string;
}

/** Every event the webhook handler (src/lib/retention/service.ts, handleStripeEvent) acts on. */
export const STRIPE_WEBHOOK_EVENTS: readonly WebhookEventSpec[] = [
  { type: "invoice.payment_failed", does: "Records a failed subscription payment (once per invoice) and starts the recovery emails. One-off invoices are ignored." },
  { type: "invoice.paid", does: "Marks a recorded failure as recovered, and records the amount paid (the realized revenue of saves)." },
  { type: "invoice.voided", does: "Marks a recorded failure as lost and stops its emails." },
  { type: "invoice.marked_uncollectible", does: "Marks a recorded failure as lost and stops its emails." },
  { type: "customer.subscription.created", does: "Reads the customer from Stripe again, so a new subscription (a comeback, a plan change) makes them active." },
  { type: "customer.subscription.updated", does: "Reads the customer from Stripe again: status, plan, pause and downgrades." },
  { type: "customer.subscription.deleted", does: "Reads the customer from Stripe again; they count as cancelled only when no live subscription is left. Open failures become lost." },
  { type: "customer.discount.created", does: "Records when the discount ends (the at-risk score watches discounts that run out)." },
  { type: "customer.discount.updated", does: "Same as created." },
  { type: "customer.discount.deleted", does: "Clears the discount end." },
  { type: "payment_method.attached", does: "Retries every open failed invoice of that customer right away and records the card's expiry." },
  { type: "payment_method.updated", does: "Records the card's new expiry (no card-expiry email for a renewed card)." },
  { type: "payment_method.automatically_updated", does: "Same, when the card network renews the card for you." },
  { type: "charge.refunded", does: "Records the amount refunded, taken off the realized revenue of saves." },
];

export const WEBHOOK_EVENT_TYPES: readonly string[] = STRIPE_WEBHOOK_EVENTS.map((e) => e.type);

export interface KeyPermission {
  /** The resource as Stripe's "Create restricted key" page names it. */
  resource: string;
  access: "Read" | "Write";
  /** What it is used for. */
  why: string;
  /** A cheap GET that a key without this resource's read access is refused (403) on. */
  probe: string;
}

/** Every permission a restricted key needs. Write includes read in Stripe. */
export const STRIPE_KEY_PERMISSIONS: readonly KeyPermission[] = [
  { resource: "Customers", access: "Read", why: "the customer who clicks Cancel, and the customer import", probe: "/customers?limit=1" },
  { resource: "Subscriptions", access: "Write", why: "offers (discount, pause, plan switch, trial) and cancel at period end", probe: "/subscriptions?limit=1" },
  { resource: "Coupons", access: "Write", why: "the discount offer and the win-back comeback coupon", probe: "/coupons?limit=1" },
  { resource: "Invoices", access: "Write", why: "retrying a failed invoice and checking it before each recovery email", probe: "/invoices?limit=1" },
  { resource: "Customer portal", access: "Write", why: "the update-card page in recovery, card-expiry and pause emails", probe: "/billing_portal/configurations?limit=1" },
  { resource: "Checkout Sessions", access: "Write", why: "the win-back comeback link (Stripe Checkout)", probe: "/checkout/sessions?limit=1" },
  { resource: "Products", access: "Read", why: "plan names", probe: "/products?limit=1" },
  { resource: "PaymentMethods", access: "Read", why: "the default card's expiry (card-expiry emails and the at-risk score)", probe: "/payment_methods?limit=1" },
  { resource: "PaymentIntents", access: "Read", why: "the bank's decline message of a failed payment", probe: "/payment_intents?limit=1" },
];

/** "Write access to Subscriptions, Coupons, … and Read access to Customers, …" */
export function permissionSentence(perms: readonly KeyPermission[] = STRIPE_KEY_PERMISSIONS): string {
  const list = (a: "Read" | "Write") => perms.filter((p) => p.access === a).map((p) => p.resource);
  const join = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  return `Write access to ${join(list("Write"))}, and Read access to ${join(list("Read"))}`;
}

/** "a, b and c" of the event types, in code-free text. */
export function eventSentence(types: readonly string[] = WEBHOOK_EVENT_TYPES): string {
  return `${types.slice(0, -1).join(", ")} and ${types.at(-1)}`;
}

/** Event types OpenRetain needs that are not among `seen` (Data health's webhook-events check). */
export function missingEventTypes(seen: readonly string[]): string[] {
  return WEBHOOK_EVENT_TYPES.filter((t) => !seen.includes(t));
}
