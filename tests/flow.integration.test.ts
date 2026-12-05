import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FakeStripe, sub } from "./fake-stripe";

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
  const { signLinkToken } = await import("@/lib/retention/signing");
  const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
  sign = (c) => signLinkToken(svc.secretFor(DEMO_PUBLIC_ID), { customer: c, expiresAt: Date.now() / 1000 + 3600 });
}, 60_000);

const start = (customer = "cus_test12345", hash?: string) => svc.startSession({ publicId: "ws_demo_acme", customer, hash: hash ?? sign(customer), locale: "de-DE,de;q=0.9" }, () => 0.1);

describe("demo data", () => {
  it("leaves a handful of customers due for each lifecycle email, so the Emails page shows what the next run sends (round 3, P2 10)", async () => {
    const due = await svc.lifecycleDueCounts(1, new Date());
    // Only the floor on today's date: near the 1st of a month every card expiring then is due at once (round 5, P2 2).
    // The fixed-date checks below and in demo.test.ts pin the exact spread.
    for (const n of Object.values(due)) expect(n).toBeGreaterThanOrEqual(2);
  });
});

describe("cancel flow", () => {
  it("refuses unsigned, wrongly signed and malformed customers", async () => {
    await expect(svc.startSession({ publicId: "ws_demo_acme", customer: "cus_test12345", hash: null })).rejects.toThrow(/hash does not match/);
    await expect(start("cus_test12345", sign("cus_other12345"))).rejects.toThrow(/another customer/);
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
    const offered = await svc.answer(first.session.id, "price", "");
    expect(offered?.kind).toBe("discount");
    await svc.acceptOffer(first.session.id);
    const saved = (await svc.loadSession(first.session.id))!.session;
    expect(saved.keptMrrCents).toBeLessThan(saved.mrrCents);
    // The adaptive sampler's reward (v2 review P1 10): either demo discount keeps 92.5% of a year's MRR.
    expect(saved.keptShare).toBeCloseTo(0.925, 6);
    // v2 review P1 3 (test R3): the discount's end is known at once, not only after a customer.discount.* webhook.
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [cust] = await (await getDb()).select().from(customers).where(eq(customers.id, saved.customerId!));
    const months = (cust!.discountEndsAt!.getTime() - Date.now()) / (30.4 * 86_400_000);
    // The price answer is adaptive: 30% for 3 months or 15% for 6 months, whichever the sampler picked.
    expect(months).toBeGreaterThan(offered!.durationMonths! - 0.5);
    expect(months).toBeLessThan(offered!.durationMonths! + 0.5);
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
    // The demo history: the 30% discount keeps more MRR per showing (both cost 7.5% of a year when taken, and it is taken more).
    const perShowing = (id: string) => stats.get(id)!.value / (stats.get(id)!.accepted + stats.get(id)!.declined);
    expect(perShowing("discount")).toBeGreaterThan(perShowing("d15"));
    expect(stats.get("discount")!.value).toBeLessThan(stats.get("discount")!.accepted);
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
    await expect(svc.answer(id, "not-an-answer", "")).rejects.toThrow(/Pick one/);
    expect(await svc.answer(id, "other", "")).toBeNull();
    await svc.confirmCancel(id);
    expect((await svc.loadSession(id))!.session.outcome).toBe("canceled");
  });

  it("keeps the first answer: answering again returns the offer already chosen (v2 review P2 12)", async () => {
    const id = await start("cus_again12345");
    expect(await svc.answer(id, "other", "first")).toBeNull();
    // "Too expensive" would show a discount, but the session already has its answer.
    expect(await svc.answer(id, "price", "second")).toBeNull();
    expect((await svc.loadSession(id))!.session).toMatchObject({ reasonId: "other", feedback: "first", offerShown: false });
    const id2 = await start("cus_again67890");
    const first = await svc.answer(id2, "price", "", () => 0.001);
    for (const r of [0.999, 0.5, 0.001]) expect((await svc.answer(id2, "price", "", () => r))?.id).toBe(first?.id);
    expect((await svc.answer(id2, "other", ""))?.id).toBe(first?.id);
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

describe("save durability in the adaptive reward (gap C)", () => {
  it("weighs each save by the stay factor of its kind of offer", async () => {
    const plain = await svc.armStats(1, "price");
    const halved = await svc.armStats(1, "price", new Map([["discount", 0.5]]));
    const arms = [...plain.keys()];
    expect(arms.length).toBeGreaterThan(0);
    for (const id of arms) {
      expect(halved.get(id)!.accepted).toBe(plain.get(id)!.accepted);
      expect(halved.get(id)!.value).toBeCloseTo(plain.get(id)!.value / 2, 6);
    }
  });
  it("reads saves with the customer's cancellation and the offer's end", async () => {
    const { saveFacts, stayFactors } = await import("@/lib/retention/facts");
    const facts = await saveFacts(1);
    expect(facts.length).toBeGreaterThan(10);
    expect(facts.every((f) => f.savedAt instanceof Date)).toBe(true);
    expect(facts.some((f) => f.offerKind === "discount" && f.offerEndsAt && f.offerEndsAt > f.savedAt)).toBe(true);
    for (const factor of (await stayFactors(1)).values()) {
      expect(factor).toBeGreaterThan(0);
      expect(factor).toBeLessThanOrEqual(1);
    }
  });
});

describe("Stripe webhooks", () => {
  const ev = (type: string, object: Record<string, unknown>) => ({ id: `evt_${type}`, type, data: { object } });
  /** A paying customer, whatever the demo made of this one today: only a live customer's invoice is a failed payment. */
  const live = async (...stripeIds: string[]) => {
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const { inArray } = await import("drizzle-orm");
    await (await getDb()).update(customers).set({ status: "active", canceledAt: null }).where(inArray(customers.stripeId, stripeIds));
  };

  it("records a failed subscription payment once, then marks it recovered", async () => {
    await live("cus_demo1001");
    const failed = ev("invoice.payment_failed", { id: "in_it_1", customer: "cus_demo1001", amount_due: 9900, currency: "usd", parent: { subscription_details: { subscription: "sub_x" } } });
    expect(await svc.handleStripeEvent(1, failed)).toBe("failed payment recorded");
    expect(await svc.handleStripeEvent(1, failed)).toBe("already recorded");
    expect(await svc.handleStripeEvent(1, ev("invoice.paid", { id: "in_it_1", customer: "cus_demo1001" }))).toBe("recovered");
    expect(await svc.handleStripeEvent(1, ev("invoice.paid", { id: "in_it_1", customer: "cus_demo1001" }))).toBe("paid invoice (not a tracked failure)");
  });

  it("records what brought a payment back: Stripe's retry alone, the update-card link, or outside Stripe (gap B)", async () => {
    const { getDb } = await import("@/db");
    const { failedPayments } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const row = async (id: string) => (await (await getDb()).select().from(failedPayments).where(eq(failedPayments.invoiceId, id)))[0]!;
    await live("cus_demo1005", "cus_demo1006", "cus_demo1007");
    const fail = (id: string, customer: string) => svc.handleStripeEvent(1, ev("invoice.payment_failed", { id, customer, amount_due: 4900, currency: "usd", subscription: `sub_${id}` }));
    await fail("in_attr_retry", "cus_demo1005");
    await fail("in_attr_link", "cus_demo1006");
    await fail("in_attr_oob", "cus_demo1007");
    // The customer opens the update-card link of a recovery email (its hash is on the row, as runDunning leaves it).
    const { createHash } = await import("node:crypto");
    const token = "T".repeat(32);
    await (await getDb()).update(failedPayments).set({ linkHash: createHash("sha256").update(token).digest("hex"), emailsSent: 1, lastEmailAt: new Date() }).where(eq(failedPayments.invoiceId, "in_attr_link"));
    await svc.updateCardUrl(token, "https://retain.example.com/u/done");
    expect((await row("in_attr_link")).linkOpenedAt).toBeInstanceOf(Date);
    const paid = (id: string, extra: Record<string, unknown> = {}) => svc.handleStripeEvent(1, { id: `evt_paid_${id}`, type: "invoice.paid", created: Math.floor(Date.now() / 1000) + 5, data: { object: { id, ...extra } } });
    expect(await paid("in_attr_retry")).toBe("recovered");
    expect(await paid("in_attr_link")).toBe("recovered");
    expect(await paid("in_attr_oob", { paid_out_of_band: true })).toBe("recovered");
    expect((await row("in_attr_retry")).recoveredBy).toBe("stripe_retry");
    expect((await row("in_attr_link")).recoveredBy).toBe("openretain");
    expect((await row("in_attr_link")).recoveryEvidence).toBe("1 email sent, update-card link opened, then paid");
    expect((await row("in_attr_oob")).recoveredBy).toBe("other");
  });

  it("credits a recovery to OpenRetain when a new card was added and retried", async () => {
    const { getDb } = await import("@/db");
    const { failedPayments } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    await live("cus_demo1008");
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_attr_card", customer: "cus_demo1008", amount_due: 4900, currency: "usd", subscription: "sub_card" }));
    await svc.handleStripeEvent(1, { id: "evt_pm_attr", type: "payment_method.attached", created: Math.floor(Date.now() / 1000) - 5, data: { object: { id: "pm_attr", customer: "cus_demo1008" } } });
    await svc.handleStripeEvent(1, { id: "evt_paid_card", type: "invoice.paid", created: Math.floor(Date.now() / 1000), data: { object: { id: "in_attr_card" } } });
    const [fp] = await (await getDb()).select().from(failedPayments).where(eq(failedPayments.invoiceId, "in_attr_card"));
    expect(fp!.recoveredBy).toBe("openretain");
    expect(fp!.recoveryEvidence).toMatch(/new card added and retried/);
  });

  it("records why a payment failed from the payment intent, not the finalization error (v2 review P2 21)", async () => {
    const { getDb } = await import("@/db");
    const { failedPayments } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const reason = async (id: string) => (await (await getDb()).select().from(failedPayments).where(eq(failedPayments.invoiceId, id)))[0]!.failureReason;
    const fake = new FakeStripe();
    fake.reasons.set("in_why_2", "Your card has insufficient funds.");
    svc.setStripeForTests(() => fake);
    try {
      // Expanded in the payload: no Stripe call needed.
      await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_why_1", customer: "cus_demo1004", amount_due: 2900, currency: "usd", subscription: "sub_w1", payment_intent: { id: "pi_1", last_payment_error: { message: "Your card was declined." } } }));
      expect(await reason("in_why_1")).toBe("Your card was declined.");
      // Not in the payload (API basil): asked from Stripe.
      await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_why_2", customer: "cus_demo1004", amount_due: 2900, currency: "usd", subscription: "sub_w1", last_finalization_error: { message: "finalization" } }));
      expect(await reason("in_why_2")).toBe("Your card has insufficient funds.");
      // Stripe does not know: the finalization error stays.
      await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_why_3", customer: "cus_demo1004", amount_due: 2900, currency: "usd", subscription: "sub_w1", last_finalization_error: { message: "finalization" } }));
      expect(await reason("in_why_3")).toBe("finalization");
    } finally {
      svc.setStripeForTests(null);
    }
  });

  it("ignores one-off invoices and unknown events", async () => {
    expect(await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_it_2", customer: "cus_demo1001", amount_due: 500, currency: "usd" }))).toMatch(/not a subscription/);
    expect(await svc.handleStripeEvent(1, ev("charge.refunded", {}))).toBe("ignored");
  });

  it("retries open invoices when a new card is attached, and marks them lost when the subscription ends", async () => {
    await live("cus_demo1002", "cus_demo1003");
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_it_3", customer: "cus_demo1002", amount_due: 2900, currency: "usd", subscription: "sub_y" }));
    expect(await svc.handleStripeEvent(1, ev("payment_method.attached", { id: "pm_1", customer: "cus_demo1002" }))).toBe("retried 1, paid 1");
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_it_4", customer: "cus_demo1003", amount_due: 2900, currency: "usd", subscription: "sub_z" }));
    const fake = new FakeStripe();
    svc.setStripeForTests(() => fake);
    try {
      expect(await svc.handleStripeEvent(1, ev("customer.subscription.deleted", { id: "sub_z", customer: "cus_demo1003" }))).toBe("subscription ended");
    } finally {
      svc.setStripeForTests(null);
    }
  });

  describe("subscription events act on fresh state (v2 review P1 5)", () => {
    const fake = new FakeStripe();
    const row = async (stripeId: string) => {
      const { getDb } = await import("@/db");
      const { customers } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      return (await (await getDb()).select().from(customers).where(eq(customers.stripeId, stripeId)))[0]!;
    };
    beforeAll(() => svc.setStripeForTests(() => fake));
    afterAll(() => svc.setStripeForTests(null));

    it("a customer with another live subscription stays active when one subscription ends", async () => {
      fake.live.set("cus_demo1020", [sub("sub_second")]);
      expect(await svc.handleStripeEvent(1, ev("customer.subscription.deleted", { id: "sub_first", customer: "cus_demo1020", ended_at: Math.floor(Date.now() / 1000) }))).toMatch(/still live/);
      expect(await row("cus_demo1020")).toMatchObject({ status: "active", canceledAt: null });
    });

    it("a plan change that deletes one subscription and creates another ends active", async () => {
      fake.live.set("cus_demo1021", [sub("sub_new", { priceId: "price_team_annual", interval: "year" })]);
      await svc.handleStripeEvent(1, ev("customer.subscription.created", { id: "sub_new", customer: "cus_demo1021" }));
      await svc.handleStripeEvent(1, ev("customer.subscription.deleted", { id: "sub_old", customer: "cus_demo1021", ended_at: Math.floor(Date.now() / 1000) }));
      expect(await row("cus_demo1021")).toMatchObject({ status: "active", priceId: "price_team_annual" });
    });

    it("subscription.created brings a canceled customer back, and adds a new one", async () => {
      fake.live.delete("cus_demo1022");
      expect(await svc.handleStripeEvent(1, ev("customer.subscription.deleted", { id: "sub_a", customer: "cus_demo1022", ended_at: Math.floor(Date.now() / 1000) - 60 }))).toBe("subscription ended");
      expect((await row("cus_demo1022")).status).toBe("canceled");
      fake.live.set("cus_demo1022", [sub("sub_b")]);
      expect(await svc.handleStripeEvent(1, ev("customer.subscription.created", { id: "sub_b", customer: "cus_demo1022" }))).toBe("resubscribed");
      expect((await row("cus_demo1022")).status).toBe("active");
      fake.live.set("cus_brandnew1", [sub("sub_c")]);
      expect(await svc.handleStripeEvent(1, ev("customer.subscription.created", { id: "sub_c", customer: "cus_brandnew1" }))).toBe("customer added");
    });

    it("an old event replayed after newer state does not regress it (test R4)", async () => {
      fake.live.set("cus_demo1023", [sub("sub_live")]);
      // A newer event (now) was applied...
      await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_live", customer: "cus_demo1023" }), created: Math.floor(Date.now() / 1000) });
      // ...then an 8-day-old deletion arrives late, or is replayed from Data health. With a key it is not dropped: Stripe
      // is asked, and says another subscription is live, so nothing regresses.
      const old = { ...ev("customer.subscription.deleted", { id: "sub_gone", customer: "cus_demo1023", ended_at: Math.floor(Date.now() / 1000) - 8 * 86400 }), created: Math.floor(Date.now() / 1000) - 8 * 86400 };
      expect(await svc.handleStripeEvent(1, old)).toMatch(/still live/);
      expect(await row("cus_demo1023")).toMatchObject({ status: "active", canceledAt: null });
      // Without a Stripe key the payload is all there is, and the created time still guards it.
      svc.setStripeForTests(() => null);
      expect(await svc.handleStripeEvent(1, old)).toMatch(/^ignored: older/);
      expect((await row("cus_demo1023")).status).toBe("active");
      // Card events are ordered among card events: after a fresh one, an 8-day-old one is dropped.
      expect(await svc.handleStripeEvent(1, { ...ev("payment_method.updated", { id: "pm_x", customer: "cus_demo1023", card: { exp_month: 2, exp_year: 2032 } }), created: Math.floor(Date.now() / 1000) })).toBe("card expiry updated");
      expect(await svc.handleStripeEvent(1, { ...ev("payment_method.updated", { id: "pm_x", customer: "cus_demo1023", card: { exp_month: 1, exp_year: 2020 } }), created: Math.floor(Date.now() / 1000) - 8 * 86400 })).toMatch(/^ignored: older/);
      svc.setStripeForTests(() => fake);
    });
  });

  describe("event order (v2 review round 2, P1 1)", () => {
    const fake = new FakeStripe();
    const nowSec = () => Math.floor(Date.now() / 1000);
    const db = async () => (await import("@/db")).getDb();
    const S = () => import("@/db/schema");
    const row = async (stripeId: string) => {
      const { customers } = await S();
      const { eq } = await import("drizzle-orm");
      return (await (await db()).select().from(customers).where(eq(customers.stripeId, stripeId)))[0]!;
    };
    const live = async (stripeId: string) => {
      const { customers } = await S();
      const { eq } = await import("drizzle-orm");
      await (await db()).update(customers).set({ status: "active", canceledAt: null, endedSubscriptionId: null, stripeStateAt: null, stripeEventAt: {} }).where(eq(customers.stripeId, stripeId));
    };
    beforeAll(() => svc.setStripeForTests(() => fake));
    afterAll(() => svc.setStripeForTests(null));

    it("N1: a deletion handled after another event already saw the subscription gone still dates the cancellation, once", async () => {
      await live("cus_demo1040");
      fake.live.delete("cus_demo1040");
      // An update made after the deletion is handled first: the read finds no live subscription.
      expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_n1", customer: "cus_demo1040", status: "active" }), created: nowSec() })).toBe("subscription ended");
      expect(await row("cus_demo1040")).toMatchObject({ status: "canceled", canceledAt: null });
      // The real deletion, made 2 s before that update, arrives late (a failed first delivery, Stripe's retry).
      const endedAt = nowSec() - 2;
      const del = { ...ev("customer.subscription.deleted", { id: "sub_n1", customer: "cus_demo1040", ended_at: endedAt }), id: "evt_n1_del", created: endedAt };
      expect(await svc.handleStripeEvent(1, del)).toBe("cancellation date recorded");
      const r = await row("cus_demo1040");
      expect(r.canceledAt?.getTime()).toBe(endedAt * 1000);
      expect(r.endedSubscriptionId).toBe("sub_n1");
      // A replay changes nothing.
      expect(await svc.handleStripeEvent(1, del)).toBe("already ended");
      expect((await row("cus_demo1040")).canceledAt?.getTime()).toBe(endedAt * 1000);
    });

    it("N1: the same after the customer import read the customer first", async () => {
      await live("cus_demo1041");
      fake.live.delete("cus_demo1041");
      const before = await row("cus_demo1041");
      // The import (sync.ts) writes what Stripe says now, without a cancellation date.
      await svc.applyFreshCustomer(1, { id: "cus_demo1041", email: before.email, name: before.name, createdAt: new Date(), subscriptions: [] }, new Date());
      expect(await row("cus_demo1041")).toMatchObject({ status: "canceled", canceledAt: null });
      const endedAt = nowSec() - 30;
      expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.deleted", { id: "sub_n1b", customer: "cus_demo1041", ended_at: endedAt }), created: endedAt })).toBe("cancellation date recorded");
      expect((await row("cus_demo1041")).canceledAt?.getTime()).toBe(endedAt * 1000);
    });

    it("an update whose payload is already canceled dates the end at once", async () => {
      await live("cus_demo1042");
      fake.live.delete("cus_demo1042");
      const endedAt = nowSec() - 5;
      expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_u", customer: "cus_demo1042", status: "canceled", ended_at: endedAt }), created: nowSec() })).toBe("subscription ended");
      expect((await row("cus_demo1042")).canceledAt?.getTime()).toBe(endedAt * 1000);
    });

    it("N2: a returning customer is live again when created and updated share a second, and the old end date is cleared", async () => {
      await live("cus_demo1043");
      fake.live.delete("cus_demo1043");
      const t = nowSec();
      await svc.handleStripeEvent(1, { ...ev("customer.subscription.deleted", { id: "sub_old2", customer: "cus_demo1043", ended_at: t - 600 }), created: t - 600 });
      expect((await row("cus_demo1043")).status).toBe("canceled");
      // created while the new subscription is not live yet (incomplete_expired would end it; here Stripe has none yet)...
      expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.created", { id: "sub_new2", customer: "cus_demo1043", status: "incomplete" }), created: t })).toMatch(/already ended|ignored/);
      // ...then updated to active in the same whole second.
      fake.live.set("cus_demo1043", [sub("sub_new2")]);
      expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_new2", customer: "cus_demo1043", status: "active" }), created: t })).toBe("resubscribed");
      expect(await row("cus_demo1043")).toMatchObject({ status: "active", canceledAt: null, endedSubscriptionId: null });
    });

    it("N2 without a Stripe key: same-second events apply, only an event older than the last one of its kind is dropped", async () => {
      await live("cus_demo1044");
      svc.setStripeForTests(() => null);
      try {
        const t = nowSec();
        expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_k", customer: "cus_demo1044", status: "past_due" }), created: t })).toBe("status updated");
        expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_k", customer: "cus_demo1044", status: "active" }), created: t })).toBe("status updated");
        expect((await row("cus_demo1044")).status).toBe("active");
        expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_k", customer: "cus_demo1044", status: "past_due" }), created: t - 1 })).toMatch(/^ignored: older/);
        expect((await row("cus_demo1044")).status).toBe("active");
        // A deletion without a key dates the end from the payload; a replay is idempotent.
        const del = { ...ev("customer.subscription.deleted", { id: "sub_k", customer: "cus_demo1044", ended_at: t + 1 }), created: t + 1 };
        expect(await svc.handleStripeEvent(1, del)).toBe("subscription ended");
        expect(await svc.handleStripeEvent(1, del)).toBe("already ended");
        expect((await row("cus_demo1044")).canceledAt?.getTime()).toBe((t + 1) * 1000);
      } finally {
        svc.setStripeForTests(() => fake);
      }
    });

    it("N3: a card update made in the same second as a Stripe read is stored; card events are ordered among themselves only", async () => {
      await live("cus_demo1045");
      fake.live.set("cus_demo1045", [sub("sub_c45")]);
      // A read (subscription event with a key) right now...
      await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_c45", customer: "cus_demo1045" }), created: nowSec() });
      // ...then a renewed card in the same second, and a slightly older one: neither is older than a card event.
      const t = nowSec();
      expect(await svc.handleStripeEvent(1, { ...ev("payment_method.automatically_updated", { id: "pm_45", customer: "cus_demo1045", card: { exp_month: 9, exp_year: 2031 } }), created: t })).toBe("card expiry updated");
      expect(await row("cus_demo1045")).toMatchObject({ cardExpMonth: 9, cardExpYear: 2031 });
      expect(await svc.handleStripeEvent(1, { ...ev("payment_method.updated", { id: "pm_45", customer: "cus_demo1045", card: { exp_month: 1, exp_year: 2030 } }), created: t - 5 })).toMatch(/^ignored: older/);
      expect(await row("cus_demo1045")).toMatchObject({ cardExpMonth: 9, cardExpYear: 2031 });
      // Discount events have their own order: an older card event does not hold them back.
      expect(await svc.handleStripeEvent(1, { ...ev("customer.discount.created", { id: "di_45", customer: "cus_demo1045", subscription: "sub_c45", end: 1_950_000_000 }), created: t - 60 })).toBe("discount end recorded");
    });

    it("unpaid and paused subscriptions are not cancellations (P2 5; incomplete is an abandoned checkout, see lifecycle tests)", async () => {
      await live("cus_demo1046");
      await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_unpaid_1", customer: "cus_demo1046", amount_due: 2900, currency: "usd", subscription: "sub_u46" }));
      for (const status of ["unpaid", "paused"]) {
        fake.live.set("cus_demo1046", [sub("sub_u46", { status })]);
        expect(await svc.handleStripeEvent(1, { ...ev("customer.subscription.updated", { id: "sub_u46", customer: "cus_demo1046", status }), created: nowSec() })).toBe("status updated");
        expect(await row("cus_demo1046")).toMatchObject({ status, canceledAt: null });
      }
      const { failedPayments } = await S();
      const { eq } = await import("drizzle-orm");
      expect((await (await db()).select().from(failedPayments).where(eq(failedPayments.invoiceId, "in_unpaid_1")))[0]!.status).toBe("open");
      // A paying subscription next to a held one describes the customer.
      fake.live.set("cus_demo1046", [sub("sub_u46", { status: "unpaid" }), sub("sub_ok46", { status: "active" })]);
      await svc.handleStripeEvent(1, { ...ev("customer.subscription.created", { id: "sub_ok46", customer: "cus_demo1046" }), created: nowSec() });
      expect((await row("cus_demo1046")).status).toBe("active");
    });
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
    // Subscription events read the customer from Stripe again (here a fake that answers with the cheaper plan).
    const fake = new FakeStripe();
    fake.live.set("cus_demo1010", [sub("sub_9", { priceId: "price_cheaper_x", mrrCents: 100, pauseResumesAt: new Date(1_910_000_000_000) })]);
    svc.setStripeForTests(() => fake);
    try {
      expect(await svc.handleStripeEvent(1, ev("customer.subscription.updated", { id: "sub_9", customer: "cus_demo1010" }))).toBe(before.mrrCents > 100 ? "downgrade recorded" : "status updated");
      expect(await row()).toMatchObject({ priceId: "price_cheaper_x", mrrCents: 100 });
      expect((await row()).pauseResumesAt?.getTime()).toBe(1_910_000_000_000);
      fake.live.delete("cus_demo1010");
      expect(await svc.handleStripeEvent(1, ev("customer.subscription.deleted", { id: "sub_9", customer: "cus_demo1010", ended_at: 1_800_000_000 }))).toBe("subscription ended");
      expect(await row()).toMatchObject({ status: "canceled", pauseResumesAt: null, discountEndsAt: null, endedSubscriptionId: "sub_9" });
      expect((await row()).canceledAt?.getTime()).toBe(1_800_000_000_000);
    } finally {
      svc.setStripeForTests(null);
    }
  });

  it("never sends a recovery email when Stripe cannot say the invoice is still open (v2 review P2 24)", async () => {
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_dun_down", customer: "cus_demo1030", amount_due: 2900, currency: "usd", subscription: "sub_d1" }));
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_dun_paid", customer: "cus_demo1031", amount_due: 2900, currency: "usd", subscription: "sub_d2" }));
    const fake = new FakeStripe();
    fake.invoices.set("in_dun_down", "throw");
    fake.invoices.set("in_dun_paid", "paid");
    const sent: string[] = [];
    svc.setStripeForTests(() => fake);
    try {
      const r = await svc.runDunning(new Date(), "https://retain.example.com", { mailer: { name: "brevo", send: async (m) => void sent.push(m.subject) } });
      expect(r.skipped.some((x) => x.startsWith("in_dun_down: Stripe did not answer"))).toBe(true);
      expect(r.skipped.some((x) => x.startsWith("in_dun_paid: already paid"))).toBe(true);
      const { getDb } = await import("@/db");
      const { failedPayments } = await import("@/db/schema");
      const { inArray } = await import("drizzle-orm");
      const rows = await (await getDb()).select().from(failedPayments).where(inArray(failedPayments.invoiceId, ["in_dun_down", "in_dun_paid"]));
      expect(rows.find((x) => x.invoiceId === "in_dun_down")).toMatchObject({ status: "open", emailsSent: 0 });
      expect(rows.find((x) => x.invoiceId === "in_dun_paid")).toMatchObject({ status: "recovered" });
    } finally {
      svc.setStripeForTests(null);
    }
  });

  describe("recovery emails never go out for a paid invoice", () => {
    const setup = async (invoice: string, customer: string) => {
      await live(customer);
      await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: invoice, customer, amount_due: 4900, currency: "usd", subscription: `sub_${invoice}` }));
      const { getDb } = await import("@/db");
      const { failedPayments } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      // Out of the holdout group, failed two days ago: the first recovery email is due.
      await (await getDb()).update(failedPayments).set({ holdout: false, failedAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(failedPayments.invoiceId, invoice));
      const { customers } = await import("@/db/schema");
      const [c] = await (await getDb()).select({ email: customers.email }).from(customers).where(eq(customers.stripeId, customer));
      const row = async () => (await (await getDb()).select().from(failedPayments).where(eq(failedPayments.invoiceId, invoice)))[0]!;
      return Object.assign(row, { email: c!.email! });
    };
    const run = async (fake: FakeStripe) => {
      const sent: string[] = [];
      svc.setStripeForTests(() => fake);
      try {
        const r = await svc.runDunning(new Date(), "https://retain.example.com", { mailer: { name: "brevo", send: async (m) => void sent.push(m.to) } });
        return { r, sent };
      } finally {
        svc.setStripeForTests(null);
      }
    };

    it("invoice.paid arriving while the run checks the invoice with Stripe: no email (the claim needs the row still open)", async () => {
      const row = await setup("in_race_1", "cus_demo1032");
      const fake = new FakeStripe();
      let checked = 0;
      fake.invoiceStatus = async (id: string) => {
        if (id !== "in_race_1") return "open";
        checked++;
        // Stripe still said open, and the payment lands (Smart Retries, the customer paying) before the email is claimed.
        await svc.handleStripeEvent(1, { id: "evt_race_paid", type: "invoice.paid", created: Math.floor(Date.now() / 1000), data: { object: { id, customer: "cus_demo1032" } } });
        return "open";
      };
      const { sent } = await run(fake);
      expect(checked).toBe(1);
      expect(sent).not.toContain(row.email);
      expect(await row()).toMatchObject({ status: "recovered", emailsSent: 0 });
    });

    it("an invoice paid between two runs (by Stripe's retry or marked paid out of band) gets no further email", async () => {
      const row = await setup("in_race_2", "cus_demo1033");
      const first = await run(new FakeStripe());
      expect(first.sent.filter((to) => to === row.email)).toHaveLength(1);
      expect((await row()).emailsSent).toBe(1);
      // Paid outside Stripe and marked so; the webhook is the one OpenRetain sees first.
      expect(await svc.handleStripeEvent(1, { id: "evt_oob_2", type: "invoice.paid", created: Math.floor(Date.now() / 1000), data: { object: { id: "in_race_2", paid_out_of_band: true } } })).toBe("recovered");
      const { getDb } = await import("@/db");
      const { failedPayments } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      // Even if the next step were due, a settled row is never picked up again.
      await (await getDb()).update(failedPayments).set({ lastEmailAt: new Date(Date.now() - 10 * 86_400_000), failedAt: new Date(Date.now() - 12 * 86_400_000) }).where(eq(failedPayments.invoiceId, "in_race_2"));
      const second = await run(new FakeStripe());
      expect(second.sent).not.toContain(row.email);
      expect(await row()).toMatchObject({ status: "recovered", emailsSent: 1, recoveredBy: "other" });
    });

    it("an invoice the webhook missed but Stripe reports paid: closed on the next run, no email", async () => {
      const row = await setup("in_race_3", "cus_demo1034");
      const fake = new FakeStripe();
      fake.invoices.set("in_race_3", "paid");
      const { sent, r } = await run(fake);
      expect(sent).not.toContain(row.email);
      expect(r.skipped).toContain("in_race_3: already paid in Stripe");
      expect((await row()).status).toBe("recovered");
    });
  });

  it("a payment the bank asks the customer to confirm (SCA): the recovery link opens the invoice's Stripe page, not the card form", async () => {
    const { getDb } = await import("@/db");
    const { failedPayments } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { createHash } = await import("node:crypto");
    await live("cus_demo1035");
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_sca_1", customer: "cus_demo1035", amount_due: 4900, currency: "eur", subscription: "sub_sca" }));
    const token = "S".repeat(32);
    await (await getDb()).update(failedPayments).set({ linkHash: createHash("sha256").update(token).digest("hex"), emailsSent: 1, lastEmailAt: new Date() }).where(eq(failedPayments.invoiceId, "in_sca_1"));
    const fake = new FakeStripe();
    fake.actionUrls.set("in_sca_1", "https://invoice.stripe.com/i/acct_x/test_sca");
    svc.setStripeForTests(() => fake);
    try {
      expect(await svc.updateCardUrl(token, "https://retain.example.com/u/done")).toBe("https://invoice.stripe.com/i/acct_x/test_sca");
      // Once confirmed (or for any other decline), the same link goes to the card form as before.
      fake.actionUrls.delete("in_sca_1");
      expect(await svc.updateCardUrl(token, "https://retain.example.com/u/done")).toMatch(/^https:\/\/retain\.example\.com\/u\/done/);
      // A Stripe error while checking falls back to the card form rather than failing the link.
      fake.paymentActionUrl = async () => {
        throw new Error("Stripe is down");
      };
      expect(await svc.updateCardUrl(token, "https://retain.example.com/u/done")).toMatch(/^https:\/\/retain\.example\.com\/u\/done/);
      expect((await (await getDb()).select().from(failedPayments).where(eq(failedPayments.invoiceId, "in_sca_1")))[0]!.linkOpenedAt).toBeInstanceOf(Date);
    } finally {
      svc.setStripeForTests(null);
    }
  });

  it("closes a tracked failure when Stripe voids the invoice", async () => {
    await svc.handleStripeEvent(1, ev("invoice.payment_failed", { id: "in_it_5", customer: "cus_demo1004", amount_due: 2900, currency: "usd", subscription: "sub_v" }));
    expect(await svc.handleStripeEvent(1, ev("invoice.voided", { id: "in_it_5", customer: "cus_demo1004" }))).toBe("marked lost");
    expect(await svc.handleStripeEvent(1, ev("invoice.marked_uncollectible", { id: "in_it_5" }))).toBe("not a tracked failure");
  });
});

describe("the public demo's shared API token (v2 review round 2, P2 6)", () => {
  it("is counted per visitor: one address using up the limit does not lock it for the others", async () => {
    const { NextRequest } = await import("next/server");
    const { GET } = await import("@/app/api/v1/workspace/route");
    const { DEMO_API_TOKEN } = await import("@/lib/api/tokens");
    const { env } = await import("@/lib/env");
    const call = (from: string) => GET(new NextRequest("http://localhost/api/v1/workspace", { headers: { authorization: `Bearer ${DEMO_API_TOKEN}`, "x-forwarded-for": from } }));
    const statuses: number[] = [];
    for (let i = 0; i <= env.apiRateLimit; i++) statuses.push((await call("203.0.113.50")).status);
    expect(statuses.at(0)).toBe(200);
    expect(statuses.at(-1)).toBe(429);
    expect((await call("203.0.113.51")).status).toBe(200);
  });
});


// Last in this file: these re-seed the demo database on other dates.
describe("demo data on other dates (v2 review round 4, P1 2 and P2 4)", () => {
  it("leaves customers due for each lifecycle email whatever the date of the seed", async () => {
    const { getDb } = await import("@/db");
    const { ensureDemoData, DEMO_MIN_DUE } = await import("@/lib/demo/seed");
    const db = await getDb();
    // In date order, more than two days apart, so each one re-seeds. The first two had no pause due before the fix.
    for (const at of ["2027-01-12T10:00:00Z", "2027-01-30T10:00:00Z", "2027-03-31T03:00:00Z", "2027-06-01T00:30:00Z"]) {
      const now = new Date(at);
      vi.useFakeTimers({ now, toFake: ["Date"] });
      try {
        await ensureDemoData(db, now);
        const due = await svc.lifecycleDueCounts(1, now);
        for (const n of Object.values(due)) {
          expect(n, `${at} ${JSON.stringify(due)}`).toBeGreaterThanOrEqual(DEMO_MIN_DUE);
          expect(n, `${at} ${JSON.stringify(due)}`).toBeLessThan(20);
        }
      } finally {
        vi.useRealTimers();
      }
    }
  }, 300_000);

  it("re-seeds a database seeded by another version of the demo at once, settings included", async () => {
    const { getDb } = await import("@/db");
    const { ensureDemoData, DEMO_SEED_VERSION } = await import("@/lib/demo/seed");
    const { customers, instance, retentionSettings } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const now = new Date("2027-06-01T12:00:00Z");
    const marker = async () => (await db.select().from(customers).where(eq(customers.stripeId, "cus_seed_marker"))).length;
    await db.insert(customers).values({ workspaceId: 1, stripeId: "cus_seed_marker", name: "Marker", email: "marker@example.com", status: "active", priceId: "price_team_m" });
    // The same version within two days: nothing happens.
    await ensureDemoData(db, now);
    expect(await marker()).toBe(1);
    // An older demo database (0.2.0 before this version, or an older seed): its emails were off.
    await db.update(instance).set({ demoSeed: null }).where(eq(instance.id, 1));
    const [rs] = await db.select().from(retentionSettings).where(eq(retentionSettings.workspaceId, 1));
    await db.update(retentionSettings).set({ lifecycle: { ...rs!.lifecycle, pauseEnding: { ...rs!.lifecycle.pauseEnding!, enabled: false } } }).where(eq(retentionSettings.workspaceId, 1));
    await ensureDemoData(db, now);
    expect(await marker()).toBe(0);
    const [inst] = await db.select().from(instance).where(eq(instance.id, 1));
    expect(inst!.demoSeed).toBe(DEMO_SEED_VERSION);
    const [after] = await db.select().from(retentionSettings).where(eq(retentionSettings.workspaceId, 1));
    expect(after!.lifecycle.pauseEnding?.enabled).toBe(true);
  }, 120_000);

  it("refuses to wipe a workspace the demo seed did not make (v2 review round 5, P1 1)", async () => {
    const { getDb } = await import("@/db");
    const { ensureDemoData, DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
    const { customers, instance, retentionSettings } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const now = new Date("2027-06-01T12:00:00Z");
    // A real install's first workspace, then DEMO=true by mistake with an outdated seed version (so it would re-seed).
    await db.update(retentionSettings).set({ publicId: "ws_real_co_123" }).where(eq(retentionSettings.workspaceId, 1));
    await db.insert(customers).values({ workspaceId: 1, stripeId: "cus_real_keep", name: "Real", email: "real@example.com", status: "active", priceId: "price_team_m" });
    await db.update(instance).set({ demoSeed: null }).where(eq(instance.id, 1));
    await expect(ensureDemoData(db, now)).rejects.toThrow(/real data/);
    expect((await db.select().from(customers).where(eq(customers.stripeId, "cus_real_keep"))).length).toBe(1);
    const [rs] = await db.select().from(retentionSettings).where(eq(retentionSettings.workspaceId, 1));
    expect(rs!.publicId).toBe("ws_real_co_123");
    // Put the demo back for anything that runs later.
    await db.update(retentionSettings).set({ publicId: DEMO_PUBLIC_ID }).where(eq(retentionSettings.workspaceId, 1));
    await ensureDemoData(db, now);
    expect((await db.select().from(customers).where(eq(customers.stripeId, "cus_real_keep"))).length).toBe(0);
  }, 120_000);
});
