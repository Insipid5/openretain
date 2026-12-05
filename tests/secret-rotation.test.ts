import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

/*
 * APP_SECRET rotation (docs/operations.md): with APP_SECRET_PREVIOUS set, secrets stored under the previous key are
 * still read, the scheduled job re-encrypts them under the new one, and old unsubscribe links keep working.
 */
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-rotate-"));
process.env.APP_SECRET = "the-new-app-secret-0123456789abcdefghij";
const OLD = "the-old-app-secret-0123456789abcdefghij";

beforeAll(async () => {
  await (await import("@/db")).getDb();
}, 60_000);

afterEach(() => {
  delete process.env.APP_SECRET_PREVIOUS;
});

describe("APP_SECRET rotation", () => {
  it("reads connection and 2FA secrets stored under the previous key, then moves them to the new one", async () => {
    const { getDb } = await import("@/db");
    const { connections, users, workspaces } = await import("@/db/schema");
    const { encrypt, decrypt } = await import("@/lib/crypto");
    const { connectionSecrets, reencryptSecrets } = await import("@/lib/connections");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const [ws] = await db.insert(workspaces).values({ name: "Rotate" }).returning();
    await db.insert(connections).values({ workspaceId: ws!.id, provider: "stripe", values: {}, secretsEncrypted: encrypt(JSON.stringify({ secretKey: "rk_test_old" }), OLD) });
    const [u] = await db.insert(users).values({ email: "rot@example.com", name: "Rot", passwordHash: "x", totpSecret: encrypt("JBSWY3DPEHPK3PXP", OLD), totpEnabled: true }).returning();

    expect(await connectionSecrets(ws!.id, "stripe")).toEqual({});
    expect(await reencryptSecrets()).toEqual({ moved: 0, unreadable: 0, total: 0 });

    process.env.APP_SECRET_PREVIOUS = OLD;
    expect(await connectionSecrets(ws!.id, "stripe")).toEqual({ secretKey: "rk_test_old" });
    const r = await reencryptSecrets();
    expect(r.moved).toBe(2);
    expect(r.unreadable).toBe(0);
    // A second run has nothing left to move.
    expect((await reencryptSecrets()).moved).toBe(0);

    delete process.env.APP_SECRET_PREVIOUS;
    expect(await connectionSecrets(ws!.id, "stripe")).toEqual({ secretKey: "rk_test_old" });
    const [after] = await db.select().from(users).where(eq(users.id, u!.id));
    expect(decrypt(after!.totpSecret!, process.env.APP_SECRET!)).toBe("JBSWY3DPEHPK3PXP");
  });

  it("an unsubscribe link from an email signed under the previous key keeps working during the rotation", async () => {
    const svc = await import("@/lib/retention/service");
    const id = 42;
    const old = `${id}.${createHmac("sha256", OLD).update(`unsubscribe:c:${id}`).digest("base64url").slice(0, 32)}`;
    expect(svc.isUnsubscribeToken(old)).toBe(false);
    process.env.APP_SECRET_PREVIOUS = OLD;
    expect(svc.isUnsubscribeToken(old)).toBe(true);
    expect(svc.isUnsubscribeToken(svc.unsubscribeToken(id))).toBe(true);
  });
});

describe("Stripe webhook secret rotation", () => {
  it("while Stripe signs with the old and the new secret, an event verifies with either one saved", async () => {
    const { signStripePayload, verifyStripeSignature } = await import("@/lib/stripe");
    const body = JSON.stringify({ id: "evt_roll", type: "invoice.paid" });
    const t = Math.floor(Date.now() / 1000);
    const oldSig = signStripePayload(body, "whsec_old_secret", t);
    const newSig = signStripePayload(body, "whsec_new_secret", t);
    // During the roll Stripe sends one v1 signature per live secret.
    const header = `${oldSig},${newSig.split(",")[1]}`;
    expect(verifyStripeSignature(body, header, "whsec_old_secret", t)).toBe(true);
    expect(verifyStripeSignature(body, header, "whsec_new_secret", t)).toBe(true);
    // Once the old secret expires, only the new one signs.
    expect(verifyStripeSignature(body, newSig, "whsec_old_secret", t)).toBe(false);
  });
});
