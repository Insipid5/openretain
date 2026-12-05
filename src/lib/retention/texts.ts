import type { DunningStep, FlowTexts, LifecycleSettings, Offer, Reason } from "@/db/schema";

export const DEFAULT_TEXTS: FlowTexts = {
  title: "Before you go",
  question: "What is the main reason you are cancelling?",
  followUpLabel: "Anything we could have done better? (optional)",
  keepButton: "Keep my subscription",
  cancelButton: "Cancel subscription",
  savedMessage: "Done. Thank you for staying with us.",
  canceledMessage: "Your subscription is cancelled. It stays active until the end of the billing period.",
};

export const DEFAULT_OFFERS: Offer[] = [
  { id: "discount", kind: "discount", title: "Stay for 30% off", body: "Keep everything you have now for 30% less for the next 3 months.", percentOff: 30, durationMonths: 3 },
  { id: "pause", kind: "pause", title: "Pause instead", body: "Take a break: no charges for 2 months, your data stays as it is.", pauseMonths: 2 },
  { id: "contact", kind: "contact", title: "Talk to the founder", body: "Missing something? Book 15 minutes and tell us what you need.", contactUrl: "https://example.com/book" },
];

export const DEFAULT_REASONS: Reason[] = [
  { id: "price", label: "It is too expensive", offerId: "discount" },
  { id: "not-using", label: "I am not using it enough", offerId: "pause" },
  { id: "missing", label: "It is missing a feature I need", offerId: "contact", followUp: true },
  { id: "switching", label: "I am switching to another tool", offerId: "discount", followUp: true },
  { id: "temporary", label: "I only needed it for a project", offerId: "pause" },
  { id: "other", label: "Something else", offerId: "none", followUp: true },
];

export const DEFAULT_DUNNING: DunningStep[] = [
  { day: 0, subject: "Your payment didn't go through", body: "Hi {name},\n\nWe couldn't charge your card for {amount}. It happens: cards expire and banks block charges.\n\nUpdate your card here and we'll retry right away:\n{link}\n\nThanks,\n{brand}" },
  { day: 3, subject: "Reminder: update your card to keep {brand}", body: "Hi {name},\n\nYour last payment of {amount} is still open. Update your card in one minute:\n{link}\n\n{brand}" },
  { day: 7, subject: "Your {brand} account will be paused soon", body: "Hi {name},\n\nWe've tried a few times but the payment of {amount} still fails. Update your card to keep your account active:\n{link}\n\n{brand}" },
];

/**
 * Lifecycle emails beyond dunning. Placeholders: {name} {brand} {link} {date}, and {unsubscribe} and {address} in the
 * win-back email: it is marketing to a former customer, so it carries a one-click unsubscribe link and the sender's
 * postal address (each added at the end when the template has none).
 */
export const DEFAULT_LIFECYCLE: LifecycleSettings = {
  // All three start off: connecting Stripe imports every customer, and nobody is emailed until an admin turns an email
  // on under Emails (which shows how many customers it would reach on the next run).
  cardExpiry: {
    enabled: false,
    days: 14,
    subject: "Your card for {brand} expires soon",
    body: "Hi {name},\n\nThe card we charge for {brand} expires on {date}. Add a new one now so nothing gets interrupted:\n{link}\n\nThanks,\n{brand}",
  },
  pauseEnding: {
    enabled: false,
    days: 3,
    subject: "Your {brand} pause ends on {date}",
    body: "Hi {name},\n\nWelcome back soon: your paused subscription resumes on {date} and billing starts again then. Check that your card is up to date:\n{link}\n\n{brand}",
  },
  winback: {
    enabled: false,
    days: 30,
    subject: "Come back to {brand}?",
    body: "Hi {name},\n\nYou left {brand} on {date}. A lot has changed since, and we'd love to have you back. Here is an offer to make it easy:\n{link}\n\n{brand}, {address}\n\nNot interested? Unsubscribe from these emails: {unsubscribe}",
    percentOff: 30,
    durationMonths: 3,
  },
};

/**
 * The workspace's lifecycle emails with every missing key filled from the defaults. Card-expiry and pause emails are on
 * only when an admin turned them on (turnedOnAt): in 0.1.0 they defaulted to on and every save stored `enabled: true`,
 * so a saved flag alone is not a choice. The win-back email always needed one, so its saved flag counts.
 */
export function lifecycleOf(saved: Partial<LifecycleSettings> | null | undefined): LifecycleSettings {
  const s = saved ?? {};
  const chosen = (e: Partial<LifecycleSettings["cardExpiry"]> | undefined) => Boolean(e?.enabled && e.turnedOnAt);
  return {
    cardExpiry: { ...DEFAULT_LIFECYCLE.cardExpiry, ...s.cardExpiry, enabled: chosen(s.cardExpiry) },
    pauseEnding: { ...DEFAULT_LIFECYCLE.pauseEnding, ...s.pauseEnding, enabled: chosen(s.pauseEnding) },
    winback: { ...DEFAULT_LIFECYCLE.winback, ...s.winback },
  };
}

/** The win-back body with the sender's postal address and the unsubscribe link, each added at the end when missing. */
export function winbackBody(body: string): string {
  let b = body;
  if (!b.includes("{address}")) b = `${b.trimEnd()}\n\n{brand}, {address}`;
  if (!b.includes("{unsubscribe}")) b = `${b.trimEnd()}\n\nNot interested? Unsubscribe from these emails: {unsubscribe}`;
  return b;
}

/** Keys a translation can override: texts, reason labels and offer titles/bodies. */
export function translationKeys(reasons: Reason[], offers: Offer[]): string[] {
  return [
    ...Object.keys(DEFAULT_TEXTS),
    ...reasons.map((r) => `reason.${r.id}`),
    ...offers.flatMap((o) => [`offer.${o.id}.title`, `offer.${o.id}.body`]),
  ];
}

export interface FlowContent {
  texts: FlowTexts;
  reasons: Reason[];
  offers: Offer[];
}

/** The flow in one language: the translation where it has a key, the base text otherwise. */
export function localize(
  base: { texts: FlowTexts; reasons: Reason[]; offers: Offer[]; translations: Record<string, Record<string, string>> },
  locale: string,
): FlowContent {
  const tr = base.translations[locale] ?? base.translations[locale.split("-")[0] ?? ""] ?? {};
  const t = (key: string, fallback: string) => (tr[key]?.trim() ? tr[key]! : fallback);
  const texts = Object.fromEntries(Object.entries({ ...DEFAULT_TEXTS, ...base.texts }).map(([k, v]) => [k, t(k, v)])) as unknown as FlowTexts;
  return {
    texts,
    reasons: base.reasons.map((r) => ({ ...r, label: t(`reason.${r.id}`, r.label) })),
    offers: base.offers.map((o) => ({ ...o, title: t(`offer.${o.id}.title`, o.title), body: t(`offer.${o.id}.body`, o.body) })),
  };
}

/** Picks the best locale the flow has for an Accept-Language header or ?locale=. */
export function pickLocale(available: string[], wanted: string | null | undefined): string {
  const have = new Set(["en", ...available]);
  for (const part of (wanted ?? "").split(",")) {
    const tag = part.split(";")[0]!.trim().toLowerCase();
    if (!tag) continue;
    if (have.has(tag)) return tag;
    const short = tag.split("-")[0]!;
    if (have.has(short)) return short;
  }
  return "en";
}

/** Fills {name} {amount} {link} {brand} in a dunning email. */
export function fillTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k]! : m));
}

/**
 * Which dunning step is due, given days since the failure, emails already sent and days since the last one. Steps keep
 * their spacing also when the job catches up (it was down, or the failure was recorded late): step 2 of days 0 / 3 / 7
 * waits 3 days after step 1 went out, so a customer never gets the reminder an hour after the first email.
 */
export function dueStep(steps: DunningStep[], daysSinceFailure: number, emailsSent: number, daysSinceLastEmail: number | null = null): number | null {
  const sorted = [...steps].sort((a, b) => a.day - b.day);
  const next = sorted[emailsSent];
  if (!next) return null;
  if (daysSinceFailure < next.day) return null;
  const prev = sorted[emailsSent - 1];
  if (prev && daysSinceLastEmail !== null && daysSinceLastEmail < next.day - prev.day) return null;
  return emailsSent;
}

/** Human summary of an offer, for tables and Slack. */
export function offerSummary(o: Pick<Offer, "kind" | "percentOff" | "durationMonths" | "pauseMonths" | "priceLabel" | "priceId" | "trialDays">): string {
  switch (o.kind) {
    case "discount":
      return `${o.percentOff ?? 0}% off for ${o.durationMonths ?? 1} month${(o.durationMonths ?? 1) === 1 ? "" : "s"}`;
    case "pause":
      return `Pause ${o.pauseMonths ?? 1} month${(o.pauseMonths ?? 1) === 1 ? "" : "s"}`;
    case "switch_plan":
      return `Switch to ${o.priceLabel || o.priceId || "another plan"}`;
    case "extend_trial":
      return `${o.trialDays ?? 14} more trial days`;
    case "contact":
      return "Talk to us";
  }
}
