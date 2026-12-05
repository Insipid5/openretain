import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { FakeStripe, sub } from "./fake-stripe";

/*
 * Least-privilege Stripe keys (ChatGPT round 3): an optional read-only restricted key for the import, webhooks and
 * reports; the write key only for the features that change something in Stripe. With only the read-only key, those
 * features are off and say why.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-keys-"));
process.env.APP_SECRET = "keys-test-secret-0123456789abcdef0123456";

type Service = typeof import("@/lib/retention/service");
let svc: Service;
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let sign: (customer: string) => string;
const WS = "ws_demo_acme";
const fake = new FakeStripe();

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  db = await (await import("@/db")).getDb();
  schema = await import("@/db/schema");
  const { signLinkToken } = await import("@/lib/retention/signing");
  sign = (c) => signLinkToken(svc.secretFor(WS), { customer: c, expiresAt: Date.now() / 1000 + 3600 });
  svc.setStripeForTests(() => fake);
}, 60_000);
afterAll(() => svc.setStripeForTests(null));
afterEach(async () => {
  svc.setKeyAccessForTests(null);
  await db.update(schema.retentionSettings).set({ safety: {} }).where(eq(schema.retentionSettings.publicId, WS));
});

describe("the pure rules", () => {
  it("keyAccess: a write key allows everything, a read-only key alone reads, none is none", async () => {
    const { keyAccess, featuresOffWithoutWriteKey, STRIPE_FEATURES } = await import("@/lib/stripe-requirements");
    expect(keyAccess(["secretKey", "webhookSecret"])).toBe("write");
    expect(keyAccess(["readKey", "secretKey"])).toBe("write");
    expect(keyAccess(["readKey", "webhookSecret"])).toBe("read");
    expect(keyAccess(["webhookSecret"])).toBe("none");
    expect(featuresOffWithoutWriteKey("write")).toEqual([]);
    expect(featuresOffWithoutWriteKey("none")).toEqual([]);
    expect(featuresOffWithoutWriteKey("read").sort()).toEqual(["cancelFlow", "cancelOffers", "lifecycleEmails", "paymentBanner", "recoveryEmails"]);
    // Every read feature needs only Read permissions; every write feature names at least one Write.
    for (const f of STRIPE_FEATURES) {
      if (f.key === "read") expect(f.permissions.every((p) => p.access === "Read")).toBe(true);
      else expect(f.permissions.some((p) => p.access === "Write")).toBe(true);
    }
  });

  it("the read-only key's permissions are all Read and cover every resource a read feature uses", async () => {
    const { READ_KEY_PERMISSIONS, STRIPE_FEATURES } = await import("@/lib/stripe-requirements");
    expect(READ_KEY_PERMISSIONS.every((p) => p.access === "Read")).toBe(true);
    const granted = new Set(READ_KEY_PERMISSIONS.map((p) => p.resource));
    for (const f of STRIPE_FEATURES.filter((x) => x.key === "read")) for (const p of f.permissions) expect(granted.has(p.resource), `${f.id}: ${p.resource}`).toBe(true);
  });

  it("withKeyAccess forces the write features off and records why", async () => {
    const { safetyOf, withKeyAccess } = await import("@/lib/retention/safety");
    const base = safetyOf({ safety: {} }, {});
    expect(withKeyAccess(base, "write")).toBe(base);
    const ro = withKeyAccess(base, "read");
    expect(ro.off).toEqual({ cancelFlow: true, cancelOffers: true, recoveryEmails: true, paymentBanner: true, lifecycleEmails: true });
    expect(ro.keyOff).toHaveLength(5);
    expect(base.off.cancelFlow).toBe(false);
  });

  it("Connections: either key is enough, a read-only key must be an rk_ key, and both keys share a mode", async () => {
    const { validateConnectionInput } = await import("@/lib/connections");
    const { getProvider } = await import("@/config/providers");
    const stripe = getProvider("stripe")!;
    const wh = "whsec_abcdefghijkl";
    expect(() => validateConnectionInput(stripe, { webhookSecret: wh }, [])).toThrow(/Paste the Restricted API key \(write\) or the Read-only restricted key/);
    expect(validateConnectionInput(stripe, { readKey: "rk_test_readonly1234567", webhookSecret: wh }, []).secrets).toEqual({ readKey: "rk_test_readonly1234567", webhookSecret: wh });
    expect(validateConnectionInput(stripe, { secretKey: "rk_test_writekey1234567", webhookSecret: wh }, []).secrets.secretKey).toBe("rk_test_writekey1234567");
    expect(() => validateConnectionInput(stripe, { readKey: "sk_test_fullsecret12345", webhookSecret: wh }, [])).toThrow(/does not look right/);
    expect(() => validateConnectionInput(stripe, { secretKey: "rk_live_writekey1234567", readKey: "rk_test_readonly1234567", webhookSecret: wh }, [])).toThrow(/both be live keys or both be test keys/);
    // Against a saved key of the other mode, too.
    expect(() => validateConnectionInput(stripe, { readKey: "rk_live_readonly1234567" }, ["secretKey", "webhookSecret"], { secretKey: "rk_test_writekey1234567", webhookSecret: wh })).toThrow(/both be live/);
    // A saved key is enough on reconnect.
    expect(validateConnectionInput(stripe, {}, ["readKey", "webhookSecret"]).secrets).toEqual({});
  });

  it("README's per-feature table names every feature", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    return import("@/lib/stripe-requirements").then(({ STRIPE_FEATURES, featurePermissionText }) => {
      for (const f of STRIPE_FEATURES) expect(readme).toContain(`| ${f.name} | ${f.key === "write" ? "Write key" : "Read-only key"} | ${featurePermissionText(f)} |`);
    });
  });
});

describe("with only a read-only key", () => {
  it("reads still work, every write path gets no client", async () => {
    svc.setKeyAccessForTests("read");
    expect(await svc.stripeFor(1, "read")).toBe(fake);
    expect(await svc.stripeFor(1, "write")).toBeNull();
    expect(await svc.stripeFor(1)).toBeNull();
    expect(await svc.stripeAccess(1)).toBe("read");
  });

  it("the cancel link sends the customer to the fallback URL instead of opening a flow", async () => {
    await db.update(schema.retentionSettings).set({ safety: { fallbackUrl: "https://example.com/billing" } }).where(eq(schema.retentionSettings.publicId, WS));
    svc.setKeyAccessForTests("read");
    fake.live.set("cus_readonly01", [sub("sub_readonly01")]);
    const err = await svc.startSession({ publicId: WS, customer: "cus_readonly01", hash: sign("cus_readonly01"), locale: "en" }, () => 0.1).catch((e) => e);
    expect(err).toBeInstanceOf(svc.FlowError);
    expect(err.status).toBe(503);
    expect(err.fallbackUrl).toBe("https://example.com/billing");
    // With the write key back, the same link opens a flow.
    svc.setKeyAccessForTests(null);
    expect(await svc.startSession({ publicId: WS, customer: "cus_readonly01", hash: sign("cus_readonly01"), locale: "en" }, () => 0.1)).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it("recovery and lifecycle emails are skipped with the reason, the banner answers no failure, a new card retries nothing", async () => {
    svc.setKeyAccessForTests("read");
    const sent: string[] = [];
    const m = { name: "resend" as const, send: async (mail: { to: string }) => void sent.push(mail.to) };
    const d = await svc.runDunning(new Date(Date.now() + 40 * 86_400_000), "https://retain.example", { mailer: m });
    expect(d.sent).toBe(0);
    expect(d.skipped.some((x) => x.includes("only a read-only Stripe key is saved"))).toBe(true);
    const l = await svc.runLifecycle(new Date(), { mailer: m, publicUrl: "https://retain.example" });
    expect(l.skipped.some((x) => x.includes("lifecycle emails are off: only a read-only Stripe key"))).toBe(true);
    expect(sent).toEqual([]);
    const [row] = await db
      .select({ stripeId: schema.customers.stripeId })
      .from(schema.failedPayments)
      .innerJoin(schema.customers, eq(schema.customers.id, schema.failedPayments.customerId))
      .where(eq(schema.failedPayments.status, "open"))
      .limit(1);
    expect((await svc.paymentStatus({ publicId: WS, customer: row!.stripeId, hash: sign(row!.stripeId) })).failing).toBe(false);
    fake.calls.length = 0;
    const r = await svc.handleStripeEvent(1, { id: "evt_ro_pm", type: "payment_method.attached", created: Math.floor(Date.now() / 1000), data: { object: { id: "pm_ro", customer: row!.stripeId } } });
    expect(r).toMatch(/no Stripe write key/);
    expect(fake.calls.filter((c) => c.startsWith("pay"))).toEqual([]);
  });
});
