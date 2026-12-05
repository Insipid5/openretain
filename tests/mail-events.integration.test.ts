import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { parseBrevo, parseGeneric, parseResend, verifySvix } from "@/lib/mail-events";

/*
 * Bounce and complaint reports (docs/email-deliverability.md): each provider's format, Resend's signature, the
 * suppression list, and that recovery and lifecycle emails skip suppressed addresses.
 */
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-mail-"));
process.env.APP_SECRET = "mail-events-test-secret-0123456789abcdef";
delete process.env.DEMO;
process.env.SEED_DEMO = "true";

describe("provider reports", () => {
  it("verifies Resend's Svix signature (Svix's published example) and refuses tampering and old timestamps", () => {
    const body = '{"test": 2432232314}';
    const h = { id: "msg_p5jXN8AQM9LWM0D4loKWxJek", timestamp: "1614265330", signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" };
    const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
    expect(verifySvix(body, h, secret, 1614265330)).toBe(true);
    expect(verifySvix(body, { ...h, signature: `v1,wrong= ${h.signature}` }, secret, 1614265330)).toBe(true);
    expect(verifySvix(body + " ", h, secret, 1614265330)).toBe(false);
    expect(verifySvix(body, h, "whsec_b3RoZXJzZWNyZXQ=", 1614265330)).toBe(false);
    expect(verifySvix(body, h, secret, 1614265330 + 301)).toBe(false);
    expect(verifySvix(body, { ...h, id: null }, secret, 1614265330)).toBe(false);
  });

  it("reads Resend, Brevo and generic reports; soft bounces and deliveries do not suppress", () => {
    expect(parseResend({ type: "email.bounced", data: { to: ["A@Example.com"], bounce: { type: "Permanent", message: "mailbox does not exist" } } }, "msg_1")).toEqual([
      { type: "bounce", email: "a@example.com", providerId: "msg_1:0", detail: "mailbox does not exist" },
    ]);
    expect(parseResend({ type: "email.bounced", data: { to: ["b@example.com"], bounce: { type: "Transient" } } }, "msg_2")[0]!.type).toBe("soft_bounce");
    expect(parseResend({ type: "email.complained", data: { to: ["c@example.com"] } }, "msg_3")[0]!.type).toBe("complaint");
    expect(parseResend({ type: "email.opened", data: { to: ["c@example.com"] } }, "msg_4")).toEqual([]);
    expect(parseBrevo([{ event: "hard_bounce", email: "d@example.com", "message-id": "<x@brevo>" }, { event: "spam", email: "e@example.com" }, { event: "soft_bounce", email: "f@example.com" }, { event: "opened", email: "g@example.com" }]).map((e) => e.type)).toEqual([
      "bounce",
      "complaint",
      "soft_bounce",
    ]);
    expect(parseGeneric({ type: "complaint", email: "h@example.com" })[0]).toMatchObject({ type: "complaint", email: "h@example.com" });
    expect(parseGeneric({ type: "bounce", email: "not an email" })).toEqual([]);
  });
});

describe("suppression list", () => {
  let svc: typeof import("@/lib/retention/service");
  let S: typeof import("@/lib/suppressions");
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let T: typeof import("@/db/schema");
  beforeAll(async () => {
    svc = await import("@/lib/retention/service");
    S = await import("@/lib/suppressions");
    db = await (await import("@/db")).getDb();
    T = await import("@/db/schema");
    svc.setStripeForTests(() => null);
  }, 60_000);

  it("stores a report once, suppresses hard bounces and complaints, and counts them for the Emails page", async () => {
    const report = parseResend({ type: "email.bounced", data: { to: ["gone@example.com"], bounce: { type: "Permanent" } } }, "msg_once");
    expect(await S.recordMailEvents("resend", report)).toEqual({ stored: 1, suppressed: 1 });
    expect(await S.recordMailEvents("resend", report)).toEqual({ stored: 0, suppressed: 0 });
    await S.recordMailEvents("brevo", parseBrevo({ event: "soft_bounce", email: "later@example.com", "message-id": "m2" }));
    const map = await S.suppressedAmong(["GONE@example.com", "later@example.com", null]);
    expect([...map]).toEqual([["gone@example.com", "bounce"]]);
    const [ws] = await db.select().from(T.workspaces).limit(1);
    const d = await S.deliverability(ws!.id);
    expect(d).toMatchObject({ bounced: 1, softBounced: 1, suppressedTotal: 1, connected: true });
    expect(d.recentSuppressions[0]).toMatchObject({ email: "gone@example.com", reason: "bounce", provider: "resend" });
  });

  it("recovery and lifecycle emails skip a suppressed address, and it gets email again once removed", async () => {
    const [row] = await db
      .select({ email: T.customers.email, invoiceId: T.failedPayments.invoiceId })
      .from(T.failedPayments)
      .innerJoin(T.customers, eq(T.customers.id, T.failedPayments.customerId))
      .where(eq(T.failedPayments.status, "open"))
      .limit(1);
    await S.recordMailEvents("generic", parseGeneric({ type: "complaint", email: row!.email, id: "cmp_1" }));
    const sent: string[] = [];
    const mailer = { name: "resend" as const, send: async (m: { to: string }) => void sent.push(m.to) };
    const d = await svc.runDunning(new Date(Date.now() + 40 * 86_400_000), "https://retain.example", { mailer });
    expect(d.skipped.some((x) => x.startsWith(`${row!.invoiceId}: the customer marked an email as spam`))).toBe(true);
    expect(sent).not.toContain(row!.email);
    expect(await S.unsuppress(row!.email!)).toBe(1);
    expect((await S.suppressedAmong([row!.email])).size).toBe(0);
  });
});
