import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeStripe } from "./fake-stripe";

/*
 * The in-app payment banner (embed.js OpenRetain.banner, <PaymentBanner/>, GET /api/banner): a signed customer with an
 * open failed payment gets the update-card link; everything else gets the same empty answer.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-banner-"));
process.env.APP_SECRET = "banner-test-secret-0123456789abcdef0123";

type Service = typeof import("@/lib/retention/service");
let svc: Service;
let sign: (customer: string) => string;
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
const fake = new FakeStripe();

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  const { getDb } = await import("@/db");
  db = await getDb();
  schema = await import("@/db/schema");
  const { signLinkToken } = await import("@/lib/retention/signing");
  sign = (c) => signLinkToken(svc.secretFor("ws_demo_acme"), { customer: c, expiresAt: Date.now() / 1000 + 3600 });
  svc.setStripeForTests(() => fake);
}, 60_000);
afterAll(() => svc.setStripeForTests(null));

async function openFailure() {
  const { failedPayments, customers } = schema;
  const [row] = await db
    .select({ fp: failedPayments, stripeId: customers.stripeId })
    .from(failedPayments)
    .innerJoin(customers, eq(customers.id, failedPayments.customerId))
    .where(and(eq(failedPayments.status, "open"), isNull(failedPayments.lastEmailAt)))
    .limit(1);
  if (row) return row;
  const [any] = await db.select({ fp: failedPayments, stripeId: customers.stripeId }).from(failedPayments).innerJoin(customers, eq(customers.id, failedPayments.customerId)).where(eq(failedPayments.status, "open")).limit(1);
  await db.update(failedPayments).set({ lastEmailAt: new Date() }).where(eq(failedPayments.id, any!.fp.id));
  return any!;
}

const ask = (customer: string, hash: string | null, publicId = "ws_demo_acme") => svc.paymentStatus({ publicId, customer, hash });

describe("payment banner", () => {
  it("gives a signed customer with an open failed payment the amount and the update-card link", async () => {
    const { fp, stripeId } = await openFailure();
    const s = await ask(stripeId, sign(stripeId));
    expect(s.failing).toBe(true);
    if (!s.failing) return;
    expect(s.invoice).toBe(fp.invoiceId);
    expect(s.amountCents).toBe(fp.amountCents);
    expect(s.path).toMatch(/^\/u\/[A-Za-z0-9_-]{32}$/);
    // The link is the same one the recovery emails carry, and it works.
    const url = await svc.updateCardUrl(s.path.slice(3), "https://app.example/u/done");
    expect(url).toMatch(/^https:\/\//);
    const [after] = await db.select().from(schema.failedPayments).where(eq(schema.failedPayments.id, fp.id));
    expect(after!.linkOpenedAt).not.toBeNull();
  });

  it("answers an unsigned, wrongly signed, other-workspace or malformed id exactly like a customer without a problem", async () => {
    const { stripeId } = await openFailure();
    const none = { failing: false };
    expect(await ask(stripeId, null)).toEqual(none);
    expect(await ask(stripeId, "")).toEqual(none);
    expect(await ask(stripeId, "0".repeat(64))).toEqual(none);
    expect(await ask(stripeId, sign(stripeId), "ws_someone_else")).toEqual(none);
    expect(await ask("cus_nobody123456", sign("cus_nobody123456"))).toEqual(none);
    expect(await ask("sub_123456789", sign("sub_123456789"))).toEqual(none);
    expect(await ask("", sign(""))).toEqual(none);
  });

  it("goes away once the payment is settled, and when the link has expired", async () => {
    const { fp, stripeId } = await openFailure();
    await db.update(schema.failedPayments).set({ lastEmailAt: new Date(Date.now() - 15 * 86_400_000) }).where(eq(schema.failedPayments.id, fp.id));
    const others = await db.select().from(schema.failedPayments).where(and(eq(schema.failedPayments.customerId, fp.customerId!), eq(schema.failedPayments.status, "open")));
    if (others.length === 1) expect(await ask(stripeId, sign(stripeId))).toEqual({ failing: false });
    await db.update(schema.failedPayments).set({ status: "recovered", lastEmailAt: null }).where(eq(schema.failedPayments.customerId, fp.customerId!));
    expect(await ask(stripeId, sign(stripeId))).toEqual({ failing: false });
  });
});
