import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

/*
 * Property test of the Stripe webhook handling (seeded, so a failure replays exactly): a random but possible Stripe
 * history per customer (subscriptions created, renewals failing and paid or voided, downgrades, card updates,
 * cancellations, declined sign-ups that expire, customers deleted) becomes the events Stripe would send. They arrive
 * shuffled, some twice (Stripe's retries and dashboard resends keep the event id), mixed with malformed events, and
 * every failed one is replayed from Data health. With and without a Stripe key. Then the scheduled jobs run, some twice
 * at the same moment, over 60 days. Invariants:
 * - a customer is never both live and cancelled; a cancellation date is the end of a subscription that really ran;
 * - with a key, the customer ends in Stripe's state (live exactly when Stripe holds a live subscription);
 * - no email or alert twice: a second run at the same moment sends nothing, a recovery email goes once per invoice and
 *   step, and there is at most one win-back per cancellation;
 * - kept MRR, MRR and failed-payment amounts are never negative, and card expiry months stay 1-12.
 */
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-prop-"));
process.env.APP_SECRET = "integration-test-secret-0123456789abcdef";
delete process.env.DEMO;
delete process.env.SEED_DEMO;

const SEED = Number(process.env.PROP_SEED ?? 20261205);
// npm test runs 25 histories (about half a minute); PROP_RUNS=500 PROP_SEED=<n> digs deeper.
const RUNS = Number(process.env.PROP_RUNS ?? 25);
const DAY = 86_400;
const PUBLIC = "https://retain.example.com";

type Svc = typeof import("@/lib/retention/service");
type Stripe = typeof import("@/lib/stripe");
let svc: Svc;
let S: Stripe;
let log: typeof import("@/lib/retention/webhook-log");
let notify: typeof import("@/lib/notify/send");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let T: typeof import("@/db/schema");
let D: typeof import("drizzle-orm");

/* ------------------------------------------------------------------------------- the model of Stripe */

type Act = "subscribe" | "fail" | "pay" | "void" | "card" | "downgrade" | "cancel" | "declined_signup" | "delete_customer";
interface Sub {
  id: string;
  status: string;
  price: string;
  amount: number;
  endedAt?: number;
  everLive: boolean;
}
interface Inv {
  id: string;
  sub: string;
  status: "open" | "paid" | "void";
}
interface Truth {
  id: string;
  subs: Sub[];
  invoices: Inv[];
  deleted: boolean;
}
type Ev = { id: string; type: string; created: number; data: { object: Record<string, unknown> } };

const LIVE = ["active", "trialing", "past_due", "unpaid", "paused"];
const items = (price: string, amount: number) => ({ object: "list", data: [{ id: `si_${price}`, quantity: 1, price: { id: price, unit_amount: amount, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] });

/** Plays the acts as Stripe would, returning the events in the order Stripe made them. */
function play(c: Truth, acts: Act[], t0: number, n: { i: number }): Ev[] {
  const out: Ev[] = [];
  let t = t0;
  const ev = (type: string, object: Record<string, unknown>) => out.push({ id: `evt_${c.id}_${++n.i}`, type, created: t, data: { object: { customer: c.id, ...object } } });
  const subObj = (s: Sub) => ({ id: s.id, object: "subscription", status: s.status, items: items(s.price, s.amount), ...(s.endedAt ? { ended_at: s.endedAt } : {}) });
  const live = () => c.subs.find((s) => LIVE.includes(s.status));
  for (const act of acts) {
    t += 3600 + (n.i % 7) * 60;
    if (c.deleted) break;
    const l = live();
    switch (act) {
      case "subscribe": {
        if (l) break;
        const s: Sub = { id: `sub_${c.id}_${++n.i}`, status: "active", price: "price_team", amount: 4900, everLive: true };
        c.subs.push(s);
        ev("customer.subscription.created", subObj(s));
        ev("invoice.paid", { id: `in_${s.id}_first`, object: "invoice", status: "paid", billing_reason: "subscription_create", amount_due: s.amount, currency: "usd", parent: { subscription_details: { subscription: s.id } } });
        break;
      }
      case "fail": {
        if (!l) break;
        const inv: Inv = { id: `in_${c.id}_${++n.i}`, sub: l.id, status: "open" };
        c.invoices.push(inv);
        l.status = "past_due";
        ev("invoice.payment_failed", { id: inv.id, object: "invoice", status: "open", billing_reason: "subscription_cycle", amount_due: l.amount, currency: "usd", parent: { subscription_details: { subscription: l.id } } });
        ev("customer.subscription.updated", subObj(l));
        break;
      }
      case "pay":
      case "void": {
        const inv = c.invoices.find((i) => i.status === "open");
        if (!inv) break;
        inv.status = act === "pay" ? "paid" : "void";
        ev(act === "pay" ? "invoice.paid" : "invoice.voided", { id: inv.id, object: "invoice", status: inv.status, billing_reason: "subscription_cycle", amount_due: 4900, currency: "usd", parent: { subscription_details: { subscription: inv.sub } } });
        const s = c.subs.find((x) => x.id === inv.sub);
        if (act === "pay" && s && s.status === "past_due" && !c.invoices.some((i) => i.sub === s.id && i.status === "open")) {
          s.status = "active";
          ev("customer.subscription.updated", subObj(s));
        }
        break;
      }
      case "card":
        ev("payment_method.updated", { id: `pm_${c.id}`, object: "payment_method", type: "card", card: { exp_month: 1 + (n.i % 12), exp_year: 2028 + (n.i % 4) } });
        break;
      case "downgrade":
        if (!l || l.amount <= 1900) break;
        l.price = "price_starter";
        l.amount = 1900;
        ev("customer.subscription.updated", subObj(l));
        break;
      case "cancel":
        if (!l) break;
        l.status = "canceled";
        l.endedAt = t;
        ev("customer.subscription.deleted", subObj(l));
        break;
      case "declined_signup": {
        if (l) break;
        const s: Sub = { id: `sub_${c.id}_${++n.i}`, status: "incomplete", price: "price_team", amount: 4900, everLive: false };
        c.subs.push(s);
        ev("customer.subscription.created", subObj(s));
        ev("invoice.payment_failed", { id: `in_${s.id}_first`, object: "invoice", status: "open", billing_reason: "subscription_create", amount_due: s.amount, currency: "usd", parent: { subscription_details: { subscription: s.id } } });
        t += 23 * 3600;
        s.status = "incomplete_expired";
        ev("invoice.voided", { id: `in_${s.id}_first`, object: "invoice", status: "void", billing_reason: "subscription_create", amount_due: s.amount, currency: "usd", parent: { subscription_details: { subscription: s.id } } });
        ev("customer.subscription.updated", subObj(s));
        break;
      }
      case "delete_customer":
        for (const s of c.subs.filter((x) => LIVE.includes(x.status))) {
          s.status = "canceled";
          s.endedAt = t;
          ev("customer.subscription.deleted", subObj(s));
        }
        c.deleted = true;
        ev("customer.deleted", { id: c.id, object: "customer", customer: undefined });
        break;
    }
  }
  return out;
}

/** Events no well-behaved sender makes: broken shapes, wrong types, negative amounts, unknown customers. */
const malformed = (known: string[]) =>
  fc.oneof(
    fc.record({ type: fc.constantFrom("invoice.payment_failed", "customer.subscription.updated", "customer.subscription.deleted", "payment_method.updated", "invoice.paid"), object: fc.constantFrom(null, "x", 5, [] as unknown[]) }).map(({ type, object }) => ({ type, data: { object } })),
    fc.record({ type: fc.constantFrom("invoice.payment_failed", "customer.subscription.updated", "customer.discount.created"), customer: fc.constantFrom(7, null, { id: "cus_x" }, "") }).map(({ type, customer }) => ({ type, data: { object: { id: "obj_bad", customer } } })),
    fc.record({ c: fc.constantFrom(...known), amount: fc.constantFrom(-4900, "4900", Number.NaN) }).map(({ c, amount }) => ({ type: "invoice.payment_failed", data: { object: { id: `in_bad_${c}`, customer: c, amount_due: amount, currency: 5, billing_reason: "subscription_cycle", parent: { subscription_details: { subscription: `sub_bad_${c}` } } } } })),
    fc.record({ c: fc.constantFrom(...known), unit: fc.constantFrom(-1000, null, "999") }).map(({ c, unit }) => ({ type: "customer.subscription.updated", data: { object: { id: `sub_bad_${c}`, customer: c, status: "active", items: { data: [{ quantity: -2, price: { id: "price_bad", unit_amount: unit, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] } } } })),
    fc.record({ c: fc.constantFrom(...known), m: fc.constantFrom(0, 13, -1, "4") }).map(({ c, m }) => ({ type: "payment_method.updated", data: { object: { id: "pm_bad", customer: c, card: { exp_month: m, exp_year: 2030 } } } })),
    fc.record({ c: fc.constantFrom(...known) }).map(({ c }) => ({ type: "customer.subscription.deleted", data: { object: { id: 42, customer: c, status: "canceled", ended_at: "yesterday" } } })),
    fc.constant({ type: 12, data: null }),
    fc.constant({ type: "customer.subscription.created", data: { object: { id: "sub_x", customer: "cus_nobody_known", status: "active" } } }),
  );

/** Stripe as of the end of the history: every read answers the final state (events always arrive after it). */
function stripeOf(truth: Map<string, Truth>) {
  const { DemoStripe, StripeError } = S;
  return new (class extends DemoStripe {
    async customer(id: string) {
      const c = truth.get(id);
      if (!c || c.deleted) throw new StripeError("No such customer", 404, "resource_missing");
      return {
        id,
        email: `${id}@prop.test`,
        name: id,
        createdAt: new Date(Date.UTC(2025, 0, 1)),
        subscriptions: c.subs
          .filter((s) => LIVE.includes(s.status))
          .map((s) => ({ id: s.id, status: s.status, priceId: s.price, plan: s.price, interval: "month", mrrCents: s.amount, currency: "USD", itemId: `si_${s.price}`, startedAt: new Date(Date.UTC(2025, 0, 1)), trialEnd: null, cancelAtPeriodEnd: false, pauseResumesAt: null, discountEndsAt: null, quantity: 1 })),
        card: null,
      };
    }
    async invoiceStatus(id: string) {
      for (const c of truth.values()) for (const i of c.invoices) if (i.id === id) return i.status;
      return "open";
    }
    async payInvoice() {
      return false;
    }
  })();
}

/* ------------------------------------------------------------------------------------------- the run */

let run = 0;
async function scenario(p: { customers: Act[][]; keyed: boolean; dupes: number[]; order: number[]; bad: unknown[] }) {
  const r = ++run;
  const [ws] = await db.insert(T.workspaces).values({ name: `Prop ${r}` }).returning({ id: T.workspaces.id });
  const w = ws!.id;
  await svc.getSettings(w);
  const on = { enabled: true, turnedOnAt: "2026-01-01T00:00:00.000Z" };
  const { DEFAULT_LIFECYCLE } = await import("@/lib/retention/texts");
  await db
    .update(T.retentionSettings)
    .set({ lifecycle: { cardExpiry: { ...DEFAULT_LIFECYCLE.cardExpiry, ...on }, pauseEnding: { ...DEFAULT_LIFECYCLE.pauseEnding, ...on }, winback: { ...DEFAULT_LIFECYCLE.winback, ...on, address: "1 Main St, Springfield" } } })
    .where(D.eq(T.retentionSettings.workspaceId, w));
  const t0 = Math.floor(Date.UTC(2026, 9, 1) / 1000);
  const truth = new Map<string, Truth>();
  const n = { i: 0 };
  const made: Ev[] = [];
  for (const [i, acts] of p.customers.entries()) {
    const id = `cus_p${r}x${i}`;
    // Imported before the history starts: one live subscription.
    const first: Sub = { id: `sub_${id}_0`, status: "active", price: "price_team", amount: 4900, everLive: true };
    const c: Truth = { id, subs: [first], invoices: [], deleted: false };
    truth.set(id, c);
    await db.insert(T.customers).values({ workspaceId: w, stripeId: id, name: id, email: `${id}@prop.test`, status: "active", mrrCents: 4900, priceId: "price_team", plan: "Team", currency: "USD", customerSince: new Date((t0 - 400 * DAY) * 1000) });
    made.push(...play(c, acts, t0, n));
  }
  // Delivery: shuffled, some twice (same event id), malformed ones mixed in.
  const delivered: unknown[] = made.map((e, i) => ({ e, k: p.order[i % p.order.length]! + i / 1e6 })).sort((a, b) => a.k - b.k).map((x) => x.e);
  for (const d of p.dupes) if (made.length) delivered.splice(d % (delivered.length + 1), 0, made[d % made.length]);
  for (const [i, b] of p.bad.entries()) delivered.splice((i * 7) % (delivered.length + 1), 0, { id: `evt_bad_${r}_${i}`, created: t0 + 999, ...(b as object) });
  const stripe = p.keyed ? stripeOf(truth) : null;
  svc.setStripeForTests(() => stripe);
  const receivedAt = new Date((t0 + 40 * DAY) * 1000);
  for (const e of delivered) await log.processStripeEvent(w, e as never, receivedAt).catch(() => null);
  // Data health: replay every failed event once (fixing nothing; it must fail again the same way or go through).
  for (const f of await db.select().from(T.stripeEvents).where(D.and(D.eq(T.stripeEvents.workspaceId, w), D.eq(T.stripeEvents.status, "failed")))) await log.replayStripeEvent(w, f.id, receivedAt).catch(() => null);

  // The scheduled jobs over 60 days, each moment run twice.
  const sent: { to: string; subject: string; text: string; at: number }[] = [];
  const mailer = { name: "brevo" as const, send: async (m: { to: string; subject: string; text: string }) => void sent.push({ ...m, at: now.getTime() }) };
  let now = receivedAt;
  const second: number[] = [];
  const again: string[] = [];
  for (const day of [0, 3, 7, 31, 45, 60]) {
    now = new Date(receivedAt.getTime() + day * DAY * 1000);
    for (const pass of [0, 1]) {
      const before = sent.length;
      await svc.runDunning(now, PUBLIC, { mailer });
      await svc.runLifecycle(now, { mailer, publicUrl: PUBLIC });
      const a = await notify.runAlerts(now, { mailer, slack: async () => {} });
      if (pass === 1) {
        second.push(sent.length - before + a.fired);
        again.push(...sent.slice(before).map((m) => `day ${day}: ${m.to} "${m.subject}"`));
        if (a.fired) again.push(`day ${day}: ${a.fired} alert(s) fired again`);
      }
    }
  }
  svc.setStripeForTests(null);

  /* --------------------------------------------------------------------------------- invariants */
  const rows = await db.select().from(T.customers).where(D.eq(T.customers.workspaceId, w));
  const problems: string[] = [];
  const mine = rows.filter((x) => truth.has(x.stripeId));
  for (const row of rows) {
    const c = truth.get(row.stripeId);
    if (LIVE.includes(row.status) && (row.canceledAt || row.endedSubscriptionId)) problems.push(`${row.stripeId}: live (${row.status}) and cancelled (${row.canceledAt?.toISOString()})`);
    if (row.canceledAt) {
      if (row.status !== "canceled") problems.push(`${row.stripeId}: a cancellation date but status ${row.status}`);
      const ends = (c?.subs ?? []).filter((s) => s.everLive && s.endedAt).map((s) => s.endedAt! * 1000);
      if (!ends.includes(row.canceledAt.getTime())) problems.push(`${row.stripeId}: cancelled at ${row.canceledAt.toISOString()}, which is no real end (${ends.map((x) => new Date(x).toISOString()).join(", ") || "none"})`);
    }
    if (row.mrrCents < 0) problems.push(`${row.stripeId}: MRR ${row.mrrCents}`);
    if (row.cardExpMonth !== null && (row.cardExpMonth < 1 || row.cardExpMonth > 12)) problems.push(`${row.stripeId}: card expiry month ${row.cardExpMonth}`);
    if (!c) problems.push(`${row.stripeId}: a customer row Stripe never had`);
  }
  if (p.keyed)
    for (const row of mine) {
      const c = truth.get(row.stripeId)!;
      const live = !c.deleted && c.subs.some((s) => LIVE.includes(s.status));
      // A customer with no subscription event delivered keeps the imported state; every history here has one when it changes.
      const changed = made.some((e) => e.data.object.customer === row.stripeId && e.type.startsWith("customer.subscription."));
      if (changed && LIVE.includes(row.status) !== live) problems.push(`${row.stripeId}: ${row.status} here, ${live ? "live" : "not live"} in Stripe`);
    }
  for (const f of await db.select().from(T.failedPayments).where(D.eq(T.failedPayments.workspaceId, w))) {
    if (!(f.amountCents >= 0)) problems.push(`${f.invoiceId}: failed payment of ${f.amountCents}`);
    if (!/^[A-Z]{3}$/.test(f.currency)) problems.push(`${f.invoiceId}: currency ${f.currency}`);
  }
  for (const s of await db.select().from(T.cancelSessions).where(D.eq(T.cancelSessions.workspaceId, w))) if ((s.keptMrrCents ?? 0) < 0) problems.push(`session ${s.id}: kept MRR ${s.keptMrrCents}`);
  if (second.some((x) => x > 0)) problems.push(`a second run at the same moment sent or fired again: ${again.join("; ")}`);
  const dup = new Map<string, number>();
  for (const m of sent) dup.set(`${m.to}|${m.subject}|${m.text}`, (dup.get(`${m.to}|${m.subject}|${m.text}`) ?? 0) + 1);
  for (const [k, v] of dup) if (v > 1) problems.push(`sent ${v} times: ${k.slice(0, 120)}`);
  for (const c of truth.values()) {
    const winbacks = sent.filter((m) => m.to === `${c.id}@prop.test` && m.subject.startsWith("Come back")).length;
    const ends = c.subs.filter((s) => s.everLive && s.endedAt).length;
    if (winbacks > Math.max(ends, 0) || winbacks > 1) problems.push(`${c.id}: ${winbacks} win-back emails for ${ends} cancellations`);
  }
  // Leave nothing for the next run's jobs to walk through (they visit every workspace).
  await db.update(T.retentionSettings).set({ lifecycle: {}, dunningEnabled: false }).where(D.eq(T.retentionSettings.workspaceId, w));
  for (const t of [T.failedPayments, T.events, T.stripeEvents, T.customers]) await db.delete(t).where(D.eq(t.workspaceId, w));
  return problems;
}

beforeAll(async () => {
  svc = await import("@/lib/retention/service");
  S = await import("@/lib/stripe");
  log = await import("@/lib/retention/webhook-log");
  notify = await import("@/lib/notify/send");
  db = await (await import("@/db")).getDb();
  T = await import("@/db/schema");
  D = await import("drizzle-orm");
}, 60_000);

describe("Stripe events in any order, twice, or broken", () => {
  it(`keep the invariants (seed ${SEED}, ${RUNS} runs)`, async () => {
    const act = fc.constantFrom<Act>("subscribe", "fail", "pay", "void", "card", "downgrade", "cancel", "declined_signup", "delete_customer");
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          customers: fc.array(fc.array(act, { minLength: 1, maxLength: 8 }), { minLength: 1, maxLength: 3 }),
          keyed: fc.boolean(),
          order: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 40 }),
          dupes: fc.array(fc.nat(), { maxLength: 6 }),
          bad: fc.array(malformed(["cus_p0x0"]), { maxLength: 4 }),
        }),
        async (p) => {
          // Malformed events about this run's customers.
          const bad = (p.bad as { data?: { object?: { customer?: unknown } } }[]).map((b) => (b?.data?.object && typeof b.data.object === "object" && b.data.object.customer === "cus_p0x0" ? { ...b, data: { object: { ...b.data.object, customer: `cus_p${run + 1}x0` } } } : b));
          const problems = await scenario({ ...p, bad });
          expect(problems).toEqual([]);
        },
      ),
      { seed: SEED, numRuns: RUNS, endOnFailure: true },
    );
  }, 600_000);
});
