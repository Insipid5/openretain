import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, desc, eq, ne } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { DemoStripe, StripeError, type CustomerInfo } from "@/lib/stripe";

/* Billing reconciliation report (docs/reconciliation.md) on the demo data, against a fake Stripe: read-only, most relevant first. */
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-recon-"));
process.env.APP_SECRET = "reconcile-test-secret-0123456789abcdef";
delete process.env.DEMO;
process.env.SEED_DEMO = "true";

describe("reconciliation report", () => {
  let R: typeof import("@/lib/reconcile-report");
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let T: typeof import("@/db/schema");
  beforeAll(async () => {
    R = await import("@/lib/reconcile-report");
    db = await (await import("@/db")).getDb();
    T = await import("@/db/schema");
  }, 60_000);

  it("compares customers, open invoices and Stripe, writes nothing, and says how many it did not reach", async () => {
    const [ws] = await db.select().from(T.workspaces).limit(1);
    // The three customers with the most recent open failed payments: the report checks them first.
    const recentOpen = await db
      .select({ invoiceId: T.failedPayments.invoiceId, stripeId: T.customers.stripeId })
      .from(T.failedPayments)
      .innerJoin(T.customers, eq(T.customers.id, T.failedPayments.customerId))
      .where(and(eq(T.failedPayments.workspaceId, ws!.id), eq(T.failedPayments.status, "open"), ne(T.customers.status, "canceled")))
      .orderBy(desc(T.failedPayments.failedAt))
      .limit(20);
    const distinct = [...new Map(recentOpen.map((r) => [r.stripeId, r])).values()];
    const [openPay, cheaper, gone] = distinct;
    const locals = new Map((await db.select().from(T.customers).where(eq(T.customers.workspaceId, ws!.id))).map((c) => [c.stripeId, c]));

    // Stripe agrees with OpenRetain except: one customer pays less, one customer is gone, one open invoice is paid.
    class FakeStripe extends DemoStripe {
      override async customer(id: string): Promise<CustomerInfo> {
        this.calls.push(`customer ${id}`);
        if (id === gone!.stripeId) throw new StripeError("No such customer", 404, "resource_missing");
        const c = locals.get(id)!;
        const status = c.status === "canceled" ? null : c.status;
        return {
          id,
          email: c.email,
          name: c.name,
          createdAt: new Date("2025-01-01"),
          subscriptions: status
            ? [{ id: `sub_${id}`, status, priceId: c.priceId, plan: c.plan ?? "", interval: c.interval ?? "month", mrrCents: id === cheaper!.stripeId ? c.mrrCents - 1000 : c.mrrCents, currency: c.currency, itemId: "si", startedAt: new Date("2025-01-01"), trialEnd: null, cancelAtPeriodEnd: true, pauseResumesAt: c.pauseResumesAt, discountEndsAt: c.discountEndsAt, quantity: 1 }]
            : [],
        };
      }
      override async invoiceStatus(invoiceId: string) {
        this.calls.push(`invoice ${invoiceId}`);
        return invoiceId === openPay!.invoiceId ? "paid" : "open";
      }
    }
    const stripe = new FakeStripe();
    const report = await R.reconcileWorkspace(ws!.id, stripe, { limit: 50 });

    expect(report.checked).toBe(50);
    const row = (stripeId: string, check: string) => report.rows.find((r) => r.stripeCustomer === stripeId && r.check === check);
    expect(report.rows.find((r) => r.check === "invoice" && r.ref === openPay!.invoiceId)).toMatchObject({ result: "differs", stripe: "paid" });
    expect(row(cheaper!.stripeId, "mrr")).toMatchObject({ result: "differs" });
    expect(row(cheaper!.stripeId, "status")).toMatchObject({ result: "match" });
    expect(row(gone!.stripeId, "customer")).toMatchObject({ result: "not_in_stripe", stripe: "not found" });
    // Customers with an open failed payment come first.
    expect(stripe.calls[0]).toMatch(/^customer /);
    expect(report.rows[0]!.stripeCustomer).toBe(openPay!.stripeId);
    // Read-only: no write reached the fake.
    expect(stripe.actions).toEqual([]);
    expect(stripe.calls.every((c) => /^(customer|invoice) /.test(c))).toBe(true);

    // A small limit checks that many and says how many it skipped.
    const small = await R.reconcileWorkspace(ws!.id, new FakeStripe(), { limit: 3 });
    expect(small.checked).toBe(3);
    expect(small.rows.at(-1)).toMatchObject({ check: "report", note: expect.stringContaining(`${small.skipped} more customers`) });
  }, 60_000);
});
