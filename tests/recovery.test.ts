import { describe, expect, it } from "vitest";
import { attributeRecovery, causeOf } from "@/lib/retention/recovery";
import { overview } from "@/lib/retention/metrics";

const paidAt = new Date("2026-12-01T12:00:00Z");
const before = new Date("2026-12-01T10:00:00Z");
const after = new Date("2026-12-01T13:00:00Z");

describe("recovery attribution (gap B: Stripe's retries are not OpenRetain's)", () => {
  it("credits OpenRetain only when the customer opened the link or added a card before the payment", () => {
    expect(attributeRecovery({ emailsSent: 2, linkOpenedAt: before, paidAt })).toEqual({ cause: "openretain", evidence: "2 emails sent, update-card link opened, then paid" });
    expect(attributeRecovery({ emailsSent: 1, cardUpdatedAt: before, paidAt }).cause).toBe("openretain");
    expect(attributeRecovery({ emailsSent: 0, linkOpenedAt: before, cardUpdatedAt: before, paidAt }).evidence).toBe("no email sent, update-card link opened, new card added and retried, then paid");
  });
  it("counts a paid retry with no click and no new card as Stripe's, emails or not", () => {
    expect(attributeRecovery({ emailsSent: 3, paidAt })).toEqual({ cause: "stripe_retry", evidence: "Paid on a Stripe retry (3 emails sent, link not opened)" });
    expect(attributeRecovery({ emailsSent: 0, paidAt }).cause).toBe("stripe_retry");
    // A click after the payment is no cause of it.
    expect(attributeRecovery({ emailsSent: 1, linkOpenedAt: after, cardUpdatedAt: after, paidAt }).cause).toBe("stripe_retry");
  });
  it("puts payments outside Stripe and hand-paid send_invoice invoices under other", () => {
    expect(attributeRecovery({ emailsSent: 2, linkOpenedAt: before, paidAt, paidOutOfBand: true })).toEqual({ cause: "other", evidence: "Marked paid outside Stripe" });
    expect(attributeRecovery({ emailsSent: 1, paidAt, collectionMethod: "send_invoice" }).cause).toBe("other");
    expect(attributeRecovery({ emailsSent: 1, paidAt, collectionMethod: "send_invoice", linkOpenedAt: before }).cause).toBe("openretain");
  });
  it("never counts a row without a recorded cause as OpenRetain's", () => {
    expect(causeOf(null)).toBe("other");
    expect(causeOf("bogus")).toBe("other");
    expect(causeOf("stripe_retry")).toBe("stripe_retry");
  });
  it("splits recovered money by cause on the Overview totals", () => {
    const fx = { reporting: "USD", table: { base: "USD", rates: {} } };
    const row = (status: "open" | "recovered" | "lost", amountCents: number, recoveredBy: string | null) => ({ failedAt: paidAt, status, amountCents, currency: "USD", emailsSent: 1, recoveredBy });
    const o = overview([], [row("recovered", 1000, "openretain"), row("recovered", 2000, "stripe_retry"), row("recovered", 500, null), row("open", 700, null), row("lost", 900, null)], fx);
    expect(o.recoveredCents).toBe(3500);
    expect(o.byCause).toEqual({ openretain: { count: 1, cents: 1000 }, stripe_retry: { count: 1, cents: 2000 }, other: { count: 1, cents: 500 } });
  });
});
