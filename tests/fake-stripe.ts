import { DemoStripe, type CustomerInfo, type SubscriptionInfo } from "@/lib/stripe";

/** A Stripe whose customers the test chooses: `live[cus]` is the list of live subscriptions (none when absent). */
export class FakeStripe extends DemoStripe {
  live = new Map<string, SubscriptionInfo[]>();
  failing = new Set<string>();
  asked: string[] = [];
  /** invoice id -> status; "throw" makes Stripe fail for it. Unknown invoices are open. */
  invoices = new Map<string, string>();
  /** invoice id -> why its payment failed. */
  reasons = new Map<string, string>();
  async paymentFailureReason(invoiceId: string): Promise<string | null> {
    return this.reasons.get(invoiceId) ?? null;
  }
  async invoiceStatus(id: string) {
    const st = this.invoices.get(id) ?? "open";
    if (st === "throw") throw new Error("Stripe is down");
    return st;
  }
  async customer(id: string): Promise<CustomerInfo> {
    this.asked.push(id);
    if (this.failing.has(id)) throw new Error("Stripe is down");
    return { id, email: `${id}@fake.test`, name: null, createdAt: new Date(Date.now() - 400 * 86_400_000), subscriptions: this.live.get(id) ?? [], card: null };
  }
}

export function sub(id: string, over: Partial<SubscriptionInfo> = {}): SubscriptionInfo {
  return {
    id,
    status: "active",
    priceId: "price_team_monthly",
    plan: "Team",
    interval: "month",
    mrrCents: 9900,
    currency: "USD",
    itemId: `si_${id}`,
    startedAt: new Date(Date.now() - 300 * 86_400_000),
    trialEnd: null,
    cancelAtPeriodEnd: false,
    pauseResumesAt: null,
    discountEndsAt: null,
    quantity: 1,
    ...over,
  };
}
