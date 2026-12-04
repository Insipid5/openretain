import { describe, expect, it } from "vitest";
import { RestStripe } from "@/lib/stripe";

/** Request shapes for Stripe API 2025-03-31.basil, checked against a recording fake (no network). */
function fake(responses: Record<string, unknown>) {
  const calls: { method: string; url: string; body: string }[] = [];
  const fetch = async (url: string, init?: { method?: string; body?: string }) => {
    calls.push({ method: init?.method ?? "GET", url, body: decodeURIComponent(init?.body ?? "") });
    const key = Object.keys(responses).find((k) => url.includes(k)) ?? "";
    return new Response(JSON.stringify(responses[key] ?? {}), { status: 200, headers: { "content-type": "application/json" } });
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
});
