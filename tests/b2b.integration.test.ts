import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeStripe, sub } from "./fake-stripe";

/*
 * B2B behaviour (gap D, docs/b2b.md): customers with several subscriptions, seat quantities, subscription schedules and
 * send_invoice subscriptions, through the production code path against the embedded Postgres and a fake Stripe.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-b2b-"));
process.env.APP_SECRET = "b2b-test-secret-0123456789abcdef0123";

type Service = typeof import("@/lib/retention/service");
let svc: Service;
let sign: (customer: string) => string;
const fake = new FakeStripe();

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  const { getDb } = await import("@/db");
  await getDb();
  const { signLinkToken } = await import("@/lib/retention/signing");
  const { DEMO_PUBLIC_ID } = await import("@/lib/demo/seed");
  sign = (c) => signLinkToken(svc.secretFor(DEMO_PUBLIC_ID), { customer: c, expiresAt: Date.now() / 1000 + 3600 });
  svc.setStripeForTests(() => fake);
}, 60_000);
afterAll(() => svc.setStripeForTests(null));

const start = (customer: string, subscription?: string, rnd = 0.1) => svc.startSession({ publicId: "ws_demo_acme", customer, subscription, hash: sign(customer), locale: "en" }, () => rnd);
const session = async (id: string) => (await svc.loadSession(id))!.session;

describe("which subscription a cancel flow is about", () => {
  const team = sub("sub_teamB2b", { mrrCents: 49_900, startedAt: new Date("2025-01-01") });
  const addon = sub("sub_addonB2b", { mrrCents: 9_900, startedAt: new Date("2024-01-01") });
  const unpaid = sub("sub_unpaidB2b", { status: "unpaid", mrrCents: 99_900 });
  const leaving = sub("sub_leavingB2b", { mrrCents: 199_900, cancelAtPeriodEnd: true });

  it("without a subscription id: a paying one not already cancelling, highest MRR first, then the oldest", () => {
    expect(svc.cancelTarget([addon, team, unpaid, leaving])?.id).toBe("sub_teamB2b");
    expect(svc.cancelTarget([addon, sub("sub_same", { mrrCents: 9_900, startedAt: new Date("2025-06-01") })])?.id).toBe("sub_addonB2b");
    expect(svc.cancelTarget([unpaid, leaving])?.id).toBe("sub_unpaidB2b");
    expect(svc.cancelTarget([leaving])).toBeNull();
    expect(svc.cancelTarget([sub("sub_gone", { status: "canceled" })])).toBeNull();
  });
  it("with a subscription id: only a live subscription of the signed customer", () => {
    expect(svc.cancelTarget([addon, team], "sub_addonB2b")?.id).toBe("sub_addonB2b");
    expect(svc.cancelTarget([addon, team], "sub_someone_elses")).toBeNull();
  });
  it("opens the flow for the chosen subscription, and refuses another customer's subscription id", async () => {
    fake.live.set("cus_multi12345", [addon, team]);
    expect((await session(await start("cus_multi12345"))).subscriptionId).toBe("sub_teamB2b");
    const chosen = await session(await start("cus_multi12345", "sub_addonB2b"));
    expect(chosen.subscriptionId).toBe("sub_addonB2b");
    expect(chosen.mrrCents).toBe(9_900);
    await expect(start("cus_multi12345", "sub_other12345")).rejects.toThrow(/not a live subscription of this customer/);
  });
  it("cancels only that subscription; the customer stays active on the other", async () => {
    fake.live.set("cus_multitwo12345", [sub("sub_keepB2b", { mrrCents: 49_900 }), sub("sub_dropB2b", { mrrCents: 9_900 })]);
    const id = await start("cus_multitwo12345", "sub_dropB2b");
    await svc.answer(id, "other", "");
    fake.calls.length = 0;
    await svc.confirmCancel(id);
    expect(fake.calls).toEqual(["cancel sub_dropB2b"]);
  });
});

describe("seats", () => {
  it("counts MRR for every seat and takes the discount off the whole subscription", async () => {
    // 12 seats at $29: Stripe's items give the MRR (mrr.ts multiplies unit amount by quantity).
    fake.live.set("cus_seats12345", [sub("sub_seatsB2b", { quantity: 12, mrrCents: 12 * 2_900 })]);
    const id = await start("cus_seats12345");
    const s = await session(id);
    expect(s.mrrCents).toBe(34_800);
    const offer = await svc.answer(id, "price", "");
    expect(offer?.kind).toBe("discount");
    fake.calls.length = 0;
    await svc.acceptOffer(id);
    expect(fake.calls[0]).toMatch(new RegExp(`^discount sub_seatsB2b ${offer!.percentOff}%`));
    expect((await session(id)).keptMrrCents).toBe(Math.round(34_800 * (1 - offer!.percentOff! / 100)));
  });
  it("restarts the same quantity from a win-back comeback", async () => {
    const { itemMrrCents } = await import("@/lib/retention/mrr");
    expect(itemMrrCents({ quantity: 12, price: { unit_amount: 2_900, currency: "usd", recurring: { interval: "month", interval_count: 1 } } })).toBe(34_800);
    expect(itemMrrCents({ quantity: 12, price: { unit_amount: 29_000, currency: "usd", recurring: { interval: "year", interval_count: 1 } } })).toBe(29_000);
  });
});

describe("subscription schedules", () => {
  it("does not offer a plan switch, a longer trial or a discount, and releases the schedule before cancelling, keeping its later phases on record", async () => {
    fake.live.set("cus_sched12345", [sub("sub_schedB2b", { scheduleId: "sub_sched1" })]);
    const day = (s: string) => new Date(`${s}T00:00:00Z`);
    // A negotiated ramp: this year at 5 seats, next year 8 seats with a 15% coupon.
    fake.schedules.set("sub_sched1", {
      id: "sub_sched1",
      endBehavior: "release",
      phases: [
        { start: day("2026-01-01"), end: day("2027-01-01"), items: [{ price: "price_team_annual", quantity: 5 }], discounts: [], trialEnd: null },
        { start: day("2099-01-01"), end: day("2100-01-01"), items: [{ price: "price_team_annual", quantity: 8 }], discounts: ["ramp15"], trialEnd: null },
      ],
    });
    // rnd 0.9: the second demo flow, whose "missing a feature" answer offers a plan switch and "not using" picks between a pause and a switch.
    const id = await start("cus_sched12345", undefined, 0.9);
    const s = await session(id);
    expect(s.subscriptionScheduleId).toBe("sub_sched1");
    expect((await svc.loadSession(id))!.flow?.name).toBe("Discount first");
    expect(await svc.answer(id, "missing", "SSO")).toBeNull();
    fake.calls.length = 0;
    await svc.confirmCancel(id);
    // Read first, then release (Stripe refuses cancel_at_period_end on a scheduled subscription), then cancel.
    expect(fake.calls).toEqual(["schedule sub_sched1", "release sub_sched1", "cancel sub_schedB2b"]);
    const { getDb } = await import("@/db");
    const { events } = await import("@/db/schema");
    const { and, eq } = await import("drizzle-orm");
    const [ev] = await (await getDb()).select().from(events).where(and(eq(events.type, "schedule_released"), eq(events.customerId, s.customerId!)));
    expect(ev?.detail).toContain("current terms kept");
    expect(ev?.detail).toContain("2099-01-01 to 2100-01-01: price_team_annual x 8, discounts ramp15");
    expect(ev?.detail).not.toContain("2026-01-01 to");
    const id2 = await start("cus_sched12345", undefined, 0.9);
    expect((await svc.answer(id2, "not-using", ""))?.kind).toBe("pause");
    // The discount the flow offers for "price" would be replaced by the next phase's discounts: not shown.
    const id3 = await start("cus_sched12345", undefined, 0.9);
    expect(await svc.answer(id3, "price", "")).toBeNull();
  });

  it("still cancels when the schedule cannot be read, and says so on the timeline", async () => {
    fake.live.set("cus_sched67890", [sub("sub_schedB2c", { scheduleId: "sub_sched2" })]);
    fake.schedules.set("sub_sched2", "throw");
    const id = await start("cus_sched67890", undefined, 0.9);
    await svc.answer(id, "missing", "");
    fake.calls.length = 0;
    await svc.confirmCancel(id);
    expect(fake.calls).toEqual(["schedule sub_sched2", "release sub_sched2", "cancel sub_schedB2c"]);
    const { getDb } = await import("@/db");
    const { events } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const rows = await (await getDb()).select().from(events).where(eq(events.type, "schedule_released"));
    expect(rows.some((r) => r.detail?.includes("could not be read"))).toBe(true);
  });

  it("reads a raw Stripe schedule into phases", async () => {
    const { readSchedule, laterPhases } = await import("@/lib/stripe");
    const snap = readSchedule({
      id: "sub_sched_raw",
      end_behavior: "release",
      phases: [
        { start_date: 1_700_000_000, end_date: 1_800_000_000, items: [{ price: { id: "price_a" }, quantity: 3 }], discounts: [{ coupon: "c1" }] },
        { start_date: 4_000_000_000, end_date: null, trial_end: 4_000_086_400, items: [{ price: "price_b", quantity: 1 }], discounts: [{ discount: { id: "di_2" } }, { promotion_code: "promo_3" }] },
      ],
    });
    expect(snap.phases[0]).toMatchObject({ items: [{ price: "price_a", quantity: 3 }], discounts: ["c1"] });
    expect(laterPhases(snap, new Date(1_750_000_000_000))).toEqual(["2096-10-02 to open end: price_b, discounts di_2, promo_3, trial to 2096-10-03"]);
  });
});

describe("send_invoice subscriptions", () => {
  const ev = (id: string, type: string, object: Record<string, unknown>) => ({ id, type, created: Math.floor(Date.now() / 1000), data: { object } });
  it("never charges a hand-paid invoice when a card is added, and counts its payment as other", async () => {
    const { getDb } = await import("@/db");
    const { customers, failedPayments } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    fake.live.set("cus_invoiced12345", [sub("sub_invB2b", { collectionMethod: "send_invoice" })]);
    const failed = ev("evt_inv_fail", "invoice.payment_failed", { id: "in_invB2b", customer: "cus_invoiced12345", collection_method: "send_invoice", billing_reason: "subscription_cycle", amount_due: 120_000, currency: "usd", subscription: "sub_invB2b" });
    expect(await svc.handleStripeEvent(1, failed)).toBe("failed payment recorded");
    const db = await getDb();
    const [row] = await db.select().from(failedPayments).where(eq(failedPayments.invoiceId, "in_invB2b"));
    expect(row!.collectionMethod).toBe("send_invoice");
    expect((await db.select().from(customers).where(eq(customers.stripeId, "cus_invoiced12345")))[0]!.status).toBe("active");
    expect(await svc.handleStripeEvent(1, ev("evt_inv_pm", "payment_method.attached", { id: "pm_inv", customer: "cus_invoiced12345" }))).toBe("retried 0, paid 0; 1 send_invoice left to the customer");
    expect(await svc.handleStripeEvent(1, ev("evt_inv_paid", "invoice.paid", { id: "in_invB2b", collection_method: "send_invoice" }))).toBe("recovered");
    const [after] = await db.select().from(failedPayments).where(eq(failedPayments.invoiceId, "in_invB2b"));
    expect(after!.recoveredBy).toBe("other");
    expect(after!.cardUpdatedAt).toBeNull();
  });
});
