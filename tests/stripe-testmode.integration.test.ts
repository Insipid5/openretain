import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stripeTestTarget } from "./stripe-target";

/*
 * Opt-in: the cancel and recovery paths against a Stripe account in TEST mode, through the real client and the real
 * webhook handling. Skipped unless one of these is set; a live key is refused before any request:
 *
 *   STRIPE_TEST_KEY=sk_test_... npx vitest run tests/stripe-testmode.integration.test.ts
 *   STRIPE_MOCK_URL=http://localhost:12111 npx vitest run tests/stripe-testmode.integration.test.ts
 *
 * With a test key it creates a product and price, then per case a test clock with a customer and a subscription
 * (test clocks let a renewal fail without waiting a month), and deletes the clocks (with their customers) at the end.
 * It covers: a save with a coupon (and a retry of it that adds nothing), a pause, a cancellation at period end, a failed
 * renewal recovered by a new card, and duplicate and out-of-order webhooks. Against stripe-mock (stateless fixtures)
 * the same requests run and must be accepted; the checks of Stripe's resulting state need the test key.
 */
const target = stripeTestTarget();
const REAL = target?.kind === "stripe";
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-testmode-"));
process.env.APP_SECRET = "testmode-suite-secret-0123456789abcdefgh";

type Obj = Record<string, unknown> & { id: string };
let S: typeof import("@/lib/stripe");
let svc: typeof import("@/lib/retention/service");
let hooks: typeof import("@/lib/retention/webhook-log");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let T: typeof import("@/db/schema");
let D: typeof import("drizzle-orm");
let workspaceId = 0;
let publicId = "";
let priceId = "";
let productId = "";
const clocks: string[] = [];
const errors: string[] = [];

/** Every request of this suite and of the client under test goes to the target, never to a live account. */
const targetFetch = async (url: string, init?: { method?: string; headers?: Record<string, string> | Headers; body?: string }) => {
  const res = await fetch(url.replace("https://api.stripe.com", target!.base), init as RequestInit);
  if (!res.ok) errors.push(`${init?.method ?? "GET"} ${url.replace("https://api.stripe.com", "")} -> ${res.status} ${await res.clone().text()}`);
  return res;
};
const client = () => new S.RestStripe(target!.key, targetFetch);

/** A raw Stripe request for the set-up the client has no method for (products, clocks, cards). */
async function api<R = Obj>(method: "GET" | "POST" | "DELETE", p: string, params: Record<string, unknown> = {}): Promise<R> {
  const body = S.formEncode(params);
  const url = `https://api.stripe.com/v1${p}${method !== "POST" && body ? `?${body}` : ""}`;
  const res = await targetFetch(url, {
    method,
    headers: { authorization: `Bearer ${target!.key}`, "stripe-version": S.STRIPE_API_VERSION, ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: method === "POST" ? body : undefined,
  });
  const json = (await res.json()) as R & { error?: { message?: string } };
  if (!res.ok) throw new Error(`${method} ${p}: ${json.error?.message ?? res.status}`);
  return json;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

async function clock(frozen = nowSec()): Promise<string> {
  const c = await api("POST", "/test_helpers/test_clocks", { frozen_time: frozen, name: "openretain-testmode" });
  clocks.push(c.id);
  return c.id;
}
async function advance(clockId: string, to: number) {
  await api("POST", `/test_helpers/test_clocks/${clockId}/advance`, { frozen_time: to });
  if (!REAL) return;
  for (let i = 0; i < 60; i++) {
    const c = await api<{ status: string }>("GET", `/test_helpers/test_clocks/${clockId}`);
    if (c.status === "ready") return;
    if (c.status === "internal_failure") throw new Error("test clock failed to advance");
    await sleep(2000);
  }
  throw new Error("test clock still advancing after two minutes");
}

/** A customer on its own test clock with a paid monthly subscription. */
async function subscriber(card = "pm_card_visa"): Promise<{ clockId: string; customer: string; sub: Obj; start: number }> {
  const start = nowSec();
  const clockId = await clock(start);
  const c = await api("POST", "/customers", { email: `testmode+${clockId.slice(-8)}@example.com`, test_clock: clockId, payment_method: card, invoice_settings: { default_payment_method: card } });
  const pm = await api<{ data: Obj[] }>("GET", `/customers/${c.id}/payment_methods`);
  if (pm.data[0]) await api("POST", `/customers/${c.id}`, { invoice_settings: { default_payment_method: pm.data[0].id } });
  const sub = await api("POST", "/subscriptions", { customer: c.id, items: [{ price: priceId }] });
  // stripe-mock answers every read with the same fixtures: use the subscription its customer read lists.
  if (!REAL) sub.id = (await client().customer(c.id)).subscriptions[0]!.id;
  return { clockId, customer: c.id, sub, start };
}

function link(customer: string, subscription: string) {
  return import("@/lib/retention/signing").then(({ signLinkToken }) => signLinkToken(svc.secretFor(publicId), { customer, subscription, expiresAt: nowSec() + 600 }));
}
async function startFlow(customer: string, subscription: string) {
  return svc.startSession({ publicId, customer, subscription, hash: await link(customer, subscription), locale: "en" }, () => 0.1);
}
const event = (id: string, type: string, created: number, object: Record<string, unknown>) => ({ id, type, created, data: { object } });

beforeAll(async () => {
  if (!target) return;
  S = await import("@/lib/stripe");
  svc = await import("@/lib/retention/service");
  hooks = await import("@/lib/retention/webhook-log");
  T = await import("@/db/schema");
  D = await import("drizzle-orm");
  db = await (await import("@/db")).getDb();
  const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
  publicId = DEMO_PUBLIC_ID;
  const [ws] = await db.select().from(T.retentionSettings).where(D.eq(T.retentionSettings.publicId, publicId));
  workspaceId = ws!.workspaceId;
  // One flow, so the reason decides the offer: price -> a discount, not-using -> a pause, other -> none.
  await db.update(T.flows).set({ status: "draft" }).where(D.and(D.eq(T.flows.workspaceId, workspaceId), D.ne(T.flows.name, "Default flow")));
  svc.setStripeForTests(() => client());

  if (REAL) {
    // Belt and braces next to the key check: the account answers in test mode, or nothing runs.
    const balance = await api<{ livemode: boolean }>("GET", "/balance");
    if (balance.livemode !== false) throw new Error("The key answered in live mode; refusing to run.");
  }
  const product = await api("POST", "/products", { name: "OpenRetain test-mode suite" });
  productId = product.id;
  const price = await api("POST", "/prices", { product: product.id, unit_amount: 4900, currency: "usd", recurring: { interval: "month" } });
  priceId = price.id;
}, 120_000);

afterAll(async () => {
  if (!target) return;
  svc?.setStripeForTests(null);
  if (!REAL) return;
  for (const c of clocks) await api("DELETE", `/test_helpers/test_clocks/${c}`).catch(() => {});
  if (productId) await api("POST", `/products/${productId}`, { active: false }).catch(() => {});
}, 120_000);

describe("STRIPE_TEST_KEY", () => {
  it("refuses live keys and anything that is not a test key, before any request", () => {
    expect(() => stripeTestTarget({ STRIPE_TEST_KEY: "sk_live_abc123" })).toThrow(/LIVE key/);
    expect(() => stripeTestTarget({ STRIPE_TEST_KEY: "rk_live_abc123" })).toThrow(/LIVE key/);
    expect(() => stripeTestTarget({ STRIPE_TEST_KEY: "pk_test_abc123" })).toThrow(/test-mode key/);
    expect(stripeTestTarget({ STRIPE_TEST_KEY: "rk_test_abc123", STRIPE_MOCK_URL: "http://localhost:12111" })?.kind).toBe("stripe");
    expect(stripeTestTarget({ STRIPE_MOCK_URL: "http://localhost:12111/" })).toEqual({ kind: "mock", key: "sk_test_123", base: "http://localhost:12111" });
    expect(stripeTestTarget({})).toBeNull();
  });
});

describe.skipIf(!target)(`Stripe ${REAL ? "test mode" : "stripe-mock"}`, () => {
  it("a save with a coupon puts one discount on the subscription, and a retry of the same action adds none", async () => {
    errors.length = 0;
    const { customer, sub } = await subscriber();
    const id = await startFlow(customer, sub.id);
    const offer = await svc.answer(id, "price", "", () => 0.1);
    expect(offer?.kind).toBe("discount");
    await svc.acceptOffer(id);
    const { session } = (await svc.loadSession(id))!;
    expect(session.outcome).toBe("saved");
    // The same action again (a retry after a lost answer): Stripe's record answers, nothing is added.
    await client().applyDiscount(sub.id, offer!.percentOff!, offer!.durationMonths!, svc.actionOf(session));
    if (REAL) {
      const after = await api<Obj & { discounts: (string | Obj)[]; metadata: Record<string, string> }>("GET", `/subscriptions/${sub.id}`, { expand: ["discounts"] });
      expect(after.discounts).toHaveLength(1);
      expect(after.metadata.openretain_action).toBe(svc.actionOf(session).actionId);
      const d = after.discounts[0] as { coupon?: { percent_off?: number }; source?: { coupon?: string | { percent_off?: number } } };
      const coupon = d.coupon ?? (typeof d.source?.coupon === "string" ? await api<{ percent_off: number }>("GET", `/coupons/${d.source.coupon}`) : d.source?.coupon);
      expect(coupon?.percent_off).toBe(offer!.percentOff);
    }
    expect(errors).toEqual([]);
  }, 120_000);

  it("a pause stops collection until the end of the pause", async () => {
    errors.length = 0;
    const { customer, sub } = await subscriber();
    const id = await startFlow(customer, sub.id);
    const offer = await svc.answer(id, "not-using", "", () => 0.1);
    expect(offer?.kind).toBe("pause");
    await svc.acceptOffer(id);
    if (REAL) {
      const after = await api<{ pause_collection: { behavior: string; resumes_at: number } | null }>("GET", `/subscriptions/${sub.id}`);
      expect(after.pause_collection?.behavior).toBe("void");
      const expected = Date.now() / 1000 + offer!.pauseMonths! * 30.4 * 86_400;
      expect(Math.abs(after.pause_collection!.resumes_at - expected)).toBeLessThan(3 * 86_400);
    }
    expect(errors).toEqual([]);
  }, 120_000);

  it("a cancellation ends the subscription at the end of the paid period", async () => {
    errors.length = 0;
    const { customer, sub } = await subscriber();
    const id = await startFlow(customer, sub.id);
    expect(await svc.answer(id, "other", "", () => 0.1)).toBeNull();
    const endsAt = await svc.confirmCancel(id);
    expect((await svc.loadSession(id))!.session.outcome).toBe("canceled");
    if (REAL) {
      const after = await api<{ status: string; cancel_at_period_end: boolean; cancel_at: number | null }>("GET", `/subscriptions/${sub.id}`);
      expect(after.status).toBe("active");
      expect(after.cancel_at_period_end).toBe(true);
      expect(endsAt?.getTime()).toBe(after.cancel_at! * 1000);
    }
    expect(errors).toEqual([]);
  }, 120_000);

  it("a failed renewal is recorded from its webhook and recovered when the customer adds a working card", async () => {
    errors.length = 0;
    const { clockId, customer, sub, start } = await subscriber();
    // The renewal is charged to a card that is declined.
    const failing = await api("POST", "/payment_methods/pm_card_chargeCustomerFail/attach", { customer });
    await api("POST", `/customers/${customer}`, { invoice_settings: { default_payment_method: failing.id } });
    await advance(clockId, start + 32 * 86_400);
    const open = await api<{ data: (Obj & { status: string; amount_due: number })[] }>("GET", "/invoices", { subscription: sub.id, status: "open" });
    const invoice = open.data[0];
    if (REAL) expect(invoice?.amount_due).toBe(4900);
    if (!invoice) return expect(REAL).toBe(false);

    const failed = await hooks.processStripeEvent(workspaceId, event(`evt_tm_fail_${invoice.id}`, "invoice.payment_failed", nowSec(), invoice));
    if (REAL) expect(failed).toBe("failed payment recorded");

    // The customer adds a card that works: OpenRetain retries the open invoice at once.
    const good = await api("POST", "/payment_methods/pm_card_visa/attach", { customer });
    await api("POST", `/customers/${customer}`, { invoice_settings: { default_payment_method: good.id } });
    const retried = await hooks.processStripeEvent(workspaceId, event(`evt_tm_pm_${good.id}`, "payment_method.attached", nowSec(), good));
    if (REAL) expect(retried).toBe("retried 1, paid 1");

    const paid = await api<Obj & { status: string }>("GET", `/invoices/${invoice.id}`);
    if (REAL) expect(paid.status).toBe("paid");
    const recovered = await hooks.processStripeEvent(workspaceId, event(`evt_tm_paid_${invoice.id}`, "invoice.paid", nowSec(), paid));
    if (REAL) {
      expect(recovered).toBe("recovered");
      const [fp] = await db.select().from(T.failedPayments).where(D.eq(T.failedPayments.invoiceId, invoice.id));
      expect(fp?.status).toBe("recovered");
    }
    expect(errors).toEqual([]);
  }, 240_000);

  it("duplicate and out-of-order webhooks: a resent event is not run again, an older one does not undo a newer one", async () => {
    errors.length = 0;
    const { customer, sub } = await subscriber();
    const ended = await api("DELETE", `/subscriptions/${sub.id}`);
    const t = nowSec();
    const newer = event(`evt_tm_del_${sub.id}`, "customer.subscription.deleted", t, ended);
    const older = event(`evt_tm_new_${sub.id}`, "customer.subscription.created", t - 60, sub);
    // Stripe does not promise order: the deletion arrives first, then the creation, then the deletion again.
    const first = await hooks.processStripeEvent(workspaceId, newer);
    const late = await hooks.processStripeEvent(workspaceId, older);
    const again = await hooks.processStripeEvent(workspaceId, newer);
    expect(again).toMatch(/^duplicate: /);
    if (REAL) {
      expect(first).toBe("subscription ended");
      expect(late).not.toMatch(/customer added|resubscribed/);
      const [c] = await db.select().from(T.customers).where(D.and(D.eq(T.customers.workspaceId, workspaceId), D.eq(T.customers.stripeId, customer)));
      expect(c?.status).toBe("canceled");
      const timeline = await db.select().from(T.events).where(D.eq(T.events.customerId, c!.id));
      expect(timeline.filter((e) => e.type === "subscription_ended")).toHaveLength(1);
    }
    expect(errors).toEqual([]);
  }, 120_000);
});
