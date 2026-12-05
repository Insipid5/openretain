import { createHmac } from "node:crypto";
import { safeEqual } from "@/lib/crypto";
import { safeFetch, type FetchLike } from "@/lib/outbound";
import { subscriptionMrrCents, type StripeDiscountLike, type StripeItemLike } from "@/lib/retention/mrr";
import { STRIPE_KEY_PERMISSIONS, type KeyPermission } from "@/lib/stripe-requirements";

/*
 * The Stripe calls OpenRetain makes, over the REST API with form encoding (no SDK, so the dependency list
 * stays short). Every call goes through safeFetch locked to api.stripe.com. Pinned API version below.
 * The permissions a restricted key needs are listed once, in src/lib/stripe-requirements.ts.
 */

export const STRIPE_API_VERSION = "2025-03-31.basil";
const API = "https://api.stripe.com/v1";

export class StripeError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    /** Stripe's error code (resource_missing, rate_limit, ...), when it sent one. */
    readonly code: string | null = null,
    /** Seconds from the Retry-After header of a 429 or 503, when Stripe sent one. */
    readonly retryAfterSec: number | null = null,
  ) {
    super(message);
    this.name = "StripeError";
  }
}

/** Form-encodes nested params the way Stripe expects: a[b][0][c]=x. */
export function formEncode(params: Record<string, unknown>, prefix = ""): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === "object") out.push(formEncode(item as Record<string, unknown>, `${key}[${i}]`));
        else out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === "object") {
      out.push(formEncode(v as Record<string, unknown>, key));
    } else {
      out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return out.filter(Boolean).join("&");
}

export interface SubscriptionInfo {
  id: string;
  status: string;
  priceId: string | null;
  plan: string | null;
  interval: string | null;
  mrrCents: number;
  currency: string;
  itemId: string | null;
  startedAt: Date;
  trialEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  /** pause_collection.resumes_at while the subscription is paused. */
  pauseResumesAt: Date | null;
  /** The earliest end of an expanded discount (Discount.end), if any. */
  discountEndsAt: Date | null;
  /** Quantity of the first item (seats). */
  quantity: number;
  /** The subscription schedule that manages it, if any (its phases would undo a cancellation: released first). */
  scheduleId?: string | null;
  /** charge_automatically (a card on file) or send_invoice (the customer pays each invoice by hand). */
  collectionMethod?: string | null;
  /** Some item has a usage-based (metered) price: its usage is not in mrrCents, and some offers are not shown (docs/b2b.md). */
  metered?: boolean;
}

export interface CardInfo {
  expMonth: number;
  expYear: number;
}

export interface CustomerInfo {
  id: string;
  email: string | null;
  name: string | null;
  createdAt: Date;
  subscriptions: SubscriptionInfo[];
  /** Expiry of the default card: the customer's invoice_settings.default_payment_method, else the subscription's. */
  card?: CardInfo | null;
}

export interface CustomerPage {
  customers: CustomerInfo[];
  hasMore: boolean;
  /** The last customer id of the page: the cursor of the next page. */
  lastId: string | null;
}

export interface ComebackInput {
  customerId: string;
  priceId: string;
  quantity: number;
  percentOff: number;
  months: number;
  couponId?: string | null;
  successUrl: string;
  /** Where "back" on the Checkout page goes: not the success page. */
  cancelUrl: string;
}

/**
 * What makes a write safe to retry. `actionId` names the decision the write belongs to (one cancel session, one failed
 * invoice's card update, one win-back): every request of that decision carries an Idempotency-Key derived from it, so
 * a retry after a timeout or a crash is answered by Stripe from its record of the first request instead of being
 * applied twice. `at` is when the decision was made: dates computed from it (a pause's end) are the same on every
 * retry, so the retried request has the same parameters (Stripe refuses a key reused with different ones).
 */
export interface WriteOpts {
  actionId?: string;
  at?: Date;
}

/** The Idempotency-Key of one step of an action: deterministic, so the same step of the same action reuses it. */
export function idempotencyKey(actionId: string | undefined, step: string): string | undefined {
  return actionId ? `openretain:${actionId}:${step}` : undefined;
}

/** Subscription metadata key that records the last OpenRetain action applied, so a retry after Stripe's 24-hour key window is still skipped. */
export const ACTION_METADATA_KEY = "openretain_action";

export interface ListOptions {
  lean?: boolean;
  /** Timeout of the list call (ms). */
  timeoutMs?: number;
}

export interface PermissionCheck {
  resource: string;
  access: "Read" | "Write";
  /** true: the key can read it; false: Stripe refused (missing); null: could not tell. */
  ok: boolean | null;
  message?: string;
}

export interface StripeApi {
  readonly mode: "live" | "test" | "demo";
  customer(id: string): Promise<CustomerInfo>;
  /**
   * One page of every customer of the account (newest first), each with its live subscriptions: the customer import.
   * `products` caches product names across pages. `lean` leaves out the card expansions (the slowest part of the call):
   * the customers then come without `card`, and their card expiry stays as it was.
   */
  listCustomers(startingAfter: string | null, limit?: number, products?: Map<string, string>, opts?: ListOptions): Promise<CustomerPage>;
  // Every write takes WriteOpts: with an actionId, a retry of the same action is never applied twice.
  applyDiscount(subId: string, percentOff: number, months: number, o?: WriteOpts): Promise<void>;
  pause(subId: string, months: number, o?: WriteOpts): Promise<void>;
  switchPlan(subId: string, itemId: string, priceId: string, o?: WriteOpts): Promise<void>;
  extendTrial(subId: string, days: number, o?: WriteOpts): Promise<void>;
  /** Cancels at the end of the paid period; returns when that is (null when Stripe does not say). */
  cancelAtPeriodEnd(subId: string, o?: WriteOpts): Promise<Date | null>;
  /** Releases a subscription schedule: the subscription keeps its current settings and no later phase starts. */
  releaseSchedule(scheduleId: string, o?: WriteOpts): Promise<void>;
  /** A subscription schedule's phases as Stripe holds them (read before a release, so its terms are kept on record). */
  scheduleSnapshot(scheduleId: string): Promise<ScheduleSnapshot>;
  /** A Stripe-hosted page where the customer updates their card. */
  updateCardUrl(customerId: string, returnUrl: string): Promise<string>;
  /** Retries an open invoice now (after the card was updated). */
  payInvoice(invoiceId: string, o?: WriteOpts): Promise<boolean>;
  /** The invoice's status now: draft, open, paid, uncollectible or void. */
  invoiceStatus(invoiceId: string): Promise<string>;
  /** Why the invoice's last payment failed ("Your card was declined."), from its payment intent; null when unknown. */
  paymentFailureReason(invoiceId: string): Promise<string | null>;
  /**
   * When the customer's bank asks them to confirm the payment (3-D Secure under SCA: the payment intent is
   * requires_action), the invoice's own Stripe-hosted page, where they confirm it; null otherwise. A new card does not
   * help such a payment, so the recovery link sends them there instead of to the card form.
   */
  paymentActionUrl(invoiceId: string): Promise<string | null>;
  /**
   * Win-back: a Stripe Checkout page that restarts the old price and quantity, with a one-customer coupon when
   * percentOff > 0. `couponId` reuses the coupon made for an earlier open of the same link; the one used is returned.
   */
  comebackCheckout(o: ComebackInput, w?: WriteOpts): Promise<{ url: string; couponId: string | null }>;
}

interface RawSub {
  id: string;
  status: string;
  start_date: number;
  trial_end: number | null;
  cancel_at_period_end: boolean;
  pause_collection?: { resumes_at?: number | null } | null;
  /** The managing subscription schedule: an id, or the object when expanded. */
  schedule?: string | { id: string } | null;
  collection_method?: string | null;
  metadata?: Record<string, string> | null;
  /** Expanded in customer(): a PaymentMethod object (or an id when not expanded). */
  default_payment_method?: string | RawPaymentMethod | null;
  /** API 2025-03-31.basil removed the singular `discount`; `discounts` holds ids, or Discount objects when expanded. */
  discounts?: StripeDiscountLike[];
  items: { data: (StripeItemLike & { id: string; price: StripeItemLike["price"] & { id: string; nickname?: string | null; product?: string | { name?: string } } })[] };
}

/**
 * Subscription statuses that are not over: a paying (or about to pay) customer, and the ones Stripe holds open after
 * failed payments or a trial without a card (unpaid, paused): a new card can still bring them back, so they are not
 * cancellations. `incomplete` is not here: its first payment never went through (an abandoned checkout or payment
 * form), so it is not a customer yet, and when Stripe expires it (`incomplete_expired`) nobody cancelled anything.
 */
export const LIVE_STATUSES = ["active", "trialing", "past_due", "unpaid", "paused"];
const LIVE = LIVE_STATUSES;

interface RawCustomer {
  id: string;
  email: string | null;
  name: string | null;
  created: number;
  deleted?: boolean;
  invoice_settings?: { default_payment_method?: string | RawPaymentMethod | null };
}

interface RawPaymentMethod {
  card?: { exp_month?: number; exp_year?: number } | null;
}

/** Card expiry of an expanded PaymentMethod (null for an id, a bank account or a missing method). */
export function cardOf(pm: string | RawPaymentMethod | null | undefined): CardInfo | null {
  if (!pm || typeof pm !== "object" || !pm.card || typeof pm.card !== "object") return null;
  const { exp_month: m, exp_year: y } = pm.card;
  // A malformed payload (month 13, a string) must not become an expiry date the card-expiry email acts on.
  if (!Number.isInteger(m) || !Number.isInteger(y) || m! < 1 || m! > 12 || y! < 2000 || y! > 2200) return null;
  return { expMonth: m!, expYear: y! };
}

/** The earliest end of the expanded discounts (Discount.end is null for "forever" coupons). */
function discountEnd(discounts: StripeDiscountLike[] | undefined): Date | null {
  const ends = (discounts ?? []).map((d) => (typeof d === "object" && d && "end" in d && typeof (d as { end?: unknown }).end === "number" ? (d as { end: number }).end : null)).filter((x): x is number => x !== null);
  return ends.length ? new Date(Math.min(...ends) * 1000) : null;
}

export function toSubscriptionInfo(s: RawSub, productNames: Record<string, string> = {}): SubscriptionInfo {
  const item = s.items.data[0];
  const product = item?.price.product;
  const productName = typeof product === "object" ? product?.name : product ? productNames[product] : undefined;
  return {
    id: s.id,
    status: s.status,
    priceId: item?.price.id ?? null,
    plan: productName ?? item?.price.nickname ?? item?.price.id ?? null,
    interval: item?.price.recurring?.interval ?? null,
    mrrCents: subscriptionMrrCents(s.items.data, s.discounts),
    currency: (item?.price.currency ?? "usd").toUpperCase(),
    itemId: item?.id ?? null,
    startedAt: new Date(s.start_date * 1000),
    trialEnd: s.trial_end ? new Date(s.trial_end * 1000) : null,
    cancelAtPeriodEnd: s.cancel_at_period_end,
    pauseResumesAt: s.pause_collection?.resumes_at ? new Date(s.pause_collection.resumes_at * 1000) : null,
    discountEndsAt: discountEnd(s.discounts),
    quantity: typeof item?.quantity === "number" && item.quantity > 0 ? item.quantity : 1,
    scheduleId: typeof s.schedule === "string" ? s.schedule : (s.schedule?.id ?? null),
    collectionMethod: s.collection_method ?? null,
    metered: s.items.data.some((i) => i.price.recurring?.usage_type === "metered"),
  };
}

const addMonths = (d: Date, m: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + m);
  return x;
};

export class RestStripe implements StripeApi {
  readonly mode: "live" | "test";
  private readonly injected: FetchLike | null;
  constructor(
    private key: string,
    fetch?: FetchLike,
    private now: () => Date = () => new Date(),
  ) {
    this.mode = key.includes("_live_") ? "live" : "test";
    this.injected = fetch ?? null;
  }

  /** The HTTP client: the injected one (tests), else safeFetch locked to api.stripe.com with the given timeout. */
  private fetchWith(timeoutMs?: number): FetchLike {
    return this.injected ?? safeFetch({ allowHosts: ["api.stripe.com"] }, timeoutMs);
  }

  private async call<T>(method: "GET" | "POST", path: string, params: Record<string, unknown> = {}, idempotencyKey?: string, timeoutMs?: number): Promise<T> {
    const body = formEncode(params);
    const url = method === "GET" && body ? `${API}${path}?${body}` : `${API}${path}`;
    const headers: Record<string, string> = { authorization: `Bearer ${this.key}`, "stripe-version": STRIPE_API_VERSION };
    if (method === "POST") headers["content-type"] = "application/x-www-form-urlencoded";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    const res = await this.fetchWith(timeoutMs)(url, { method, headers, body: method === "POST" ? body : undefined });
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string } } & T;
    // Stripe error messages never contain the key; they are safe to show to the admin.
    if (!res.ok) {
      const header = res.headers.get("retry-after");
      const ra = header === null || header.trim() === "" ? NaN : Number(header);
      throw new StripeError(json.error?.message ?? `Stripe answered HTTP ${res.status}.`, res.status, json.error?.code ?? null, Number.isFinite(ra) && ra >= 0 ? ra : null);
    }
    return json;
  }

  async customer(id: string): Promise<CustomerInfo> {
    // Expand stays shallow (Stripe allows four levels): the default card for its expiry, discounts for MRR and their end.
    const c = await this.call<RawCustomer>(
      "GET",
      `/customers/${encodeURIComponent(id)}`,
      { expand: ["invoice_settings.default_payment_method"] },
    );
    if (c.deleted) throw new StripeError("This customer was deleted in Stripe.", 404);
    // Product names are read separately (data.items.data.price.product would be five levels).
    const subs = await this.call<{ data: RawSub[] }>("GET", "/subscriptions", { customer: id, status: "all", limit: 20, expand: ["data.discounts", "data.default_payment_method"] });
    const live = subs.data.filter((s) => LIVE.includes(s.status));
    const productIds = [...new Set(live.map((s) => s.items.data[0]?.price.product).filter((p): p is string => typeof p === "string"))].slice(0, 5);
    const names: Record<string, string> = {};
    for (const pid of productIds) {
      const p = await this.call<{ name?: string }>("GET", `/products/${encodeURIComponent(pid)}`).catch(() => null);
      if (p?.name) names[pid] = p.name;
    }
    return {
      id: c.id,
      email: c.email,
      name: c.name,
      createdAt: new Date(c.created * 1000),
      subscriptions: live.map((s) => toSubscriptionInfo(s, names)),
      card: cardOf(c.invoice_settings?.default_payment_method) ?? cardOf(live[0]?.default_payment_method),
    };
  }

  async listCustomers(startingAfter: string | null, limit = 100, products: Map<string, string> = new Map(), opts: ListOptions = {}): Promise<CustomerPage> {
    // Expand paths stay at four segments or fewer, counting the list's own `data` (Stripe allows four levels).
    // customer.subscriptions holds the subscriptions that are not canceled; API 2025-03-31.basil: `discounts` plural.
    // Subscriptions and their discounts are needed for MRR; the two card expansions are the first to go (`lean`).
    const expand = ["data.subscriptions", "data.subscriptions.data.discounts", ...(opts.lean ? [] : ["data.invoice_settings.default_payment_method", "data.subscriptions.data.default_payment_method"])];
    const page = await this.call<{
      data: (RawCustomer & { subscriptions?: { data?: RawSub[] } })[];
      has_more: boolean;
    }>("GET", "/customers", { limit, ...(startingAfter ? { starting_after: startingAfter } : {}), expand }, undefined, opts.timeoutMs);
    const live = (c: { subscriptions?: { data?: RawSub[] } }) => (c.subscriptions?.data ?? []).filter((s) => LIVE.includes(s.status));
    const wanted = [...new Set(page.data.flatMap((c) => live(c).map((s) => s.items.data[0]?.price.product)).filter((p): p is string => typeof p === "string" && !products.has(p)))];
    for (let i = 0; i < wanted.length; i += 100) {
      const list = await this.call<{ data: { id: string; name?: string }[] }>("GET", "/products", { ids: wanted.slice(i, i + 100), limit: 100 }, undefined, opts.timeoutMs).catch(() => ({ data: [] }));
      for (const p of list.data) if (p.name) products.set(p.id, p.name);
    }
    const names = Object.fromEntries(products);
    return {
      // The list never holds deleted customers (they are not Customer objects there), so there is nothing to filter.
      customers: page.data
        .map((c) => {
          const subs = live(c);
          return {
            id: c.id,
            email: c.email,
            name: c.name,
            createdAt: new Date(c.created * 1000),
            subscriptions: subs.map((s) => toSubscriptionInfo(s, names)),
            ...(opts.lean ? {} : { card: cardOf(c.invoice_settings?.default_payment_method) ?? cardOf(subs[0]?.default_payment_method) }),
          };
        }),
      hasMore: page.has_more,
      lastId: page.data.at(-1)?.id ?? null,
    };
  }

  async applyDiscount(subId: string, percentOff: number, months: number, o: WriteOpts = {}) {
    const coupon = await this.call<{ id: string }>(
      "POST",
      "/coupons",
      { percent_off: percentOff, duration: "repeating", duration_in_months: months, name: `OpenRetain save offer ${percentOff}% x ${months}mo`, max_redemptions: 1 },
      idempotencyKey(o.actionId, "coupon"),
    );
    // `discounts` replaces the whole list, so keep the discounts the subscription already has.
    const sub = await this.call<{ discounts?: (string | { id: string })[]; metadata?: Record<string, string> | null }>("GET", `/subscriptions/${encodeURIComponent(subId)}`);
    // A retry of an action that already went through (the answer was lost): the coupon is on the subscription already,
    // and the update that put it there recorded the action in the same request.
    if (o.actionId && sub.metadata?.[ACTION_METADATA_KEY] === o.actionId) return;
    const keep = (sub.discounts ?? []).map((d) => ({ discount: typeof d === "string" ? d : d.id }));
    await this.call(
      "POST",
      `/subscriptions/${encodeURIComponent(subId)}`,
      { discounts: [...keep, { coupon: coupon.id }], ...(o.actionId ? { metadata: { [ACTION_METADATA_KEY]: o.actionId } } : {}) },
      idempotencyKey(o.actionId, "discount"),
    );
  }

  async pause(subId: string, months: number, o: WriteOpts = {}) {
    // From the moment of the decision, not of this request: a retry sends the same resumes_at.
    const resumesAt = Math.floor(addMonths(o.at ?? this.now(), months).getTime() / 1000);
    await this.call(
      "POST",
      `/subscriptions/${encodeURIComponent(subId)}`,
      { pause_collection: { behavior: "void", resumes_at: resumesAt }, ...(o.actionId ? { metadata: { [ACTION_METADATA_KEY]: o.actionId } } : {}) },
      idempotencyKey(o.actionId, "pause"),
    );
  }

  async switchPlan(subId: string, itemId: string, priceId: string, o: WriteOpts = {}) {
    await this.call(
      "POST",
      `/subscriptions/${encodeURIComponent(subId)}`,
      { items: [{ id: itemId, price: priceId }], proration_behavior: "create_prorations", ...(o.actionId ? { metadata: { [ACTION_METADATA_KEY]: o.actionId } } : {}) },
      idempotencyKey(o.actionId, "switch"),
    );
  }

  async extendTrial(subId: string, days: number, o: WriteOpts = {}) {
    const raw = await this.call<RawSub>("GET", `/subscriptions/${encodeURIComponent(subId)}`);
    // Already extended by this action (a retry after a lost answer): extending again would add the days twice.
    if (o.actionId && raw.metadata?.[ACTION_METADATA_KEY] === o.actionId) return;
    const sub = toSubscriptionInfo(raw);
    const now = o.at ?? this.now();
    const from = sub.trialEnd && sub.trialEnd > now ? sub.trialEnd : now;
    const trialEnd = Math.floor(from.getTime() / 1000) + days * 86400;
    await this.call(
      "POST",
      `/subscriptions/${encodeURIComponent(subId)}`,
      { trial_end: trialEnd, proration_behavior: "none", ...(o.actionId ? { metadata: { [ACTION_METADATA_KEY]: o.actionId } } : {}) },
      idempotencyKey(o.actionId, "trial"),
    );
  }

  async cancelAtPeriodEnd(subId: string, o: WriteOpts = {}) {
    const s = await this.call<{ current_period_end?: number | null; cancel_at?: number | null; items?: { data?: { current_period_end?: number | null }[] } }>(
      "POST",
      `/subscriptions/${encodeURIComponent(subId)}`,
      { cancel_at_period_end: true, cancellation_details: { comment: "Cancelled in the OpenRetain cancel flow" } },
      idempotencyKey(o.actionId, "cancel"),
    );
    // API 2025-03-31.basil moved current_period_end onto the items; cancel_at is set once cancelled at period end.
    const end = s?.cancel_at ?? s?.current_period_end ?? s?.items?.data?.[0]?.current_period_end ?? null;
    return typeof end === "number" ? new Date(end * 1000) : null;
  }

  async releaseSchedule(scheduleId: string, o: WriteOpts = {}) {
    await this.call("POST", `/subscription_schedules/${encodeURIComponent(scheduleId)}/release`, { preserve_cancel_date: true }, idempotencyKey(o.actionId, "release"));
  }

  async scheduleSnapshot(scheduleId: string) {
    return readSchedule(await this.call<Parameters<typeof readSchedule>[0]>("GET", `/subscription_schedules/${encodeURIComponent(scheduleId)}`));
  }

  async updateCardUrl(customerId: string, returnUrl: string) {
    const s = await this.call<{ url: string }>("POST", "/billing_portal/sessions", {
      customer: customerId,
      return_url: returnUrl,
      flow_data: { type: "payment_method_update", after_completion: { type: "redirect", redirect: { return_url: returnUrl } } },
    });
    return s.url;
  }

  async invoiceStatus(invoiceId: string) {
    return (await this.call<{ status: string }>("GET", `/invoices/${encodeURIComponent(invoiceId)}`)).status;
  }

  async paymentActionUrl(invoiceId: string) {
    type Pi = { status?: string } | string | null | undefined;
    const inv = await this.call<{ status: string; hosted_invoice_url?: string | null; payments?: { data?: { payment?: { payment_intent?: Pi } }[] } }>(
      "GET",
      `/invoices/${encodeURIComponent(invoiceId)}`,
      { expand: ["payments.data.payment.payment_intent"] },
    );
    if (inv.status !== "open" || !inv.hosted_invoice_url) return null;
    const waiting = (inv.payments?.data ?? []).some((p) => {
      const pi = p.payment?.payment_intent;
      return Boolean(pi && typeof pi === "object" && pi.status === "requires_action");
    });
    return waiting ? inv.hosted_invoice_url : null;
  }

  async paymentFailureReason(invoiceId: string) {
    // API 2025-03-31.basil: the payment intent sits under invoice.payments (InvoicePayment.payment.payment_intent).
    type Pi = { last_payment_error?: { message?: string } | null } | string | null | undefined;
    const inv = await this.call<{ payments?: { data?: { payment?: { payment_intent?: Pi } }[] }; payment_intent?: Pi; last_finalization_error?: { message?: string } | null }>(
      "GET",
      `/invoices/${encodeURIComponent(invoiceId)}`,
      { expand: ["payments.data.payment.payment_intent"] },
    );
    const msg = (pi: Pi) => (pi && typeof pi === "object" ? (pi.last_payment_error?.message ?? null) : null);
    for (const p of inv.payments?.data ?? []) {
      const m = msg(p.payment?.payment_intent);
      if (m) return m;
    }
    return msg(inv.payment_intent) ?? inv.last_finalization_error?.message ?? null;
  }

  async comebackCheckout(o: ComebackInput, w: WriteOpts = {}) {
    let couponId: string | null = null;
    if (o.percentOff > 0) {
      // One coupon per customer: every open of the link (mail scanners included) reuses it instead of making another.
      couponId = o.couponId ?? null;
      if (!couponId) {
        const coupon = await this.call<{ id: string }>(
          "POST",
          "/coupons",
          { percent_off: o.percentOff, duration: "repeating", duration_in_months: o.months, name: `OpenRetain comeback ${o.percentOff}% x ${o.months}mo`, max_redemptions: 1 },
          idempotencyKey(w.actionId, "comeback-coupon"),
        );
        couponId = coupon.id;
      }
    }
    const s = await this.call<{ url: string }>("POST", "/checkout/sessions", {
      mode: "subscription",
      customer: o.customerId,
      line_items: [{ price: o.priceId, quantity: Math.max(1, Math.round(o.quantity)) }],
      discounts: couponId ? [{ coupon: couponId }] : undefined,
      success_url: o.successUrl,
      cancel_url: o.cancelUrl,
    });
    return { url: s.url, couponId };
  }

  /**
   * Which permissions of the restricted key work, by one cheap list call each (limit=1, read only). A 403 means the key
   * lacks that resource; any other error leaves it unknown. Write access cannot be tested without writing: Stripe
   * refuses the first offer or link that needs it, and the error names the permission.
   */
  async checkPermissions(perms: readonly KeyPermission[] = STRIPE_KEY_PERMISSIONS): Promise<PermissionCheck[]> {
    const out: PermissionCheck[] = [];
    for (const p of perms) {
      try {
        await this.call("GET", p.probe);
        out.push({ resource: p.resource, access: p.access, ok: true });
      } catch (err) {
        if (err instanceof StripeError && (err.status === 401 || err.status === 403)) out.push({ resource: p.resource, access: p.access, ok: false, message: err.message });
        else out.push({ resource: p.resource, access: p.access, ok: null, message: err instanceof Error ? err.message : String(err) });
      }
    }
    return out;
  }

  async payInvoice(invoiceId: string, o: WriteOpts = {}) {
    try {
      // One payment attempt per action (the card update that triggered it); without one, at most one a minute.
      const key = idempotencyKey(o.actionId, `pay:${invoiceId}`) ?? `openretain-pay-${invoiceId}-${Math.floor(this.now().getTime() / 60000)}`;
      const inv = await this.call<{ status: string }>("POST", `/invoices/${encodeURIComponent(invoiceId)}/pay`, {}, key);
      return inv.status === "paid";
    } catch (err) {
      if (err instanceof StripeError && err.status === 402) return false; // card declined again
      throw err;
    }
  }
}

/** One phase of a subscription schedule: when it runs and the terms it sets. */
export interface SchedulePhase {
  start: Date | null;
  end: Date | null;
  items: { price: string; quantity: number | null }[];
  /** Coupon, discount or promotion code ids the phase applies. */
  discounts: string[];
  trialEnd: Date | null;
}
export interface ScheduleSnapshot {
  id: string;
  endBehavior: string | null;
  phases: SchedulePhase[];
}

const idOf = (v: unknown): string | null => (typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);
const dateOf = (v: unknown): Date | null => (typeof v === "number" ? new Date(v * 1000) : null);

/** Reads a raw subscription schedule into its phases (pure, so it is unit-tested). */
export function readSchedule(raw: {
  id: string;
  end_behavior?: string | null;
  phases?: { start_date?: number | null; end_date?: number | null; trial_end?: number | null; items?: { price?: unknown; quantity?: number | null }[]; discounts?: { coupon?: unknown; discount?: unknown; promotion_code?: unknown }[] }[];
}): ScheduleSnapshot {
  return {
    id: raw.id,
    endBehavior: raw.end_behavior ?? null,
    phases: (raw.phases ?? []).map((p) => ({
      start: dateOf(p.start_date),
      end: dateOf(p.end_date),
      trialEnd: dateOf(p.trial_end),
      items: (p.items ?? []).map((i) => ({ price: idOf(i.price) ?? "?", quantity: typeof i.quantity === "number" ? i.quantity : null })),
      discounts: (p.discounts ?? []).map((d) => idOf(d.coupon) ?? idOf(d.discount) ?? idOf(d.promotion_code)).filter((x): x is string => Boolean(x)),
    })),
  };
}

/**
 * The phases of a schedule that had not started yet, in words, for the customer's timeline: what a release before a
 * cancellation keeps from being lost (an admin can recreate them in Stripe if the customer stays after all).
 */
export function laterPhases(s: ScheduleSnapshot, now = new Date()): string[] {
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "open end");
  return s.phases
    .filter((p) => p.start && p.start.getTime() > now.getTime())
    .map(
      (p) =>
        `${day(p.start)} to ${day(p.end)}: ${p.items.map((i) => `${i.price}${i.quantity && i.quantity !== 1 ? ` x ${i.quantity}` : ""}`).join(", ") || "no items"}` +
        (p.discounts.length ? `, discounts ${p.discounts.join(", ")}` : "") +
        (p.trialEnd ? `, trial to ${day(p.trialEnd)}` : ""),
    );
}

/** Demo and preview mode: no network, every action "succeeds" and is recorded. */
export class DemoStripe implements StripeApi {
  readonly mode = "demo" as const;
  readonly calls: string[] = [];
  /** The action id each write carried (tests check that every write has one). */
  readonly actions: (string | undefined)[] = [];
  protected record(o?: WriteOpts) {
    this.actions.push(o?.actionId);
  }
  async customer(id: string): Promise<CustomerInfo> {
    this.calls.push(`customer ${id}`);
    const created = new Date(Date.now() - 200 * 86400000);
    return {
      id,
      email: "preview@example.com",
      name: "Preview customer",
      createdAt: created,
      subscriptions: [
        {
          id: "sub_preview",
          status: "active",
          priceId: "price_team_monthly",
          plan: "Team",
          interval: "month",
          mrrCents: 9900,
          currency: "USD",
          itemId: "si_preview",
          startedAt: created,
          trialEnd: null,
          cancelAtPeriodEnd: false,
          pauseResumesAt: null,
          discountEndsAt: null,
          quantity: 1,
        },
      ],
      card: { expMonth: 12, expYear: new Date().getUTCFullYear() + 2 },
    };
  }
  async listCustomers(): Promise<CustomerPage> {
    this.calls.push("list customers");
    return { customers: [], hasMore: false, lastId: null };
  }
  async applyDiscount(subId: string, p: number, m: number, o?: WriteOpts) {
    this.record(o);
    this.calls.push(`discount ${subId} ${p}% ${m}mo`);
  }
  async pause(subId: string, m: number, o?: WriteOpts) {
    this.record(o);
    this.calls.push(`pause ${subId} ${m}mo`);
  }
  async switchPlan(subId: string, _item: string, price: string, o?: WriteOpts) {
    this.record(o);
    this.calls.push(`switch ${subId} ${price}`);
  }
  async extendTrial(subId: string, d: number, o?: WriteOpts) {
    this.record(o);
    this.calls.push(`trial ${subId} +${d}d`);
  }
  async cancelAtPeriodEnd(subId: string, o?: WriteOpts) {
    this.record(o);
    this.calls.push(`cancel ${subId}`);
    return addMonths(new Date(), 1);
  }
  async releaseSchedule(scheduleId: string, o?: WriteOpts) {
    this.record(o);
    this.calls.push(`release ${scheduleId}`);
  }
  async scheduleSnapshot(scheduleId: string): Promise<ScheduleSnapshot> {
    this.calls.push(`schedule ${scheduleId}`);
    return { id: scheduleId, endBehavior: "release", phases: [] };
  }
  async updateCardUrl(_c: string, returnUrl: string) {
    return returnUrl;
  }
  // The parameter is kept so test fakes that extend DemoStripe can read the invoice id.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async invoiceStatus(_invoiceId: string) {
    return "open";
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async paymentFailureReason(_invoiceId: string): Promise<string | null> {
    return null;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async paymentActionUrl(_invoiceId: string): Promise<string | null> {
    return null;
  }
  async comebackCheckout(o: ComebackInput, w?: WriteOpts) {
    this.record(w);
    this.calls.push(`comeback ${o.customerId} ${o.priceId} x${o.quantity} ${o.percentOff}% ${o.months}mo`);
    return { url: o.successUrl, couponId: o.couponId ?? (o.percentOff > 0 ? "co_demo" : null) };
  }
  async payInvoice() {
    return true;
  }
}

/**
 * Verifies a Stripe webhook signature header ("t=...,v1=...") over the raw body, with a 5-minute tolerance.
 * https://docs.stripe.com/webhooks#verify-manually
 */
export function verifyStripeSignature(rawBody: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length) return false;
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  return sigs.some((s) => s.length === expected.length && safeEqual(s, expected));
}

export function signStripePayload(rawBody: string, secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex")}`;
}
