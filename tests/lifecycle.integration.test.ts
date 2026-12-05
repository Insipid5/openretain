import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { FakeStripe, sub } from "./fake-stripe";

/*
 * Card-expiry, pause-ending and win-back emails against a real (embedded) Postgres with the demo data.
 * DEMO=true swaps Stripe for DemoStripe; a fake mailer is injected, everything else is the cron job's code path.
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-lc-"));
process.env.APP_SECRET = "integration-test-secret-0123456789abcdef";

type Service = typeof import("@/lib/retention/service");
let svc: Service;
const DAY = 86_400_000;
const real = new Date();
// The 25th of this month: a card that expires this month is 6 or 7 days from expiring.
const now = new Date(Date.UTC(real.getUTCFullYear(), real.getUTCMonth(), 25, 9));
const PUBLIC = "https://retain.example.com";

interface Sent {
  to: string;
  subject: string;
  text: string;
  headers?: Record<string, string>;
}
function fakeMailer(fail = false) {
  const sent: Sent[] = [];
  return {
    sent,
    mine: () => sent.filter((m) => m.to.endsWith("@lifecycle.test")),
    mailer: {
      name: "brevo" as const,
      async send(m: Sent) {
        if (fail && m.to.endsWith("@lifecycle.test")) throw new Error("provider down");
        sent.push(m);
      },
    },
  };
}

let ids: Record<string, number> = {};

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  const { getDb } = await import("@/db");
  const { customers } = await import("@/db/schema");
  const db = await getDb();
  const base = { workspaceId: 1, currency: "USD", mrrCents: 9900, plan: "Team", priceId: "price_team_m", interval: "month", customerSince: new Date(now.getTime() - 400 * DAY), cardExpMonth: 5, cardExpYear: now.getUTCFullYear() + 3 };
  const rows = [
    { stripeId: "cus_lc_card", name: "Card Due", email: "card@lifecycle.test", status: "active", cardExpMonth: now.getUTCMonth() + 1, cardExpYear: now.getUTCFullYear() },
    { stripeId: "cus_lc_cardlater", name: "Card Later", email: "cardlater@lifecycle.test", status: "active" },
    { stripeId: "cus_lc_pause", name: "Pause Due", email: "pause@lifecycle.test", status: "active", pauseResumesAt: new Date(now.getTime() + 2 * DAY) },
    { stripeId: "cus_lc_pauselater", name: "Pause Later", email: "pauselater@lifecycle.test", status: "active", pauseResumesAt: new Date(now.getTime() + 10 * DAY) },
    { stripeId: "cus_lc_back", name: "Back Due", email: "back@lifecycle.test", status: "canceled", canceledAt: new Date(now.getTime() - 31 * DAY) },
    { stripeId: "cus_lc_backsoon", name: "Back Soon", email: "backsoon@lifecycle.test", status: "canceled", canceledAt: new Date(now.getTime() - 5 * DAY) },
    { stripeId: "cus_lc_backold", name: "Back Old", email: "backold@lifecycle.test", status: "canceled", canceledAt: new Date(now.getTime() - 300 * DAY) },
    // Canceled here, but Stripe says otherwise (a second subscription), or Stripe cannot be asked.
    { stripeId: "cus_lc_backlive", name: "Back Live", email: "backlive@lifecycle.test", status: "canceled", canceledAt: new Date(now.getTime() - 31 * DAY) },
    { stripeId: "cus_lc_backdown", name: "Back Down", email: "backdown@lifecycle.test", status: "canceled", canceledAt: new Date(now.getTime() - 31 * DAY) },
  ];
  const inserted = await db
    .insert(customers)
    .values(rows.map((r) => ({ ...base, ...r })))
    .returning({ id: customers.id, stripeId: customers.stripeId });
  ids = Object.fromEntries(inserted.map((r) => [r.stripeId, r.id]));
  fake.live.set("cus_lc_backlive", [sub("sub_backlive")]);
  fake.failing.add("cus_lc_backdown");
  svc.setStripeForTests(() => fake);
}, 60_000);

const fake = new FakeStripe();

describe("lifecycle emails", () => {
  it("never sends in the demo without an injected mailer", async () => {
    const r = await svc.runLifecycle(now);
    expect(r.skipped).toEqual(["demo mode"]);
    expect(r.sent).toEqual({ cardExpiry: 0, pauseEnding: 0, winback: 0 });
  });

  it("undoes the claim when the send fails, so the next run tries again", async () => {
    const f = fakeMailer(true);
    const r = await svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC });
    expect(r.skipped.filter((s) => s.includes("provider down")).length).toBe(3);
    expect(f.mine()).toEqual([]);
  });

  it("sends each email once, only when due, even when two runs overlap", async () => {
    const f = fakeMailer();
    await Promise.all([svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC }), svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC })]);
    const to = f.mine().map((m) => m.to).sort();
    expect(to).toEqual(["back@lifecycle.test", "card@lifecycle.test", "pause@lifecycle.test"]);
    // A later run sends nothing new to these customers.
    await svc.runLifecycle(new Date(now.getTime() + 3600_000), { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.mine()).toHaveLength(3);

    const card = f.mine().find((m) => m.to === "card@lifecycle.test")!;
    expect(card.subject).toBe("Your card for Acme Analytics expires soon");
    expect(card.text).toMatch(/Hi Card Due,/);
    expect(card.text).toContain(`${PUBLIC}/u/`);
    const pause = f.mine().find((m) => m.to === "pause@lifecycle.test")!;
    expect(pause.subject).toMatch(/^Your Acme Analytics pause ends on \w+ \d+, \d{4}$/);
    const back = f.mine().find((m) => m.to === "back@lifecycle.test")!;
    expect(back.text).toContain(`${PUBLIC}/u/back/`);
    // Marketing: a one-click unsubscribe link in the body and the headers (v2 review P1 6); service emails have none.
    expect(back.text).toMatch(/\/u\/unsubscribe\/\d+\.[A-Za-z0-9_-]{32}/);
    expect(back.headers?.["List-Unsubscribe"]).toBe(`<${/(https:\S+\/u\/unsubscribe\/\S+)/.exec(back.text)![1]}>`);
    expect(back.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(card.headers).toBeUndefined();
  });

  it("asks Stripe before a win-back: a live subscription or no answer means no email (v2 review P1 5)", async () => {
    const f = fakeMailer();
    const r = await svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.mine().map((m) => m.to)).not.toContain("backlive@lifecycle.test");
    expect(f.mine().map((m) => m.to)).not.toContain("backdown@lifecycle.test");
    // Asked in the first run already, and set back to active then: a later run does not even consider it for a win-back.
    expect(fake.asked).toContain("cus_lc_backlive");
    expect(r.skipped.some((x) => x.startsWith("cus_lc_backdown: Stripe did not answer"))).toBe(true);
    expect(fake.asked).toContain("cus_lc_back");
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [live] = await (await getDb()).select().from(customers).where(eq(customers.id, ids.cus_lc_backlive!));
    expect(live!.status).toBe("active");
  });

  it("sends the rest when their day comes", async () => {
    const f = fakeMailer();
    await svc.runLifecycle(new Date(now.getTime() + 8 * DAY), { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.mine().map((m) => m.to)).toEqual(["pauselater@lifecycle.test"]);
    await svc.runLifecycle(new Date(now.getTime() + 26 * DAY), { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.mine().map((m) => m.to).sort()).toEqual(["backsoon@lifecycle.test", "pauselater@lifecycle.test"]);
  });

  it("logs every email on the customer timeline", async () => {
    const { getDb } = await import("@/db");
    const { events } = await import("@/db/schema");
    const { inArray } = await import("drizzle-orm");
    const db = await getDb();
    const rows = await db.select().from(events).where(inArray(events.customerId, Object.values(ids)));
    const types = rows.map((e) => `${e.customerId}:${e.type}`).sort();
    expect(types).toEqual(
      [`${ids.cus_lc_card}:card_expiry_email`, `${ids.cus_lc_pause}:pause_reminder_email`, `${ids.cus_lc_pauselater}:pause_reminder_email`, `${ids.cus_lc_back}:winback_email`, `${ids.cus_lc_backsoon}:winback_email`].sort(),
    );
  });

  it("the links in the emails open Stripe: update-card for the card email, a comeback Checkout for the win-back", async () => {
    const f = fakeMailer();
    // Each email goes out once, so start a new pause and a new cancellation (dated from today, as the links check their age).
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const resumes = new Date(Date.now() + 2 * DAY);
    await db.update(customers).set({ pauseResumesAt: resumes }).where(eq(customers.id, ids.cus_lc_pause!));
    await db.update(customers).set({ canceledAt: new Date(Date.now() - 31 * DAY), winbackSentAt: null }).where(eq(customers.id, ids.cus_lc_back!));
    await svc.runLifecycle(new Date(), { mailer: f.mailer, publicUrl: PUBLIC });
    const pause = f.mine().find((m) => m.to === "pause@lifecycle.test")!;
    const back = f.mine().find((m) => m.to === "back@lifecycle.test")!;
    const cardToken = /\/u\/([A-Za-z0-9_-]{32})/.exec(pause.text)![1]!;
    const backToken = /\/u\/back\/([A-Za-z0-9_-]{32})/.exec(back.text)![1]!;
    expect(await svc.updateCardUrl(cardToken, `${PUBLIC}/u/done`)).toMatch(new RegExp(`^${PUBLIC}/u/done\\?w=ws_[\\w]+$`));
    expect(await svc.comebackUrl(backToken, `${PUBLIC}/u/done?state=back`)).toMatch(new RegExp(`^${PUBLIC}/u/done\\?state=back&w=ws_[\\w]+$`));
    await expect(svc.comebackUrl("x".repeat(32), PUBLIC)).rejects.toThrow(/not valid/);
    // A customer who already came back (the webhook was missed, the local row still says canceled) gets no second
    // subscription from an old email: Stripe is asked first (v2 review round 2, P2 10).
    fake.live.set("cus_lc_back", [sub("sub_again")]);
    await expect(svc.comebackUrl(backToken, `${PUBLIC}/u/done?state=back`)).rejects.toThrow(/already back/);
    expect((await db.select().from(customers).where(eq(customers.id, ids.cus_lc_back!)))[0]!.status).toBe("active");
    fake.live.delete("cus_lc_back");
    await db.update(customers).set({ status: "canceled", email: "back@lifecycle.test", name: "Back Due" }).where(eq(customers.id, ids.cus_lc_back!));
  });

  it("an unsubscribe link stops every later win-back email for that customer (v2 review P1 6)", async () => {
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { NextRequest } = await import("next/server");
    const route = await import("@/app/u/unsubscribe/[token]/route");
    const db = await getDb();
    const token = svc.unsubscribeToken(ids.cus_lc_back!);
    const params = (t: string) => ({ params: Promise.resolve({ token: t }) });
    // Opening the link only asks; a mail scanner's GET unsubscribes nobody.
    const get = await route.GET(new NextRequest(`${PUBLIC}/u/unsubscribe/${token}`), params(token));
    expect(get.status).toBe(303);
    expect(get.headers.get("location")).toContain("state=unsubscribe");
    expect((await db.select().from(customers).where(eq(customers.id, ids.cus_lc_back!)))[0]!.marketingOptOutAt).toBeNull();
    // A forged token for another customer is refused.
    const forged = `${ids.cus_lc_backsoon}.${token.split(".")[1]}`;
    expect((await route.POST(new NextRequest(`${PUBLIC}/u/unsubscribe/${forged}`, { method: "POST", body: "List-Unsubscribe=One-Click" }), params(forged))).status).toBe(404);
    // The mail app's one-click POST.
    const post = await route.POST(new NextRequest(`${PUBLIC}/u/unsubscribe/${token}`, { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } }), params(token));
    expect(post.status).toBe(200);
    expect((await db.select().from(customers).where(eq(customers.id, ids.cus_lc_back!)))[0]!.marketingOptOutAt).toBeInstanceOf(Date);
    // A new cancellation later: still no win-back.
    await db.update(customers).set({ canceledAt: new Date(now.getTime() - 31 * DAY), winbackSentAt: null }).where(eq(customers.id, ids.cus_lc_back!));
    const f = fakeMailer();
    const r = await svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.mine().map((m) => m.to)).not.toContain("back@lifecycle.test");
    expect(r.skipped).toContain("cus_lc_back: unsubscribed from marketing emails");
  });

  it("the opt-out covers the address, not only the Stripe customer that used the link (v2 review round 2, P2 7)", async () => {
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const db = await getDb();
    // The same person as a second Stripe customer, address in another letter case.
    const [twin] = await db
      .insert(customers)
      .values({ workspaceId: 1, stripeId: "cus_lc_backtwin", name: "Back Twin", email: "Back@Lifecycle.test", status: "canceled", canceledAt: new Date(now.getTime() - 31 * DAY), priceId: "price_team_m" })
      .returning({ id: customers.id });
    const f = fakeMailer();
    const r = await svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.sent.map((m) => m.to.toLowerCase())).not.toContain("back@lifecycle.test");
    expect(r.skipped).toContain("cus_lc_backtwin: unsubscribed from marketing emails");
    // The unsubscribe also marked every row with that address at once.
    const { eq } = await import("drizzle-orm");
    await svc.unsubscribe(svc.unsubscribeToken(ids.cus_lc_back!));
    expect((await db.select().from(customers).where(eq(customers.id, twin!.id)))[0]!.marketingOptOutAt).toBeInstanceOf(Date);
  });

  it("the win-back email needs the sender's postal address, and carries it", async () => {
    const { getDb } = await import("@/db");
    const { customers, retentionSettings } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const [settings] = await db.select().from(retentionSettings).where(eq(retentionSettings.workspaceId, 1));
    const saved = settings!.lifecycle;
    await db.insert(customers).values({ workspaceId: 1, stripeId: "cus_lc_addr", name: "Addr", email: "addr@lifecycle.test", status: "canceled", canceledAt: new Date(now.getTime() - 31 * DAY), priceId: "price_team_m" });
    try {
      await db.update(retentionSettings).set({ lifecycle: { ...saved, winback: { ...saved.winback!, address: undefined } } }).where(eq(retentionSettings.workspaceId, 1));
      const f = fakeMailer();
      const r = await svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC });
      expect(f.mine().map((m) => m.to)).not.toContain("addr@lifecycle.test");
      expect(r.skipped.some((x) => x.startsWith("cus_lc_addr: add your postal address"))).toBe(true);
    } finally {
      await db.update(retentionSettings).set({ lifecycle: saved }).where(eq(retentionSettings.workspaceId, 1));
    }
    const f = fakeMailer();
    await svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC });
    const mail = f.mine().find((m) => m.to === "addr@lifecycle.test")!;
    expect(mail.text).toContain(saved.winback!.address!);
  });

  it("a workspace that never turned the emails on sends none, and the Emails page counts what each would send (v2 review round 2, P1 3)", async () => {
    const { getDb } = await import("@/db");
    const { customers, workspaces } = await import("@/db/schema");
    const db = await getDb();
    const [ws] = await db.insert(workspaces).values({ name: "Fresh Co" }).returning({ id: workspaces.id });
    await svc.getSettings(ws!.id);
    await db.insert(customers).values([
      { workspaceId: ws!.id, stripeId: "cus_fresh_card", email: "card@fresh.test", status: "active", cardExpMonth: now.getUTCMonth() + 1, cardExpYear: now.getUTCFullYear() },
      { workspaceId: ws!.id, stripeId: "cus_fresh_pause", email: "pause@fresh.test", status: "active", pauseResumesAt: new Date(now.getTime() + 2 * DAY) },
      { workspaceId: ws!.id, stripeId: "cus_fresh_back", email: "back@fresh.test", status: "canceled", canceledAt: new Date(now.getTime() - 31 * DAY) },
    ]);
    const f = fakeMailer();
    await svc.runLifecycle(now, { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.sent.filter((m) => m.to.endsWith("@fresh.test"))).toEqual([]);
    expect(await svc.lifecycleDueCounts(ws!.id, now)).toEqual({ cardExpiry: 1, pauseEnding: 1, winback: 1 });
  });

  it("junk unsubscribe requests cannot block a real one (v2 review round 2, P2 4)", async () => {
    const { NextRequest } = await import("next/server");
    const route = await import("@/app/u/unsubscribe/[token]/route");
    const params = (t: string) => ({ params: Promise.resolve({ token: t }) });
    // Without TRUST_PROXY every client is the same "unknown" address.
    const post = (t: string) => route.POST(new NextRequest(`${PUBLIC}/u/unsubscribe/${t}`, { method: "POST", body: "List-Unsubscribe=One-Click" }), params(t));
    const junk: number[] = [];
    for (let i = 0; i < 25; i++) junk.push((await post(`${i + 1}.${"x".repeat(32)}`)).status);
    expect(junk.slice(0, 15).every((x) => x === 404)).toBe(true);
    expect(junk.at(-1)).toBe(429);
    const valid = svc.unsubscribeToken(ids.cus_lc_backsoon!);
    expect((await post(valid)).status).toBe(200);
  });

  it("an abandoned checkout is never a customer, a cancellation, an alert or a win-back (v2 review round 3, P1 1)", async () => {
    const { getDb } = await import("@/db");
    const { customers } = await import("@/db/schema");
    const { alertFacts } = await import("@/lib/notify/send");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const row = async (id: string) => (await db.select().from(customers).where(eq(customers.stripeId, id)))[0];
    const t = Math.floor(now.getTime() / 1000) - 33 * 86_400;
    const ev = (type: string, status: string, customer: string, created: number) => ({
      id: `evt_${type}_${status}_${customer}`,
      type,
      created,
      data: { object: { id: `sub_${customer}`, customer, status, items: { data: [{ price: { id: "price_team_m", unit_amount: 49_900, recurring: { interval: "month" } }, quantity: 1 }] } } },
    });
    // The reviewer's scenario A, with a Stripe key: Stripe holds the payment form's subscription as incomplete...
    fake.live.set("cus_lc_abandon", [sub("sub_cus_lc_abandon", { status: "incomplete", mrrCents: 49_900 })]);
    expect(await svc.handleStripeEvent(1, ev("customer.subscription.created", "incomplete", "cus_lc_abandon", t))).toBe("ignored: no live subscription");
    expect(await row("cus_lc_abandon")).toBeUndefined();
    // ...and expires it 23 hours later.
    fake.live.set("cus_lc_abandon", [sub("sub_cus_lc_abandon", { status: "incomplete_expired", mrrCents: 49_900 })]);
    expect(await svc.handleStripeEvent(1, ev("customer.subscription.updated", "incomplete_expired", "cus_lc_abandon", t + 23 * 3600))).toBe("ignored: no live subscription");
    expect(await row("cus_lc_abandon")).toBeUndefined();
    // The same without a Stripe key: the payload of a subscription that never started changes nothing.
    svc.setStripeForTests(() => null);
    try {
      await db.insert(customers).values({ workspaceId: 1, stripeId: "cus_lc_abandon2", name: "Abandon Two", email: "abandon2@lifecycle.test", status: "active", mrrCents: 9900, priceId: "price_team_m" });
      for (const [type, status, at] of [["customer.subscription.created", "incomplete", t], ["customer.subscription.updated", "incomplete_expired", t + 23 * 3600], ["customer.subscription.deleted", "incomplete_expired", t + 23 * 3600]] as const) {
        expect(await svc.handleStripeEvent(1, ev(type, status, "cus_lc_abandon2", at))).toMatch(/^ignored: subscription never started/);
      }
      expect(await row("cus_lc_abandon2")).toMatchObject({ status: "active", canceledAt: null });
    } finally {
      svc.setStripeForTests(() => fake);
    }
    // A row an older version wrote for an incomplete subscription: its expiry is no cancellation either.
    await db.insert(customers).values({ workspaceId: 1, stripeId: "cus_lc_abandon3", name: "Abandon Three", email: "abandon3@lifecycle.test", status: "incomplete", mrrCents: 99_900, priceId: "price_team_m" });
    fake.live.set("cus_lc_abandon3", [sub("sub_cus_lc_abandon3", { status: "incomplete_expired", mrrCents: 99_900 })]);
    expect(await svc.handleStripeEvent(1, ev("customer.subscription.updated", "incomplete_expired", "cus_lc_abandon3", t + 23 * 3600))).toMatch(/^ignored: subscription never started/);
    expect((await row("cus_lc_abandon3"))!.canceledAt).toBeNull();
    // A canceled customer whose comeback payment is still incomplete is not "already back", and its expiry does not
    // move the old cancellation date.
    const before = (await row("cus_lc_backsoon"))!;
    fake.live.set("cus_lc_backsoon", [sub("sub_cus_lc_backsoon", { status: "incomplete" })]);
    expect(svc.mainSubscription(fake.live.get("cus_lc_backsoon")!)).toBeNull();
    fake.live.set("cus_lc_backsoon", [sub("sub_cus_lc_backsoon", { status: "incomplete_expired" })]);
    expect(await svc.handleStripeEvent(1, ev("customer.subscription.updated", "incomplete_expired", "cus_lc_backsoon", t + 30 * 86_400))).toBe("already ended");
    expect((await row("cus_lc_backsoon"))!.canceledAt?.getTime()).toBe(before.canceledAt!.getTime());
    fake.live.delete("cus_lc_backsoon");
    // 32 days later: no win-back for any of them, and no "cancelled in Stripe" alert.
    const later = new Date(now.getTime() + 32 * DAY);
    const f = fakeMailer();
    await svc.runLifecycle(later, { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.mine().map((m) => m.to).filter((x) => x.startsWith("abandon"))).toEqual([]);
    const facts = await alertFacts(1, new Date((t + 24 * 3600) * 1000));
    expect(facts.cancels.map((c) => c.name)).not.toEqual(expect.arrayContaining(["Abandon Three"]));
    expect(facts.cancels.some((c) => c.name === null || /abandon/i.test(c.name ?? ""))).toBe(false);
  });

  it("a declined first payment is never a failed payment, a recovery email, a cancellation or a win-back (v2 review round 4, P1 1)", async () => {
    const { getDb } = await import("@/db");
    const { customers, failedPayments, events } = await import("@/db/schema");
    const { eq, inArray } = await import("drizzle-orm");
    const db = await getDb();
    const row = async (id: string) => (await db.select().from(customers).where(eq(customers.stripeId, id)))[0];
    const failedFor = async (...invoices: string[]) => db.select().from(failedPayments).where(inArray(failedPayments.invoiceId, invoices));
    const t = Math.floor(now.getTime() / 1000) - 33 * 86_400;
    const subEv = (type: string, status: string, customer: string, created: number) => ({
      id: `evt_d_${type}_${status}_${customer}`,
      type,
      created,
      data: { object: { id: `sub_${customer}`, customer, status, items: { data: [{ price: { id: "price_team_m", unit_amount: 49_900, recurring: { interval: "month" } }, quantity: 1 }] } } },
    });
    const invEv = (type: string, invoice: string, customer: string, created: number, over: Record<string, unknown> = {}) => ({
      id: `evt_d_${type}_${invoice}`,
      type,
      created,
      data: { object: { id: invoice, customer, customer_email: `${customer}@lifecycle.test`, amount_due: 49_900, currency: "usd", billing_reason: "subscription_create", parent: { subscription_details: { subscription: `sub_${customer}` } }, ...over } },
    });
    const dunningTo = async (at: Date) => {
      const f = fakeMailer();
      await svc.runDunning(at, PUBLIC, { mailer: f.mailer });
      return f.sent.map((m) => m.to);
    };

    // The reviewer's test D, with a Stripe key: a payment form creates the subscription incomplete, the card is declined.
    fake.live.set("cus_lc_declined", [sub("sub_cus_lc_declined", { status: "incomplete", mrrCents: 49_900 })]);
    expect(await svc.handleStripeEvent(1, subEv("customer.subscription.created", "incomplete", "cus_lc_declined", t))).toBe("ignored: no live subscription");
    expect(await svc.handleStripeEvent(1, invEv("invoice.payment_failed", "in_d_1", "cus_lc_declined", t + 5))).toBe("ignored: first payment of a new subscription");
    // Without billing_reason (an older API version's payload), Stripe is asked: the subscription is not live.
    expect(await svc.handleStripeEvent(1, invEv("invoice.payment_failed", "in_d_1b", "cus_lc_declined", t + 5, { billing_reason: undefined }))).toMatch(/^ignored: the subscription is not live/);
    expect(await row("cus_lc_declined")).toBeUndefined();
    expect(await failedFor("in_d_1", "in_d_1b")).toEqual([]);
    expect(await dunningTo(new Date((t + 65) * 1000))).not.toContain("cus_lc_declined@lifecycle.test");
    // Ending (a): the invoice is voided and Stripe expires the subscription 23 hours later.
    expect(await svc.handleStripeEvent(1, invEv("invoice.voided", "in_d_1", "cus_lc_declined", t + 23 * 3600))).toBe("not a tracked failure");
    fake.live.set("cus_lc_declined", [sub("sub_cus_lc_declined", { status: "incomplete_expired", mrrCents: 49_900 })]);
    expect(await svc.handleStripeEvent(1, subEv("customer.subscription.updated", "incomplete_expired", "cus_lc_declined", t + 23 * 3600))).toBe("ignored: no live subscription");
    expect(await row("cus_lc_declined")).toBeUndefined();

    // Ending (b): a second card works a minute later. Nothing was recovered; the subscription starts a customer.
    fake.live.set("cus_lc_retry", [sub("sub_cus_lc_retry", { status: "incomplete", mrrCents: 49_900 })]);
    expect(await svc.handleStripeEvent(1, invEv("invoice.payment_failed", "in_d_2", "cus_lc_retry", t))).toBe("ignored: first payment of a new subscription");
    expect(await svc.handleStripeEvent(1, invEv("invoice.paid", "in_d_2", "cus_lc_retry", t + 60))).toBe("paid invoice (not a tracked failure)");
    fake.live.set("cus_lc_retry", [sub("sub_cus_lc_retry", { status: "active", mrrCents: 49_900 })]);
    expect(await svc.handleStripeEvent(1, subEv("customer.subscription.updated", "active", "cus_lc_retry", t + 61))).toBe("customer added");
    expect(await failedFor("in_d_2")).toEqual([]);
    const retry = (await row("cus_lc_retry"))!;
    expect(retry.status).toBe("active");
    expect((await db.select().from(events).where(eq(events.customerId, retry.id))).map((e) => e.type)).toEqual(["subscription_started"]);

    // A renewal that fails for a customer not imported yet: Stripe says the subscription is live, so it counts.
    fake.live.set("cus_lc_renewal", [sub("sub_cus_lc_renewal", { status: "past_due", mrrCents: 9900 })]);
    expect(await svc.handleStripeEvent(1, invEv("invoice.payment_failed", "in_d_3", "cus_lc_renewal", t, { billing_reason: "subscription_cycle" }))).toBe("failed payment recorded");
    expect(await row("cus_lc_renewal")).toMatchObject({ status: "past_due", priceId: "price_team_monthly" });
    fake.live.delete("cus_lc_renewal");

    // Without a Stripe key: neither a declined sign-up nor an unknown customer makes a row or a failed payment.
    svc.setStripeForTests(() => null);
    try {
      expect(await svc.handleStripeEvent(1, invEv("invoice.payment_failed", "in_d_4", "cus_lc_nokey", t))).toBe("ignored: first payment of a new subscription");
      expect(await svc.handleStripeEvent(1, invEv("invoice.payment_failed", "in_d_5", "cus_lc_nokey", t, { billing_reason: "subscription_cycle" }))).toBe("ignored: unknown customer");
      for (const [type, status] of [["customer.subscription.created", "incomplete"], ["customer.subscription.updated", "incomplete_expired"]] as const) {
        expect(await svc.handleStripeEvent(1, subEv(type, status, "cus_lc_nokey", t + 23 * 3600))).toBe("unknown customer");
      }
      expect(await row("cus_lc_nokey")).toBeUndefined();
      expect(await failedFor("in_d_4", "in_d_5")).toEqual([]);
    } finally {
      svc.setStripeForTests(() => fake);
    }

    // A row 0.2.0 wrote from such an invoice (past_due, no price): its expiry is no cancellation.
    await db.insert(customers).values({ workspaceId: 1, stripeId: "cus_lc_legacy", name: "Legacy Declined", email: "legacy@lifecycle.test", status: "past_due", mrrCents: 0 });
    fake.live.set("cus_lc_legacy", [sub("sub_cus_lc_legacy", { status: "incomplete_expired" })]);
    expect(await svc.handleStripeEvent(1, subEv("customer.subscription.updated", "incomplete_expired", "cus_lc_legacy", t + 23 * 3600))).toMatch(/^ignored: subscription never started/);
    expect((await row("cus_lc_legacy"))!.canceledAt).toBeNull();
    fake.live.delete("cus_lc_legacy");

    // 31 days later: no win-back for any of them.
    const f = fakeMailer();
    await svc.runLifecycle(new Date((t + 32 * 86_400) * 1000), { mailer: f.mailer, publicUrl: PUBLIC });
    expect(f.sent.map((m) => m.to).filter((x) => /declined|retry|nokey|legacy/.test(x))).toEqual([]);
  });

  it("a failed first invoice counts when Stripe already holds that subscription as live, and only then (v2 review round 5, P2 3)", async () => {
    const { getDb } = await import("@/db");
    const { customers, failedPayments } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const t = Math.floor(now.getTime() / 1000) - 2 * 86_400;
    const firstFailed = (invoice: string, customer: string, subscription: string) => ({
      id: `evt_first_${invoice}`,
      type: "invoice.payment_failed",
      created: t,
      data: { object: { id: invoice, customer, amount_due: 9900, currency: "usd", billing_reason: "subscription_create", parent: { subscription_details: { subscription } } } },
    });
    const failed = async (invoice: string) => db.select().from(failedPayments).where(eq(failedPayments.invoiceId, invoice));
    // send_invoice or a schedule: the subscription is active before its first invoice is paid, and that invoice fails.
    fake.live.set("cus_lc_sendinv", [sub("sub_sendinv", { status: "active" })]);
    expect(await svc.handleStripeEvent(1, firstFailed("in_first_1", "cus_lc_sendinv", "sub_sendinv"))).toBe("failed payment recorded");
    expect(await failed("in_first_1")).toHaveLength(1);
    expect((await db.select().from(customers).where(eq(customers.stripeId, "cus_lc_sendinv")))[0]).toMatchObject({ status: "active" });
    // A customer live on one subscription signs up for a second one whose payment form is declined: still ignored.
    fake.live.set("cus_lc_second", [sub("sub_second_paid"), sub("sub_second_new", { status: "incomplete" })]);
    await db.insert(customers).values({ workspaceId: 1, stripeId: "cus_lc_second", name: "Second Sub", email: "second@lifecycle.test", status: "active", mrrCents: 9900, priceId: "price_team_m" });
    expect(await svc.handleStripeEvent(1, firstFailed("in_first_2", "cus_lc_second", "sub_second_new"))).toBe("ignored: first payment of a new subscription");
    expect(await failed("in_first_2")).toEqual([]);
    // Without a key nothing can be asked: a first invoice stays ignored.
    svc.setStripeForTests(() => null);
    try {
      expect(await svc.handleStripeEvent(1, firstFailed("in_first_3", "cus_lc_sendinv", "sub_sendinv"))).toBe("ignored: first payment of a new subscription");
    } finally {
      svc.setStripeForTests(() => fake);
    }
    expect(await failed("in_first_3")).toEqual([]);
    fake.live.delete("cus_lc_sendinv");
    fake.live.delete("cus_lc_second");
  });

  it("a late real cancellation is dated by its own event, not by an earlier expiry of an abandoned checkout (v2 review round 4, P2 6)", async () => {
    const { getDb } = await import("@/db");
    const { customers, events } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    const row = async () => (await db.select().from(customers).where(eq(customers.stripeId, "cus_lc_late")))[0]!;
    await db.insert(customers).values({ workspaceId: 1, stripeId: "cus_lc_late", name: "Late Delete", email: "late@lifecycle.test", status: "active", mrrCents: 9900, priceId: "price_team_m", plan: "Team" });
    const t1 = Math.floor(now.getTime() / 1000) - 3 * 86_400;
    const t2 = t1 + 20 * 3600;
    // The paid subscription ended at t1 (its deleted event is late); an abandoned second checkout expires at t2.
    fake.live.set("cus_lc_late", [sub("sub_late_abandoned", { status: "incomplete_expired" })]);
    const expired = { id: "evt_late_exp", type: "customer.subscription.updated", created: t2, data: { object: { id: "sub_late_abandoned", customer: "cus_lc_late", status: "incomplete_expired" } } };
    expect(await svc.handleStripeEvent(1, expired)).toBe("subscription ended");
    expect(await row()).toMatchObject({ status: "canceled", canceledAt: null });
    const deleted = { id: "evt_late_del", type: "customer.subscription.deleted", created: t1, data: { object: { id: "sub_late_paid", customer: "cus_lc_late", status: "canceled", ended_at: t1 } } };
    expect(await svc.handleStripeEvent(1, deleted)).toBe("cancellation date recorded");
    const r = await row();
    expect(r.canceledAt?.getTime()).toBe(t1 * 1000);
    expect(r.endedSubscriptionId).toBe("sub_late_paid");
    expect((await db.select().from(events).where(eq(events.customerId, r.id))).filter((e) => e.type === "subscription_ended")).toHaveLength(1);
    fake.live.delete("cus_lc_late");
  });

  it("a saved win-back template without {unsubscribe} still gets the link", () => {
    expect(svc.withUnsubscribe("Hi {name}\n{link}").endsWith("Unsubscribe from these emails: {unsubscribe}")).toBe(true);
    expect(svc.withUnsubscribe("Bye {unsubscribe}")).toBe("Bye {unsubscribe}");
  });
});
