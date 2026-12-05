import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/*
 * Every Stripe write carries an Idempotency-Key derived from the action it belongs to (a cancel session, a card
 * event, a win-back email), and computes its parameters from the moment of the decision, so a retry after a lost
 * answer is never applied twice. The fake below keeps state like Stripe does: it applies a request once, answers a
 * repeated key from its record, refuses a key reused with other parameters, and can "lose" an answer after applying.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-idem-"));
process.env.APP_SECRET = "integration-test-secret-0123456789abcdef";

type Stripe = typeof import("@/lib/stripe");
let S: Stripe;
let svc: typeof import("@/lib/retention/service");

interface Sub {
  id: string;
  customer: string;
  status: string;
  discounts: string[];
  metadata: Record<string, string>;
  pause_collection: { behavior: string; resumes_at: number } | null;
  trial_end: number | null;
  cancel_at_period_end: boolean;
}

/** A small stateful Stripe: coupons, one customer's subscriptions, idempotency keys. */
class StatefulStripe {
  coupons: string[] = [];
  subs = new Map<string, Sub>();
  /** How many times each kind of write was really applied. */
  applied: Record<string, number> = {};
  private keys = new Map<string, { body: string; status: number; json: unknown }>();
  /** Writes whose answer is lost once (the write is applied, the client sees a network error). */
  loseAnswer = new Set<string>();
  keysSeen: string[] = [];

  addSub(id: string, customer: string) {
    this.subs.set(id, { id, customer, status: "active", discounts: [], metadata: {}, pause_collection: null, trial_end: null, cancel_at_period_end: false });
  }

  private raw(s: Sub) {
    return {
      id: s.id,
      customer: s.customer,
      status: s.status,
      start_date: 1_700_000_000,
      trial_end: s.trial_end,
      cancel_at_period_end: s.cancel_at_period_end,
      cancel_at: s.cancel_at_period_end ? 1_900_000_000 : null,
      pause_collection: s.pause_collection,
      metadata: s.metadata,
      discounts: s.discounts,
      items: { data: [{ id: `si_${s.id}`, quantity: 1, current_period_end: 1_900_000_000, price: { id: "price_team", nickname: "Team", product: "prod_team", unit_amount: 9900, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] },
    };
  }

  fetch = async (url: string, init?: { method?: string; headers?: Record<string, string> | Headers; body?: string }): Promise<Response> => {
    const method = init?.method ?? "GET";
    const u = new URL(url);
    const p = u.pathname.replace(/^\/v1/, "");
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const key = headers["idempotency-key"];
    const body = init?.body ?? "";
    const reply = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
    if (method === "POST" && key) {
      this.keysSeen.push(key);
      const prior = this.keys.get(key);
      if (prior) {
        if (prior.body !== body) return reply({ error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters they were first used with." } }, 400);
        return reply(prior.json, prior.status);
      }
    }
    const form = new URLSearchParams(body);
    let out: unknown = {};
    let kind = "";
    if (method === "GET" && p.startsWith("/customers/")) out = { id: p.split("/")[2], email: "idem@example.com", name: "Idem", created: 1_700_000_000 };
    else if (method === "GET" && p === "/subscriptions") out = { data: [...this.subs.values()].filter((s) => s.customer === u.searchParams.get("customer")).map((s) => this.raw(s)) };
    else if (method === "GET" && p.startsWith("/products/")) out = { name: "Team" };
    else if (method === "GET" && p.startsWith("/subscriptions/")) out = this.raw(this.subs.get(p.split("/")[2]!)!);
    else if (method === "POST" && p === "/coupons") {
      kind = "coupon";
      const id = `co_${this.coupons.length + 1}`;
      this.coupons.push(id);
      out = { id };
    } else if (method === "POST" && p.startsWith("/subscriptions/")) {
      const s = this.subs.get(p.split("/")[2]!)!;
      if (form.has("discounts[0][coupon]") || form.has("discounts[0][discount]")) {
        kind = "discount";
        const list: string[] = [];
        for (let i = 0; form.has(`discounts[${i}][coupon]`) || form.has(`discounts[${i}][discount]`); i++) list.push(form.get(`discounts[${i}][coupon]`) ?? form.get(`discounts[${i}][discount]`)!);
        s.discounts = list;
      }
      if (form.has("pause_collection[resumes_at]")) {
        kind = "pause";
        s.pause_collection = { behavior: "void", resumes_at: Number(form.get("pause_collection[resumes_at]")) };
      }
      if (form.has("trial_end")) {
        kind = "trial";
        s.trial_end = Number(form.get("trial_end"));
      }
      if (form.get("cancel_at_period_end") === "true") {
        kind = "cancel";
        s.cancel_at_period_end = true;
      }
      const action = form.get("metadata[openretain_action]");
      if (action) s.metadata = { ...s.metadata, openretain_action: action };
      out = this.raw(s);
    } else return reply({ error: { message: `not in the fake: ${method} ${p}` } }, 404);
    if (kind) this.applied[kind] = (this.applied[kind] ?? 0) + 1;
    if (method === "POST" && key) this.keys.set(key, { body, status: 200, json: out });
    if (kind && this.loseAnswer.delete(kind)) throw new Error("socket hang up (the answer was lost)");
    return reply(out);
  };
}

beforeAll(async () => {
  S = await import("@/lib/stripe");
  svc = await import("@/lib/retention/service");
  await (await import("@/db")).getDb();
}, 60_000);

describe("RestStripe writes with an action id", () => {
  it("send a deterministic Idempotency-Key per action and step, and the same parameters on a retry", async () => {
    const fake = new StatefulStripe();
    fake.addSub("sub_idem1", "cus_idem1");
    const stripe = new S.RestStripe("rk_test_idem", fake.fetch, () => new Date());
    const w = { actionId: "cs_abc", at: new Date("2026-06-01T00:00:00Z") };
    await stripe.pause("sub_idem1", 2, w);
    // A minute later, the same action again (a double submit, a retry): Stripe answers from its record.
    await new Promise((r) => setTimeout(r, 5));
    await stripe.pause("sub_idem1", 2, w);
    expect(fake.applied.pause).toBe(1);
    expect(fake.subs.get("sub_idem1")!.pause_collection!.resumes_at).toBe(Date.UTC(2026, 7, 1) / 1000);
    expect(fake.keysSeen).toEqual(["openretain:cs_abc:pause", "openretain:cs_abc:pause"]);
    await stripe.cancelAtPeriodEnd("sub_idem1", w);
    await stripe.cancelAtPeriodEnd("sub_idem1", w);
    expect(fake.applied.cancel).toBe(1);
    expect(fake.keysSeen.at(-1)).toBe("openretain:cs_abc:cancel");
  });

  it("a discount retried after a lost answer reuses the coupon and is not added twice", async () => {
    const fake = new StatefulStripe();
    fake.addSub("sub_idem2", "cus_idem2");
    const stripe = new S.RestStripe("rk_test_idem", fake.fetch);
    const w = { actionId: "cs_disc", at: new Date() };
    fake.loseAnswer.add("discount");
    await expect(stripe.applyDiscount("sub_idem2", 30, 3, w)).rejects.toThrow(/lost/);
    await stripe.applyDiscount("sub_idem2", 30, 3, w);
    expect(fake.coupons).toEqual(["co_1"]);
    expect(fake.subs.get("sub_idem2")!.discounts).toEqual(["co_1"]);
    expect(fake.applied.discount).toBe(1);
  });

  it("a trial extension retried after Stripe's key window has passed is still applied once (metadata marker)", async () => {
    const fake = new StatefulStripe();
    fake.addSub("sub_idem3", "cus_idem3");
    const stripe = new S.RestStripe("rk_test_idem", fake.fetch);
    await stripe.extendTrial("sub_idem3", 14, { actionId: "cs_trial", at: new Date() });
    const end = fake.subs.get("sub_idem3")!.trial_end;
    // Another request with the same action but a different key history (the 24-hour key window is over).
    await new S.RestStripe("rk_test_idem", fake.fetch).extendTrial("sub_idem3", 14, { actionId: "cs_trial", at: new Date(Date.now() + 86_400_000 * 2) });
    expect(fake.subs.get("sub_idem3")!.trial_end).toBe(end);
    expect(fake.applied.trial).toBe(1);
  });
});

describe("Stripe edge cases", () => {
  it("a save discount stacks on the discounts the subscription already has, never replacing them", async () => {
    const fake = new StatefulStripe();
    fake.addSub("sub_stack", "cus_stack");
    fake.subs.get("sub_stack")!.discounts = ["di_partner20"];
    const stripe = new S.RestStripe("rk_test_idem", fake.fetch);
    await stripe.applyDiscount("sub_stack", 25, 3, { actionId: "cs_stack", at: new Date() });
    expect(fake.subs.get("sub_stack")!.discounts).toEqual(["di_partner20", "co_1"]);
    // Replayed: still one save discount.
    await stripe.applyDiscount("sub_stack", 25, 3, { actionId: "cs_stack", at: new Date() });
    expect(fake.subs.get("sub_stack")!.discounts).toEqual(["di_partner20", "co_1"]);
  });

  it("a plan switch asks Stripe to prorate (the customer is credited the unused part of the old plan)", async () => {
    const fake = new StatefulStripe();
    fake.addSub("sub_prorate", "cus_prorate");
    const sent: string[] = [];
    const stripe = new S.RestStripe("rk_test_idem", async (url, init) => {
      if (init?.method === "POST") sent.push(String(init.body));
      return fake.fetch(url, init);
    });
    await stripe.switchPlan("sub_prorate", "si_sub_prorate", "price_small", { actionId: "cs_prorate", at: new Date() });
    const form = new URLSearchParams(sent.at(-1));
    expect(form.get("proration_behavior")).toBe("create_prorations");
    expect(form.get("items[0][id]")).toBe("si_sub_prorate");
    expect(form.get("items[0][price]")).toBe("price_small");
  });
});

describe("the cancel flow through the real client", () => {
  it("a save whose Stripe answer was lost is retried by the customer and applied once", async () => {
    const fake = new StatefulStripe();
    fake.addSub("sub_idemflow1", "cus_idemflow1");
    svc.setStripeForTests(() => new S.RestStripe("rk_test_idem", fake.fetch));
    try {
      const { signLinkToken } = await import("@/lib/retention/signing");
      const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
      const id = await svc.startSession({ publicId: DEMO_PUBLIC_ID, customer: "cus_idemflow1", hash: signLinkToken(svc.secretFor(DEMO_PUBLIC_ID), { customer: "cus_idemflow1", expiresAt: Date.now() / 1000 + 3600 }), locale: "en" }, () => 0.1);
      const offer = await svc.answer(id, "price", "", () => 0.1);
      expect(offer?.kind).toBe("discount");
      fake.loseAnswer.add("discount");
      await expect(svc.acceptOffer(id)).rejects.toThrow(/lost/);
      // The session was handed back (unclaimed), so the customer can click again.
      expect((await svc.loadSession(id))!.session.outcome).toBeNull();
      await svc.acceptOffer(id);
      expect((await svc.loadSession(id))!.session.outcome).toBe("saved");
      expect(fake.coupons).toHaveLength(1);
      expect(fake.subs.get("sub_idemflow1")!.discounts).toHaveLength(1);
      expect(fake.applied.discount).toBe(1);
      const action = svc.actionOf((await svc.loadSession(id))!.session).actionId!;
      expect(fake.keysSeen).toContain(`openretain:${action}:coupon`);
      expect(fake.keysSeen).toContain(`openretain:${action}:discount`);
      // The key is a hash: the session id (the flow page's credential) never goes to Stripe.
      expect(fake.keysSeen.join(" ")).not.toContain(id);
    } finally {
      svc.setStripeForTests(null);
    }
  });

  it("a cancel retried after a lost answer cancels once", async () => {
    const fake = new StatefulStripe();
    fake.addSub("sub_idemflow2", "cus_idemflow2");
    svc.setStripeForTests(() => new S.RestStripe("rk_test_idem", fake.fetch));
    try {
      const { signLinkToken } = await import("@/lib/retention/signing");
      const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
      const id = await svc.startSession({ publicId: DEMO_PUBLIC_ID, customer: "cus_idemflow2", hash: signLinkToken(svc.secretFor(DEMO_PUBLIC_ID), { customer: "cus_idemflow2", expiresAt: Date.now() / 1000 + 3600 }), locale: "en" }, () => 0.1);
      fake.loseAnswer.add("cancel");
      await expect(svc.confirmCancel(id)).rejects.toThrow(/lost/);
      const ends = await svc.confirmCancel(id);
      expect(ends?.getTime()).toBe(1_900_000_000_000);
      expect(fake.applied.cancel).toBe(1);
    } finally {
      svc.setStripeForTests(null);
    }
  });

  it("a crash between the Stripe write and recording the save: the next click after the claim expires applies it once and records it", async () => {
    const fake = new StatefulStripe();
    fake.addSub("sub_idemcrash", "cus_idemcrash");
    svc.setStripeForTests(() => new S.RestStripe("rk_test_idem", fake.fetch));
    try {
      const { signLinkToken } = await import("@/lib/retention/signing");
      const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
      const { getDb } = await import("@/db");
      const { cancelSessions } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      const db = await getDb();
      const id = await svc.startSession({ publicId: DEMO_PUBLIC_ID, customer: "cus_idemcrash", hash: signLinkToken(svc.secretFor(DEMO_PUBLIC_ID), { customer: "cus_idemcrash", expiresAt: Date.now() / 1000 + 3600 }), locale: "en" }, () => 0.1);
      const offer = await svc.answer(id, "price", "", () => 0.1);
      expect(offer?.kind).toBe("discount");
      // The process claimed the session, wrote to Stripe and died before the outcome was written.
      const session = (await svc.loadSession(id))!.session;
      await new S.RestStripe("rk_test_idem", fake.fetch).applyDiscount("sub_idemcrash", offer!.percentOff!, offer!.durationMonths!, svc.actionOf(session));
      const claimedAt = new Date();
      await db.update(cancelSessions).set({ completedAt: claimedAt }).where(eq(cancelSessions.id, id));
      expect(fake.applied.discount).toBe(1);
      // A click while the claim is fresh is a double click: refused, nothing written.
      await expect(svc.acceptOffer(id)).rejects.toThrow(/already finished/);
      // After the claim is stale, the next click converges: Stripe recognises the action, the save is recorded once.
      await db.update(cancelSessions).set({ completedAt: new Date(claimedAt.getTime() - svc.CLAIM_STALE_MS - 1000) }).where(eq(cancelSessions.id, id));
      await svc.acceptOffer(id);
      expect((await svc.loadSession(id))!.session.outcome).toBe("saved");
      expect(fake.applied.discount).toBe(1);
      expect(fake.subs.get("sub_idemcrash")!.discounts).toHaveLength(1);
      // A finished session stays finished, however old.
      await db.update(cancelSessions).set({ completedAt: new Date(Date.now() - 3_600_000) }).where(eq(cancelSessions.id, id));
      await expect(svc.acceptOffer(id)).rejects.toThrow(/already finished/);
    } finally {
      svc.setStripeForTests(null);
    }
  });

  it("every write the cancel flow makes carries an action id", async () => {
    const { FakeStripe, sub } = await import("./fake-stripe");
    const fake = new FakeStripe();
    fake.live.set("cus_idemflow3", [sub("sub_idemflow3")]);
    svc.setStripeForTests(() => fake);
    try {
      const { signLinkToken } = await import("@/lib/retention/signing");
      const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
      for (const accept of [true, false]) {
        const id = await svc.startSession({ publicId: DEMO_PUBLIC_ID, customer: "cus_idemflow3", hash: signLinkToken(svc.secretFor(DEMO_PUBLIC_ID), { customer: "cus_idemflow3", expiresAt: Date.now() / 1000 + 3600 }), locale: "en" }, () => 0.1);
        if (accept) {
          await svc.answer(id, "price", "", () => 0.1);
          await svc.acceptOffer(id).catch(() => undefined);
        } else await svc.confirmCancel(id);
      }
      expect(fake.actions.length).toBeGreaterThan(0);
      for (const a of fake.actions) expect(a).toMatch(/^cs_[a-f0-9]{32}$/);
    } finally {
      svc.setStripeForTests(null);
    }
  });
});
