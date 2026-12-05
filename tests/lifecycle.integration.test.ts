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

  it("a saved win-back template without {unsubscribe} still gets the link", () => {
    expect(svc.withUnsubscribe("Hi {name}\n{link}").endsWith("Unsubscribe from these emails: {unsubscribe}")).toBe(true);
    expect(svc.withUnsubscribe("Bye {unsubscribe}")).toBe("Bye {unsubscribe}");
  });
});
