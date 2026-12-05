import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/*
 * The whole cancel flow and the Stripe webhooks against a real (embedded) Postgres with the demo data:
 * signed start -> flow choice -> survey -> offer -> save, and the cancel path; failed payment -> recovered.
 * DEMO=true swaps Stripe for DemoStripe (no network), everything else is the production code path.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-it-"));
process.env.APP_SECRET = "integration-test-secret-0123456789abcdef";

type Service = typeof import("@/lib/retention/service");
let svc: Service;
let sign: (customer: string) => string;

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  const { getDb } = await import("@/db");
  await getDb();
  const { signCustomer } = await import("@/lib/retention/signing");
  const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
  sign = (c) => signCustomer(svc.secretFor(DEMO_PUBLIC_ID), c);
}, 60_000);

const start = (customer = "cus_test12345", hash?: string) => svc.startSession({ publicId: "ws_demo_acme", customer, hash: hash ?? sign(customer), locale: "de-DE,de;q=0.9" }, () => 0.1);

describe("cancel flow", () => {
  it("refuses unsigned, wrongly signed and malformed customers", async () => {
    await expect(svc.startSession({ publicId: "ws_demo_acme", customer: "cus_test12345", hash: null })).rejects.toThrow(/hash does not match/);
    await expect(start("cus_test12345", sign("cus_other12345"))).rejects.toThrow(/hash does not match/);
    await expect(start("acct_123")).rejects.toThrow(/cus_/);
    await expect(svc.startSession({ publicId: "ws_nope_123", customer: "cus_test12345", hash: "a".repeat(64) })).rejects.toThrow(/Unknown workspace/);
  });

  it("picks a flow, localises it, applies the offer and counts the save once", async () => {
    const id = await start();
    const loaded = (await svc.loadSession(id))!;
    expect(loaded.flow?.name).toBe("Default flow"); // weight 50/50, rnd 0.1 -> first flow
    expect(loaded.session.locale).toBe("de");
    expect(loaded.content.texts.title).toBe("Bevor du gehst");
    const offer = await svc.answer(id, "price", "Honestly too expensive for our budget");
    expect(offer?.kind).toBe("discount");
    await svc.acceptOffer(id);
    const after = (await svc.loadSession(id))!;
    expect(after.session.outcome).toBe("saved");
    expect(after.session.themes).toEqual(["price"]);
    await expect(svc.acceptOffer(id)).rejects.toThrow(/already finished/);
    await expect(svc.confirmCancel(id)).rejects.toThrow(/already finished/);
  });

  it("counts a discount at its discounted price, and offers it only once a year per customer", async () => {
    const first = (await svc.loadSession((await svc.startSession({ publicId: "ws_demo_acme", customer: "cus_once12345", hash: sign("cus_once12345"), locale: "en" }, () => 0.1))))!;
    expect((await svc.answer(first.session.id, "price", ""))?.kind).toBe("discount");
    await svc.acceptOffer(first.session.id);
    const saved = (await svc.loadSession(first.session.id))!.session;
    expect(saved.keptMrrCents).toBeLessThan(saved.mrrCents);
    // v2 review P1 3 (test R3): the discount's end is known at once, not only after a customer.discount.* webhook.
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [cust] = await (await getDb()).select().from(customers).where(eq(customers.id, saved.customerId!));
    const months = (cust!.discountEndsAt!.getTime() - Date.now()) / (30.4 * 86_400_000);
    expect(months).toBeGreaterThan(2.5); // the demo flow's 30% discount runs 3 months
    expect(months).toBeLessThan(3.5);
    const again = await svc.startSession({ publicId: "ws_demo_acme", customer: "cus_once12345", hash: sign("cus_once12345"), locale: "en" }, () => 0.1);
    expect(await svc.answer(again, "price", "")).toBeNull();
  });

  it("grants a once-a-year offer once even when several cancel pages are open at the same time", async () => {
    const ids = await Promise.all([1, 2, 3].map(() => svc.startSession({ publicId: "ws_demo_acme", customer: "cus_para12345", hash: sign("cus_para12345"), locale: "en" }, () => 0.1)));
    for (const id of ids) expect((await svc.answer(id, "price", ""))?.kind).toBe("discount");
    const results = await Promise.allSettled(ids.map((id) => svc.acceptOffer(id)));
    expect(results.filter((r) => r.status === "fulfilled").length).toBeLessThanOrEqual(1);
    const after = await Promise.all(ids.map(async (id) => (await svc.loadSession(id))!.session.outcome));
    expect(after.filter((o) => o === "saved").length).toBeLessThanOrEqual(1);
    // One by one afterwards: exactly one of the pages can still take it.
    for (const id of ids) await svc.acceptOffer(id).catch(() => null);
    const final = await Promise.all(ids.map(async (id) => (await svc.loadSession(id))!.session.outcome));
    expect(final.filter((o) => o === "saved")).toHaveLength(1);
  });

  it("an adaptive answer shows one of its candidates, chosen by the sampler from this flow's history", async () => {
    const { armStats } = await import("@/lib/retention/service");
    const stats = await armStats(1, "price");
    // The demo history: the 30% discount is taken more often, so it has been shown more.
    expect(stats.get("discount")!.accepted + stats.get("discount")!.declined).toBeGreaterThan(stats.get("d15")!.accepted + stats.get("d15")!.declined);
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const id = await start(`cus_adapt${1000 + i}`);
      const offer = await svc.answer(id, "price", "", () => (i % 2 ? 0.999 : 0.001));
      expect(["discount", "d15"]).toContain(offer!.id);
      seen.add(offer!.id);
      expect((await svc.loadSession(id))!.session.offerId).toBe(offer!.id);
    }
    expect(seen.size).toBeGreaterThanOrEqual(1);
  });

  it("records only one decision when accept and cancel race", async () => {
    const id = await start("cus_race12345");
    await svc.answer(id, "price", "");
    const results = await Promise.allSettled([svc.acceptOffer(id), svc.confirmCancel(id), svc.acceptOffer(id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(["saved", "canceled"]).toContain((await svc.loadSession(id))!.session.outcome);
  });

  it("goes straight to the confirmation when the answer has no offer, and cancels", async () => {
    const id = await start("cus_test67890");
    expect(await svc.answer(id, "other", "")).toBeNull();
    await expect(svc.answer(id, "not-an-answer", "")).rejects.toThrow(/Pick one/);
    await svc.confirmCancel(id);
    expect((await svc.loadSession(id))!.session.outcome).toBe("canceled");
  });

  it("previews never touch Stripe and are marked as tests", async () => {
    const id = await svc.startPreview(1, 1);
    expect(svc.isPreview(id)).toBe(true);
    await svc.answer(id, "not-using", "");
    await svc.acceptOffer(id);
    expect((await svc.loadSession(id))!.session).toMatchObject({ outcome: "saved", test: true, customerId: null });
  });

  it("signs webhook bodies with HMAC-SHA256 so receivers can verify them", async () => {
    const { createHmac } = await import("node:crypto");
    const body = JSON.stringify({ type: "saved" });
    expect(svc.signBody("s3cret", body)).toBe(createHmac("sha256", "s3cret").update(body).digest("hex"));
    expect(svc.signBody("other", body)).not.toBe(svc.signBody("s3cret", body));
  });

  it("rejects ids that are not session tokens", async () => {
    expect(await svc.loadSession("../../etc/passwd")).toBeNull();
    expect(await svc.loadSession("x".repeat(32))).toBeNull();
  });
});

describe("Stripe webhooks", () => {
  const ev = (type: string, object: Record<string, unknown>) => ({ id: `evt_${type}`, type, data: { object } });

  it("records a failed subscription payment once, then marks it recovered", async () => {
    const failed = ev("invoice.payment_failed", { id: "in_it_1", customer: "cus_demo1001", amount_due: 9900, currency: "usd", parent: { subscription_details: { subscription: "sub_x" } } });
    expect(await svc.handleStripeEvent(1, failed)).toBe("failed payment recorded");
    expect(await svc.handleStripeEvent(1, failed)).toBe("already recorded");
    expect(await svc.handleStripeEvent(1, ev("invoice.paid", { id: "in_it_1", customer: "cus_demo1001" }))).toBe("recovered");
    expect(await svc.handleStripeEvent(1, ev("invoice.paid", { id: "in_it_1", customer: "cus_demo1001" }))).toBe("paid invoice (not a tracked failure)");
  });

  it("ignores one-off invoices and unknown events", async () => {
    expect(await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_it_2", customer: "cus_demo1001", amount_due: 500, currency: "usd" }))).toMatch(/not a subscription/);
    expect(await svc.handleStripeEvent(1, ev("charge.refunded", {}))).toBe("ignored");
  });

  it("retries open invoices when a new card is attached, and marks them lost when the subscription ends", async () => {
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_it_3", customer: "cus_demo1002", amount_due: 2900, currency: "usd", subscription: "sub_y" }));
    expect(await svc.handleStripeEvent(1, ev("payment_method.attached", { id: "pm_1", customer: "cus_demo1002" }))).toBe("retried 1, paid 1");
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_it_4", customer: "cus_demo1003", amount_due: 2900, currency: "usd", subscription: "sub_z" }));
    expect(await svc.handleStripeEvent(1, ev("customer.subscription.deleted", { id: "sub_z", customer: "cus_demo1003" }))).toBe("subscription ended");
  });

  it("keeps card expiry, pause end, discount end and downgrades up to date from webhooks", async () => {
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const row = async () => (await db.select().from(customers).where(eq(customers.stripeId, "cus_demo1010")))[0]!;
    expect(await svc.handleStripeEvent(1, ev("payment_method.automatically_updated", { id: "pm_9", customer: "cus_demo1010", card: { exp_month: 3, exp_year: 2031 } }))).toBe("card expiry updated");
    expect(await row()).toMatchObject({ cardExpMonth: 3, cardExpYear: 2031 });
    expect(await svc.handleStripeEvent(1, ev("customer.discount.created", { id: "di_9", customer: "cus_demo1010", subscription: "sub_9", end: 1_900_000_000 }))).toBe("discount end recorded");
    expect((await row()).discountEndsAt?.getTime()).toBe(1_900_000_000_000);
    const before = await row();
    const cheaper = { id: "sub_9", customer: "cus_demo1010", status: "active", pause_collection: { behavior: "void", resumes_at: 1_910_000_000 }, items: { data: [{ quantity: 1, price: { id: "price_cheaper_x", unit_amount: 100, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] } };
    expect(await svc.handleStripeEvent(1, ev("customer.subscription.updated", cheaper))).toBe(before.mrrCents > 100 ? "downgrade recorded" : "status updated");
    expect(await row()).toMatchObject({ priceId: "price_cheaper_x", mrrCents: 100 });
    expect((await row()).pauseResumesAt?.getTime()).toBe(1_910_000_000_000);
    expect(await svc.handleStripeEvent(1, ev("customer.subscription.deleted", { id: "sub_9", customer: "cus_demo1010", ended_at: 1_800_000_000 }))).toBe("subscription ended");
    expect(await row()).toMatchObject({ status: "canceled", pauseResumesAt: null, discountEndsAt: null });
    expect((await row()).canceledAt?.getTime()).toBe(1_800_000_000_000);
  });

  it("closes a tracked failure when Stripe voids the invoice", async () => {
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_it_5", customer: "cus_demo1004", amount_due: 2900, currency: "usd", subscription: "sub_v" }));
    expect(await svc.handleStripeEvent(1, ev("invoice.voided", { id: "in_it_5", customer: "cus_demo1004" }))).toBe("marked lost");
    expect(await svc.handleStripeEvent(1, ev("invoice.marked_uncollectible", { id: "in_it_5" }))).toBe("not a tracked failure");
  });
});
