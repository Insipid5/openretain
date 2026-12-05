import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { FakeStripe, sub } from "./fake-stripe";

/*
 * Customer links: link tokens scoped to a customer (and optionally a subscription), expiring, with a nonce that opens
 * one cancel session; legacy hashes while a workspace allows them; the embed secret's rotation with a grace period.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-links-"));
process.env.APP_SECRET = "integration-test-secret-0123456789abcdef";

type Service = typeof import("@/lib/retention/service");
type Signing = typeof import("@/lib/retention/signing");
let svc: Service;
let sg: Signing;
let WS = "";
const fake = new FakeStripe();

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  sg = await import("@/lib/retention/signing");
  await (await import("@/db")).getDb();
  WS = (await import("@/lib/demo/seed")).DEMO_PUBLIC_ID;
  // One subscription each, except cus_link0003 (two: the scope test). Several unnamed subscriptions ask the customer (tests/b2b).
  for (const c of ["cus_link0001", "cus_link0002", "cus_link0004", "cus_link0005", "cus_link0006", "cus_link0007"]) fake.live.set(c, [sub(`sub_${c.slice(4)}a`, { mrrCents: 9900 })]);
  fake.live.set("cus_link0003", [sub("sub_link0003a", { mrrCents: 9900 }), sub("sub_link0003b", { mrrCents: 2900 })]);
  svc.setStripeForTests(() => fake);
}, 60_000);

const now = () => Math.floor(Date.now() / 1000);
const token = (customer: string, o: { subscription?: string; ttl?: number; nonce?: string; secret?: string } = {}) =>
  sg.signLinkToken(o.secret ?? svc.secretFor(WS), { customer, subscription: o.subscription, expiresAt: now() + (o.ttl ?? 3600), nonce: o.nonce });
const start = (customer: string, hash: string, subscription?: string) => svc.startSession({ publicId: WS, customer, subscription, hash, locale: "en" }, () => 0.1);

async function settings() {
  const { getDb } = await import("@/db");
  const { retentionSettings } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const db = await getDb();
  const [row] = await db.select().from(retentionSettings).where(eq(retentionSettings.publicId, WS));
  return { db, row: row!, set: (v: Partial<typeof retentionSettings.$inferInsert>) => db.update(retentionSettings).set(v).where(eq(retentionSettings.publicId, WS)) };
}

describe("link tokens (unit)", () => {
  it("verify with the right secret only, and refuse expired, too-long and malformed tokens", () => {
    const t = sg.signLinkToken("k1", { customer: "cus_unit0001", expiresAt: 2_000_000_000, nonce: "n".repeat(22) });
    expect(sg.verifyLinkToken(["k1"], t, 1_999_990_000)).toMatchObject({ ok: true, claims: { c: "cus_unit0001", e: 2_000_000_000 } });
    expect(sg.verifyLinkToken(["k2", "k1"], t, 1_999_990_000).ok).toBe(true);
    expect(sg.verifyLinkToken(["k2"], t, 1_999_990_000)).toEqual({ ok: false, reason: "signature" });
    expect(sg.verifyLinkToken(["k1"], t, 2_000_001_000)).toEqual({ ok: false, reason: "expired" });
    expect(sg.verifyLinkToken(["k1"], t, 2_000_000_000 - 8 * 86_400)).toEqual({ ok: false, reason: "too_long" });
    expect(sg.verifyLinkToken(["k1"], "t1.abc.def", 1)).toEqual({ ok: false, reason: "malformed" });
    // A changed claim breaks the signature.
    const [p, body, sig] = t.split(".");
    const forged = JSON.parse(Buffer.from(body!, "base64url").toString());
    forged.c = "cus_other0001";
    expect(sg.verifyLinkToken(["k1"], `${p}.${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`, 1_999_990_000).ok).toBe(false);
  });

  it("@openretain/react/server makes tokens the server accepts", async () => {
    const { signLinkToken } = await import("../packages/react/src/server");
    const t = signLinkToken("sk_ret_x", "cus_react0001", { subscription: "sub_react0001", ttlSeconds: 600 });
    const r = sg.verifyLinkToken(["sk_ret_x"], t);
    expect(r).toMatchObject({ ok: true, claims: { c: "cus_react0001", s: "sub_react0001" } });
    expect(() => signLinkToken("sk_ret_x", "cus_react0001", { ttlSeconds: 8 * 86400 })).toThrow(/7 days/);
  });
});

describe("cancel flow with link tokens", () => {
  it("opens a session, resumes it when the same link is opened again, and refuses the link once decided", async () => {
    const t = token("cus_link0001");
    const id = await start("cus_link0001", t);
    expect(await start("cus_link0001", t)).toBe(id);
    await svc.confirmCancel(id);
    await expect(start("cus_link0001", t)).rejects.toThrow(/already used/);
    // A fresh token for the same customer opens a new session.
    expect(await start("cus_link0001", token("cus_link0001"))).not.toBe(id);
  });

  it("two opens of the same token at once share one session", async () => {
    const t = token("cus_link0002");
    const [a, b] = await Promise.all([start("cus_link0002", t), start("cus_link0002", t)]);
    expect(a).toBe(b);
  });

  it("is scoped to its customer and subscription", async () => {
    await expect(start("cus_link0003", token("cus_link0004"))).rejects.toThrow(/another customer/);
    const scoped = token("cus_link0003", { subscription: "sub_link0003b" });
    await expect(start("cus_link0003", scoped, "sub_link0003a")).rejects.toThrow(/another subscription/);
    // Without a subscription parameter the token's subscription is the one acted on (no question asked).
    const id = await start("cus_link0003", scoped);
    expect((await svc.loadSession(id))!.session.subscriptionId).toBe("sub_link0003b");
  });

  it("refuses expired tokens, tokens valid longer than 7 days and tokens signed with another secret", async () => {
    await expect(start("cus_link0004", token("cus_link0004", { ttl: -600 }))).rejects.toThrow(/expired/);
    await expect(start("cus_link0004", token("cus_link0004", { ttl: 8 * 86_400 }))).rejects.toThrow(/longer than 7 days/);
    await expect(start("cus_link0004", token("cus_link0004", { secret: "sk_ret_wrong" }))).rejects.toThrow(/signature/);
  });
});

describe("legacy hashes", () => {
  it("are off for a new workspace: the column defaults to off and the setup check is quiet", async () => {
    const { getDb } = await import("@/db");
    const { retentionSettings, workspaces } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const [ws] = await db.insert(workspaces).values({ name: "Fresh" }).returning({ id: workspaces.id });
    const row = await svc.getSettings(ws!.id);
    expect(row.legacyHashes).toBe(false);
    expect(svc.legacyHashesAllowed(row)).toBe(false);
    await expect(svc.startSession({ publicId: row.publicId, customer: "cus_link0005", hash: sg.signCustomer(svc.secretFor(row.publicId), "cus_link0005") })).rejects.toThrow(/link tokens only/);
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    const { legacyHashCheck } = await import("@/lib/data");
    expect(legacyHashCheck(false, null).status).toBe("ok");
    const warn = legacyHashCheck(true, new Date(Date.now() - 2 * 86_400_000));
    expect(warn.status).toBe("warn");
    expect(warn.detail).toMatch(/0\.4\.0/);
    expect(warn.detail).toMatch(/2 days ago/);
  });

  it("work in an existing workspace that has them on, and the last use is recorded", async () => {
    const s = await settings();
    await s.set({ legacyHashes: true, legacyHashUsedAt: null });
    await start("cus_link0005", sg.signCustomer(svc.secretFor(WS), "cus_link0005"));
    expect((await settings()).row.legacyHashUsedAt).toBeInstanceOf(Date);
  });

  it("are refused once the workspace turns them off, or with LEGACY_LINK_HASHES=off; tokens still work", async () => {
    const s = await settings();
    await s.set({ legacyHashes: false });
    try {
      await expect(start("cus_link0005", sg.signCustomer(svc.secretFor(WS), "cus_link0005"))).rejects.toThrow(/link tokens only/);
      expect(await svc.paymentStatus({ publicId: WS, customer: "cus_link0005", hash: sg.signCustomer(svc.secretFor(WS), "cus_link0005") })).toEqual({ failing: false });
      await start("cus_link0005", token("cus_link0005"));
    } finally {
      await s.set({ legacyHashes: true });
    }
    process.env.LEGACY_LINK_HASHES = "off";
    try {
      await expect(start("cus_link0005", sg.signCustomer(svc.secretFor(WS), "cus_link0005"))).rejects.toThrow(/link tokens only/);
    } finally {
      delete process.env.LEGACY_LINK_HASHES;
    }
  });
});

describe("embed secret rotation", () => {
  it("accepts the new secret at once and the previous one only during the grace period", async () => {
    const s = await settings();
    const before = s.row.embedKeyVersion;
    const old = svc.secretFor(WS, before);
    await s.set({ embedKeyVersion: before + 1, previousKeyUntil: new Date(Date.now() + 86_400_000) });
    try {
      const fresh = svc.secretFor(WS, before + 1);
      expect(fresh).not.toBe(old);
      await start("cus_link0006", token("cus_link0006", { secret: fresh }));
      await start("cus_link0006", token("cus_link0006", { secret: old }));
      await s.set({ previousKeyUntil: new Date(Date.now() - 1000) });
      await expect(start("cus_link0006", token("cus_link0006", { secret: old }))).rejects.toThrow(/signature/);
      await start("cus_link0006", token("cus_link0006", { secret: fresh }));
    } finally {
      await s.set({ embedKeyVersion: before, previousKeyUntil: null });
    }
  });

  it("APP_SECRET_PREVIOUS keeps links signed under the old APP_SECRET working during its rotation", async () => {
    const { embedSecret } = sg;
    const oldApp = "previous-app-secret-0123456789abcdef";
    const t = token("cus_link0007", { secret: embedSecret(oldApp, WS, 0) });
    await expect(start("cus_link0007", t)).rejects.toThrow(/signature/);
    process.env.APP_SECRET_PREVIOUS = oldApp;
    try {
      await start("cus_link0007", t);
    } finally {
      delete process.env.APP_SECRET_PREVIOUS;
    }
  });
});
