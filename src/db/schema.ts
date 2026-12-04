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

/** Example domain table. Replace with your own, keep workspace_id, then `npm run db:generate`. */
export const items = pgTable(
  "items",
  {
    id: serial("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull().default("general"),
    amount: doublePrecision("amount").notNull().default(0),
    currency: text("currency").notNull().default("USD"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("items_ws_idx").on(t.workspaceId, t.createdAt)],
);
