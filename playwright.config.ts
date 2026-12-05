import { defineConfig, devices } from "@playwright/test";

/*
 * Agent hygiene (OpenMargin: parallel agents shared one data dir and one port and broke each other's runs):
 *   E2E_PORT       first of two ports (default 3310); oss-forge agent_env.py gives each agent its own
 *   E2E_DATA_DIR   where the embedded databases live (default ./data); one per agent / worktree
 *   E2E_DATABASE_URL  e.g. postgres://postgres:postgres@localhost:5432 -> runs BOTH servers on real
 *                  Postgres (databases <slug>_e2e_demo and <slug>_e2e_auth must exist; scripts/e2e-postgres.mjs
 *                  creates them). CI runs the suite on PGlite AND on Postgres 16.
 */
const port = Number(process.env.E2E_PORT ?? 3310);
const dataDir = process.env.E2E_DATA_DIR ?? "./data";
const pg = process.env.E2E_DATABASE_URL?.replace(/\/$/, "");
const slug = "openretain".replace(/[^a-z0-9]/g, "_");

export const DEMO_URL = `http://127.0.0.1:${port}`;
export const AUTH_URL = `http://127.0.0.1:${port + 1}`;
export const AUTH_PASSWORD = "e2e-password-long-enough";
export const OWNER_EMAIL = "owner@e2e.test";
export const CRON_SECRET = "e2e-cron-secret-0123456789";
export const MAIL_WEBHOOK_SECRET = "e2e-mail-webhook-secret-0123456789";

const db = (name: string): Record<string, string> => (pg ? { DATABASE_URL: `${pg}/${slug}_e2e_${name}` } : {});

/**
 * Two production servers:
 * - the public read-only demo (most tests)
 * - a password-protected install with the same data and WORKSPACES=multi (auth, team, 2FA, connections, skew)
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: DEMO_URL, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: `npx next start -H 127.0.0.1 -p ${port}`,
      url: `${DEMO_URL}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { DEMO: "true", DATA_DIR: `${dataDir}/e2e-demo`, NEXT_TELEMETRY_DISABLED: "1", ...db("demo") },
    },
    {
      command: `npx next start -H 127.0.0.1 -p ${port + 1}`,
      url: `${AUTH_URL}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        SEED_DEMO: "true",
        DATA_DIR: `${dataDir}/e2e-auth`,
        ADMIN_PASSWORD: AUTH_PASSWORD,
        APP_SECRET: "e2e-app-secret-0123456789abcdefghijklmnopqrstuvwxyz",
        CRON_SECRET,
        MAIL_WEBHOOK_SECRET,
        WORKSPACES: "multi",
        NEXT_TELEMETRY_DISABLED: "1",
        ...db("auth"),
      },
    },
  ],
});
