import { ALERT_KINDS, type AlertKind } from "@/db/schema";
import { formatMoney } from "@/lib/retention/mrr";

/*
 * Alert rules and their evaluation. Pure (tests/notify.test.ts): the cron job gathers AlertFacts per workspace,
 * evaluateAlerts says what fires, and each fired alert carries a dedup key that the sender claims once
 * (src/lib/notify/send.ts), so a condition that stays true is reported once, not every hour.
 */

export interface AlertDefault {
  title: string;
  /** What the rule watches, with {t} for the threshold. */
  describe: string;
  threshold: number | null;
  /** Shown next to the threshold input. */
  unit: string;
  min?: number;
  max?: number;
  step?: number;
}

export const ALERT_DEFAULTS: Record<AlertKind, AlertDefault> = {
  high_mrr_cancel: {
    title: "High-MRR customer cancelled",
    describe: "A customer paying at least {t} a month cancelled, in a cancel flow or in Stripe.",
    threshold: 250,
    unit: "per month",
    min: 1,
    max: 1_000_000,
    step: 1,
  },
  save_rate_drop: {
    title: "Save rate dropped",
    describe: "The save rate of the last 7 days fell below {t}% (once there are at least 10 decisions). Sent at most once a week.",
    threshold: 25,
    unit: "%",
    min: 1,
    max: 100,
    step: 1,
  },
  failed_payment_spike: {
    title: "Failed-payment spike",
    describe: "At least 3 failed payments in 24 hours, and {t}× the daily average of the 4 weeks before. Sent at most once a day.",
    threshold: 2,
    unit: "× average",
    min: 1,
    max: 50,
    step: 0.5,
  },
  webhook_silent: {
    title: "Stripe webhook silent",
    describe: "No Stripe webhook for {t} hours. Sent once per silence; a new event re-arms it.",
    // Three days, as Data health: a small account has quiet days, and 24 hours alerted on them.
    threshold: 72,
    unit: "hours",
    min: 1,
    max: 24 * 14,
    step: 1,
  },
  webhook_failed: {
    title: "Stripe event failed",
    describe: "A signed Stripe event could not be processed. Replay it from Data health once the cause is fixed.",
    threshold: null,
    unit: "",
  },
};

export interface RuleView {
  kind: AlertKind;
  enabled: boolean;
  threshold: number | null;
  slack: boolean;
  email: boolean;
}

/** Stored rules merged over the defaults, in a fixed order. */
export function rulesWithDefaults(rows: Partial<RuleView>[]): RuleView[] {
  return ALERT_KINDS.map((kind) => {
    const r = rows.find((x) => x.kind === kind);
    const d = ALERT_DEFAULTS[kind];
    return {
      kind,
      enabled: r?.enabled ?? true,
      threshold: d.threshold === null ? null : (r?.threshold ?? d.threshold),
      slack: r?.slack ?? true,
      email: r?.email ?? true,
    };
  });
}

export interface CancelFact {
  /** Stable id of the cancellation: "s<session id>" or "e<customer id>:<time>". */
  ref: string;
  customerId: number | null;
  name: string;
  /** MRR in the reporting currency (minor units); null when it has no exchange rate. */
  mrrCents: number | null;
  at: Date;
  via: "flow" | "stripe";
  reason?: string | null;
}

export interface AlertFacts {
  now: Date;
  /** Reporting currency. */
  currency: string;
  workspace: string;
  /** Cancellations of the last 48 hours. */
  cancels: CancelFact[];
  /** Decisions in cancel flows: the last 7 days and the 7 before. */
  week: { saved: number; canceled: number };
  prevWeek: { saved: number; canceled: number };
  failed24h: number;
  /** Failed payments in the 28 days before the last 24 hours. */
  failedPrev28d: number;
  lastWebhookAt: Date | null;
  /** A webhook secret is saved, or events have arrived before: silence means something. */
  webhookExpected: boolean;
  failedEvents: { eventId: string; type: string; error: string | null; receivedAt: Date }[];
}

export interface FiredAlert {
  kind: AlertKind;
  /** Unique per workspace: claimed before sending. */
  key: string;
  subject: string;
  text: string;
}

const DAY = 86_400_000;
const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** ISO week, "2026-W49" (weeks start on Monday, UTC). */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / DAY + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

const rate = (w: { saved: number; canceled: number }) => (w.saved + w.canceled ? w.saved / (w.saved + w.canceled) : null);

/** Which enabled rules fire for these facts. At most 5 failed-event alerts per run, so one bad deploy is not 100 messages. */
export function evaluateAlerts(rules: RuleView[], f: AlertFacts): FiredAlert[] {
  const out: FiredAlert[] = [];
  const on = (k: AlertKind) => rules.find((r) => r.kind === k && r.enabled);
  const money = (c: number) => formatMoney(c, f.currency, { compact: Math.abs(c) >= 10_000 });

  const high = on("high_mrr_cancel");
  if (high && high.threshold !== null) {
    const min = Math.round(high.threshold * 100);
    for (const c of f.cancels) {
      if (c.mrrCents === null || c.mrrCents < min) continue;
      out.push({
        kind: "high_mrr_cancel",
        key: `high_mrr_cancel:${c.ref}`,
        subject: `${c.name} cancelled (${money(c.mrrCents)}/mo)`,
        text: `${c.name} cancelled ${c.via === "flow" ? "in a cancel flow" : "in Stripe"}, losing ${money(c.mrrCents)} of MRR a month${c.reason ? `. Answer: ${c.reason}` : ""}.`,
      });
    }
  }

  const drop = on("save_rate_drop");
  const r = rate(f.week);
  if (drop && drop.threshold !== null && r !== null && f.week.saved + f.week.canceled >= 10 && r < drop.threshold / 100) {
    const before = rate(f.prevWeek);
    out.push({
      kind: "save_rate_drop",
      key: `save_rate_drop:${isoWeek(f.now)}`,
      subject: `Save rate ${pct(r)} this week, below ${drop.threshold}%`,
      text: `${f.week.saved} of ${f.week.saved + f.week.canceled} customers who decided in a cancel flow in the last 7 days stayed (${pct(r)})${before !== null ? `, against ${pct(before)} the 7 days before` : ""}. Why churn changed shows what moved.`,
    });
  }

  const spike = on("failed_payment_spike");
  if (spike && spike.threshold !== null) {
    const avg = f.failedPrev28d / 28;
    if (f.failed24h >= 3 && f.failed24h >= spike.threshold * avg) {
      out.push({
        kind: "failed_payment_spike",
        key: `failed_payment_spike:${iso(f.now)}`,
        subject: `${f.failed24h} failed payments in 24 hours`,
        text: `${f.failed24h} payments failed in the last 24 hours, against ${Math.round(avg * 10) / 10} a day over the 4 weeks before. Check Stripe for a card network or pricing problem.`,
      });
    }
  }

  const silent = on("webhook_silent");
  if (silent && silent.threshold !== null && f.webhookExpected && f.lastWebhookAt) {
    const hours = (f.now.getTime() - f.lastWebhookAt.getTime()) / 3_600_000;
    if (hours >= silent.threshold) {
      out.push({
        kind: "webhook_silent",
        key: `webhook_silent:${f.lastWebhookAt.toISOString()}`,
        subject: `No Stripe webhook for ${Math.floor(hours)} hours`,
        text: `The last Stripe event arrived ${f.lastWebhookAt.toISOString().slice(0, 16).replace("T", " ")} UTC. Failed payments and cancellations made in Stripe are not recorded until it is fixed: check the endpoint and its signing secret in Stripe.`,
      });
    }
  }

  const failed = on("webhook_failed");
  if (failed) {
    for (const e of f.failedEvents.slice(0, 5)) {
      out.push({
        kind: "webhook_failed",
        key: `webhook_failed:${e.eventId}`,
        subject: `Stripe event ${e.type} failed`,
        // Not the error text: it can quote database queries and customer values. Data health shows it to the team.
        text: `${e.type} (${e.eventId}) could not be processed. Data health shows the error; replay it there once the cause is fixed.`,
      });
    }
  }
  return out;
}

/** "{t}" in a rule's description, filled with its threshold (money for the MRR rule). */
export function describeRule(kind: AlertKind, threshold: number | null, currency: string): string {
  const d = ALERT_DEFAULTS[kind];
  const t = threshold === null ? "" : kind === "high_mrr_cancel" ? formatMoney(Math.round(threshold * 100), currency, { compact: threshold >= 100 }) : String(threshold);
  return d.describe.replace("{t}", t);
}
