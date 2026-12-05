import { describe, expect, it } from "vitest";
import { compareCustomer, compareDecisions, compareInvoice, RECON_HEADER, reconCells, type LocalCustomer } from "@/lib/retention/reconcile";
import { csvOf } from "@/lib/csv";
import type { CustomerInfo, SubscriptionInfo } from "@/lib/stripe";

/* Billing reconciliation (docs/reconciliation.md): each check, pure. */
const now = new Date("2026-06-15T12:00:00Z");
const DAY = 86_400_000;
const local: LocalCustomer = { stripeId: "cus_1", name: "Ada", email: "ada@example.com", status: "active", plan: "Team", mrrCents: 9900, currency: "USD", pauseResumesAt: null, discountEndsAt: null };
const sub = (o: Partial<SubscriptionInfo> = {}): SubscriptionInfo => ({
  id: "sub_1",
  status: "active",
  priceId: "price_1",
  plan: "Team",
  interval: "month",
  mrrCents: 9900,
  currency: "USD",
  itemId: "si_1",
  startedAt: new Date("2025-01-01"),
  trialEnd: null,
  cancelAtPeriodEnd: false,
  pauseResumesAt: null,
  discountEndsAt: null,
  quantity: 1,
  ...o,
});
const info = (subs: SubscriptionInfo[]): CustomerInfo => ({ id: "cus_1", email: "ada@example.com", name: "Ada", createdAt: new Date("2025-01-01"), subscriptions: subs });

describe("reconciliation checks", () => {
  it("matches a customer Stripe describes the same way, and names each difference", () => {
    expect(compareCustomer(local, sub()).every((r) => r.result === "match")).toBe(true);
    const rows = compareCustomer(local, sub({ status: "past_due", mrrCents: 4900, discountEndsAt: new Date("2026-09-01") }));
    const differs = Object.fromEntries(rows.filter((r) => r.result === "differs").map((r) => [r.check, [r.openretain, r.stripe]]));
    expect(differs).toEqual({ status: ["active", "past_due"], mrr: ["99.00 USD", "49.00 USD"], discount_ends: ["", "2026-09-01"] });
  });

  it("a customer canceled on both sides is one matching status row; canceled only in Stripe differs", () => {
    expect(compareCustomer({ ...local, status: "canceled" }, null)).toEqual([expect.objectContaining({ check: "status", result: "match" })]);
    expect(compareCustomer(local, null)[0]).toMatchObject({ check: "status", openretain: "active", stripe: "canceled", result: "differs" });
  });

  it("checks that recent cancellations, discounts and pauses show on the subscription, latest decision only", () => {
    const d = (sessionId: string, outcome: "saved" | "canceled", offerKind: string | null, daysAgo: number) => ({ sessionId, subscriptionId: "sub_1", outcome, offerKind, completedAt: new Date(now.getTime() - daysAgo * DAY) });
    // A cancellation that still renews in Stripe differs; at period end, or ended, matches.
    expect(compareDecisions(local, [d("cs_a", "canceled", null, 3)], info([sub()]), now)[0]).toMatchObject({ check: "cancellation", ref: "cs_a", stripe: "renews", result: "differs" });
    expect(compareDecisions(local, [d("cs_a", "canceled", null, 3)], info([sub({ cancelAtPeriodEnd: true })]), now)[0]!.result).toBe("match");
    expect(compareDecisions(local, [d("cs_a", "canceled", null, 3)], info([]), now)[0]).toMatchObject({ stripe: "ended", result: "match" });
    // A discount accepted 5 days ago must be on the subscription.
    expect(compareDecisions(local, [d("cs_b", "saved", "discount", 5)], info([sub()]), now)[0]).toMatchObject({ check: "offer", stripe: "no discount", result: "differs" });
    expect(compareDecisions(local, [d("cs_b", "saved", "discount", 5)], info([sub({ discountEndsAt: new Date("2026-08-01") })]), now)[0]).toMatchObject({ stripe: "discount until 2026-08-01", result: "match" });
    expect(compareDecisions(local, [d("cs_c", "saved", "pause", 2)], info([sub({ pauseResumesAt: new Date("2026-07-10") })]), now)[0]!.result).toBe("match");
    // Older than a month, or a kind Stripe cannot show afterwards: not checked.
    expect(compareDecisions(local, [d("cs_d", "saved", "discount", 40)], info([sub()]), now)).toEqual([]);
    expect(compareDecisions(local, [d("cs_e", "saved", "switch_plan", 2)], info([sub()]), now)).toEqual([]);
    // A save after a cancellation replaces it: only the save is checked.
    const rows = compareDecisions(local, [d("cs_f", "canceled", null, 10), d("cs_g", "saved", "discount", 1)], info([sub({ discountEndsAt: new Date("2026-08-01") })]), now);
    expect(rows.map((r) => r.ref)).toEqual(["cs_g"]);
  });

  it("an open failed payment paid in Stripe differs and says what to do", () => {
    const p = { invoiceId: "in_1", amountCents: 9900, currency: "USD" };
    expect(compareInvoice(local, p, "open").result).toBe("match");
    expect(compareInvoice(local, p, "paid")).toMatchObject({ result: "differs", openretain: "open, 99.00 USD", note: expect.stringContaining("invoice.paid") });
  });

  it("writes a CSV with formulas neutralised", () => {
    const csv = csvOf(RECON_HEADER, compareCustomer({ ...local, name: "=HYPERLINK(1)" }, sub()).map(reconCells));
    expect(csv.split("\n")[0]).toBe("stripe_customer,customer,check,ref,openretain,stripe,result,note");
    expect(csv).toContain(`"'=HYPERLINK(1) ada@example.com"`);
  });
});
