import { describe, expect, it } from "vitest";
import { abGroups, describeSegment, matchesSegment, pickFlow } from "@/lib/retention/segment";
import { formatMoney, subscriptionMrrCents } from "@/lib/retention/mrr";
import { signCustomer, verifyCustomer, embedSecret } from "@/lib/retention/signing";
import { dueStep, fillTemplate, localize, offerSummary, pickLocale, DEFAULT_TEXTS, DEFAULT_OFFERS, DEFAULT_REASONS, DEFAULT_DUNNING } from "@/lib/retention/texts";
import { tagFeedback } from "@/lib/retention/themes";
import { abVerdict, byFlow, offers, outcomeOf, overview, reasons, weekly, type SessionRow } from "@/lib/retention/metrics";
import { cardOf, formEncode, signStripePayload, toSubscriptionInfo, verifyStripeSignature } from "@/lib/stripe";

const facts = { priceId: "price_team_m", plan: "Team", interval: "month", mrrCents: 9900, tenureDays: 120 };

describe("segments and flow choice", () => {
  it("matches plan, interval, MRR and tenure", () => {
    expect(matchesSegment({}, facts)).toBe(true);
    expect(matchesSegment({ plans: ["team"] }, facts)).toBe(true);
    expect(matchesSegment({ plans: ["price_team_m"] }, facts)).toBe(true);
    expect(matchesSegment({ plans: ["Pro"] }, facts)).toBe(false);
    expect(matchesSegment({ intervals: ["year"] }, facts)).toBe(false);
    expect(matchesSegment({ minMrr: 100 }, facts)).toBe(false);
    expect(matchesSegment({ minMrr: 50, maxMrr: 100 }, facts)).toBe(true);
    expect(matchesSegment({ maxTenureDays: 30 }, facts)).toBe(false);
  });
  it("prefers the most specific segment and skips drafts", () => {
    const flows = [
      { id: 1, status: "active", weight: 50, segment: {} },
      { id: 2, status: "active", weight: 50, segment: { plans: ["Team"] } },
      { id: 3, status: "draft", weight: 50, segment: { plans: ["Team"], intervals: ["month" as const] } },
    ];
    expect(pickFlow(flows, facts)?.id).toBe(2);
    expect(pickFlow(flows, { ...facts, plan: "Pro", priceId: "x" })?.id).toBe(1);
    expect(pickFlow([], facts)).toBeNull();
  });
  it("splits traffic by weight between flows on the same segment (A/B)", () => {
    const flows = [
      { id: 1, status: "active", weight: 75, segment: {} },
      { id: 2, status: "active", weight: 25, segment: {} },
    ];
    expect(pickFlow(flows, facts, () => 0.1)?.id).toBe(1);
    expect(pickFlow(flows, facts, () => 0.74)?.id).toBe(1);
    expect(pickFlow(flows, facts, () => 0.76)?.id).toBe(2);
    expect(abGroups(flows)).toHaveLength(1);
    expect(describeSegment({ plans: ["Team"], intervals: ["year"], minMrr: 50 })).toBe("plan Team, annual billing, MRR ≥ 50");
  });
});

describe("MRR from Stripe subscriptions", () => {
  const item = (amount: number, interval: "month" | "year", qty = 1, count = 1) => ({ quantity: qty, price: { unit_amount: amount, currency: "usd", recurring: { interval, interval_count: count } } });
  it("normalises intervals and quantities to a month", () => {
    expect(subscriptionMrrCents([item(9900, "month")])).toBe(9900);
    expect(subscriptionMrrCents([item(120000, "year")])).toBe(10000);
    expect(subscriptionMrrCents([item(3000, "month", 3)])).toBe(9000);
    expect(subscriptionMrrCents([item(30000, "month", 1, 3)])).toBe(10000);
    expect(subscriptionMrrCents([item(10000, "month")], [{ coupon: { percent_off: 25 } }])).toBe(7500);
    expect(subscriptionMrrCents([item(10000, "month")], [{ source: { coupon: { percent_off: 10 } } }, { coupon: { amount_off: 1000 } }, "di_unexpanded"])).toBe(8000);
  });
  it("is never negative or NaN for a malformed item, and a malformed card has no expiry (found by tests/events.property.test.ts)", () => {
    const bad = (over: Record<string, unknown>) => ({ ...item(999, "month"), ...over }) as unknown as Parameters<typeof subscriptionMrrCents>[0][number];
    expect(subscriptionMrrCents([bad({ quantity: -2 })])).toBe(0);
    expect(subscriptionMrrCents([bad({ price: { unit_amount: "999", currency: "usd", recurring: { interval: "month", interval_count: 1 } } })])).toBe(0);
    expect(subscriptionMrrCents([bad({ price: { unit_amount: -1000, currency: "usd", recurring: { interval: "month", interval_count: 1 } } })])).toBe(0);
    expect(subscriptionMrrCents([bad({ price: { unit_amount: 999, currency: "usd", recurring: { interval: "fortnight", interval_count: 0 } } })])).toBe(0);
    expect(subscriptionMrrCents([bad({ quantity: null })])).toBe(999);
    for (const card of [{ exp_month: 13, exp_year: 2030 }, { exp_month: 0, exp_year: 2030 }, { exp_month: "4", exp_year: 2030 }, { exp_month: 4, exp_year: -1 }]) expect(cardOf({ card } as never)).toBeNull();
    expect(cardOf({ card: { exp_month: 4, exp_year: 2031 } })).toEqual({ expMonth: 4, expYear: 2031 });
  });
  it("reads a Stripe subscription object", () => {
    const s = toSubscriptionInfo({
      id: "sub_1",
      status: "active",
      start_date: 1_700_000_000,
      trial_end: null,
      cancel_at_period_end: false,
      items: { data: [{ id: "si_1", quantity: 2, price: { id: "price_1", nickname: null, product: { name: "Team" }, unit_amount: 4900, currency: "eur", recurring: { interval: "month", interval_count: 1 } } }] },
    });
    expect(s).toMatchObject({ priceId: "price_1", plan: "Team", mrrCents: 9800, currency: "EUR", itemId: "si_1", interval: "month" });
  });
  it("formats zero-decimal currencies", () => {
    expect(formatMoney(9900, "USD")).toBe("$99.00");
    expect(formatMoney(1500, "JPY")).toBe("¥1,500");
  });
});

describe("signed customer ids", () => {
  it("accepts the right hash only", () => {
    const secret = embedSecret("app-secret", "ws_abc123");
    expect(secret).toMatch(/^sk_ret_/);
    expect(embedSecret("app-secret", "ws_other1")).not.toBe(secret);
    const h = signCustomer(secret, "cus_ABC123");
    expect(verifyCustomer(secret, "cus_ABC123", h)).toBe(true);
    expect(verifyCustomer(secret, "cus_ABC124", h)).toBe(false);
    expect(verifyCustomer(secret, "cus_ABC123", "")).toBe(false);
    expect(verifyCustomer(secret, "cus_ABC123", "zz")).toBe(false);
  });
});

describe("Stripe helpers", () => {
  it("form-encodes nested params", () => {
    expect(formEncode({ items: [{ id: "si_1", price: "p" }], pause_collection: { behavior: "void" }, x: undefined })).toBe(
      "items%5B0%5D%5Bid%5D=si_1&items%5B0%5D%5Bprice%5D=p&pause_collection%5Bbehavior%5D=void",
    );
    expect(formEncode({ expand: ["data.items"] })).toBe("expand%5B0%5D=data.items");
  });
  it("verifies webhook signatures with a time tolerance", () => {
    const body = JSON.stringify({ id: "evt_1" });
    const now = 1_800_000_000;
    const header = signStripePayload(body, "whsec_test", now);
    expect(verifyStripeSignature(body, header, "whsec_test", now)).toBe(true);
    expect(verifyStripeSignature(body + " ", header, "whsec_test", now)).toBe(false);
    expect(verifyStripeSignature(body, header, "whsec_other", now)).toBe(false);
    expect(verifyStripeSignature(body, header, "whsec_test", now + 301)).toBe(false);
    expect(verifyStripeSignature(body, null, "whsec_test", now)).toBe(false);
  });
});

describe("flow texts, translations and dunning", () => {
  const flow = { texts: DEFAULT_TEXTS, reasons: DEFAULT_REASONS, offers: DEFAULT_OFFERS, translations: { de: { title: "Bevor du gehst", "reason.price": "Zu teuer", "offer.pause.title": "Lieber pausieren" } } };
  it("falls back to the base text for missing keys", () => {
    const de = localize(flow, "de");
    expect(de.texts.title).toBe("Bevor du gehst");
    expect(de.texts.question).toBe(DEFAULT_TEXTS.question);
    expect(de.reasons[0]!.label).toBe("Zu teuer");
    expect(de.offers.find((o) => o.id === "pause")!.title).toBe("Lieber pausieren");
    expect(localize(flow, "de-AT").texts.title).toBe("Bevor du gehst");
  });
  it("picks a locale from Accept-Language", () => {
    expect(pickLocale(["de"], "de-DE,de;q=0.9,en;q=0.8")).toBe("de");
    expect(pickLocale(["de"], "fr-FR,fr;q=0.9")).toBe("en");
    expect(pickLocale([], null)).toBe("en");
  });
  it("sends each dunning step once, on its day", () => {
    expect(dueStep(DEFAULT_DUNNING, 0, 0)).toBe(0);
    expect(dueStep(DEFAULT_DUNNING, 2, 1)).toBeNull();
    expect(dueStep(DEFAULT_DUNNING, 3, 1)).toBe(1);
    expect(dueStep(DEFAULT_DUNNING, 30, 3)).toBeNull();
    // Catching up after a gap (found by tests/events.property.test.ts): the steps keep their spacing.
    expect(dueStep(DEFAULT_DUNNING, 6, 1, 0)).toBeNull();
    expect(dueStep(DEFAULT_DUNNING, 6, 1, 2.9)).toBeNull();
    expect(dueStep(DEFAULT_DUNNING, 6, 1, 3)).toBe(1);
    expect(dueStep(DEFAULT_DUNNING, 9, 2, 3)).toBeNull();
    expect(dueStep(DEFAULT_DUNNING, 9, 2, 4)).toBe(2);
    expect(fillTemplate("Hi {name}, {amount} {unknown}", { name: "Ana", amount: "$9" })).toBe("Hi Ana, $9 {unknown}");
  });
  it("summarises offers", () => {
    expect(offerSummary({ kind: "discount", percentOff: 30, durationMonths: 3 })).toBe("30% off for 3 months");
    expect(offerSummary({ kind: "pause", pauseMonths: 1 })).toBe("Pause 1 month");
  });
});

describe("feedback themes", () => {
  it("tags free text by keyword", () => {
    expect(tagFeedback("Honestly too expensive for our budget")).toEqual(["price"]);
    expect(tagFeedback("We switched to a competitor because the Slack integration is missing")).toEqual(["missing-feature", "switching"]);
    expect(tagFeedback("")).toEqual([]);
    expect(tagFeedback(null)).toEqual([]);
  });
});

describe("retention metrics", () => {
  const now = new Date("2026-06-15T12:00:00Z");
  const fx = { reporting: "USD", table: { base: "USD", rates: { EUR: 1.1 } } };
  const s = (o: Partial<SessionRow>): SessionRow => ({ startedAt: new Date("2026-06-10T10:00:00Z"), outcome: null, mrrCents: 10000, currency: "USD", reasonId: null, offerId: null, offerKind: null, offerShown: false, flowId: 1, themes: [], ...o });
  it("counts outcomes, save rate and saved MRR in the reporting currency", () => {
    const rows = [
      s({ outcome: "saved", reasonId: "price", offerKind: "discount", offerShown: true }),
      s({ outcome: "saved", currency: "EUR", reasonId: "price", offerKind: "pause", offerShown: true }),
      s({ outcome: "canceled", reasonId: "missing", offerKind: "discount", offerShown: true }),
      s({ outcome: null }), // > 2h old: abandoned
      s({ outcome: null, startedAt: new Date("2026-06-15T11:30:00Z") }), // still open
      s({ outcome: "saved", currency: "GBP" }), // no rate
    ];
    const o = overview(rows, [], fx, now);
    expect(o).toMatchObject({ sessions: 6, saved: 3, canceled: 1, abandoned: 1, savedMrrCents: 10000 + 11000, lostMrrCents: 10000, unconverted: ["GBP"] });
    expect(o.saveRate).toBe(0.75);
    expect(outcomeOf(rows[4]!, now)).toBe("open");
    expect(reasons(rows, now)[0]).toMatchObject({ id: "price", count: 2, saved: 2 });
    expect(offers(rows, fx, now).find((x) => x.kind === "discount")).toMatchObject({ shown: 2, accepted: 1, rate: 0.5 });
  });
  it("counts recoveries and buckets weeks", () => {
    const pays = [
      { failedAt: new Date("2026-06-01"), status: "recovered" as const, amountCents: 5000, currency: "USD", emailsSent: 1, resolvedAt: new Date("2026-06-03") },
      { failedAt: new Date("2026-06-02"), status: "lost" as const, amountCents: 5000, currency: "USD", emailsSent: 3 },
      { failedAt: new Date("2026-06-12"), status: "open" as const, amountCents: 2000, currency: "USD", emailsSent: 1 },
    ];
    const o = overview([], pays, fx, now);
    expect(o).toMatchObject({ failed: 3, recovered: 1, lost: 1, open: 1, recoveredCents: 5000, atRiskCents: 2000, recoveryRate: 0.5 });
    const w = weekly([s({ outcome: "saved" })], pays, new Date("2026-06-01"), now, now);
    expect(w.map((b) => b.week)).toEqual(["2026-06-01", "2026-06-08", "2026-06-15"]);
    expect(w[0]!.recovered).toBe(1);
    expect(w[1]!.saved).toBe(1);
  });
  it("leaves holdout sessions and payments out of the save and recovery rates and the A/B stats, but not out of the totals", () => {
    const rows = [
      s({ outcome: "saved", offerShown: true }),
      s({ outcome: "canceled", offerShown: true }),
      s({ outcome: "canceled", holdout: true }),
      s({ outcome: "canceled", holdout: true }),
      s({ outcome: null, holdout: true }), // abandoned: not a decision either way
    ];
    const pays = [
      { failedAt: new Date("2026-06-01"), status: "recovered" as const, amountCents: 5000, currency: "USD", emailsSent: 1 },
      { failedAt: new Date("2026-06-01"), status: "recovered" as const, amountCents: 5000, currency: "USD", emailsSent: 0, holdout: true },
      { failedAt: new Date("2026-06-01"), status: "lost" as const, amountCents: 5000, currency: "USD", emailsSent: 0, holdout: true },
      { failedAt: new Date("2026-06-01"), status: "lost" as const, amountCents: 5000, currency: "USD", emailsSent: 0, holdout: true },
    ];
    const o = overview(rows, pays, fx, now);
    // Counted as what happened...
    expect(o).toMatchObject({ saved: 1, canceled: 3, abandoned: 1, lostMrrCents: 30000, recovered: 2, lost: 2, holdoutDecided: 2, holdoutClosed: 3 });
    // ...but the rates measure the treated groups only (with holdouts included they would read 25% and 50%).
    expect(o.saveRate).toBe(0.5);
    expect(o.recoveryRate).toBe(1);
    expect(byFlow(rows, now).get(1)).toMatchObject({ sessions: 2, saved: 1, canceled: 1, saveRate: 0.5 });
  });
  it("calls an A/B winner only with enough data", () => {
    const rows = [...Array(40)].map((_, i) => s({ flowId: 1, outcome: i < 24 ? "saved" : "canceled" })).concat([...Array(40)].map((_, i) => s({ flowId: 2, outcome: i < 10 ? "saved" : "canceled" })));
    const m = byFlow(rows, now);
    expect(m.get(1)!.saveRate).toBe(0.6);
    expect(abVerdict(m.get(1)!, m.get(2)!)?.winner).toBe(1);
    expect(abVerdict({ ...m.get(1)!, saved: 5, canceled: 5 }, m.get(2)!)).toBeNull();
  });
});
