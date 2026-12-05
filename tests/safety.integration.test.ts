import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { FakeStripe, sub } from "./fake-stripe";

/*
 * Shadow mode and the kill switches (Safety page and OPENRETAIN_SHADOW_MODE / OPENRETAIN_KILL): what each one stops,
 * and that shadow mode never writes to Stripe or emails a customer.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-safety-"));
process.env.APP_SECRET = "safety-test-secret-0123456789abcdef0123";

type Service = typeof import("@/lib/retention/service");
let svc: Service;
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let sign: (customer: string) => string;
const WS = "ws_demo_acme";
const fake = new FakeStripe();

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  db = await (await import("@/db")).getDb();
  schema = await import("@/db/schema");
  const { signLinkToken } = await import("@/lib/retention/signing");
  sign = (c) => signLinkToken(svc.secretFor(WS), { customer: c, expiresAt: Date.now() / 1000 + 3600 });
  svc.setStripeForTests(() => fake);
}, 60_000);
afterAll(() => svc.setStripeForTests(null));
afterEach(async () => {
  await setSafety({});
  delete process.env.OPENRETAIN_SHADOW_MODE;
  delete process.env.OPENRETAIN_KILL;
});

async function setSafety(safety: import("@/db/schema").SafetySettings) {
  await db.update(schema.retentionSettings).set({ safety }).where(eq(schema.retentionSettings.publicId, WS));
}
const start = (customer: string) => {
  fake.live.set(customer, [sub(`sub_${customer.slice(4)}`)]);
  return svc.startSession({ publicId: WS, customer, hash: sign(customer), locale: "en" }, () => 0.1);
};
const writes = () => fake.calls.filter((c) => !c.startsWith("customer") && !c.startsWith("list"));
const mailer = () => {
  const sent: string[] = [];
  return { sent, m: { name: "resend" as const, send: async (mail: { to: string }) => void sent.push(mail.to) } };
};

describe("safetyOf", () => {
  it("reads the workspace's switches; the environment can only switch more off or turn shadow mode on", async () => {
    const { safetyOf, envKills } = await import("@/lib/retention/safety");
    expect(envKills({ OPENRETAIN_KILL: "recovery_emails, payment_banner,nonsense" })).toEqual(["recoveryEmails", "paymentBanner"]);
    expect(envKills({ OPENRETAIN_KILL: "all" })).toHaveLength(5);
    const s = safetyOf({ safety: { off: { cancelOffers: true } } }, { OPENRETAIN_KILL: "lifecycle_emails", OPENRETAIN_SHADOW_MODE: "true" });
    expect(s.shadow).toBe(true);
    expect(s.off).toMatchObject({ cancelOffers: true, lifecycleEmails: true, recoveryEmails: false });
    expect(safetyOf({ safety: { shadowMode: false } }, { OPENRETAIN_SHADOW_MODE: "1" }).shadow).toBe(true);
  });
});

describe("shadow mode", () => {
  it("runs the flow, shows no offer, records what it would have done, and writes nothing to Stripe", async () => {
    await setSafety({ shadowMode: true, fallbackUrl: "https://billing.stripe.com/p/login/test_123" });
    fake.calls.length = 0;
    const id = await start("cus_shadow0001");
    expect(await svc.answer(id, "price", "too pricey", () => 0.1)).toBeNull();
    await expect(svc.acceptOffer(id)).rejects.toThrow();
    await svc.confirmCancel(id);
    expect(writes()).toEqual([]);
    const s = (await svc.loadSession(id))!.session;
    expect(s.outcome).toBe("canceled");
    expect(s.shadow).toBe(true);
    expect(await svc.cancelHandoff(id)).toEqual({ url: "https://billing.stripe.com/p/login/test_123", supportEmail: "support@example.com" });
    const timeline = await db.select().from(schema.events).where(eq(schema.events.customerId, s.customerId!));
    expect(timeline.find((e) => e.type === "survey_answered")!.detail).toMatch(/shadow mode: would have offered/);
    expect(timeline.find((e) => e.type === "shadow_action")!.detail).toMatch(/would have cancelled sub_shadow0001 at period end/);
  });

  it("set from the environment, it also stops recovery and lifecycle emails, the banner and card-update retries", async () => {
    process.env.OPENRETAIN_SHADOW_MODE = "true";
    const { sent, m } = mailer();
    const d = await svc.runDunning(new Date(Date.now() + 40 * 86_400_000), "https://retain.example", { mailer: m });
    expect(d.sent).toBe(0);
    expect(d.skipped.some((x) => x.includes("shadow mode: would send a recovery email"))).toBe(true);
    const l = await svc.runLifecycle(new Date(), { mailer: m, publicUrl: "https://retain.example" });
    expect(l.sent).toEqual({ cardExpiry: 0, pauseEnding: 0, winback: 0 });
    expect(sent).toEqual([]);
    const [row] = await db
      .select({ stripeId: schema.customers.stripeId, cid: schema.customers.id })
      .from(schema.failedPayments)
      .innerJoin(schema.customers, eq(schema.customers.id, schema.failedPayments.customerId))
      .where(eq(schema.failedPayments.status, "open"))
      .limit(1);
    expect((await svc.paymentStatus({ publicId: WS, customer: row!.stripeId, hash: sign(row!.stripeId) })).failing).toBe(false);
    fake.calls.length = 0;
    const r = await svc.handleStripeEvent(1, { id: "evt_shadow_pm", type: "payment_method.attached", created: Math.floor(Date.now() / 1000), data: { object: { id: "pm_1", customer: row!.stripeId } } });
    expect(r).toMatch(/shadow mode: would retry/);
    expect(writes()).toEqual([]);
  });
});

describe("kill switches", () => {
  it("cancel flow off: the start link is refused with the fallback URL to send the customer to", async () => {
    await setSafety({ off: { cancelFlow: true }, fallbackUrl: "https://example.com/billing" });
    const err = await start("cus_kill0001").catch((e) => e);
    expect(err).toBeInstanceOf(svc.FlowError);
    expect(err.fallbackUrl).toBe("https://example.com/billing");
    expect(err.status).toBe(503);
  });

  it("save offers off: no offer is shown, and one already on screen cannot be accepted", async () => {
    const id = await start("cus_kill0002");
    expect(await svc.answer(id, "price", "", () => 0.1)).not.toBeNull();
    await setSafety({ off: { cancelOffers: true } });
    await expect(svc.acceptOffer(id)).rejects.toThrow(/not available/);
    const other = await start("cus_kill0003");
    expect(await svc.answer(other, "price", "", () => 0.1)).toBeNull();
    // Cancelling still works, for real.
    fake.calls.length = 0;
    await svc.confirmCancel(other);
    expect(writes()).toEqual(["cancel sub_kill0003"]);
  });

  it("recovery emails, lifecycle emails and the banner each switch off on their own", async () => {
    await setSafety({ off: { recoveryEmails: true, lifecycleEmails: true, paymentBanner: true } });
    const { sent, m } = mailer();
    const d = await svc.runDunning(new Date(Date.now() + 40 * 86_400_000), "https://retain.example", { mailer: m });
    expect(d.skipped.some((x) => x.includes("recovery emails are switched off"))).toBe(true);
    const l = await svc.runLifecycle(new Date(), { mailer: m, publicUrl: "https://retain.example" });
    expect(l.skipped.some((x) => x.includes("lifecycle emails are switched off"))).toBe(true);
    expect(sent).toEqual([]);
    const [row] = await db
      .select({ stripeId: schema.customers.stripeId })
      .from(schema.failedPayments)
      .innerJoin(schema.customers, eq(schema.customers.id, schema.failedPayments.customerId))
      .where(and(eq(schema.failedPayments.status, "open")))
      .limit(1);
    expect((await svc.paymentStatus({ publicId: WS, customer: row!.stripeId, hash: sign(row!.stripeId) })).failing).toBe(false);
  });

  it("OPENRETAIN_KILL switches a feature off whatever the workspace says", async () => {
    process.env.OPENRETAIN_KILL = "cancel_flow";
    await expect(start("cus_kill0004")).rejects.toThrow(/paused/);
  });
});

describe("offer guardrails", () => {
  it("decide pure: tenure, plan, MRR and the size of a discount; a talk-to-us offer always passes", async () => {
    const { guardrailBlock, cooldownDays } = await import("@/lib/retention/guardrails");
    const facts = { customerSince: new Date(Date.now() - 40 * 86_400_000), plan: "Team", priceId: "price_team", mrrCents: 9900 };
    const discount = { kind: "discount", percentOff: 30, durationMonths: 3 };
    expect(guardrailBlock(undefined, discount, facts)).toBeNull();
    expect(guardrailBlock({ minTenureDays: 60 }, discount, facts)).toMatch(/less than 60 days/);
    expect(guardrailBlock({ minTenureDays: 30 }, discount, facts)).toBeNull();
    expect(guardrailBlock({ minTenureDays: 1 }, discount, { ...facts, customerSince: null })).toMatch(/less than/);
    expect(guardrailBlock({ plans: ["Pro", "price_team"] }, discount, facts)).toBeNull();
    expect(guardrailBlock({ plans: ["Pro"] }, discount, facts)).toMatch(/plan/);
    expect(guardrailBlock({ minMrrCents: 10_000 }, discount, facts)).toMatch(/MRR/);
    expect(guardrailBlock({ maxPercentOff: 25 }, discount, facts)).toMatch(/above 25%/);
    expect(guardrailBlock({ maxDiscountMonths: 2 }, discount, facts)).toMatch(/longer than 2 months/);
    expect(guardrailBlock({ maxPercentOff: 25 }, { kind: "pause" }, facts)).toBeNull();
    expect(guardrailBlock({ plans: ["Pro"], minMrrCents: 1e9 }, { kind: "contact" }, facts)).toBeNull();
    expect(cooldownDays(undefined)).toBe(365);
    expect(cooldownDays({ cooldownDays: 0 })).toBe(0);
  });

  it("a discount above the limit is not shown, and the reason is on the timeline", async () => {
    await setSafety({ guardrails: { maxPercentOff: 10 } });
    const id = await start("cus_guard0001");
    expect(await svc.answer(id, "price", "", () => 0.1)).toBeNull();
    const s = (await svc.loadSession(id))!.session;
    const timeline = await db.select().from(schema.events).where(eq(schema.events.customerId, s.customerId!));
    expect(timeline.find((e) => e.type === "survey_answered")!.detail).toMatch(/discount above 10%|no offer/);
  });

  it("customers below the minimum tenure, MRR or off the listed plans get no offer", async () => {
    await setSafety({ guardrails: { minTenureDays: 400 } });
    expect(await svc.answer(await start("cus_guard0002"), "price", "", () => 0.1)).toBeNull();
    await setSafety({ guardrails: { minMrrCents: 20_000 } });
    expect(await svc.answer(await start("cus_guard0003"), "price", "", () => 0.1)).toBeNull();
    await setSafety({ guardrails: { plans: ["Enterprise"] } });
    expect(await svc.answer(await start("cus_guard0004"), "price", "", () => 0.1)).toBeNull();
    await setSafety({ guardrails: { plans: ["team"], minTenureDays: 100, minMrrCents: 5_000 } });
    expect(await svc.answer(await start("cus_guard0005"), "price", "", () => 0.1)).not.toBeNull();
  });

  it("an offer on screen when the limits tighten cannot be accepted", async () => {
    const id = await start("cus_guard0006");
    expect(await svc.answer(id, "price", "", () => 0.1)).not.toBeNull();
    await setSafety({ guardrails: { maxPercentOff: 5 } });
    fake.calls.length = 0;
    await expect(svc.acceptOffer(id)).rejects.toThrow(/not available/);
    expect(writes()).toEqual([]);
  });

  it("the cooldown between offers of one kind follows the setting (0: none)", async () => {
    const first = await start("cus_guard0007");
    expect((await svc.answer(first, "price", "", () => 0.1))?.kind).toBe("discount");
    await svc.acceptOffer(first);
    // The default year: the same customer gets no second discount.
    const second = await start("cus_guard0007");
    expect(await svc.answer(second, "price", "", () => 0.1)).toBeNull();
    await setSafety({ guardrails: { cooldownDays: 0 } });
    const third = await start("cus_guard0007");
    expect((await svc.answer(third, "price", "", () => 0.1))?.kind).toBe("discount");
  });
});

describe("value horizon", () => {
  it("records each save's kept share over the workspace's horizon (12 months unless set)", async () => {
    const keptShareOf = async (id: string) => (await db.select().from(schema.cancelSessions).where(eq(schema.cancelSessions.id, id)))[0]!.keptShare!;
    const a = await start("cus_horiz0001");
    const offer = await svc.answer(a, "price", "", () => 0.1);
    expect(offer?.kind).toBe("discount");
    await svc.acceptOffer(a);
    const { keptShare } = await import("@/lib/retention/bandit");
    expect(await keptShareOf(a)).toBeCloseTo(keptShare(offer!, null, null, 12), 9);
    await setSafety({ valueHorizonMonths: 6, guardrails: { cooldownDays: 0 } });
    const b = await start("cus_horiz0002");
    await svc.answer(b, "price", "", () => 0.1);
    await svc.acceptOffer(b);
    expect(await keptShareOf(b)).toBeCloseTo(keptShare(offer!, null, null, 6), 9);
    expect(await keptShareOf(b)).toBeLessThan(await keptShareOf(a));
  });
});
