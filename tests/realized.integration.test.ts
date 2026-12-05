import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { realized, type MoneyRow } from "@/lib/retention/realized";

/*
 * Realized revenue of saves: the payments and refunds recorded from Stripe's webhooks, attributed to each save until the
 * customer's next save or cancellation.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-realized-"));
process.env.APP_SECRET = "realized-test-secret-0123456789abcdef012";

const DAY = 86_400_000;
const d = (days: number) => new Date(Date.UTC(2026, 0, 1) + days * DAY);
const same = (cents: number) => cents;

describe("realized revenue (pure)", () => {
  it("counts what was paid after the save, less refunds, and nothing after the cancellation", () => {
    const money: MoneyRow[] = [
      { customerId: 1, kind: "paid", amountCents: 9900, currency: "USD", at: d(-5) }, // before the save: not counted
      { customerId: 1, kind: "paid", amountCents: 6930, currency: "USD", at: d(30) }, // discounted month
      { customerId: 1, kind: "paid", amountCents: 6930, currency: "USD", at: d(60) },
      { customerId: 1, kind: "refund", amountCents: 1000, currency: "USD", at: d(65) },
      { customerId: 1, kind: "paid", amountCents: 9900, currency: "USD", at: d(120) }, // after the cancellation
      { customerId: 2, kind: "paid", amountCents: 4900, currency: "USD", at: d(40) },
    ];
    const r = realized(
      [
        { customerId: 1, at: d(0), currency: "USD" },
        { customerId: 2, at: d(10), currency: "USD" },
      ],
      money,
      new Map([[1, d(90)]]),
      d(100),
      same,
    );
    expect(r.saves).toBe(2);
    expect(r.churned).toBe(1);
    expect(r.collectedCents).toBe(6930 + 6930 + 4900);
    expect(r.refundedCents).toBe(1000);
    expect(r.netCents).toBe(6930 + 6930 + 4900 - 1000);
    expect(r.perSaveCents).toBe(Math.round(r.netCents / 2));
    // 90 days for the first (to its cancellation), 90 for the second (to today).
    expect(r.avgMonths).toBeCloseTo(90 / 30.44, 2);
  });

  it("splits a customer's payments between two saves, and skips currencies without a rate", () => {
    const r = realized(
      [
        { customerId: 7, at: d(0), currency: "USD" },
        { customerId: 7, at: d(50), currency: "USD" },
      ],
      [
        { customerId: 7, kind: "paid", amountCents: 1000, currency: "USD", at: d(20) },
        { customerId: 7, kind: "paid", amountCents: 2000, currency: "USD", at: d(70) },
        { customerId: 7, kind: "paid", amountCents: 3000, currency: "XYZ", at: d(80) },
      ],
      new Map(),
      d(100),
      (c, cur) => (cur === "XYZ" ? null : c),
    );
    expect(r.saves).toBe(2);
    expect(r.collectedCents).toBe(3000);
    expect(r.skipped).toBe(1);
    expect(realized([], [], new Map(), d(0), same).perSaveCents).toBeNull();
  });
});

describe("payments and refunds from webhooks", () => {
  let svc: typeof import("@/lib/retention/service");
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let T: typeof import("@/db/schema");
  beforeAll(async () => {
    svc = await import("@/lib/retention/service");
    db = await (await import("@/db")).getDb();
    T = await import("@/db/schema");
    svc.setStripeForTests(() => null);
  }, 60_000);

  it("invoice.paid records the amount once; charge.refunded keeps the largest refunded total of the charge", async () => {
    const [c] = await db.select().from(T.customers).limit(1);
    const t = Math.floor(Date.now() / 1000);
    const paid = { id: "evt_rz_paid", type: "invoice.paid", created: t, data: { object: { id: "in_rz_1", customer: c!.stripeId, amount_paid: 4900, currency: "eur", status_transitions: { paid_at: t } } } };
    await svc.handleStripeEvent(c!.workspaceId, paid);
    await svc.handleStripeEvent(c!.workspaceId, paid);
    const rows = await db.select().from(T.customerPayments).where(and(eq(T.customerPayments.stripeId, "in_rz_1")));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "paid", amountCents: 4900, currency: "EUR", customerId: c!.id });

    const refund = (amount: number, id: string) => ({ id, type: "charge.refunded", created: t, data: { object: { id: "ch_rz_1", customer: c!.stripeId, amount_refunded: amount, currency: "eur" } } });
    expect(await svc.handleStripeEvent(c!.workspaceId, refund(1000, "evt_rz_r1"))).toBe("refund recorded");
    await svc.handleStripeEvent(c!.workspaceId, refund(2500, "evt_rz_r2"));
    // An older event arriving late does not lower the total.
    await svc.handleStripeEvent(c!.workspaceId, refund(1000, "evt_rz_r1b"));
    const [r] = await db.select().from(T.customerPayments).where(eq(T.customerPayments.stripeId, "ch_rz_1"));
    expect(r).toMatchObject({ kind: "refund", amountCents: 2500 });
    expect(await svc.handleStripeEvent(c!.workspaceId, { ...refund(500, "evt_rz_x"), data: { object: { id: "ch_rz_2", customer: "cus_unknown_rz", amount_refunded: 500 } } })).toBe("unknown customer");
  });
});
