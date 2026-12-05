import { describe, expect, it } from "vitest";
import { RestStripe } from "@/lib/stripe";

/** Request shapes for Stripe API 2025-03-31.basil, checked against a recording fake (no network). */
function fake(responses: Record<string, unknown>) {
  const calls: { method: string; url: string; body: string }[] = [];
  const fetch = async (url: string, init?: { method?: string; body?: string }) => {
    calls.push({ method: init?.method ?? "GET", url, body: decodeURIComponent(init?.body ?? "") });
    const key = Object.keys(responses).find((k) => url.includes(k)) ?? "";
    const r = (responses[key] ?? {}) as { __status?: number };
    return new Response(JSON.stringify(r), { status: r.__status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { calls, stripe: new RestStripe("rk_test_abcdefghijkl", fetch) };
}

const sub = {
  id: "sub_1",
  status: "active",
  start_date: 1_700_000_000,
  trial_end: null,
  cancel_at_period_end: false,
  discounts: [{ id: "di_old", coupon: { percent_off: 10 } }],
  items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_1", nickname: null, product: "prod_1", unit_amount: 10000, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] },
};

describe("RestStripe", () => {
  it("reads a customer with a shallow expand, product names and plural discounts", async () => {
    const { calls, stripe } = fake({ "/customers/": { id: "cus_1", email: "a@b.c", name: "A", created: 1_700_000_000 }, "/subscriptions?": { data: [sub] }, "/products/": { name: "Team" } });
    const c = await stripe.customer("cus_1");
    expect(c.subscriptions[0]).toMatchObject({ plan: "Team", mrrCents: 9000, itemId: "si_1" });
    const list = calls.find((x) => x.url.includes("/subscriptions?"))!;
    expect(list.url).toContain("expand");
    expect(decodeURIComponent(list.url)).not.toContain("price.product");
    for (const m of decodeURIComponent(list.url).matchAll(/expand\[\d*\]=([^&]+)/g)) expect(m[1]!.split(".").filter((p) => p !== "data").length).toBeLessThanOrEqual(4);
  });

  it("reads why a payment failed from the invoice's payment intent (v2 review P2 21)", async () => {
    const { calls, stripe } = fake({
      "/invoices/in_1": { id: "in_1", last_finalization_error: null, payments: { data: [{ payment: { type: "payment_intent", payment_intent: { id: "pi_1", last_payment_error: { message: "Your card was declined." } } } }] } },
      "/invoices/in_2": { id: "in_2", payments: { data: [] }, last_finalization_error: { message: "No payment method." } },
    });
    expect(await stripe.paymentFailureReason("in_1")).toBe("Your card was declined.");
    expect(decodeURIComponent(calls[0]!.url)).toContain("expand[0]=payments.data.payment.payment_intent");
    expect(await stripe.paymentFailureReason("in_2")).toBe("No payment method.");
  });

  it("finds the invoice's hosted page only when the bank asks the customer to confirm the payment (SCA)", async () => {
    const pi = (status: string) => ({ payments: { data: [{ payment: { type: "payment_intent", payment_intent: { id: "pi_1", status } } }] } });
    const { calls, stripe } = fake({
      "/invoices/in_sca": { id: "in_sca", status: "open", hosted_invoice_url: "https://invoice.stripe.com/i/x", ...pi("requires_action") },
      "/invoices/in_declined": { id: "in_declined", status: "open", hosted_invoice_url: "https://invoice.stripe.com/i/y", ...pi("requires_payment_method") },
      "/invoices/in_paid": { id: "in_paid", status: "paid", hosted_invoice_url: "https://invoice.stripe.com/i/z", ...pi("requires_action") },
    });
    expect(await stripe.paymentActionUrl("in_sca")).toBe("https://invoice.stripe.com/i/x");
    expect(decodeURIComponent(calls[0]!.url)).toContain("expand[0]=payments.data.payment.payment_intent");
    expect(await stripe.paymentActionUrl("in_declined")).toBeNull();
    expect(await stripe.paymentActionUrl("in_paid")).toBeNull();
  });

  it("adds the offer coupon next to the discounts the subscription already has", async () => {
    const { calls, stripe } = fake({ "/coupons": { id: "co_new" }, "/subscriptions/sub_1": { ...sub, discounts: ["di_old"] } });
    await stripe.applyDiscount("sub_1", 30, 3);
    const coupon = calls.find((x) => x.url.endsWith("/coupons"))!;
    expect(coupon.body).toContain("duration=repeating");
    expect(coupon.body).toContain("duration_in_months=3");
    const update = calls.filter((x) => x.method === "POST" && x.url.endsWith("/subscriptions/sub_1")).at(-1)!;
    expect(update.body).toContain("discounts[0][discount]=di_old");
    expect(update.body).toContain("discounts[1][coupon]=co_new");
    expect(update.body).not.toMatch(/(^|&)coupon=/);
  });

  it("reads the default card's expiry, the pause end and the discount end with expand depth of at most four", async () => {
    const paused = { ...sub, pause_collection: { behavior: "void", resumes_at: 1_800_000_000 }, discounts: [{ id: "di_1", end: 1_790_000_000, coupon: { percent_off: 30 } }] };
    const { calls, stripe } = fake({
      "/customers/": { id: "cus_1", email: "a@b.c", name: "A", created: 1_700_000_000, invoice_settings: { default_payment_method: { id: "pm_1", card: { exp_month: 1, exp_year: 2027 } } } },
      "/subscriptions?": { data: [paused] },
      "/products/": { name: "Team" },
    });
    const c = await stripe.customer("cus_1");
    expect(c.card).toEqual({ expMonth: 1, expYear: 2027 });
    expect(c.subscriptions[0]!.pauseResumesAt?.getTime()).toBe(1_800_000_000_000);
    expect(c.subscriptions[0]!.discountEndsAt?.getTime()).toBe(1_790_000_000_000);
    const cust = decodeURIComponent(calls.find((x) => x.url.includes("/customers/"))!.url);
    expect(cust).toContain("expand[0]=invoice_settings.default_payment_method");
    for (const x of calls) for (const m of decodeURIComponent(x.url).matchAll(/expand\[\d*\]=([^&]+)/g)) expect(m[1]!.split(".").length).toBeLessThanOrEqual(4);
  });

  it("falls back to the subscription's card when the customer has no default", async () => {
    const { stripe } = fake({
      "/customers/": { id: "cus_1", email: null, name: null, created: 1_700_000_000, invoice_settings: { default_payment_method: null } },
      "/subscriptions?": { data: [{ ...sub, default_payment_method: { id: "pm_2", card: { exp_month: 8, exp_year: 2028 } } }] },
    });
    expect((await stripe.customer("cus_1")).card).toEqual({ expMonth: 8, expYear: 2028 });
  });

  it("opens a comeback Checkout for the old price with a one-customer coupon", async () => {
    const { calls, stripe } = fake({ "/coupons": { id: "co_back" }, "/checkout/sessions": { url: "https://checkout.stripe.com/c/pay/cs_1" } });
    const input = { customerId: "cus_1", priceId: "price_team_m", quantity: 3, percentOff: 30, months: 3, successUrl: "https://app.example.com/u/done?state=back", cancelUrl: "https://app.example.com/u/done?state=back-cancel" };
    expect(await stripe.comebackCheckout(input)).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_1", couponId: "co_back" });
    const coupon = calls.find((x) => x.url.endsWith("/coupons"))!;
    expect(coupon.body).toContain("percent_off=30");
    expect(coupon.body).toContain("max_redemptions=1");
    const session = calls.find((x) => x.url.endsWith("/checkout/sessions"))!;
    expect(session.method).toBe("POST");
    expect(session.body).toContain("mode=subscription");
    expect(session.body).toContain("customer=cus_1");
    expect(session.body).toContain("line_items[0][price]=price_team_m");
    expect(session.body).toContain("line_items[0][quantity]=3");
    expect(session.body).toContain("discounts[0][coupon]=co_back");
    expect(session.body).toContain("success_url=https://app.example.com/u/done?state=back&");
    expect(session.body).toContain("cancel_url=https://app.example.com/u/done?state=back-cancel");
    // A second open reuses the coupon (v2 review P2 18).
    calls.length = 0;
    await stripe.comebackCheckout({ ...input, couponId: "co_back" });
    expect(calls.some((x) => x.url.endsWith("/coupons"))).toBe(false);
    expect(calls.find((x) => x.url.endsWith("/checkout/sessions"))!.body).toContain("discounts[0][coupon]=co_back");
  });

  it("opens a comeback Checkout without a coupon when the offer is 0%", async () => {
    const { calls, stripe } = fake({ "/checkout/sessions": { url: "https://checkout.stripe.com/c/pay/cs_2" } });
    await stripe.comebackCheckout({ customerId: "cus_1", priceId: "price_team_m", quantity: 1, percentOff: 0, months: 3, successUrl: "https://app.example.com/u/done", cancelUrl: "https://app.example.com/u/done?state=back-cancel" });
    expect(calls.some((x) => x.url.endsWith("/coupons"))).toBe(false);
    expect(calls.find((x) => x.url.endsWith("/checkout/sessions"))!.body).not.toContain("discounts");
  });

  it("checks each permission of the key with one cheap read, and names the missing ones (v2 review P1 2)", async () => {
    const denied = { __status: 403, error: { message: "The provided key does not have the required permissions for this endpoint." } };
    const { calls, stripe } = fake({ "/checkout/sessions": denied, "/payment_methods": denied, "/payment_intents": { __status: 500, error: { message: "boom" } } });
    const r = await stripe.checkPermissions();
    expect(calls.every((c) => c.method === "GET" && c.url.includes("limit=1"))).toBe(true);
    expect(r.filter((x) => x.ok === false).map((x) => x.resource)).toEqual(["Checkout Sessions", "PaymentMethods"]);
    expect(r.find((x) => x.resource === "PaymentIntents")!.ok).toBeNull();
    expect(r.find((x) => x.resource === "Customers")!.ok).toBe(true);
  });
});
