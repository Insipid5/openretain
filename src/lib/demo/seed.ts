import { asc, desc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { cancelSessions, customers, events, failedPayments, flows, instance, retentionSettings, workspaces, type FlowTexts, type Offer, type Reason, type Segment } from "@/db/schema";
import { DEFAULT_DUNNING, DEFAULT_REASONS, DEFAULT_TEXTS } from "@/lib/retention/texts";
import { tagFeedback } from "@/lib/retention/themes";

/**
 * Demo-data-first: the app must look real with zero API keys (`npm run demo`), because every screenshot,
 * GIF and launch post is made from this data. Deterministic (seeded PRNG) relative to "today", and re-seeded
 * when the newest session is more than a day old, so a long-running public demo never shows an empty month.
 * Two currencies on purpose (USD and EUR customers): conversion paths run in every demo.
 */
export const DEMO_DAYS = 90;
export const DEMO_PUBLIC_ID = "ws_demo_acme";

function prng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const FIRST = ["Maya", "Liam", "Sofia", "Noah", "Ava", "Lucas", "Emma", "Mateo", "Chloe", "Leo", "Nora", "Ethan", "Ines", "Jonas", "Lea", "Omar", "Priya", "Tom", "Zoe", "Felix", "Hana", "Ivan", "Julia", "Kai"];
const LAST = ["Fischer", "Patel", "Novak", "Garcia", "Kim", "Silva", "Meyer", "Rossi", "Jensen", "Murphy", "Costa", "Nguyen", "Weber", "Dubois", "Moreau", "Kowalski", "Haddad", "Ito", "Larsen", "Brooks"];
const CO = ["northwind", "lumen", "brightpath", "fieldnote", "harborlabs", "pinecone", "quartz", "tidewater", "orbit", "maple", "copperline", "sundial", "atlas", "ember", "kitebase", "foxglove"];

const PLANS = [
  { name: "Starter", priceId: "price_starter_m", interval: "month", cents: 2900 },
  { name: "Team", priceId: "price_team_m", interval: "month", cents: 9900 },
  { name: "Business", priceId: "price_business_m", interval: "month", cents: 29900 },
  { name: "Team", priceId: "price_team_y", interval: "year", cents: 7900 },
  { name: "Business", priceId: "price_business_y", interval: "year", cents: 24900 },
] as const;

const FEEDBACK: Record<string, string[]> = {
  price: ["Too expensive for a team our size", "Budget cuts this quarter, we need to save money", "Cheaper tools do most of this", "The price went up and it is too much for us now"],
  missing: ["Missing a HubSpot integration we need", "No way to export reports to Google Sheets", "We need SSO for the security review", "Wish it had a proper API for our data team"],
  switching: ["Switching to a competitor that our new CTO prefers", "We built our own internal tool instead", "Moved to an alternative bundled with our CRM"],
  other: ["The app was slow and had bugs with large accounts", "Our project ended, we may come back next year", "The company is shutting down", "No reply from support for a week"],
};

interface DemoFlow {
  name: string;
  status: "active" | "draft";
  weight: number;
  segment: Segment;
  texts: FlowTexts;
  reasons: Reason[];
  offers: Offer[];
  defaultOfferId: string | null;
  translations: Record<string, Record<string, string>>;
}

export function demoFlows(): DemoFlow[] {
  const contact: Offer = { id: "call", kind: "contact", title: "Talk to the founder", body: "Missing something? Book 15 minutes with Maya, our founder, and tell us what you need.", contactUrl: "https://example.com/book-a-call" };
  return [
    {
      name: "Default flow",
      status: "active",
      weight: 50,
      segment: {},
      texts: DEFAULT_TEXTS,
      reasons: DEFAULT_REASONS.map((r) => ({ ...r, offerId: r.offerId === "contact" ? "call" : r.offerId })),
      offers: [
        { id: "discount", kind: "discount", title: "Stay for 30% off", body: "Keep every dashboard and report for 30% less for the next 3 months.", percentOff: 30, durationMonths: 3 },
        { id: "pause", kind: "pause", title: "Pause for 2 months", body: "No charges for 2 months. Your dashboards and data stay exactly as they are.", pauseMonths: 2 },
        contact,
      ],
      defaultOfferId: "discount",
      translations: {
        de: {
          title: "Bevor du gehst",
          question: "Was ist der Hauptgrund für deine Kündigung?",
          keepButton: "Abo behalten",
          cancelButton: "Abo kündigen",
          "reason.price": "Es ist zu teuer",
          "reason.not-using": "Ich nutze es zu wenig",
          "offer.discount.title": "Bleib für 30 % weniger",
          "offer.pause.title": "2 Monate pausieren",
        },
      },
    },
    {
      name: "Discount first",
      status: "active",
      weight: 50,
      segment: {},
      texts: { ...DEFAULT_TEXTS, title: "We'd hate to see you go" },
      reasons: DEFAULT_REASONS.map((r) => ({ ...r, offerId: r.id === "other" ? "half" : r.offerId === "contact" ? "starter" : r.offerId === "discount" ? "half" : r.offerId })),
      offers: [
        { id: "half", kind: "discount", title: "50% off for 2 months", body: "Half price for the next two months, then your normal plan. Cancel any time.", percentOff: 50, durationMonths: 2 },
        { id: "pause", kind: "pause", title: "Pause for a month", body: "Skip next month's charge and come back when you are ready.", pauseMonths: 1 },
        { id: "starter", kind: "switch_plan", title: "Move to Starter for $29", body: "Keep your account and core reports on the Starter plan.", priceId: "price_starter_m", priceLabel: "Starter ($29/mo)" },
      ],
      defaultOfferId: "half",
      translations: {},
    },
    {
      name: "Annual plans",
      status: "active",
      weight: 100,
      segment: { intervals: ["year"] },
      texts: { ...DEFAULT_TEXTS, title: "Before you leave your annual plan" },
      reasons: DEFAULT_REASONS.map((r) => ({ ...r, offerId: r.offerId === "contact" ? "call" : r.offerId === "discount" ? "annual20" : r.offerId === "pause" ? "pause3" : r.offerId })),
      offers: [
        { id: "annual20", kind: "discount", title: "20% off your next year", body: "Renew at 20% less and keep everything.", percentOff: 20, durationMonths: 12 },
        { id: "pause3", kind: "pause", title: "Pause for 3 months", body: "No charges for a quarter; your data stays.", pauseMonths: 3 },
        contact,
      ],
      defaultOfferId: "annual20",
      translations: {},
    },
    {
      name: "New customers (first 14 days)",
      status: "draft",
      weight: 100,
      segment: { maxTenureDays: 14 },
      texts: { ...DEFAULT_TEXTS, title: "Still finding your feet?" },
      reasons: DEFAULT_REASONS.map((r) => ({ ...r, offerId: "trial" })),
      offers: [{ id: "trial", kind: "extend_trial", title: "Take 14 more days, free", body: "Try it with your own data for two more weeks, on us.", trialDays: 14 }],
      defaultOfferId: "trial",
      translations: {},
    },
  ];
}

const DAY = 86_400_000;

/** All demo rows, computed in memory (pure and deterministic for a given day). */
export function demoData(today: Date) {
  const rnd = prng(42);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - DEMO_DAYS * DAY);

  const people = Array.from({ length: 240 }, (_, i) => {
    const plan = PLANS[i % 7 === 0 ? 4 : i % 5 === 0 ? 3 : i % 4 === 0 ? 2 : i % 3 === 0 ? 0 : 1]!;
    const first = FIRST[i % FIRST.length]!;
    const last = LAST[(i * 7) % LAST.length]!;
    const eur = i % 5 === 2;
    const since = new Date(start.getTime() - Math.floor(rnd() * 600) * DAY);
    return {
      stripeId: `cus_demo${String(1000 + i)}`,
      name: `${first} ${last}`,
      email: `${first.toLowerCase()}@${CO[i % CO.length]}.${eur ? "de" : "com"}`,
      plan: plan.name,
      priceId: plan.priceId,
      interval: plan.interval,
      mrrCents: Math.round((eur ? Math.round((plan.cents * 0.93) / 100) * 100 : plan.cents) * (plan.name === "Team" && i % 6 === 0 ? 2 : 1)),
      currency: eur ? "EUR" : "USD",
      customerSince: since,
      status: "active",
    };
  });

  // Cancel sessions: ~2.4 a day, more recently (the demo SaaS is growing).
  const sessions: {
    person: number;
    flow: number;
    startedAt: Date;
    reasonId: string;
    feedback: string | null;
    offerId: string | null;
    offerKind: string | null;
    outcome: "saved" | "canceled" | null;
    locale: string;
  }[] = [];
  const fl = demoFlows();
  // Once someone cancels they are gone: no later cancel flows and no later failed renewals.
  const canceledAt = new Map<number, Date>();
  const tookKind = new Map<number, Set<string>>();
  for (let d = 0; d < DEMO_DAYS; d++) {
    const n = Math.floor(rnd() * (2 + (d / DEMO_DAYS) * 3) + 1.1);
    for (let k = 0; k < n; k++) {
      const person = Math.floor(rnd() * people.length);
      const p = people[person]!;
      const flow = p.interval === "year" ? 2 : rnd() < 0.5 ? 0 : 1;
      const f = fl[flow]!;
      const r = rnd();
      const reasonId = r < 0.34 ? "price" : r < 0.56 ? "not-using" : r < 0.72 ? "missing" : r < 0.83 ? "switching" : r < 0.92 ? "temporary" : "other";
      const reason = f.reasons.find((x) => x.id === reasonId)!;
      const offerId = reason.offerId === "none" ? null : reason.offerId || f.defaultOfferId;
      // Same rule as the live flow: a discount, pause or trial extension at most once a year per customer.
      const offered = f.offers.find((o) => o.id === offerId) ?? null;
      const offer = offered && ["discount", "pause", "extend_trial"].includes(offered.kind) && tookKind.get(person)?.has(offered.kind) ? null : offered;
      const base = offer?.kind === "discount" ? 0.36 : offer?.kind === "pause" ? 0.33 : offer?.kind === "switch_plan" ? 0.28 : offer?.kind === "contact" ? 0.14 : 0;
      const lift = flow === 1 ? 0.1 : 0;
      const abandon = rnd() < 0.07;
      const saved = !abandon && rnd() < base + lift;
      const fbKey = reasonId === "price" ? "price" : reasonId === "missing" ? "missing" : reasonId === "switching" ? "switching" : reasonId === "other" ? "other" : null;
      const feedback = fbKey && (reason.followUp || rnd() < 0.3) && rnd() < 0.75 ? pick(FEEDBACK[fbKey]!) : null;
      const startedAt = new Date(start.getTime() + d * DAY + Math.floor(rnd() * 20 + 3) * 3600_000);
      if (canceledAt.has(person)) continue;
      if (saved && offer) tookKind.set(person, new Set([...(tookKind.get(person) ?? []), offer.kind]));
      if (!abandon && !saved) canceledAt.set(person, startedAt);
      sessions.push({ person, flow, startedAt, reasonId, feedback, offerId: offer?.id ?? null, offerKind: offer?.kind ?? null, outcome: abandon ? null : saved ? "saved" : "canceled", locale: p.currency === "EUR" && flow === 0 && rnd() < 0.5 ? "de" : "en" });
    }
  }

  // Failed payments: ~0.8 a day; 64% of the closed ones recovered; the last week still open.
  const payments: { person: number; failedAt: Date; status: "open" | "recovered" | "lost"; emailsSent: number; resolvedAt: Date | null; reason: string }[] = [];
  const declines = ["Your card has insufficient funds.", "Your card has expired.", "Your card was declined.", "Your card does not support this type of purchase."];
  for (let d = 0; d < DEMO_DAYS; d++) {
    if (rnd() > 0.82) continue;
    const person = Math.floor(rnd() * people.length);
    const failedAt = new Date(start.getTime() + d * DAY + Math.floor(rnd() * 20) * 3600_000);
    const gone = canceledAt.get(person);
    if (gone && gone < failedAt) continue;
    const age = DEMO_DAYS - d;
    const recovered = rnd() < 0.64;
    const status = age <= 7 && rnd() < 0.7 ? "open" : recovered ? "recovered" : "lost";
    const days = status === "recovered" ? Math.floor(rnd() * 8) : 10;
    payments.push({
      person,
      failedAt,
      status,
      emailsSent: status === "open" ? Math.min(3, age >= 7 ? 3 : age >= 3 ? 2 : 1) : status === "recovered" ? (days >= 7 ? 3 : days >= 3 ? 2 : 1) : 3,
      resolvedAt: status === "open" ? null : new Date(failedAt.getTime() + days * DAY + 3600_000),
      reason: pick(declines),
    });
  }
  // Nothing in the future: a payment "recovered" after today is still open, and only emails already due were sent.
  for (const p of payments) {
    if (p.resolvedAt && p.resolvedAt > today) {
      p.status = "open";
      p.resolvedAt = null;
    }
    const due = DEFAULT_DUNNING.filter((s) => p.failedAt.getTime() + s.day * DAY + 3600_000 <= (p.resolvedAt ?? today).getTime()).length;
    p.emailsSent = p.status === "lost" ? Math.max(due, 1) : Math.min(p.emailsSent, Math.max(1, due));
  }
  // A subscription lost to failed payments ends too: nothing for that customer after it.
  for (const p of payments) {
    if (p.status !== "lost" || !p.resolvedAt) continue;
    const prev = canceledAt.get(p.person);
    if (!prev || p.resolvedAt < prev) canceledAt.set(p.person, p.resolvedAt);
  }
  const alive = (person: number, at: Date) => !canceledAt.has(person) || at <= canceledAt.get(person)!;
  return {
    people,
    sessions: sessions.filter((s) => s.startedAt <= today && alive(s.person, s.startedAt)),
    payments: payments.filter((p) => p.failedAt <= today && alive(p.person, p.failedAt)),
  };
}

async function wipe(db: Db, workspaceId: number) {
  await db.delete(events).where(eq(events.workspaceId, workspaceId));
  await db.delete(cancelSessions).where(eq(cancelSessions.workspaceId, workspaceId));
  await db.delete(failedPayments).where(eq(failedPayments.workspaceId, workspaceId));
  await db.delete(customers).where(eq(customers.workspaceId, workspaceId));
  await db.delete(flows).where(eq(flows.workspaceId, workspaceId));
}

function keptAfter(offer: Offer | undefined, mrr: number): number {
  if (offer?.kind === "contact") return 0;
  return offer?.kind === "discount" && offer.percentOff ? Math.round(mrr * (1 - offer.percentOff / 100)) : mrr;
}

export async function ensureDemoData(db: Db, today = new Date()) {
  let [ws] = await db.select({ id: workspaces.id }).from(workspaces).orderBy(asc(workspaces.id)).limit(1);
  if (!ws) [ws] = await db.insert(workspaces).values({ name: "Acme Analytics", currency: "USD" }).returning({ id: workspaces.id });
  const wsId = ws!.id;
  const [latest] = await db.select({ at: cancelSessions.startedAt }).from(cancelSessions).where(eq(cancelSessions.workspaceId, wsId)).orderBy(desc(cancelSessions.startedAt)).limit(1);
  if (latest && today.getTime() - latest.at.getTime() < 2 * DAY) return;
  await wipe(db, wsId);

  await db.insert(instance).values({ id: 1, reportingCurrency: "USD", fxBase: "USD", fxRates: { EUR: 1.08 }, fxSource: "manual", fxDate: today.toISOString().slice(0, 10) }).onConflictDoNothing();
  await db
    .insert(retentionSettings)
    .values({ workspaceId: wsId, publicId: DEMO_PUBLIC_ID, brandName: "Acme Analytics", supportEmail: "support@example.com", dunningSteps: DEFAULT_DUNNING })
    .onConflictDoNothing();

  const flowRows = await db
    .insert(flows)
    .values(demoFlows().map((f) => ({ ...f, workspaceId: wsId })))
    .returning({ id: flows.id });
  const { people, sessions, payments } = demoData(today);
  const custRows = await db
    .insert(customers)
    .values(
      people.map((p) => ({ stripeId: p.stripeId, name: p.name, email: p.email, plan: p.plan, interval: p.interval, mrrCents: p.mrrCents, currency: p.currency, customerSince: p.customerSince, status: p.status, workspaceId: wsId })),
    )
    .returning({ id: customers.id });

  const canceledPeople = new Set<number>();
  const evs: (typeof events.$inferInsert)[] = [];
  const sessionRows = sessions.map((s, i) => {
    const p = people[s.person]!;
    const cid = custRows[s.person]!.id;
    const completedAt = s.outcome ? new Date(s.startedAt.getTime() + 90_000) : null;
    evs.push({ workspaceId: wsId, customerId: cid, type: "flow_opened", detail: `Flow "${demoFlows()[s.flow]!.name}"`, amountCents: p.mrrCents, currency: p.currency, at: s.startedAt });
    evs.push({ workspaceId: wsId, customerId: cid, type: "survey_answered", detail: `${DEFAULT_REASONS.find((r) => r.id === s.reasonId)!.label}${s.feedback ? `: "${s.feedback}"` : ""}`, at: new Date(s.startedAt.getTime() + 40_000) });
    if (s.outcome === "saved") evs.push({ workspaceId: wsId, customerId: cid, type: "saved", detail: `Accepted: ${s.offerKind}`, amountCents: p.mrrCents, currency: p.currency, at: completedAt! });
    if (s.outcome === "canceled") {
      canceledPeople.add(s.person);
      evs.push({ workspaceId: wsId, customerId: cid, type: "canceled", detail: "Cancelled at period end", amountCents: p.mrrCents, currency: p.currency, at: completedAt! });
    }
    return {
      id: `demo_${String(i).padStart(27, "0")}`.slice(0, 32),
      workspaceId: wsId,
      flowId: flowRows[s.flow]!.id,
      customerId: cid,
      subscriptionId: `sub_demo${1000 + s.person}`,
      locale: s.locale,
      mrrCents: p.mrrCents,
      keptMrrCents: s.outcome === "saved" ? keptAfter(demoFlows()[s.flow]!.offers.find((o) => o.id === s.offerId), p.mrrCents) : null,
      currency: p.currency,
      reasonId: s.reasonId,
      feedback: s.feedback,
      themes: tagFeedback(s.feedback),
      offerId: s.offerId,
      offerKind: s.offerKind,
      offerShown: Boolean(s.offerId) && s.outcome !== null,
      outcome: s.outcome,
      startedAt: s.startedAt,
      completedAt,
    };
  });
  for (let i = 0; i < sessionRows.length; i += 200) await db.insert(cancelSessions).values(sessionRows.slice(i, i + 200));

  const payRows = payments.map((pm, i) => {
    const p = people[pm.person]!;
    const cid = custRows[pm.person]!.id;
    const amount = p.interval === "year" ? p.mrrCents * 12 : p.mrrCents;
    evs.push({ workspaceId: wsId, customerId: cid, type: "payment_failed", detail: `Invoice in_demo${5000 + i}: ${pm.reason}`, amountCents: amount, currency: p.currency, at: pm.failedAt });
    for (let e = 0; e < pm.emailsSent; e++) evs.push({ workspaceId: wsId, customerId: cid, type: "dunning_email", detail: `Email ${e + 1}: ${DEFAULT_DUNNING[e]!.subject.replace("{brand}", "Acme Analytics")}`, at: new Date(pm.failedAt.getTime() + DEFAULT_DUNNING[e]!.day * DAY + 3600_000) });
    if (pm.status === "recovered") evs.push({ workspaceId: wsId, customerId: cid, type: "payment_recovered", detail: `Invoice in_demo${5000 + i}`, amountCents: amount, currency: p.currency, at: pm.resolvedAt! });
    if (pm.status === "lost") {
      canceledPeople.add(pm.person);
      evs.push({ workspaceId: wsId, customerId: cid, type: "subscription_ended", detail: "Ended after failed payments", at: pm.resolvedAt! });
    }
    return {
      workspaceId: wsId,
      customerId: cid,
      invoiceId: `in_demo${5000 + i}`,
      amountCents: amount,
      currency: p.currency,
      status: pm.status,
      failureReason: pm.reason,
      emailsSent: pm.emailsSent,
      lastEmailAt: new Date(pm.failedAt.getTime() + DEFAULT_DUNNING[Math.max(0, pm.emailsSent - 1)]!.day * DAY + 3600_000),
      failedAt: pm.failedAt,
      resolvedAt: pm.resolvedAt,
    };
  });
  if (payRows.length) await db.insert(failedPayments).values(payRows);
  const past = evs.filter((e) => !e.at || e.at <= today);
  for (let i = 0; i < past.length; i += 300) await db.insert(events).values(past.slice(i, i + 300));
  for (const i of canceledPeople) await db.update(customers).set({ status: "canceled" }).where(eq(customers.id, custRows[i]!.id));
  const open = new Set(payments.filter((p) => p.status === "open").map((p) => p.person));
  for (const i of open) await db.update(customers).set({ status: "past_due" }).where(eq(customers.id, custRows[i]!.id));
}
