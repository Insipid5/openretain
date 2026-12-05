import { boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/*
 * Decided before v1 (OpenMargin reworked schema and auth twice by adding these late):
 * team logins with roles and 2FA, workspaces (one per store/client/team; WORKSPACES=multi lets the
 * owner add more), a currency per workspace and per connection, and install-wide settings.
 * Every domain table carries workspace_id; every loader filters by the viewer's workspace.
 */

export const ROLES = ["owner", "admin", "viewer"] as const;
export type Role = (typeof ROLES)[number];

/** Install-wide settings: one row, id 1. */
export const instance = pgTable("instance", {
  id: integer("id").primaryKey().default(1),
  /** Default theme for browsers that have not picked one. Null: DEFAULT_THEME env, else the first theme. */
  theme: text("theme"),
  /** Currency of cross-workspace reports. */
  reportingCurrency: text("reporting_currency").notNull().default("USD"),
  /** Value of 1 unit of each currency in `fxBase`, e.g. { EUR: 1.08 } with fxBase USD. */
  fxRates: jsonb("fx_rates").$type<Record<string, number>>().notNull().default({}),
  fxBase: text("fx_base"),
  /** "manual" or "ecb", and the reference date (YYYY-MM-DD). */
  fxSource: text("fx_source"),
  fxDate: text("fx_date"),
  /** Demo installs only: the version of the demo data in the database (DEMO_SEED_VERSION); a new one re-seeds. */
  demoSeed: text("demo_seed"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workspaces = pgTable("workspaces", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  currency: text("currency").notNull().default("USD"),
  timezone: text("timezone").notNull().default("UTC"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Team members. The first (the owner) is created by the first sign-in with ADMIN_PASSWORD. */
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  /** Lower case. */
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  /** scrypt hash with its parameters (src/lib/password.ts). */
  passwordHash: text("password_hash").notNull(),
  /** AES-256-GCM ciphertext of the base32 TOTP secret, while 2FA is being set up or on. */
  totpSecret: text("totp_secret"),
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  /** Last accepted TOTP step, so a code works once. */
  totpLastStep: integer("totp_last_step"),
  /** SHA-256 hashes of unused recovery codes. */
  recoveryCodes: jsonb("recovery_codes").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
});

/** Role per workspace. The owner of the install is owner of every workspace. */
export const memberships = pgTable(
  "memberships",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    role: text("role", { enum: ROLES }).notNull(),
    /** Per-member opt-ins (each member sets their own on the Digest & alerts page). */
    weeklyDigest: boolean("weekly_digest").notNull().default(false),
    alertEmails: boolean("alert_emails").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.userId, t.workspaceId] })],
);

/** Browser sessions: the cookie holds a random token, only its SHA-256 is stored. Deleting the row signs that browser out. */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    workspaceId: integer("workspace_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Single-use, expiring invitation links; only a hash of the token is stored. */
export const invites = pgTable("invites", {
  id: serial("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  email: text("email"),
  workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["admin", "viewer"] }).notNull(),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

/** Sign-ins and every change to settings, connections and the team. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    userId: integer("user_id"),
    actor: text("actor"),
    workspaceId: integer("workspace_id"),
    action: text("action").notNull(),
    detail: text("detail"),
  },
  (t) => [index("audit_log_at_idx").on(t.at)],
);

/**
 * Third-party accounts, one per provider per workspace. Non-secret values (shop domain, account id,
 * region) are kept as typed so a reconnect never asks for them again; secrets are one AES-256-GCM
 * blob and are never sent to the browser (the form shows "•••• saved" and keeps them when left empty).
 */
export const connections = pgTable(
  "connections",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    values: jsonb("values").$type<Record<string, string>>().notNull().default({}),
    secretsEncrypted: text("secrets_encrypted"),
    /** Currency the provider reports in (read from the API on connect and on every sync). */
    currency: text("currency"),
    status: text("status").notNull().default("saved"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("connections_ws_provider_idx").on(t.workspaceId, t.provider)],
);

/* ------------------------------------------------------------------------------------------------------------
 * OpenRetain domain. Money is stored in minor units (cents) with its currency. Every table carries workspace_id.
 * ---------------------------------------------------------------------------------------------------------- */

export const OFFER_KINDS = ["discount", "pause", "switch_plan", "extend_trial", "contact"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];

export interface Offer {
  id: string;
  kind: OfferKind;
  title: string;
  body: string;
  /** discount */
  percentOff?: number;
  durationMonths?: number;
  /** pause */
  pauseMonths?: number;
  /** switch_plan: the Stripe price to move to */
  priceId?: string;
  priceLabel?: string;
  /** extend_trial */
  trialDays?: number;
  /** contact */
  contactUrl?: string;
}

/** Reason.offerId value that lets the server pick among `candidates` with Thompson sampling. */
export const ADAPTIVE = "adaptive";

export interface Reason {
  id: string;
  label: string;
  /** Offer shown after this answer; empty = the flow's default offer. "none" = no offer. "adaptive" = the best of `candidates`. */
  offerId?: string;
  /** With offerId "adaptive": 2-4 offer ids the server chooses between (Thompson sampling on past accepts and declines). */
  candidates?: string[];
  /** Ask for a free-text answer after this choice. */
  followUp?: boolean;
}

export interface Segment {
  /** Stripe price ids or product names; empty = any plan. */
  plans?: string[];
  intervals?: ("month" | "year")[];
  /** In whole currency units per month. */
  minMrr?: number;
  maxMrr?: number;
  minTenureDays?: number;
  maxTenureDays?: number;
}

export interface FlowTexts {
  title: string;
  question: string;
  followUpLabel: string;
  keepButton: string;
  cancelButton: string;
  savedMessage: string;
  canceledMessage: string;
}

/** A cancel flow: exit survey, offers per answer, segment. Two active flows on the same segment = an A/B test. */
export const flows = pgTable(
  "flows",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: text("status", { enum: ["active", "draft"] }).notNull().default("draft"),
    /** Traffic share when several active flows match the same customer (A/B test). */
    weight: integer("weight").notNull().default(50),
    segment: jsonb("segment").$type<Segment>().notNull().default({}),
    texts: jsonb("texts").$type<FlowTexts>().notNull(),
    reasons: jsonb("reasons").$type<Reason[]>().notNull().default([]),
    offers: jsonb("offers").$type<Offer[]>().notNull().default([]),
    defaultOfferId: text("default_offer_id"),
    /** locale -> key -> text, e.g. { de: { "title": "...", "reason.price": "...", "offer.d20.title": "..." } } */
    translations: jsonb("translations").$type<Record<string, Record<string, string>>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("flows_ws_idx").on(t.workspaceId)],
);

/** Stripe customers: imported (src/lib/retention/sync.ts), or seen through a cancel flow or a Stripe webhook. */
export const customers = pgTable(
  "customers",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    stripeId: text("stripe_id").notNull(),
    email: text("email"),
    name: text("name"),
    plan: text("plan"),
    /** Stripe price id of the subscription (win-back checkout offers the same price again). */
    priceId: text("price_id"),
    interval: text("interval"),
    mrrCents: integer("mrr_cents").notNull().default(0),
    currency: text("currency").notNull().default("USD"),
    status: text("status").notNull().default("active"),
    customerSince: timestamp("customer_since", { withTimezone: true }),
    /** Default card's expiry (from Stripe's default payment method). */
    cardExpMonth: integer("card_exp_month"),
    cardExpYear: integer("card_exp_year"),
    /** pause_collection.resumes_at of the subscription, while paused. */
    pauseResumesAt: timestamp("pause_resumes_at", { withTimezone: true }),
    /** When the subscription's discount ends (Discount.end), if it has one. */
    discountEndsAt: timestamp("discount_ends_at", { withTimezone: true }),
    /** When the subscription ended (customer.subscription.deleted). */
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    /*
     * Usage and health signals your product posts (POST /api/v1/customers/:id/signals, docs/api.md); optional inputs
     * of the at-risk score. Each is null until posted; signals older than 45 days are ignored.
     */
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }),
    /** Change in usage over your own window, -1 to 1 (-0.4: down 40%). */
    usageTrend: doublePrecision("usage_trend"),
    /** Your own health score, 0 (worst) to 100. */
    healthScore: integer("health_score"),
    /** When the signals were last posted. */
    signalsAt: timestamp("signals_at", { withTimezone: true }),
    /* Lifecycle email claims: each is set by a conditional update BEFORE the email is sent, so overlapping cron runs send once. */
    /** "YYYY-MM" of the card expiry the expiry email was sent for. */
    cardNoticeFor: text("card_notice_for"),
    cardNoticeAt: timestamp("card_notice_at", { withTimezone: true }),
    /** SHA-256 of the update-card token in the card-expiry and pause emails. */
    cardLinkHash: text("card_link_hash"),
    /** The pause end the reminder was sent for. */
    pauseNoticeFor: timestamp("pause_notice_for", { withTimezone: true }),
    winbackSentAt: timestamp("winback_sent_at", { withTimezone: true }),
    /** SHA-256 of the signed comeback link in the win-back email. */
    winbackLinkHash: text("winback_link_hash"),
    /** The one-customer comeback coupon, reused by every open of the comeback link. */
    winbackCouponId: text("winback_coupon_id"),
    /** Set by the unsubscribe link in marketing emails (win-back): no marketing email is sent while it is set. */
    marketingOptOutAt: timestamp("marketing_opt_out_at", { withTimezone: true }),
    /** Quantity of the subscription item (win-back checkout restarts the same quantity). */
    quantity: integer("quantity").notNull().default(1),
    /** The subscription whose end made this customer canceled (customer.subscription.deleted). */
    endedSubscriptionId: text("ended_subscription_id"),
    /**
     * When this row was last read from the Stripe API (cancel flow, webhook re-read, import): a slower read made before it
     * never overwrites it. Event times are kept apart, in stripeEventAt.
     */
    stripeStateAt: timestamp("stripe_state_at", { withTimezone: true }),
    /**
     * The `created` time (Unix seconds) of the last Stripe event applied per kind of fact: "sub" (subscription events),
     * "card" (payment-method events), "discount" (discount events). An event is stale only when it is older than the
     * last one of its own kind, in whole seconds (an event of the same second is applied).
     */
    stripeEventAt: jsonb("stripe_event_at").$type<Record<string, number>>().notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("customers_ws_stripe_idx").on(t.workspaceId, t.stripeId)],
);

export const OUTCOMES = ["saved", "canceled", "abandoned"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** One visit to a cancel flow. The id is a random token: it is the only credential of the public flow page. */
export const cancelSessions = pgTable(
  "cancel_sessions",
  {
    id: text("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    flowId: integer("flow_id").references(() => flows.id, { onDelete: "set null" }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    subscriptionId: text("subscription_id"),
    /** The subscription schedule managing that subscription: price and trial offers are not shown, a cancel releases it first. */
    subscriptionScheduleId: text("subscription_schedule_id"),
    /** The subscription has a usage-based (metered) item: pause, plan switch and longer trial offers are not shown (docs/b2b.md). */
    metered: boolean("metered").notNull().default(false),
    locale: text("locale").notNull().default("en"),
    mrrCents: integer("mrr_cents").notNull().default(0),
    /** MRR still billed right after the accepted offer (discounted price, new plan); null until saved. */
    keptMrrCents: integer("kept_mrr_cents"),
    /**
     * Share of 12 months of this customer's revenue the decision keeps (adaptive offers' reward): 0 for a cancel,
     * 1 − cost of the offer for a save (30% off for 3 months keeps 1 − 0.3 × 3 / 12 = 0.925). Null for older rows.
     */
    keptShare: doublePrecision("kept_share"),
    currency: text("currency").notNull().default("USD"),
    reasonId: text("reason_id"),
    feedback: text("feedback"),
    themes: jsonb("themes").$type<string[]>().notNull().default([]),
    offerId: text("offer_id"),
    offerKind: text("offer_kind"),
    offerShown: boolean("offer_shown").notNull().default(false),
    outcome: text("outcome", { enum: OUTCOMES }),
    test: boolean("test").notNull().default(false),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** The nonce of the signed link token that opened it: one link opens one session (replay protection). */
    linkNonce: text("link_nonce"),
    /** Opened in shadow mode: the decision was recorded, nothing was written to Stripe. */
    shadow: boolean("shadow").notNull().default(false),
    /** In the cancel holdout group (src/lib/retention/holdout.ts): shown no offer, to measure what offers add. */
    holdout: boolean("holdout").notNull().default(false),
  },
  (t) => [index("cancel_sessions_ws_idx").on(t.workspaceId, t.startedAt), uniqueIndex("cancel_sessions_nonce_idx").on(t.workspaceId, t.linkNonce)],
);

/**
 * Addresses OpenRetain no longer emails (install-wide, like the mail sender): a hard bounce or a spam complaint reported
 * by the mail provider's webhook (src/lib/mail-events.ts). Recovery and lifecycle emails skip them.
 */
export const emailSuppressions = pgTable("email_suppressions", {
  id: serial("id").primaryKey(),
  /** Lower case. */
  email: text("email").notNull().unique(),
  reason: text("reason", { enum: ["bounce", "complaint"] }).notNull(),
  provider: text("provider").notNull(),
  detail: text("detail"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Delivery reports from the mail provider (delivered, bounced, complained), kept 90 days for the deliverability figures. */
export const mailEvents = pgTable(
  "mail_events",
  {
    id: serial("id").primaryKey(),
    provider: text("provider").notNull(),
    type: text("type", { enum: ["delivered", "bounce", "soft_bounce", "complaint"] }).notNull(),
    email: text("email").notNull(),
    /** The provider's id of the report, so a resent webhook counts once. */
    providerId: text("provider_id"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("mail_events_provider_id_idx").on(t.provider, t.providerId), index("mail_events_at_idx").on(t.at)],
);

/**
 * Money Stripe collected from or returned to a customer: paid invoices (invoice.paid, amount_paid) and refunds
 * (charge.refunded, the charge's amount_refunded so far). Feeds the realized revenue of saves (realized.ts).
 */
export const customerPayments = pgTable(
  "customer_payments",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["paid", "refund"] }).notNull(),
    /** The invoice id (paid) or the charge id (refund). */
    stripeId: text("stripe_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("USD"),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("customer_payments_ws_kind_id_idx").on(t.workspaceId, t.kind, t.stripeId), index("customer_payments_customer_idx").on(t.customerId)],
);

/** Failed invoices and their recovery. */
export const failedPayments = pgTable(
  "failed_payments",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    invoiceId: text("invoice_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("USD"),
    status: text("status", { enum: ["open", "recovered", "lost"] }).notNull().default("open"),
    failureReason: text("failure_reason"),
    /** The invoice's collection_method: a send_invoice invoice is never charged by the card-update retry. */
    collectionMethod: text("collection_method"),
    emailsSent: integer("emails_sent").notNull().default(0),
    lastEmailAt: timestamp("last_email_at", { withTimezone: true }),
    /** SHA-256 of the update-card link token. */
    linkHash: text("link_hash"),
    failedAt: timestamp("failed_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    /** First open of the update-card link while this invoice was open. */
    linkOpenedAt: timestamp("link_opened_at", { withTimezone: true }),
    /** A new card was added while this invoice was open (OpenRetain retried it then). */
    cardUpdatedAt: timestamp("card_updated_at", { withTimezone: true }),
    /** Why it was recovered (src/lib/retention/recovery.ts): openretain, stripe_retry or other. Null while open or lost. */
    recoveredBy: text("recovered_by"),
    /** What happened before the payment, in one line ("2 emails sent, update-card link opened, then paid"). */
    recoveryEvidence: text("recovery_evidence"),
    /** In the recovery holdout group: no OpenRetain email, banner or card-update retry (Stripe's retries continue). */
    holdout: boolean("holdout").notNull().default(false),
  },
  (t) => [uniqueIndex("failed_payments_ws_invoice_idx").on(t.workspaceId, t.invoiceId), index("failed_payments_status_idx").on(t.status)],
);

/** Customer timeline. */
export const events = pgTable(
  "events",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    detail: text("detail"),
    amountCents: integer("amount_cents"),
    currency: text("currency"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("events_customer_idx").on(t.customerId, t.at), index("events_ws_idx").on(t.workspaceId, t.at)],
);

/** One lifecycle email: on/off, how many days before (card expiry, pause end) or after (cancellation), and its template. */
export interface LifecycleEmail {
  enabled: boolean;
  /**
   * When an admin turned this email on (ISO time). Card-expiry and pause emails only go out with it: an install that
   * never chose them (new, or upgraded from 0.1.0, where they defaulted to on) keeps them off.
   */
  turnedOnAt?: string;
  days: number;
  subject: string;
  body: string;
}

export interface LifecycleSettings {
  cardExpiry: LifecycleEmail;
  pauseEnding: LifecycleEmail;
  /** Win-back: {link} is `url` when set, else a signed link to a Stripe Checkout for the old price with `percentOff` off. */
  winback: LifecycleEmail & { url?: string; percentOff?: number; durationMonths?: number; /** The sender's postal address, required in marketing email (CAN-SPAM). */ address?: string };
}

/** Features that can be switched off on their own (Safety page, or OPENRETAIN_KILL for the whole install). */
export const KILL_SWITCHES = ["cancelFlow", "cancelOffers", "recoveryEmails", "paymentBanner", "lifecycleEmails"] as const;
export type KillSwitch = (typeof KILL_SWITCHES)[number];

/** Server-side limits on who gets a save offer and what one may give away (src/lib/retention/guardrails.ts). */
export interface Guardrails {
  /** Days before the same customer may get a discount, pause or longer trial again (default 365). */
  cooldownDays?: number;
  /** Customers younger than this (days since their subscription started) get no offer. */
  minTenureDays?: number;
  /** Only customers on these plans (plan names or price ids) get offers; empty: every plan. */
  plans?: string[];
  /** Only subscriptions with at least this MRR (cents) get offers. */
  minMrrCents?: number;
  /** Discount offers above this percentage are never shown (nor accepted). */
  maxPercentOff?: number;
  /** Discount offers longer than this (months) are never shown (nor accepted). */
  maxDiscountMonths?: number;
}

export interface SafetySettings {
  /**
   * Measurement: the months over which an offer's cost is weighed against the MRR it keeps (adaptive offers' reward,
   * the projected stay of saves). 3 to 36; unset means 12 (bandit.ts VALUE_HORIZON_MONTHS).
   */
  valueHorizonMonths?: number;
  /** Read-only: flows run and every decision is recorded, but nothing is written to Stripe and no customer email is sent. */
  shadowMode?: boolean;
  /** Kill switches: true turns that feature off. */
  off?: Partial<Record<KillSwitch, boolean>>;
  /** Where customers cancel when OpenRetain cannot (your Stripe customer portal link or your own page). */
  fallbackUrl?: string;
  guardrails?: Guardrails;
  /** Randomized holdout groups, in percent (0-50): cancel sessions shown no offer, failed payments sent no OpenRetain email. */
  holdout?: { cancelPct?: number; recoveryPct?: number };
}

export interface DunningStep {
  /** Days after the first failed charge. */
  day: number;
  subject: string;
  body: string;
}

/** Per-workspace product settings (one row per workspace). */
export const retentionSettings = pgTable("retention_settings", {
  workspaceId: integer("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  /** Public id used by the embed script and hosted links. Rotating it invalidates every signed link. */
  publicId: text("public_id").notNull().unique(),
  brandName: text("brand_name").notNull().default(""),
  accent: text("accent"),
  supportEmail: text("support_email"),
  /** Show "Cancel subscription" on every step (click-to-cancel rules). */
  oneClickCancel: boolean("one_click_cancel").notNull().default(true),
  poweredBy: boolean("powered_by").notNull().default(true),
  dunningEnabled: boolean("dunning_enabled").notNull().default(true),
  dunningSteps: jsonb("dunning_steps").$type<DunningStep[]>().notNull().default([]),
  /** Card-expiry, pause-ending and win-back emails; missing keys fall back to DEFAULT_LIFECYCLE (texts.ts). */
  lifecycle: jsonb("lifecycle").$type<Partial<LifecycleSettings>>().notNull().default({}),
  /** Also post the weekly digest to the workspace's Slack connection. */
  digestSlack: boolean("digest_slack").notNull().default(false),
  /**
   * Accept the legacy customer hash (an HMAC of the customer id alone, no expiry) next to signed link tokens.
   * Deprecated and off for workspaces made from 0.3.0 on (migration 0013 keeps the value of existing ones); removal is
   * planned for 0.4.0 (docs/security-review.md, "Customer links").
   */
  legacyHashes: boolean("legacy_hashes").notNull().default(false),
  /** The last time a legacy hash opened a flow or the banner (at most hourly), so the Install page can say whether it is still in use. */
  legacyHashUsedAt: timestamp("legacy_hash_used_at", { withTimezone: true }),
  /** Version of the embed secret (0: the original one). Rotating the secret bumps it and keeps the previous one valid until previousKeyUntil. */
  embedKeyVersion: integer("embed_key_version").notNull().default(0),
  /** Shadow mode, kill switches, the fallback cancel URL, offer guardrails and holdout groups (src/lib/retention/safety.ts). */
  safety: jsonb("safety").$type<SafetySettings>().notNull().default({}),
  previousKeyUntil: timestamp("previous_key_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------------------------------------------------------------------
 * Platform: read API tokens, the Stripe webhook log, alert rules and every digest/alert message sent.
 * ---------------------------------------------------------------------------------------------------------- */

/** Read-only API and MCP tokens, one workspace each. Only a SHA-256 of the token is stored; it is shown once. */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** The first characters ("or_AbC1x…"), so a token can be recognised in the list. */
    prefix: text("prefix").notNull(),
    /** Null in open mode (no accounts). A token stops working when its creator is no longer an owner or admin here. */
    createdBy: integer("created_by"),
    /**
     * Comma-separated scopes (src/lib/api/tokens.ts SCOPES). New tokens: metrics:read unless more is chosen. Migration
     * 0014 gave tokens that existed before scopes "metrics:read,customers:read", so they keep reading what they could.
     */
    scopes: text("scopes").notNull().default("metrics:read"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("api_tokens_ws_idx").on(t.workspaceId)],
);

export const WEBHOOK_STATUSES = ["processed", "ignored", "failed"] as const;
export type WebhookStatus = (typeof WEBHOOK_STATUSES)[number];

/**
 * Every signed Stripe event, once per event id (a Stripe retry updates the row). The payload is kept only while an
 * event has failed, so it can be replayed from Data health; processed events keep type, result and times only.
 */
export const stripeEvents = pgTable(
  "stripe_events",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    /** The event's own `created` time in Stripe (a replay compares it with newer events of the same customer). */
    eventCreatedAt: timestamp("event_created_at", { withTimezone: true }),
    /** The Stripe customer the event is about, when it names one. */
    customerRef: text("customer_ref"),
    status: text("status", { enum: WEBHOOK_STATUSES }).notNull(),
    /** What the handler did ("failed payment recorded", "ignored: no customer"). */
    result: text("result"),
    error: text("error"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    /** Deliveries of this event id: Stripe's retries plus replays. */
    attempts: integer("attempts").notNull().default(1),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    replayedAt: timestamp("replayed_at", { withTimezone: true }),
    /** "ok" or "failed" after a replay from Data health. */
    replayStatus: text("replay_status"),
  },
  (t) => [uniqueIndex("stripe_events_ws_event_idx").on(t.workspaceId, t.eventId), index("stripe_events_ws_received_idx").on(t.workspaceId, t.receivedAt)],
);

export const ALERT_KINDS = ["high_mrr_cancel", "save_rate_drop", "failed_payment_spike", "webhook_silent", "webhook_failed"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

/** Alert rules per workspace. A missing row means the defaults in src/lib/notify/alerts.ts. */
export const alertRules = pgTable(
  "alert_rules",
  {
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ALERT_KINDS }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    threshold: doublePrecision("threshold"),
    slack: boolean("slack").notNull().default(true),
    email: boolean("email").notNull().default(true),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.kind] })],
);

export interface Delivery {
  channel: "email" | "slack";
  /** An email address, or "Slack". */
  to: string;
  ok: boolean;
  error?: string;
}

/**
 * Weekly digests, alerts and test messages. `dedupKey` is unique per workspace and is claimed by the insert BEFORE
 * anything is sent ("digest:2026-W49", "webhook_silent:<last event time>"), so overlapping cron runs and a condition
 * that stays true never send the same message twice. A message whose every delivery failed may be retried twice.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["digest", "alert", "test"] }).notNull(),
    alertKind: text("alert_kind"),
    dedupKey: text("dedup_key").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    /** sending, sent, partial (some deliveries failed), failed, skipped (nowhere to send it). */
    status: text("status").notNull().default("sending"),
    deliveries: jsonb("deliveries").$type<Delivery[]>().notNull().default([]),
    attempts: integer("attempts").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** When a run last claimed it: a message left `sending` for ten minutes (a crash) is handed out again. */
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("notifications_ws_key_idx").on(t.workspaceId, t.dedupKey), index("notifications_ws_created_idx").on(t.workspaceId, t.createdAt)],
);

/**
 * The Stripe customer import, one row per workspace. A pass pages through every Stripe customer (100 a page) with
 * their live subscriptions; `cursor` is the last customer id written, so a pass spread over several cron runs
 * continues where it stopped. `claimId`/`claimedUntil` is a lease: one runner at a time, and a crashed run frees
 * it after a few minutes.
 */
export const stripeSync = pgTable("stripe_sync", {
  workspaceId: integer("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  cursor: text("cursor"),
  claimId: text("claim_id"),
  claimedUntil: timestamp("claimed_until", { withTimezone: true }),
  /** Start of the current (or last) pass. */
  startedAt: timestamp("started_at", { withTimezone: true }),
  /** End of the last complete pass. */
  lastFullAt: timestamp("last_full_at", { withTimezone: true }),
  /** "Sync now" on Data health: the next run starts a new pass even when the last one is recent. */
  requestedAt: timestamp("requested_at", { withTimezone: true }),
  /** Customers written in the current pass. */
  customersSynced: integer("customers_synced").notNull().default(0),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastError: text("last_error"),
  /** The page size that works for this account: halved after a timeout or a 5xx, back to 100 after a full pass. */
  pageSize: integer("page_size").notNull().default(100),
  /** Pages without the card expansions (the slowest part), after a timeout at the smallest page size. */
  lean: boolean("lean").notNull().default(false),
});

export const WEBHOOK_DELIVERY_STATUSES = ["pending", "delivered", "failed"] as const;

/**
 * Outgoing webhooks (Connections › Webhook): one row per message. The first try is made at once; a failed try (no
 * answer, or not 2xx) is retried by /api/cron with exponential backoff (src/lib/notify/webhooks.ts) until it is
 * delivered or the tries run out. Data health lists the log. The body is kept so a retry sends the same message.
 */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    /** customer.saved, customer.canceled, payment.recovered, test. */
    type: text("type").notNull(),
    /** The JSON body as first sent (a retry re-signs it with the current secret). */
    body: text("body").notNull(),
    status: text("status", { enum: WEBHOOK_DELIVERY_STATUSES }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    /** HTTP status of the last try (null: no answer). */
    lastStatus: integer("last_status"),
    lastError: text("last_error"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    /** A run that is sending it right now (a lease: a crashed run frees it after a few minutes). */
    claimedUntil: timestamp("claimed_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [index("webhook_deliveries_ws_created_idx").on(t.workspaceId, t.createdAt), index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt)],
);

/**
 * Scheduled jobs (/api/cron): one row per job per run, for the Scheduled jobs panel on Data health and /api/health/jobs.
 * Kept 30 days. Install-wide (the jobs run for every workspace).
 */
export const jobRuns = pgTable(
  "job_runs",
  {
    id: serial("id").primaryKey(),
    /** stripe-sync, dunning, lifecycle, digest, alerts, webhook-retries, secrets, prune. */
    job: text("job").notNull(),
    /** The run this job was part of (every job of one /api/cron call shares it). */
    runId: text("run_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    ok: boolean("ok"),
    error: text("error"),
  },
  (t) => [index("job_runs_job_started_idx").on(t.job, t.startedAt)],
);

/**
 * Leases for scheduled work: a run holds its row until it finishes or `expiresAt` passes (a crashed run frees it). A
 * row rather than an advisory lock, so it also excludes a second run on PGlite's single connection.
 */
export const jobLocks = pgTable("job_locks", {
  name: text("name").primaryKey(),
  holder: text("holder").notNull(),
  acquiredAt: timestamp("acquired_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
