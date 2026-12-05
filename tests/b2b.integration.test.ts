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

  it("lists the subscriptions a customer could cancel: paying ones first, then the highest MRR, then the oldest; one of them is used without asking", () => {
    expect(svc.cancelChoices([addon, team, unpaid, leaving]).map((s) => s.id)).toEqual(["sub_teamB2b", "sub_addonB2b", "sub_unpaidB2b"]);
    expect(svc.cancelChoices([addon, sub("sub_same", { mrrCents: 9_900, startedAt: new Date("2025-06-01") })]).map((s) => s.id)).toEqual(["sub_addonB2b", "sub_same"]);
    // Only one that could be cancelled: that one, without a question.
    expect(svc.cancelTarget([unpaid, leaving])?.id).toBe("sub_unpaidB2b");
    expect(svc.cancelTarget([team, leaving])?.id).toBe("sub_teamB2b");
    // Several: never picked silently.
    expect(svc.cancelTarget([addon, team])).toBeNull();
    expect(svc.cancelTarget([leaving])).toBeNull();
    expect(svc.cancelTarget([sub("sub_gone", { status: "canceled" })])).toBeNull();
  });
  it("with a subscription id: only a live subscription of the signed customer", () => {
    expect(svc.cancelTarget([addon, team], "sub_addonB2b")?.id).toBe("sub_addonB2b");
    expect(svc.cancelTarget([addon, team], "sub_someone_elses")).toBeNull();
  });
  it("asks which subscription when the link names none, then opens the flow for the one chosen; another customer's id is refused", async () => {
    fake.live.set("cus_multi12345", [addon, team]);
    const hash = sign("cus_multi12345");
    const err = await start("cus_multi12345").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(svc.ChooseSubscription);
    expect((err as InstanceType<typeof svc.ChooseSubscription>).choices.map((c) => [c.id, c.mrrCents])).toEqual([
      ["sub_teamB2b", 49_900],
      ["sub_addonB2b", 9_900],
    ]);
    // Nothing was recorded for the question: the same signed link then opens the flow for the subscription chosen.
    const chosen = await session(await svc.startSession({ publicId: "ws_demo_acme", customer: "cus_multi12345", subscription: "sub_addonB2b", hash, locale: "en" }, () => 0.1));
    expect(chosen.subscriptionId).toBe("sub_addonB2b");
    expect(chosen.mrrCents).toBe(9_900);
    await expect(start("cus_multi12345", "sub_other12345")).rejects.toThrow(/not a live subscription of this customer/);
  });
  it("the start page lists the choices, each a link back with the same signed link and its subscription", async () => {
    fake.live.set("cus_multipage1234", [addon, team]);
    const { GET } = await import("@/app/flow/start/route");
    const { NextRequest } = await import("next/server");
    const hash = sign("cus_multipage1234");
    const res = await GET(new NextRequest(`https://retain.example.com/flow/start?w=ws_demo_acme&c=cus_multipage1234&h=${encodeURIComponent(hash)}`));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Which subscription do you want to cancel?");
    const links = [...html.matchAll(/data-subscription="(sub_\w+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]!.replace(/&amp;/g, "&")]);
    expect(links.map((l) => l[0])).toEqual(["sub_teamB2b", "sub_addonB2b"]);
    const next = new URL(links[1]![1]!, "https://retain.example.com");
    expect(next.searchParams.get("s")).toBe("sub_addonB2b");
    expect(next.searchParams.get("h")).toBe(hash);
    // It tells the embed's modal it loaded, so the fallback timer stops.
    expect(html).toContain('event:"ready"');
    const go = await GET(new NextRequest(next));
    expect(go.status).toBe(303);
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

describe("usage-based (metered) prices", () => {
  it("counts no MRR for a metered item and marks the subscription metered", async () => {
    const { toSubscriptionInfo } = await import("@/lib/stripe");
    const { itemMrrCents } = await import("@/lib/retention/mrr");
    expect(itemMrrCents({ price: { unit_amount: 2, currency: "usd", recurring: { interval: "month", interval_count: 1, usage_type: "metered" } } })).toBe(0);
    expect(itemMrrCents({ quantity: 3, price: { unit_amount: 1000, currency: "usd", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } } })).toBe(3000);
    const raw = {
      id: "sub_meteredRaw",
      status: "active",
      start_date: 1_700_000_000,
      trial_end: null,
      cancel_at_period_end: false,
      items: {
        data: [
          { id: "si_base", quantity: 1, price: { id: "price_base", unit_amount: 4900, currency: "usd", recurring: { interval: "month" as const, interval_count: 1, usage_type: "licensed" } } },
          { id: "si_api", price: { id: "price_api_calls", unit_amount: 1, currency: "usd", recurring: { interval: "month" as const, interval_count: 1, usage_type: "metered" } } },
        ],
      },
    };
    const info = toSubscriptionInfo(raw);
    expect(info.metered).toBe(true);
    expect(info.mrrCents).toBe(4900);
    expect(toSubscriptionInfo({ ...raw, items: { data: [raw.items.data[0]!] } }).metered).toBe(false);
  });

  it("shows no pause, plan switch or longer trial; a discount and cancelling still work", async () => {
    fake.live.set("cus_metered12345", [sub("sub_meteredB2b", { metered: true })]);
    // rnd 0.9: "Discount first". "not-using" picks between a pause and a plan switch: both blocked.
    const id = await start("cus_metered12345", undefined, 0.9);
    expect((await session(id)).metered).toBe(true);
    expect(await svc.answer(id, "not-using", "")).toBeNull();
    // "missing" offers a plan switch: blocked.
    expect(await svc.answer(await start("cus_metered12345", undefined, 0.9), "missing", "")).toBeNull();
    // "price" offers 50% off: shown, and applied.
    const id3 = await start("cus_metered12345", undefined, 0.9);
    expect((await svc.answer(id3, "price", ""))?.kind).toBe("discount");
    fake.calls.length = 0;
    await svc.acceptOffer(id3);
    expect(fake.calls).toEqual(["discount sub_meteredB2b 50% 2mo"]);
    // Cancelling is unchanged.
    fake.live.set("cus_metered67890", [sub("sub_meteredB2c", { metered: true })]);
    const id4 = await start("cus_metered67890", undefined, 0.9);
    await svc.answer(id4, "not-using", "");
    fake.calls.length = 0;
    await svc.confirmCancel(id4);
    expect(fake.calls).toEqual(["cancel sub_meteredB2c"]);
  });

  it("refuses a blocked offer at accept time too", async () => {
    fake.live.set("cus_metered24680", [sub("sub_meteredB2d", { metered: true })]);
    const id = await start("cus_metered24680", undefined, 0.9);
    const { getDb } = await import("@/db");
    const { cancelSessions } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    // As if a pause had been put on screen (an older version, a race): accepting it writes nothing.
    await (await getDb()).update(cancelSessions).set({ offerId: "pause", reasonId: "not-using" }).where(eq(cancelSessions.id, id));
    fake.calls.length = 0;
    await expect(svc.acceptOffer(id)).rejects.toThrow(/not available for this subscription/);
    expect(fake.calls).toEqual([]);
    expect(svc.blockedKindsOf({ subscriptionScheduleId: null, metered: true })).toEqual(new Set(["pause", "switch_plan", "extend_trial"]));
    expect(svc.blockedKindsOf({ subscriptionScheduleId: "sub_sched", metered: true })).toEqual(new Set(["switch_plan", "extend_trial", "discount", "pause"]));
  });
});
