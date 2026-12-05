import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeStripe, sub } from "./fake-stripe";

/*
 * Holdout groups (docs/experiments.md): a random share of cancel sessions sees no offer and a random share of failed
 * payments gets nothing from OpenRetain; the report compares each holdout with the rest, with a 95% interval.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-holdout-"));
process.env.APP_SECRET = "holdout-test-secret-0123456789abcdef0123";

type Service = typeof import("@/lib/retention/service");
let svc: Service;
let H: typeof import("@/lib/retention/holdout");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let sign: (customer: string) => string;
let workspaceId = 0;
const WS = "ws_demo_acme";
const fake = new FakeStripe();

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  H = await import("@/lib/retention/holdout");
  db = await (await import("@/db")).getDb();
  schema = await import("@/db/schema");
  const { signLinkToken } = await import("@/lib/retention/signing");
  sign = (c) => signLinkToken(svc.secretFor(WS), { customer: c, expiresAt: Date.now() / 1000 + 3600 });
  svc.setStripeForTests(() => fake);
  const [s] = await db.select().from(schema.retentionSettings).where(eq(schema.retentionSettings.publicId, WS));
  workspaceId = s!.workspaceId;
}, 60_000);
afterAll(() => svc.setStripeForTests(null));

const setHoldout = (cancelPct: number, recoveryPct: number) =>
  db.update(schema.retentionSettings).set({ safety: { holdout: { cancelPct, recoveryPct } } }).where(eq(schema.retentionSettings.publicId, WS));
const start = (customer: string) => {
  fake.live.set(customer, [sub(`sub_${customer.slice(4)}`)]);
  return svc.startSession({ publicId: WS, customer, hash: sign(customer), locale: "en" }, () => 0.1);
};

describe("holdout statistics", () => {
  it("draws about the set share, the same way every time, never above 50%", () => {
    const ids = Array.from({ length: 20_000 }, (_, i) => `id_${i}`);
    const share = ids.filter((id) => H.inHoldout(id, 10)).length / ids.length;
    expect(share).toBeGreaterThan(0.09);
    expect(share).toBeLessThan(0.11);
    expect(ids.every((id) => H.inHoldout(id, 10) === H.inHoldout(id, 10))).toBe(true);
    expect(ids.some((id) => H.inHoldout(id, 0))).toBe(false);
    expect(ids.filter((id) => H.inHoldout(id, 90)).length / ids.length).toBeLessThan(0.52);
  });

  it("gives the lift with Newcombe's interval (his published example: 56/70 vs 48/80 -> 0.0524 to 0.3339)", () => {
    const l = H.liftOf({ n: 70, k: 56 }, { n: 80, k: 48 })!;
    expect(l.lift).toBeCloseTo(0.2, 6);
    expect(l.low).toBeCloseTo(0.0524, 3);
    expect(l.high).toBeCloseTo(0.3339, 3);
    expect(l.significant).toBe(true);
    const small = H.liftOf({ n: 20, k: 10 }, { n: 20, k: 8 })!;
    expect(small.low).toBeLessThan(0);
    expect(small.significant).toBe(false);
    expect(H.liftOf({ n: 10, k: 5 }, { n: 0, k: 0 })).toBeNull();
    const edge = H.liftOf({ n: 5, k: 5 }, { n: 5, k: 0 })!;
    expect(edge.high).toBeLessThanOrEqual(1);
    expect(edge.low).toBeGreaterThan(0);
  });
});

describe("cancel holdout", () => {
  it("holdout sessions see no offer and cannot accept one; the report compares the groups", async () => {
    await setHoldout(50, 0);
    let holdoutId: string | null = null;
    let treatedId: string | null = null;
    for (let i = 0; i < 60 && (!holdoutId || !treatedId); i++) {
      const id = await start(`cus_hold${String(i).padStart(4, "0")}`);
      const s = (await svc.loadSession(id))!.session;
      // The comparison starts at the first holdout session: a treated one is taken from after it.
      if (s.holdout) holdoutId ??= id;
      else if (holdoutId) treatedId ??= id;
    }
    expect(holdoutId && treatedId).toBeTruthy();
    // Same answer, different groups: only the treated session gets the offer.
    expect(await svc.answer(holdoutId!, "price", "", () => 0.1)).toBeNull();
    expect(await svc.answer(treatedId!, "price", "", () => 0.1)).not.toBeNull();
    await expect(svc.acceptOffer(holdoutId!)).rejects.toThrow(/no offer to accept|not available/);
    const h = (await svc.loadSession(holdoutId!))!.session;
    const timeline = await db.select().from(schema.events).where(eq(schema.events.customerId, h.customerId!));
    expect(timeline.find((e) => e.type === "survey_answered")!.detail).toMatch(/holdout group: no offer shown/);
    await svc.confirmCancel(holdoutId!);
    await svc.acceptOffer(treatedId!);

    const r = await svc.holdoutReport(workspaceId);
    expect(r.cancel.pct).toBe(50);
    expect(r.cancel.since).not.toBeNull();
    expect(r.cancel.lift!.holdout.n).toBeGreaterThanOrEqual(1);
    expect(r.cancel.lift!.holdout.k).toBe(0);
    expect(r.cancel.lift!.treated.k).toBeGreaterThanOrEqual(1);
    // A page left open counts once it is abandoned (2 hours): as kept, in its own group.
    const pendingBefore = r.cancel.pending;
    const open = await start("cus_holdopen1");
    const before = await svc.holdoutReport(workspaceId);
    expect(before.cancel.pending).toBe(pendingBefore + 1);
    const later = await svc.holdoutReport(workspaceId, new Date(Date.now() + 3 * 3_600_000));
    expect(later.cancel.pending).toBe(0);
    const side = (await svc.loadSession(open))!.session.holdout ? "holdout" : "treated";
    // Every page still open is abandoned 3 hours on: each counts as kept, in its own group.
    expect(later.cancel.lift!.holdout.n + later.cancel.lift!.treated.n).toBe(before.cancel.lift!.holdout.n + before.cancel.lift!.treated.n + before.cancel.pending);
    expect(later.cancel.lift![side].n).toBeGreaterThan(before.cancel.lift![side].n);
  });
});

describe("recovery holdout", () => {
  it("holdout failures get no email, no banner and no retry; the report counts them once settled or 30 days old", async () => {
    await setHoldout(0, 50);
    const ids = Array.from({ length: 200 }, (_, i) => `in_holdtest${i}`);
    const inv = { holdout: ids.find((id) => H.inHoldout(id, 50))!, treated: ids.find((id) => !H.inHoldout(id, 50))! };
    const t = Math.floor(Date.now() / 1000);
    for (const [k, invoice] of Object.entries(inv)) {
      const customer = `cus_rec${k}01`;
      fake.live.set(customer, [sub(`sub_rec${k}`, { status: "past_due" })]);
      const r = await svc.handleStripeEvent(workspaceId, {
        id: `evt_${invoice}`,
        type: "invoice.payment_failed",
        created: t,
        data: { object: { id: invoice, customer, amount_due: 4900, currency: "usd", billing_reason: "subscription_cycle", parent: { subscription_details: { subscription: `sub_rec${k}` } } } },
      });
      expect(r).toBe("failed payment recorded");
    }
    const rows = await db.select().from(schema.failedPayments).where(eq(schema.failedPayments.workspaceId, workspaceId));
    expect(rows.find((r) => r.invoiceId === inv.holdout)!.holdout).toBe(true);
    expect(rows.find((r) => r.invoiceId === inv.treated)!.holdout).toBe(false);

    const sent: string[] = [];
    const d = await svc.runDunning(new Date(), "https://retain.example", { mailer: { name: "resend", send: async (m: { to: string }) => void sent.push(m.to) } });
    expect(d.skipped.some((x) => x.startsWith(`${inv.holdout}: holdout group`))).toBe(true);
    expect((await svc.paymentStatus({ publicId: WS, customer: "cus_recholdout01", hash: sign("cus_recholdout01") })).failing).toBe(false);
    expect((await svc.paymentStatus({ publicId: WS, customer: "cus_rectreated01", hash: sign("cus_rectreated01") })).failing).toBe(true);
    fake.calls.length = 0;
    const retried = await svc.handleStripeEvent(workspaceId, { id: "evt_hold_pm", type: "payment_method.attached", created: t, data: { object: { id: "pm_hold", customer: "cus_recholdout01" } } });
    expect(retried).toBe("no open invoices");
    expect(fake.calls.filter((c) => c.startsWith("pay"))).toEqual([]);

    // Young and open: not counted yet. Settled, or 30 days on: counted.
    const now = await svc.holdoutReport(workspaceId);
    expect(now.recovery.lift).toBeNull();
    expect(now.recovery.pending).toBeGreaterThanOrEqual(2);
    await svc.handleStripeEvent(workspaceId, { id: `evt_paid_${inv.treated}`, type: "invoice.paid", created: t + 60, data: { object: { id: inv.treated, customer: "cus_rectreated01" } } });
    const later = await svc.holdoutReport(workspaceId, new Date(Date.now() + 31 * 86_400_000));
    expect(later.recovery.lift!.holdout).toMatchObject({ n: 1, k: 0 });
    expect(later.recovery.lift!.treated.k).toBeGreaterThanOrEqual(1);
  });
});
