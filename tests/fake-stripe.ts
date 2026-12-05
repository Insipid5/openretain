import { OutboundError } from "@/lib/outbound";
import { DemoStripe, type CustomerInfo, type ScheduleSnapshot, type SubscriptionInfo } from "@/lib/stripe";

/** A Stripe whose customers the test chooses: `live[cus]` is the list of live subscriptions (none when absent). */
export class FakeStripe extends DemoStripe {
  live = new Map<string, SubscriptionInfo[]>();
  failing = new Set<string>();
  asked: string[] = [];
  /** invoice id -> status; "throw" makes Stripe fail for it. Unknown invoices are open. */
  invoices = new Map<string, string>();
  /** invoice id -> why its payment failed. */
  reasons = new Map<string, string>();
  /** schedule id -> its phases; "throw" makes reading it fail. Unknown schedules have none. */
  schedules = new Map<string, ScheduleSnapshot | "throw">();
  async scheduleSnapshot(id: string): Promise<ScheduleSnapshot> {
    this.calls.push(`schedule ${id}`);
    const s = this.schedules.get(id);
    if (s === "throw") throw new Error("Stripe is down");
    return s ?? { id, endBehavior: "release", phases: [] };
  }
  async paymentFailureReason(invoiceId: string): Promise<string | null> {
    return this.reasons.get(invoiceId) ?? null;
  }
  /** invoice id -> the hosted invoice page, for a payment the bank asks the customer to confirm (SCA). */
  actionUrls = new Map<string, string>();
  async paymentActionUrl(invoiceId: string): Promise<string | null> {
    return this.actionUrls.get(invoiceId) ?? null;
  }
  async invoiceStatus(id: string) {
    const st = this.invoices.get(id) ?? "open";
    if (st === "throw") throw new Error("Stripe is down");
    return st;
  }
  async customer(id: string): Promise<CustomerInfo> {
    this.asked.push(id);
    if (this.failing.has(id)) throw new Error("Stripe is down");
    return { id, email: `${id}@fake.test`, name: null, createdAt: new Date(Date.now() - 400 * 86_400_000), subscriptions: this.live.get(id) ?? [], card: null };
  }
}

export function sub(id: string, over: Partial<SubscriptionInfo> = {}): SubscriptionInfo {
  return {
    id,
    status: "active",
    priceId: "price_team_monthly",
    plan: "Team",
    interval: "month",
    mrrCents: 9900,
    currency: "USD",
    itemId: `si_${id}`,
    startedAt: new Date(Date.now() - 300 * 86_400_000),
    trialEnd: null,
    cancelAtPeriodEnd: false,
    pauseResumesAt: null,
    discountEndsAt: null,
    quantity: 1,
    ...over,
  };
}

/** A raw Stripe customer as the list endpoint returns it (subscriptions expanded). */
export interface RawListCustomer {
  id: string;
  email: string;
  name: string;
  created: number;
  invoice_settings?: { default_payment_method?: { id: string; card: { exp_month: number; exp_year: number } } | null };
  subscriptions: { data: Record<string, unknown>[] };
}

/**
 * The Stripe REST API's customer list, for the import (RestStripe over this fetch): pages by `limit` and
 * `starting_after` over `customers` (newest first, as given), with scripted trouble:
 * - `script`: answers for the next list calls, in order ("timeout" throws like safeFetch does, a number is an HTTP
 *   status, optionally with Retry-After);
 * - `slowAbove`: a page larger than this times out (a slow account), unless the call is lean (no card expansions) and
 *   `leanHelps` is set;
 * - a `starting_after` that is not (or no longer) in `customers` answers 400 resource_missing, as Stripe does.
 * `clock` advances by `msPerCall` on every list call (for time-budget tests).
 */
export class FakeStripeApi {
  customers: RawListCustomer[] = [];
  script: ("timeout" | { status: number; retryAfter?: number })[] = [];
  slowAbove = Infinity;
  leanHelps = false;
  calls: string[] = [];
  now = 0;
  msPerCall = 0;
  clock = () => this.now;
  fetch = async (url: string): Promise<Response> => {
    const u = decodeURIComponent(url);
    if (u.includes("/v1/products?")) return json({ data: [{ id: "prod_team", name: "Team" }] });
    if (!u.includes("/v1/customers?")) return json({});
    this.calls.push(u);
    this.now += this.msPerCall;
    const next = this.script.shift();
    if (next === "timeout") throw new OutboundError("The request timed out.");
    if (next) return json({ error: { message: `HTTP ${next.status}`, type: "api_error" } }, next.status, next.retryAfter !== undefined ? { "retry-after": String(next.retryAfter) } : {});
    const limit = Number(/[?&]limit=(\d+)/.exec(u)?.[1] ?? 10);
    const lean = !u.includes("default_payment_method");
    if (limit > this.slowAbove && !(lean && this.leanHelps)) throw new OutboundError("The request timed out.");
    if (this.leanHelps && !lean) throw new OutboundError("The request timed out.");
    const after = /starting_after=([^&]+)/.exec(u)?.[1];
    let from = 0;
    if (after) {
      const i = this.customers.findIndex((c) => c.id === after);
      if (i < 0) return json({ error: { type: "invalid_request_error", code: "resource_missing", message: `No such customer: '${after}'`, param: "starting_after" } }, 400);
      from = i + 1;
    }
    const data = this.customers.slice(from, from + limit).map((c) => (lean ? { ...c, invoice_settings: {} } : c));
    return json({ data, has_more: from + limit < this.customers.length });
  };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** A live raw subscription for FakeStripeApi customers. */
export function rawSub(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    status: "active",
    start_date: 1_700_000_000,
    trial_end: null,
    cancel_at_period_end: false,
    discounts: [],
    default_payment_method: null,
    items: { data: [{ id: `si_${id}`, quantity: 1, price: { id: "price_team", nickname: null, product: "prod_team", unit_amount: 4900, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] },
    ...over,
  };
}
