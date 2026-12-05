import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/*
 * Opt-in: the real Stripe client (RestStripe) and the cancel, recovery and import flows against stripe-mock
 * (github.com/stripe/stripe-mock), which checks every request against Stripe's OpenAPI spec and answers with fixtures.
 *
 *   go install github.com/stripe/stripe-mock@latest && ~/go/bin/stripe-mock -http-port 12111 &
 *   STRIPE_MOCK_URL=http://localhost:12111 npx vitest run tests/stripe-mock.integration.test.ts
 *
 * stripe-mock is stateless (a retrieve answers a fixture whatever was written before) and serves the newest API
 * version, so this proves that Stripe accepts the requests and that the code reads its answers without error; the
 * pinned contract (tests/stripe-contract.test.ts) and the integration tests cover the semantics.
 */
const MOCK = process.env.STRIPE_MOCK_URL?.replace(/\/$/, "");
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-stripemock-"));
process.env.APP_SECRET = "integration-test-secret-0123456789abcdef";

type Stripe = typeof import("@/lib/stripe");
let S: Stripe;
let svc: typeof import("@/lib/retention/service");
const errors: string[] = [];
/** Every call goes to stripe-mock instead of api.stripe.com; a 4xx or 5xx answer is kept for the assertions. */
const mockFetch = async (url: string, init?: { method?: string; headers?: Record<string, string> | Headers; body?: string }) => {
  const res = await fetch(url.replace("https://api.stripe.com", MOCK!), init as RequestInit);
  if (!res.ok) errors.push(`${init?.method ?? "GET"} ${url.replace("https://api.stripe.com", "")} -> ${res.status} ${await res.clone().text()}`);
  return res;
};
const client = () => new S.RestStripe("sk_test_123", mockFetch);

beforeAll(async () => {
  if (!MOCK) return;
  S = await import("@/lib/stripe");
  svc = await import("@/lib/retention/service");
  await (await import("@/db")).getDb();
}, 60_000);

describe.skipIf(!MOCK)("against stripe-mock", () => {
  it("every client call is accepted and its answer read", async () => {
    errors.length = 0;
    const stripe = client();
    const c = await stripe.customer("cus_mock123");
    expect(c.id).toMatch(/^cus_/);
    const page = await stripe.listCustomers(null, 100, new Map());
    expect(Array.isArray(page.customers)).toBe(true);
    await stripe.listCustomers("cus_mock123", 25, new Map(), { lean: true });
    await stripe.applyDiscount("sub_mock123", 20, 3);
    await stripe.pause("sub_mock123", 2);
    await stripe.switchPlan("sub_mock123", "si_mock123", "price_mock123");
    await stripe.extendTrial("sub_mock123", 14);
    const end = await stripe.cancelAtPeriodEnd("sub_mock123");
    expect(end === null || end instanceof Date).toBe(true);
    expect(await stripe.updateCardUrl("cus_mock123", "https://retain.example.com/u/back")).toMatch(/^https:\/\//);
    expect(typeof (await stripe.invoiceStatus("in_mock123"))).toBe("string");
    await stripe.paymentFailureReason("in_mock123");
    expect(typeof (await stripe.payInvoice("in_mock123"))).toBe("boolean");
    const back = await stripe.comebackCheckout({ customerId: "cus_mock123", priceId: "price_mock123", quantity: 2, percentOff: 20, months: 3, successUrl: "https://retain.example.com/u/done", cancelUrl: "https://retain.example.com/u/back" });
    expect(back.url).toMatch(/^https:\/\//);
    const perms = await stripe.checkPermissions();
    expect(perms.every((p) => p.ok === true)).toBe(true);
    expect(errors).toEqual([]);
  });

  it("the cancel flow saves with an offer and cancels at period end through the real client", async () => {
    errors.length = 0;
    svc.setStripeForTests(() => client());
    const { signLinkToken } = await import("@/lib/retention/signing");
    const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
    // stripe-mock's fixture subscription is already set to cancel at period end, so the flow is started for it by id.
    const subscription = (await client().customer("cus_mockflow1")).subscriptions[0]!.id;
    const start = (customer: string) => svc.startSession({ publicId: DEMO_PUBLIC_ID, customer, subscription, hash: signLinkToken(svc.secretFor(DEMO_PUBLIC_ID), { customer, expiresAt: Date.now() / 1000 + 3600 }), locale: "en" }, () => 0.1);
    const kinds: string[] = [];
    for (const [i, reason] of ["price", "not-using", "missing", "other", "switching", "temporary"].entries()) {
      const id = await start(`cus_mockflow${i}`);
      const offer = await svc.answer(id, reason, "").catch(() => null);
      if (offer) {
        await svc.acceptOffer(id);
        kinds.push(offer.kind);
      } else await svc.confirmCancel(id);
      expect((await svc.loadSession(id))!.session.outcome).toMatch(/saved|canceled/);
    }
    // The Stripe-changing offers ran through the client: a discount (coupon, then the subscription) and a pause at least.
    expect(kinds).toEqual(expect.arrayContaining(["discount", "pause"]));
    const id = await start("cus_mockflow2");
    await svc.answer(id, "other", "").catch(() => null);
    await svc.confirmCancel(id);
    expect((await svc.loadSession(id))!.session.outcome).toBe("canceled");
    expect(errors).toEqual([]);
  });

  it("recovery: a failed payment is recorded from a webhook, its reason read, and the dunning run checks the invoice", async () => {
    errors.length = 0;
    svc.setStripeForTests(() => client());
    const t = Math.floor(Date.now() / 1000);
    const r = await svc.handleStripeEvent(1, {
      id: "evt_mock_fail",
      type: "invoice.payment_failed",
      created: t,
      data: { object: { id: "in_mock_fail", customer: "cus_mockrecover", amount_due: 4900, currency: "usd", billing_reason: "subscription_cycle", parent: { subscription_details: { subscription: "sub_mock_any" } } } },
    });
    // stripe-mock's customer has one fixture subscription, never "sub_mock_any": ignored, but every call went through.
    expect(r).toMatch(/failed payment recorded|ignored: the subscription is not live/);
    const sent: string[] = [];
    await svc.runDunning(new Date(), "https://retain.example.com", { mailer: { name: "brevo", send: async (m: { to: string }) => void sent.push(m.to) } });
    await svc.handleStripeEvent(1, { id: "evt_mock_pm", type: "payment_method.attached", created: t, data: { object: { id: "pm_mock", customer: "cus_mockrecover", card: { exp_month: 4, exp_year: 2031 } } } });
    expect(errors).toEqual([]);
  });

  it("the customer import pages through the account", async () => {
    errors.length = 0;
    const sync = await import("@/lib/retention/sync");
    const { getDb } = await import("@/db");
    const { workspaces } = await import("@/db/schema");
    const [w] = await (await getDb()).insert(workspaces).values({ name: "Mock Import" }).returning({ id: workspaces.id });
    const stripe = client();
    // DemoStripe is refused by the import; the real client over stripe-mock is not.
    const r = await sync.syncStripeCustomers(w!.id, { stripe, maxPages: 3, sleep: async () => {} });
    expect(r.status).toMatch(/done|partial/);
    expect(r.pages).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});
