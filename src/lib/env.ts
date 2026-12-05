import "server-only";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
export { MIN_PASSWORD_LENGTH, productionConfigErrors } from "./config-check";

const truthy = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";

export const env = {
  demo: truthy(process.env.DEMO),
  databaseUrl: process.env.DATABASE_URL || undefined,
  dataDir: path.resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || "./data"),
  adminPassword: process.env.ADMIN_PASSWORD || undefined,
  cronSecret: process.env.CRON_SECRET || undefined,
  /** Resend's webhook signing secret (whsec_...), for bounce and complaint reports. */
  resendWebhookSecret: process.env.RESEND_WEBHOOK_SECRET || undefined,
  /** Bearer token for the Brevo and generic bounce webhooks. */
  mailWebhookSecret: process.env.MAIL_WEBHOOK_SECRET || undefined,
  production: process.env.NODE_ENV === "production",
  /** "multi": the owner can add workspaces (one per store, client or team). Default: one workspace. */
  multiWorkspace: (process.env.WORKSPACES ?? "").toLowerCase() === "multi",
  defaultTheme: process.env.DEFAULT_THEME || undefined,
  /** Public URL of this install, for invitation links in emails (else taken from the request). */
  publicUrl: process.env.PUBLIC_URL?.replace(/\/$/, "") || undefined,
  /** Read API and MCP requests per minute, per client address and per token (default 120). */
  apiRateLimit: Math.max(1, Number(process.env.API_RATE_LIMIT) || 120),
};

let cachedSecret: string | undefined;

/**
 * APP_SECRET first, then APP_SECRET_PREVIOUS while a rotation of it is under way: stored secrets encrypted with the
 * previous one are still read (and re-encrypted with the new one by the scheduled job), and links signed with it still
 * verify. Remove APP_SECRET_PREVIOUS once the scheduled job reports nothing left to move (docs/operations.md).
 */
export function appSecrets(): string[] {
  const prev = process.env.APP_SECRET_PREVIOUS;
  return prev && prev !== appSecret() ? [appSecret(), prev] : [appSecret()];
}

/**
 * Secret used for token encryption and session signing.
 * Uses APP_SECRET when set. In development (only) it generates one and stores it
 * in the data directory so a fresh `npm run dev` works without any configuration.
 */
export function appSecret(): string {
  if (cachedSecret) return cachedSecret;
  if (process.env.APP_SECRET) return (cachedSecret = process.env.APP_SECRET);
  if (env.production && !env.demo) throw new Error("APP_SECRET is not set. Generate one with `openssl rand -base64 32` and restart.");
  const file = path.join(env.dataDir, ".app-secret");
  if (existsSync(file)) return (cachedSecret = readFileSync(file, "utf8").trim());
  mkdirSync(env.dataDir, { recursive: true });
  const generated = randomBytes(32).toString("base64url");
  writeFileSync(file, generated, { mode: 0o600 });
  console.warn(`[env] APP_SECRET is not set; generated one at ${file} for development.`);
  return (cachedSecret = generated);
}
