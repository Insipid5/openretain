import { asc, desc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { ADAPTIVE, apiTokens, cancelSessions, customerPayments, customers, events, failedPayments, flows, instance, notifications, retentionSettings, stripeEvents, workspaces, type FlowTexts, type Offer, type Reason, type Segment } from "@/db/schema";
import { chooseAdaptive, keptShare, seeded } from "@/lib/retention/bandit";
import { cardExpiresAt, cardKey, lifecycleDue, longDate, winbackDue, type LifecycleCustomer } from "@/lib/retention/lifecycle";
import { DEFAULT_DUNNING, DEFAULT_LIFECYCLE, DEFAULT_REASONS, DEFAULT_TEXTS } from "@/lib/retention/texts";
import { tagFeedback } from "@/lib/retention/themes";
import { attributeRecovery, RECOVERY_CAUSE_LABELS, type RecoveryCause } from "@/lib/retention/recovery";
import { seedPlatform } from "./platform-seed";

/**
 * Demo-data-first: the app must look real with zero API keys (`npm run demo`), because every screenshot,
 * GIF and launch post is made from this data. Deterministic (seeded PRNG) relative to "today", and re-seeded
 * when the newest session is more than two days old (so a long-running public demo never shows an empty month) or the
 * database holds another DEMO_SEED_VERSION.
 * Two currencies on purpose (USD and EUR customers): conversion paths run in every demo.
 */
/** Two years, so every preset up to 12 months has a full previous period to compare with. */
export const DEMO_DAYS = 730;
/** Customers in the demo SaaS: about 20% predate the window, the rest sign up during it, more every month. */
export const DEMO_CUSTOMERS = 10000;
export const DEMO_PUBLIC_ID = "ws_demo_acme";
/**
 * The version of what this file seeds. A demo database seeded with another version (or by a release before this
 * existed) is wiped and seeded again on the next start, settings included. Change it whenever the demo data changes.
 */
export const DEMO_SEED_VERSION = "0.3.0-3";

/** mulberry32: small, fast and without the serial correlation of a plain LCG (which skewed the A/B and bandit numbers). */
/** The recorded cause of a demo recovery: "other" ones are marked paid outside Stripe. */
function demoAttribution(pm: DemoPayment) {
  return attributeRecovery({ emailsSent: pm.emailsSent, linkOpenedAt: pm.linkOpenedAt, cardUpdatedAt: pm.cardUpdatedAt, paidAt: pm.resolvedAt!, paidOutOfBand: pm.recoveredBy === "other" });
}

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/*
 * 80 first and 127 last names (127 is prime), combined so every one of the 10,000 demo customers has a different
 * full name: customer i = q·80 + r gets first name r and last name (q·561 + 7r) mod 127, which is one-to-one for
 * q < 127 because 561 and 127 share no factor.
 */
const FIRST = [
  "Maya", "Liam", "Sofia", "Noah", "Ava", "Lucas", "Emma", "Mateo", "Chloe", "Leo", "Nora", "Ethan", "Ines", "Jonas", "Lea", "Omar",
  "Priya", "Tom", "Zoe", "Felix", "Hana", "Ivan", "Julia", "Kai", "Amara", "Bruno", "Carmen", "Dario", "Elif", "Farid", "Greta", "Hugo",
  "Ingrid", "Jamal", "Keiko", "Lars", "Mina", "Nikolai", "Olga", "Pablo", "Quinn", "Rosa", "Samir", "Tara", "Umar", "Vera", "Wen", "Ximena",
  "Yusuf", "Zara", "Anika", "Ben", "Clara", "Diego", "Esme", "Finn", "Gabriel", "Helena", "Isaac", "Jana", "Kofi", "Lina", "Marco", "Nadia",
  "Oscar", "Paula", "Rafael", "Selin", "Theo", "Uma", "Viktor", "Willa", "Yara", "Aiden", "Bea", "Cyrus", "Daria", "Emil", "Freya", "Goran",
];
const LAST = [
  "Fischer", "Patel", "Novak", "Garcia", "Kim", "Silva", "Meyer", "Rossi", "Jensen", "Murphy", "Costa", "Nguyen", "Weber", "Dubois", "Moreau", "Kowalski",
  "Haddad", "Ito", "Larsen", "Brooks", "Abara", "Bauer", "Castillo", "Demir", "Eriksen", "Ferreira", "Gallo", "Hoffmann", "Iqbal", "Jovanovic", "Kaur", "Lindqvist",
  "Mendes", "Nakamura", "Okafor", "Petrov", "Quinlan", "Romero", "Schmidt", "Tanaka", "Ueda", "Varga", "Walsh", "Xu", "Yilmaz", "Zimmermann", "Adeyemi", "Becker",
  "Chen", "Dalton", "Esposito", "Fontaine", "Gupta", "Horvat", "Ibrahim", "Jakobsen", "Keller", "Lopez", "Mancini", "Nielsen", "Ortiz", "Popescu", "Reyes", "Sato",
  "Torres", "Ulrich", "Vasquez", "Wagner", "Yamamoto", "Zhang", "Andersen", "Bianchi", "Carvalho", "Dimitrov", "Engel", "Fuchs", "Gonzalez", "Hansen", "Ivanova", "Jung",
  "Kovac", "Lehmann", "Moretti", "Nowak", "Olsen", "Park", "Ramos", "Schulz", "Takahashi", "Vogel", "Wolf", "Young", "Ali", "Berg", "Cruz", "Dahl",
  "Evans", "Flores", "Graham", "Hughes", "Ikeda", "Jones", "Khan", "Lambert", "Martin", "Navarro", "O'Brien", "Perez", "Richter", "Santos", "Sharma", "Svensson",
  "Tran", "Vidal", "Watanabe", "Zielinski", "Aydin", "Barros", "Conti", "Duarte", "Ekström", "Farouk", "Grant", "Holm", "Ishikawa", "Juarez", "Kruger",
];
export function demoName(i: number): { first: string; last: string } {
  const q = Math.floor(i / FIRST.length);
  const r = i % FIRST.length;
  return { first: FIRST[r]!, last: LAST[(q * (7 * FIRST.length + 1) + 7 * r) % LAST.length]! };
}
const CO = ["northwind", "lumen", "brightpath", "fieldnote", "harborlabs", "pinecone", "quartz", "tidewater", "orbit", "maple", "copperline", "sundial", "atlas", "ember", "kitebase", "foxglove"];

const PLANS = [
  { name: "Starter", priceId: "price_starter_m", interval: "month", cents: 2900 },
  { name: "Team", priceId: "price_team_m", interval: "month", cents: 9900 },
  { name: "Business", priceId: "price_business_m", interval: "month", cents: 29900 },
  { name: "Team", priceId: "price_team_y", interval: "year", cents: 7900 },
  { name: "Business", priceId: "price_business_y", interval: "year", cents: 24900 },
] as const;

/** Written answers: many distinct ones, handed out in turn per category so neighbours never repeat. */
const FEEDBACK: Record<string, string[]> = {
  price: [
    "Too expensive for a team our size",
    "Budget cuts this quarter, we need to save money",
    "Cheaper tools do most of this",
    "The price went up and it is too much for us now",
    "We only use two dashboards, hard to justify the Team plan",
    "Finance asked us to cut every tool under 5 users",
    "Paying per seat does not work for our contractors",
    "Would stay on a cheaper plan without the reports we never open",
    "Our grant ended, so the budget for tools is gone",
  ],
  missing: [
    "Missing a HubSpot integration we need",
    "No way to export reports to Google Sheets",
    "We need SSO for the security review",
    "Wish it had a proper API for our data team",
    "No scheduled PDF reports for our board",
    "We need row-level permissions for clients",
    "The Salesforce sync only goes one way",
    "Cohort charts by signup month are missing",
  ],
  switching: [
    "Switching to a competitor that our new CTO prefers",
    "We built our own internal tool instead",
    "Moved to an alternative bundled with our CRM",
    "Our agency uses another tool and we are consolidating",
    "Going with the analytics in our data warehouse",
    "The new parent company has an enterprise licence elsewhere",
  ],
  other: [
    "The app was slow and had bugs with large accounts",
    "Our project ended, we may come back next year",
    "The company is shutting down",
    "No reply from support for a week",
    "Too much setup for the time we have",
    "We were acquired and are moving systems",
    "Seasonal business, we only need it in spring",
    "Onboarding the team took longer than expected",
  ],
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
      // "Too expensive" is adaptive: the server learns whether 30% for 3 months or 15% for 6 months keeps more MRR
      // (both cost 7.5% of a year's MRR when taken, so here the one taken more often wins).
      reasons: DEFAULT_REASONS.map((r) => (r.id === "price" ? { ...r, offerId: ADAPTIVE, candidates: ["discount", "d15"] } : { ...r, offerId: r.offerId === "contact" ? "call" : r.offerId })),
      offers: [
        { id: "discount", kind: "discount", title: "Stay for 30% off", body: "Keep every dashboard and report for 30% less for the next 3 months.", percentOff: 30, durationMonths: 3 },
        { id: "d15", kind: "discount", title: "Stay for 15% off for 6 months", body: "A smaller discount for longer: 15% off every invoice for the next 6 months.", percentOff: 15, durationMonths: 6 },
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
      reasons: DEFAULT_REASONS.map((r) =>
        r.id === "not-using"
          ? { ...r, offerId: ADAPTIVE, candidates: ["pause", "starter"] }
          : { ...r, offerId: r.id === "other" ? "half" : r.offerId === "contact" ? "starter" : r.offerId === "discount" ? "half" : r.offerId },
      ),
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

const addMonths = (d: Date, m: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + m);
  return x;
};

/** True acceptance rates the demo customers follow (the adaptive sampler has to discover them). */
const TRUE_RATE: Record<string, number> = { discount: 0.36, d15: 0.24, half: 0.44, pause: 0.33, starter: 0.27, call: 0.14, annual20: 0.36, pause3: 0.3, trial: 0.3 };

export interface DemoPerson {
  stripeId: string;
  name: string;
  email: string;
  plan: string;
  priceId: string;
  interval: string;
  mrrCents: number;
  currency: string;
  customerSince: Date;
  status: "active" | "canceled" | "past_due";
  cardExpMonth: number;
  cardExpYear: number;
  pauseResumesAt: Date | null;
  discountEndsAt: Date | null;
  canceledAt: Date | null;
  /** A recent move to a cheaper plan, and the plan it came from. */
  downgradedAt?: Date | null;
  downgradedFrom?: string | null;
}

export interface DemoSession {
  person: number;
  flow: number;
  startedAt: Date;
  reasonId: string;
  feedback: string | null;
  offerId: string | null;
  offerKind: string | null;
  outcome: "saved" | "canceled" | null;
  locale: string;
}

export interface DemoPayment {
  person: number;
  failedAt: Date;
  status: "open" | "recovered" | "lost";
  emailsSent: number;
  resolvedAt: Date | null;
  reason: string;
  /** Recovered ones: what brought them back (recovery.ts), and the evidence behind it. */
  recoveredBy?: RecoveryCause | null;
  linkOpenedAt?: Date | null;
  cardUpdatedAt?: Date | null;
}

/** All demo rows, computed in memory (pure and deterministic for a given day). */
export function demoData(today: Date) {
  const rnd = prng(42);
  const banditRnd = seeded(4);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - DEMO_DAYS * DAY);
  const thisMonth = { m: today.getUTCMonth() + 1, y: today.getUTCFullYear() };

  const people: DemoPerson[] = Array.from({ length: DEMO_CUSTOMERS }, (_, i) => {
    const plan = PLANS[i % 7 === 0 ? 4 : i % 5 === 0 ? 3 : i % 4 === 0 ? 2 : i % 3 === 0 ? 0 : 1]!;
    const { first, last } = demoName(i);
    const eur = i % 5 === 2;
    // About 20% predate the window; the rest sign up during it, more each month (the demo SaaS is growing).
    const joinsLater = rnd() < 0.8;
    const since = joinsLater
      ? new Date(start.getTime() + Math.floor(rnd() ** (1 / 1.7) * (DEMO_DAYS - 3)) * DAY + 9 * 3600_000)
      : new Date(start.getTime() - Math.floor(rnd() * 700 + 1) * DAY);
    // Cards: about 3% expire this month, 3% next month, the rest over the next four years.
    const c = rnd();
    const ahead = c < 0.03 ? 0 : c < 0.06 ? 1 : 2 + Math.floor(rnd() * 46);
    const exp = addMonths(new Date(Date.UTC(thisMonth.y, thisMonth.m - 1, 1)), ahead);
    const co = CO[i % CO.length]!;
    return {
      stripeId: `cus_demo${String(1000 + i)}`,
      name: `${first} ${last}`,
      email: i < 48 ? `${first.toLowerCase()}@${co}.${eur ? "de" : "com"}` : `${first.toLowerCase()}.${last.toLowerCase().replace(/[^a-z]/g, "")}${i}@${co}.${eur ? "de" : "com"}`,
      plan: plan.name,
      priceId: plan.priceId,
      interval: plan.interval,
      mrrCents: Math.round((eur ? Math.round((plan.cents * 0.93) / 100) * 100 : plan.cents) * (plan.name === "Team" && i % 6 === 0 ? 2 : 1)),
      currency: eur ? "EUR" : "USD",
      customerSince: since,
      status: "active",
      cardExpMonth: exp.getUTCMonth() + 1,
      cardExpYear: exp.getUTCFullYear(),
      pauseResumesAt: null,
      discountEndsAt: null,
      canceledAt: null,
    };
  });

  // Cancel sessions: one or two a day two years ago, about 13 a day now (more customers, more cancel clicks).
  const fbTurn: Record<string, number> = {};
  const sessions: DemoSession[] = [];
  const fl = demoFlows();
  // Once someone cancels they are gone: no later cancel flows and no later failed renewals.
  const canceledAt = new Map<number, Date>();
  const tookKind = new Map<number, Set<string>>();
  // Accepts and declines per flow, answer and offer: what the adaptive sampler sees.
  const arms = new Map<string, { accepted: number; declined: number; value: number }>();
  const pickPerson = (at: Date): number | null => {
    for (let tries = 0; tries < 30; tries++) {
      const p = Math.floor(rnd() * people.length);
      if (!canceledAt.has(p) && people[p]!.customerSince.getTime() + 5 * DAY <= at.getTime()) return p;
    }
    return null;
  };
  for (let d = 0; d < DEMO_DAYS; d++) {
    const t = d / DEMO_DAYS;
    const n = Math.max(1, Math.round(1 + 11.5 * t ** 2.2 + (rnd() - 0.5) * (2 + 4 * t)));
    for (let k = 0; k < n; k++) {
      const startedAt = new Date(start.getTime() + d * DAY + Math.floor(rnd() * 20 + 3) * 3600_000 + Math.floor(rnd() * 60) * 60_000);
      const person = pickPerson(startedAt);
      if (person === null) continue;
      const p = people[person]!;
      const flow = p.interval === "year" ? 2 : rnd() < 0.5 ? 0 : 1;
      const f = fl[flow]!;
      // Price complaints grow over the window; a missing feature starts to hurt in the last two months.
      const pPrice = 0.28 + 0.12 * t;
      const pMissing = d > DEMO_DAYS - 60 ? 0.2 : 0.12;
      const r = rnd();
      const reasonId = r < pPrice ? "price" : r < pPrice + 0.2 ? "not-using" : r < pPrice + 0.2 + pMissing ? "missing" : r < pPrice + 0.32 + pMissing ? "switching" : r < pPrice + 0.4 + pMissing ? "temporary" : "other";
      const reason = f.reasons.find((x) => x.id === reasonId)!;
      // Same rules as the live flow: adaptive answers sample among their candidates; a discount, pause or trial
      // extension at most once a year per customer.
      const blocked = (o: { kind: string }) => ["discount", "pause", "extend_trial"].includes(o.kind) && Boolean(tookKind.get(person)?.has(o.kind));
      let offer: Offer | null;
      if (reason.offerId === ADAPTIVE) {
        const cands = (reason.candidates ?? []).map((id) => f.offers.find((o) => o.id === id)!).filter(Boolean);
        const stats = new Map(cands.map((o) => [o.id, arms.get(`${flow}:${reasonId}:${o.id}`) ?? { accepted: 0, declined: 0, value: 0 }]));
        const id = chooseAdaptive(cands, stats, blocked, banditRnd);
        offer = cands.find((o) => o.id === id) ?? null;
      } else {
        const offered = f.offers.find((o) => o.id === (reason.offerId === "none" ? null : reason.offerId || f.defaultOfferId)) ?? null;
        offer = offered && blocked(offered) ? null : offered;
      }
      const lift = flow === 1 ? 0.05 : 0;
      const abandon = rnd() < 0.07;
      const saved = !abandon && Boolean(offer) && rnd() < (TRUE_RATE[offer!.id] ?? 0.25) + lift;
      const fbKey = reasonId === "price" ? "price" : reasonId === "missing" ? "missing" : reasonId === "switching" ? "switching" : reasonId === "other" ? "other" : null;
      const feedback = fbKey && (reason.followUp || rnd() < 0.3) && rnd() < 0.75 ? FEEDBACK[fbKey]![(fbTurn[fbKey] = (fbTurn[fbKey] ?? -1) + 1) % FEEDBACK[fbKey]!.length]! : null;
      if (offer && !abandon) {
        const key = `${flow}:${reasonId}:${offer.id}`;
        const st = arms.get(key) ?? { accepted: 0, declined: 0, value: 0 };
        if (saved) st.value += keptShare(offer, p.mrrCents, keptAfter(offer, p.mrrCents));
        if (saved) st.accepted++;
        else st.declined++;
        arms.set(key, st);
      }
      if (saved && offer) tookKind.set(person, new Set([...(tookKind.get(person) ?? []), offer.kind]));
      if (!abandon && !saved) canceledAt.set(person, startedAt);
      sessions.push({ person, flow, startedAt, reasonId, feedback, offerId: offer?.id ?? null, offerKind: offer?.kind ?? null, outcome: abandon ? null : saved ? "saved" : "canceled", locale: p.currency === "EUR" && flow === 0 && rnd() < 0.5 ? "de" : "en" });
    }
  }

  // Failed payments: under one a day two years ago, about 3 a day now; roughly 60% of the closed ones recovered; the last week still open.
  const payments: DemoPayment[] = [];
  const declines = ["Your card has insufficient funds.", "Your card has expired.", "Your card was declined.", "Your card does not support this type of purchase."];
  for (let d = 0; d < DEMO_DAYS; d++) {
    const k = Math.floor(rnd() * (1 + 7 * (d / DEMO_DAYS) ** 1.3)) + (rnd() < 0.5 ? 1 : 0);
    for (let j = 0; j < k; j++) {
      const person = Math.floor(rnd() * people.length);
      const failedAt = new Date(start.getTime() + d * DAY + Math.floor(rnd() * 20 + 1) * 3600_000);
      const gone = canceledAt.get(person);
      const recovered = rnd() < 0.58 + 0.1 * (d / DEMO_DAYS);
      const days = Math.floor(rnd() * 8);
      const reason = pick(declines);
      if ((gone && gone < failedAt) || people[person]!.customerSince > failedAt) continue;
      const age = DEMO_DAYS - d;
      const status = age <= 7 && rnd() < 0.7 ? "open" : recovered ? "recovered" : "lost";
      const fixDays = status === "recovered" ? days : 10;
      payments.push({
        person,
        failedAt,
        status,
        emailsSent: status === "open" ? Math.min(3, age >= 7 ? 3 : age >= 3 ? 2 : 1) : status === "recovered" ? (fixDays >= 7 ? 3 : fixDays >= 3 ? 2 : 1) : 3,
        resolvedAt: status === "open" ? null : new Date(failedAt.getTime() + fixDays * DAY + 3600_000),
        reason,
      });
    }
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
  // One failure per customer at a time: a second failure while one is open is left out.
  const openUntil = new Map<number, number>();
  const kept: DemoPayment[] = [];
  for (const p of [...payments].sort((a, b) => a.failedAt.getTime() - b.failedAt.getTime())) {
    if ((openUntil.get(p.person) ?? 0) > p.failedAt.getTime()) continue;
    openUntil.set(p.person, p.resolvedAt ? p.resolvedAt.getTime() : Infinity);
    kept.push(p);
  }
  // A subscription lost to failed payments ends too: nothing for that customer after it.
  for (const p of kept) {
    if (p.status !== "lost" || !p.resolvedAt) continue;
    const prev = canceledAt.get(p.person);
    if (!prev || p.resolvedAt < prev) canceledAt.set(p.person, p.resolvedAt);
  }
  const alive = (person: number, at: Date) => !canceledAt.has(person) || at <= canceledAt.get(person)!;
  const finalSessions = sessions.filter((s) => s.startedAt <= today && alive(s.person, s.startedAt));
  const finalPayments = kept.filter((p) => p.failedAt <= today && alive(p.person, p.failedAt));
  // Why each recovery happened. A separate generator, so the rest of the demo stays as it was: about half after the
  // customer opened the update-card link (some also added a card), most of the rest on a Stripe retry alone.
  const causeRnd = prng(515);
  for (const p of finalPayments) {
    if (p.status !== "recovered" || !p.resolvedAt) continue;
    const roll = causeRnd();
    const firstEmail = new Date(p.failedAt.getTime() + 3600_000 + 2 * 3600_000);
    if (roll < 0.47 && p.emailsSent > 0 && p.resolvedAt.getTime() - firstEmail.getTime() > 3600_000) {
      p.linkOpenedAt = new Date(Math.min(p.resolvedAt.getTime() - 40 * 60_000, firstEmail.getTime() + Math.floor(causeRnd() * 20) * 3600_000));
      if (causeRnd() < 0.6) p.cardUpdatedAt = new Date(p.linkOpenedAt.getTime() + 4 * 60_000);
      p.recoveredBy = "openretain";
    } else p.recoveredBy = roll < 0.93 ? "stripe_retry" : "other";
  }

  // Where each customer stands today: cancelled, failing, paused, on a discount, on a cheaper plan.
  for (const s of finalSessions) {
    const p = people[s.person]!;
    const done = new Date(s.startedAt.getTime() + 90_000);
    if (s.outcome === "canceled") {
      p.status = "canceled";
      p.canceledAt = done;
    }
    if (s.outcome !== "saved" || !s.offerId) continue;
    const offer = fl[s.flow]!.offers.find((o) => o.id === s.offerId)!;
    if (offer.kind === "discount") p.discountEndsAt = addMonths(done, offer.durationMonths ?? 1);
    if (offer.kind === "pause") p.pauseResumesAt = addMonths(done, offer.pauseMonths ?? 1);
    if (offer.kind === "switch_plan") {
      p.plan = "Starter";
      p.priceId = "price_starter_m";
      p.mrrCents = p.currency === "EUR" ? 2700 : 2900;
    }
  }
  for (const pm of finalPayments) {
    const p = people[pm.person]!;
    if (pm.status === "lost") {
      p.status = "canceled";
      p.canceledAt = p.canceledAt && p.canceledAt < pm.resolvedAt! ? p.canceledAt : pm.resolvedAt;
    } else if (pm.status === "open" && p.status !== "canceled") p.status = "past_due";
  }
  for (const p of people) {
    // Only what is still ahead stays on the customer; ended discounts and pauses are history.
    if (p.discountEndsAt && p.discountEndsAt <= today) p.discountEndsAt = null;
    if (p.pauseResumesAt && p.pauseResumesAt <= today) p.pauseResumesAt = null;
    if (p.status === "canceled") {
      p.discountEndsAt = null;
      p.pauseResumesAt = null;
    }
  }
  addRiskMix(people, finalSessions, today);
  return { people, sessions: finalSessions, payments: finalPayments };
}

/**
 * The signals a real customer base has besides cancel clicks, with their own random stream so the rest of the
 * demo stays as it was: failing payments come with a mix of stories (a card that
 * expired or expires this month, a downgrade, a discount that ends soon, or nothing else), about 3% of other
 * active customers have a card that expired in the last two months (the next renewal will fail), a few percent
 * moved to a cheaper plan in the last three months, more often those who clicked Cancel recently and stayed.
 * Together with failed payments and cancel attempts this puts roughly 4% of active customers at risk, in a mix
 * of patterns.
 */
const FAILING_STORIES = ["expired", "expiring", "downgrade", "", "discount", "expired+downgrade", "expiring+discount", "", "downgrade+discount", "expired+discount", "expiring"];

function addRiskMix(people: DemoPerson[], sessions: DemoSession[], today: Date) {
  const recentStay = new Set(sessions.filter((s) => s.outcome !== "canceled" && s.offerKind !== "discount" && today.getTime() - s.startedAt.getTime() < 55 * DAY).map((s) => s.person));
  const rnd = prng(97);
  const month = (ago: number) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - ago, 1));
    return { m: d.getUTCMonth() + 1, y: d.getUTCFullYear() };
  };
  const cheaper: Record<string, (typeof PLANS)[number]> = { price_business_m: PLANS[1], price_team_m: PLANS[0], price_business_y: PLANS[3] };
  let failing = 0;
  for (const p of people) {
    if (p.status === "canceled") continue;
    const r = rnd();
    const old = today.getTime() - p.customerSince.getTime() > 120 * DAY;
    // A failing payment comes with different stories, dealt in turn so that customers with the same score do not
    // all read alike: a card that expired or expires this month, a recent downgrade, an introductory discount
    // about to end, a mix of those, or nothing else on file.
    const story = p.status === "past_due" ? FAILING_STORIES[failing++ % FAILING_STORIES.length]! : "";
    if (story.includes("expired") || (p.status === "active" && old && r < 0.03)) {
      const e = month(1 + Math.floor(rnd() * 2));
      p.cardExpMonth = e.m;
      p.cardExpYear = e.y;
    } else if (story.includes("expiring")) {
      const e = month(0);
      p.cardExpMonth = e.m;
      p.cardExpYear = e.y;
    }
    const to = cheaper[p.priceId];
    const i = people.indexOf(p);
    const failingDown = story.includes("downgrade");
    if (story.includes("discount") && !p.discountEndsAt) p.discountEndsAt = new Date(today.getTime() + (4 + Math.floor(rnd() * 24)) * DAY);
    if (to && (old || recentStay.has(i) || failingDown) && (rnd() < (recentStay.has(i) ? 0.6 : 0.03) || failingDown)) {
      p.downgradedAt = new Date(today.getTime() - (2 + Math.floor(rnd() * 80)) * DAY - 6 * 3600_000);
      p.downgradedFrom = p.plan;
      p.plan = to.name;
      p.priceId = to.priceId;
      p.mrrCents = p.currency === "EUR" ? Math.round((to.cents * 0.93) / 100) * 100 : to.cents;
    }
  }
}

/** The fewest customers the demo leaves due for each lifecycle email on the next scheduled run, whatever the date. */
export const DEMO_MIN_DUE = 2;

/**
 * Lifecycle emails that were already due by `today`, with the claim columns the cron job would have set. A handful that
 * came due in the last few days are left for the next scheduled run, so the Emails page shows what it would send; when
 * the generated data leaves fewer than DEMO_MIN_DUE for an email on this date (a day when no generated pause ends
 * within the notice window), a few customers are made due relative to `today`: a card that expires this month, a pause
 * that ends tomorrow and the day after, a recent cancellation whose win-back is not sent yet. Mutates `people` for the
 * cards and pauses it sets. Pure and deterministic for a given day.
 */
export function demoLifecycle(people: DemoPerson[], today: Date, days: { cardExpiry: number; pauseEnding: number; winback: number }) {
  const left = { card: 4, pause: 2, winback: 5 };
  const leave = (kind: keyof typeof left, dueAt: Date, windowDays: number) => {
    if (left[kind] <= 0 || dueAt.getTime() <= today.getTime() - windowDays * DAY) return false;
    left[kind]--;
    return true;
  };
  const extra = people.map((p) => {
    const row: Partial<typeof customers.$inferInsert> = {};
    const exp = cardExpiresAt(p.cardExpMonth, p.cardExpYear);
    const cardSent = new Date(exp.getTime() - days.cardExpiry * DAY + 8 * 3600_000);
    if (p.status !== "canceled" && cardSent <= today && exp > today && !leave("card", cardSent, 40)) {
      row.cardNoticeFor = cardKey(p.cardExpMonth, p.cardExpYear);
      row.cardNoticeAt = cardSent;
    }
    if (p.pauseResumesAt) {
      const sent = new Date(p.pauseResumesAt.getTime() - days.pauseEnding * DAY);
      if (sent <= today && !leave("pause", sent, 3)) {
        row.pauseNoticeFor = p.pauseResumesAt;
        row.cardNoticeAt = sent;
      }
    }
    if (p.canceledAt) {
      const sent = new Date(p.canceledAt.getTime() + days.winback * DAY);
      if (sent <= today && !leave("winback", sent, 14)) row.winbackSentAt = sent;
    }
    return row;
  });

  const state = (i: number): LifecycleCustomer => {
    const p = people[i]!;
    const x = extra[i]!;
    return { status: p.status, email: p.email, cardExpMonth: p.cardExpMonth, cardExpYear: p.cardExpYear, cardNoticeFor: x.cardNoticeFor ?? null, pauseResumesAt: p.pauseResumesAt, pauseNoticeFor: x.pauseNoticeFor ?? null, canceledAt: p.canceledAt, winbackSentAt: x.winbackSentAt ?? null, marketingOptOutAt: null };
  };
  const due = people.map((_, i) => lifecycleDue(state(i), days, today));
  const count = { card: due.filter((d) => d.card).length, pause: due.filter((d) => d.pause).length, winback: due.filter((d) => d.winback).length };
  // Plain paying customers (no pause, no other email due), picked from the end so the named first customers stay as they are.
  const touched = new Set<number>();
  const plain = function* () {
    for (let i = people.length - 1; i >= 0; i--) {
      const p = people[i]!;
      if (p.status === "active" && !p.pauseResumesAt && !p.discountEndsAt && !due[i]!.card && !touched.has(i)) yield i;
    }
  };
  const thisMonth = { m: today.getUTCMonth() + 1, y: today.getUTCFullYear() };
  for (const i of plain()) {
    if (count.card >= DEMO_MIN_DUE) break;
    // Valid through the end of this month: always inside the notice window (more than a month long in the demo).
    people[i]!.cardExpMonth = thisMonth.m;
    people[i]!.cardExpYear = thisMonth.y;
    delete extra[i]!.cardNoticeFor;
    delete extra[i]!.cardNoticeAt;
    if (!lifecycleDue(state(i), days, today).card) continue;
    touched.add(i);
    count.card++;
  }
  let ahead = 1;
  for (const i of plain()) {
    if (count.pause >= DEMO_MIN_DUE || ahead >= days.pauseEnding) break;
    // Saved by a pause a while ago; it ends tomorrow, then the day after.
    people[i]!.pauseResumesAt = new Date(today.getTime() + ahead++ * DAY);
    delete extra[i]!.pauseNoticeFor;
    touched.add(i);
    count.pause++;
  }
  // The newest cancellations whose win-back came due within its window: the next run sends theirs.
  const recent = people
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => p.canceledAt && !due[i]!.winback && winbackDue({ canceledAt: p.canceledAt, winbackSentAt: null }, days.winback, today))
    .sort((a, b) => b.p.canceledAt!.getTime() - a.p.canceledAt!.getTime());
  for (const { i } of recent) {
    if (count.winback >= DEMO_MIN_DUE) break;
    delete extra[i]!.winbackSentAt;
    count.winback++;
  }
  return extra;
}

/**
 * Paid invoices and a few refunds after each demo save (realized revenue of saves): monthly or yearly by the customer's
 * interval, at the discounted price while a discount runs, none while paused, until the customer cancelled or today.
 * Each save owns the invoices up to the customer's next save. A generator of its own, so the rest of the demo stays.
 */
export function demoMoney(people: DemoPerson[], sessions: DemoSession[], today: Date) {
  const fl = demoFlows();
  const rnd = prng(777);
  const rows: { person: number; kind: "paid" | "refund"; stripeId: string; amountCents: number; currency: string; at: Date }[] = [];
  const saves = new Map<number, DemoSession[]>();
  for (const s of sessions) if (s.outcome === "saved" && s.offerId) saves.set(s.person, [...(saves.get(s.person) ?? []), s]);
  let n = 0;
  for (const [person, list] of saves) {
    const p = people[person]!;
    list.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
    const yearly = p.interval === "year";
    const step = yearly ? 12 : 1;
    list.forEach((s, i) => {
      const offer = fl[s.flow]!.offers.find((o) => o.id === s.offerId);
      const done = new Date(s.startedAt.getTime() + 90_000);
      const stop = Math.min(list[i + 1]?.startedAt.getTime() ?? Infinity, p.canceledAt && p.canceledAt > done ? p.canceledAt.getTime() : Infinity, today.getTime());
      let first: (typeof rows)[number] | null = null;
      for (let k = step; ; k += step) {
        const at = addMonths(done, k);
        if (at.getTime() > stop) break;
        if (offer?.kind === "pause" && k <= (offer.pauseMonths ?? 1)) continue;
        const full = yearly ? p.mrrCents * 12 : p.mrrCents;
        const discounted = offer?.kind === "discount" && k <= (offer.durationMonths ?? 1);
        const row = { person, kind: "paid" as const, stripeId: `in_demo_paid_${++n}`, amountCents: discounted ? Math.round(full * (1 - (offer!.percentOff ?? 0) / 100)) : full, currency: p.currency, at };
        rows.push(row);
        first ??= row;
      }
      // About one save in 25 asks for part of a payment back.
      if (first && rnd() < 0.04) rows.push({ person, kind: "refund", stripeId: `ch_demo_refund_${n}`, amountCents: Math.round(first.amountCents / 2), currency: p.currency, at: new Date(first.at.getTime() + 3 * DAY) });
    });
  }
  return rows;
}

async function wipe(db: Db, workspaceId: number) {
  await db.delete(stripeEvents).where(eq(stripeEvents.workspaceId, workspaceId));
  await db.delete(notifications).where(eq(notifications.workspaceId, workspaceId));
  await db.delete(apiTokens).where(eq(apiTokens.workspaceId, workspaceId));
  await db.delete(events).where(eq(events.workspaceId, workspaceId));
  await db.delete(cancelSessions).where(eq(cancelSessions.workspaceId, workspaceId));
  await db.delete(failedPayments).where(eq(failedPayments.workspaceId, workspaceId));
  await db.delete(customerPayments).where(eq(customerPayments.workspaceId, workspaceId));
  await db.delete(customers).where(eq(customers.workspaceId, workspaceId));
  await db.delete(flows).where(eq(flows.workspaceId, workspaceId));
}

function keptAfter(offer: Offer | undefined, mrr: number): number {
  if (offer?.kind === "contact") return 0;
  if (offer?.kind === "switch_plan") return Math.min(mrr, 2900);
  return offer?.kind === "discount" && offer.percentOff ? Math.round(mrr * (1 - offer.percentOff / 100)) : mrr;
}

async function insertAll<T>(rows: T[], size: number, insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

/**
 * Seeding wipes the first workspace, so it only ever runs on an empty workspace or on one this seed made (its public
 * id is DEMO_PUBLIC_ID). DEMO=true or SEED_DEMO=true pointed at a real database stops here instead of deleting it.
 */
export async function refuseRealData(db: Db, workspaceId: number) {
  const [settings] = await db.select({ publicId: retentionSettings.publicId }).from(retentionSettings).where(eq(retentionSettings.workspaceId, workspaceId)).limit(1);
  if (settings?.publicId === DEMO_PUBLIC_ID) return;
  const [customer] = await db.select({ id: customers.id }).from(customers).where(eq(customers.workspaceId, workspaceId)).limit(1);
  const [flow] = await db.select({ id: flows.id }).from(flows).where(eq(flows.workspaceId, workspaceId)).limit(1);
  const [session] = await db.select({ id: cancelSessions.id }).from(cancelSessions).where(eq(cancelSessions.workspaceId, workspaceId)).limit(1);
  if (settings || customer || flow || session)
    throw new Error(
      "DEMO=true or SEED_DEMO=true was set on a database that holds real data (its first workspace was not made by the demo seed). Nothing was deleted. Unset DEMO and SEED_DEMO, or point DATA_DIR / DATABASE_URL at an empty database for the demo.",
    );
}

export async function ensureDemoData(db: Db, today = new Date()) {
  let [ws] = await db.select({ id: workspaces.id }).from(workspaces).orderBy(asc(workspaces.id)).limit(1);
  if (!ws) [ws] = await db.insert(workspaces).values({ name: "Acme Analytics", currency: "USD" }).returning({ id: workspaces.id });
  const wsId = ws!.id;
  const [latest] = await db.select({ at: cancelSessions.startedAt }).from(cancelSessions).where(eq(cancelSessions.workspaceId, wsId)).orderBy(desc(cancelSessions.startedAt)).limit(1);
  const [inst] = await db.select({ demoSeed: instance.demoSeed }).from(instance).where(eq(instance.id, 1));
  const current = inst?.demoSeed === DEMO_SEED_VERSION;
  if (latest && current && today.getTime() - latest.at.getTime() < 2 * DAY) return;
  await refuseRealData(db, wsId);
  await wipe(db, wsId);
  // Data from an older version of this seed: its settings go too (the emails it had off, a missing postal address).
  if (latest && !current) await db.delete(retentionSettings).where(eq(retentionSettings.workspaceId, wsId));

  await db.insert(instance).values({ id: 1, reportingCurrency: "USD", fxBase: "USD", fxRates: { EUR: 1.08 }, fxSource: "manual", fxDate: today.toISOString().slice(0, 10) }).onConflictDoNothing();
  // The demo shows all three emails on (a real install starts with them off until an admin turns each on).
  const on = { enabled: true, turnedOnAt: new Date(today.getTime() - 120 * DAY).toISOString() };
  const lifecycle = {
    // Over a month ahead: cards stop working on the 1st, so some card is always in the window, whatever the date.
    cardExpiry: { ...DEFAULT_LIFECYCLE.cardExpiry, ...on, days: 35 },
    pauseEnding: { ...DEFAULT_LIFECYCLE.pauseEnding, ...on },
    winback: { ...DEFAULT_LIFECYCLE.winback, ...on, address: "Acme Analytics Inc., 548 Market St, San Francisco, CA 94104, USA" },
  };
  await db
    .insert(retentionSettings)
    .values({ workspaceId: wsId, publicId: DEMO_PUBLIC_ID, brandName: "Acme Analytics", supportEmail: "support@example.com", dunningSteps: DEFAULT_DUNNING, lifecycle })
    .onConflictDoNothing();

  const flowRows = await db
    .insert(flows)
    .values(demoFlows().map((f) => ({ ...f, workspaceId: wsId })))
    .returning({ id: flows.id });
  const { people, sessions, payments } = demoData(today);
  // Events are built per person first (customer ids come after the insert), so each customer's "last change"
  // can be its newest event instead of the time of seeding.
  type DemoEvent = Omit<typeof events.$inferInsert, "customerId" | "workspaceId"> & { person: number };
  const evs: DemoEvent[] = [];
  const lc = lifecycle;
  const brand = (t: string) => t.replace("{brand}", "Acme Analytics");

  const extra = demoLifecycle(people, today, { cardExpiry: lc.cardExpiry.days, pauseEnding: lc.pauseEnding.days, winback: lc.winback.days });

  people.forEach((p, i) => {
    const x = extra[i]!;
    if (x.cardNoticeAt && x.cardNoticeFor) evs.push({ person: i, type: "card_expiry_email", detail: brand(lc.cardExpiry.subject), at: x.cardNoticeAt });
    if (x.pauseNoticeFor) evs.push({ person: i, type: "pause_reminder_email", detail: brand(lc.pauseEnding.subject).replace("{date}", longDate(x.pauseNoticeFor)), at: new Date(x.pauseNoticeFor.getTime() - lc.pauseEnding.days * DAY) });
    // Earlier cards: about one active customer in 25 was warned in the last two months and has since added a new card.
    if (p.status !== "canceled" && i % 25 === 3 && p.customerSince.getTime() < today.getTime() - 90 * DAY) {
      evs.push({ person: i, type: "card_expiry_email", detail: brand(lc.cardExpiry.subject), at: new Date(today.getTime() - ((i * 7) % 58 + 1) * DAY - 5 * 3600_000) });
      evs.push({ person: i, type: "card_updated", detail: "New card added after the expiry reminder", at: new Date(today.getTime() - ((i * 7) % 58) * DAY - 3 * 3600_000) });
    }
    if (x.winbackSentAt) evs.push({ person: i, type: "winback_email", detail: brand(lc.winback.subject), at: x.winbackSentAt });
    if (p.downgradedAt) evs.push({ person: i, type: "downgraded", detail: `Moved from ${p.downgradedFrom} to ${p.plan}`, amountCents: p.mrrCents, currency: p.currency, at: p.downgradedAt });
  });

  const fl = demoFlows();
  for (const s of sessions) {
    const p = people[s.person]!;
    const offer = fl[s.flow]!.offers.find((o) => o.id === s.offerId);
    const completedAt = s.outcome ? new Date(s.startedAt.getTime() + 90_000) : null;
    evs.push({ person: s.person, type: "flow_opened", detail: `Flow "${fl[s.flow]!.name}"`, amountCents: p.mrrCents, currency: p.currency, at: s.startedAt });
    evs.push({ person: s.person, type: "survey_answered", detail: `${DEFAULT_REASONS.find((r) => r.id === s.reasonId)!.label}${s.feedback ? `: "${s.feedback}"` : ""}`, at: new Date(s.startedAt.getTime() + 40_000) });
    if (s.outcome === "saved") evs.push({ person: s.person, type: "saved", detail: `Accepted: ${offer?.title ?? s.offerKind}`, amountCents: p.mrrCents, currency: p.currency, at: completedAt! });
    if (s.outcome === "canceled") evs.push({ person: s.person, type: "canceled", detail: "Cancelled at period end", amountCents: p.mrrCents, currency: p.currency, at: completedAt! });
  }
  payments.forEach((pm, i) => {
    const p = people[pm.person]!;
    const amount = p.interval === "year" ? p.mrrCents * 12 : p.mrrCents;
    evs.push({ person: pm.person, type: "payment_failed", detail: `Invoice in_demo${5000 + i}: ${pm.reason}`, amountCents: amount, currency: p.currency, at: pm.failedAt });
    for (let e = 0; e < pm.emailsSent; e++) evs.push({ person: pm.person, type: "dunning_email", detail: `Email ${e + 1}: ${brand(DEFAULT_DUNNING[e]!.subject)}`, at: new Date(pm.failedAt.getTime() + DEFAULT_DUNNING[e]!.day * DAY + 3600_000) });
    if (pm.linkOpenedAt) evs.push({ person: pm.person, type: "update_card_opened", detail: "Opened the update-card link", at: pm.linkOpenedAt });
    if (pm.cardUpdatedAt) evs.push({ person: pm.person, type: "card_updated", detail: "New payment method; retrying open invoices", at: pm.cardUpdatedAt });
    if (pm.status === "recovered") {
      const why = demoAttribution(pm);
      evs.push({ person: pm.person, type: "payment_recovered", detail: `Invoice in_demo${5000 + i}: ${RECOVERY_CAUSE_LABELS[why.cause]}. ${why.evidence}.`, amountCents: amount, currency: p.currency, at: pm.resolvedAt! });
    }
    if (pm.status === "lost") evs.push({ person: pm.person, type: "subscription_ended", detail: "Ended after failed payments", at: pm.resolvedAt! });
  });
  const past = evs.filter((e) => e.at && e.at <= today);
  // A customer's last change: their newest event, else the day they signed up.
  const lastChange = people.map((p) => p.customerSince);
  for (const e of past) if (e.at! > lastChange[e.person]!) lastChange[e.person] = e.at!;

  const custRows: { id: number }[] = [];
  await insertAll(
    people.map((p, i) => ({
      workspaceId: wsId,
      stripeId: p.stripeId,
      name: p.name,
      email: p.email,
      plan: p.plan,
      priceId: p.priceId,
      interval: p.interval,
      mrrCents: p.mrrCents,
      currency: p.currency,
      customerSince: p.customerSince,
      status: p.status,
      cardExpMonth: p.cardExpMonth,
      cardExpYear: p.cardExpYear,
      pauseResumesAt: p.pauseResumesAt,
      discountEndsAt: p.discountEndsAt,
      canceledAt: p.canceledAt,
      updatedAt: lastChange[i]!,
      ...extra[i],
    })),
    1000,
    async (chunk) => custRows.push(...(await db.insert(customers).values(chunk).returning({ id: customers.id }))),
  );

  const sessionRows = sessions.map((s, i) => {
    const p = people[s.person]!;
    const offer = fl[s.flow]!.offers.find((o) => o.id === s.offerId);
    return {
      id: `demo_${String(i).padStart(27, "0")}`.slice(0, 32),
      workspaceId: wsId,
      flowId: flowRows[s.flow]!.id,
      customerId: custRows[s.person]!.id,
      subscriptionId: `sub_demo${1000 + s.person}`,
      locale: s.locale,
      mrrCents: p.mrrCents,
      keptMrrCents: s.outcome === "saved" ? keptAfter(offer, p.mrrCents) : null,
      keptShare: s.outcome === "saved" ? keptShare(offer, p.mrrCents, keptAfter(offer, p.mrrCents)) : s.outcome === "canceled" ? 0 : null,
      currency: p.currency,
      reasonId: s.reasonId,
      feedback: s.feedback,
      themes: tagFeedback(s.feedback),
      offerId: s.offerId,
      offerKind: s.offerKind,
      offerShown: Boolean(s.offerId) && s.outcome !== null,
      outcome: s.outcome,
      startedAt: s.startedAt,
      completedAt: s.outcome ? new Date(s.startedAt.getTime() + 90_000) : null,
    };
  });
  await insertAll(sessionRows, 800, (chunk) => db.insert(cancelSessions).values(chunk));

  const payRows = payments.map((pm, i) => {
    const p = people[pm.person]!;
    return {
      workspaceId: wsId,
      customerId: custRows[pm.person]!.id,
      invoiceId: `in_demo${5000 + i}`,
      amountCents: p.interval === "year" ? p.mrrCents * 12 : p.mrrCents,
      currency: p.currency,
      status: pm.status,
      failureReason: pm.reason,
      emailsSent: pm.emailsSent,
      lastEmailAt: new Date(pm.failedAt.getTime() + DEFAULT_DUNNING[Math.max(0, pm.emailsSent - 1)]!.day * DAY + 3600_000),
      failedAt: pm.failedAt,
      resolvedAt: pm.resolvedAt,
      linkOpenedAt: pm.linkOpenedAt ?? null,
      cardUpdatedAt: pm.cardUpdatedAt ?? null,
      ...(pm.status === "recovered" ? { recoveredBy: demoAttribution(pm).cause, recoveryEvidence: demoAttribution(pm).evidence } : {}),
    };
  });
  await insertAll(payRows, 800, (chunk) => db.insert(failedPayments).values(chunk));
  const moneyRows = demoMoney(people, sessions, today).map(({ person, ...m }) => ({ ...m, workspaceId: wsId, customerId: custRows[person]!.id }));
  await insertAll(moneyRows, 1000, (chunk) => db.insert(customerPayments).values(chunk));
  const eventRows = past.map(({ person, ...e }) => ({ ...e, workspaceId: wsId, customerId: custRows[person]!.id }));
  await insertAll(eventRows, 1500, (chunk) => db.insert(events).values(chunk));
  await seedPlatform(db, wsId, today, {
    sessions: sessionRows.map((s) => ({ ...s, customerId: s.customerId, themes: s.themes })),
    payments: payRows.map((p) => ({ ...p, resolvedAt: p.resolvedAt ?? null })),
    events: eventRows.map((e) => ({ type: e.type, at: e.at!, customerId: e.customerId, detail: e.detail })),
    customers: people.map((p, i) => ({ id: custRows[i]!.id, stripeId: p.stripeId, name: p.name, email: p.email, mrrCents: p.mrrCents, currency: p.currency })),
    rnd: prng(4242),
  });
  // Written last: a seed that stopped half-way runs again on the next start.
  await db.update(instance).set({ demoSeed: DEMO_SEED_VERSION }).where(eq(instance.id, 1));
}
