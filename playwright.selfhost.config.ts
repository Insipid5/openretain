import { defineConfig, devices } from "@playwright/test";

/**
 * The self-host smoke test (selfhost/smoke.spec.ts) against an install that is already running at SMOKE_URL.
 * scripts/selfhost-smoke.mjs starts one (Docker Compose, or `npm start` on Postgres), runs this, restarts it and runs it again.
 * PW_CHROMIUM_PATH points at a Chromium of its own when Playwright's download is not available.
 */
export default defineConfig({
  testDir: "./selfhost",
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: process.env.SMOKE_URL ?? "http://127.0.0.1:3000", trace: "retain-on-failure" },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}) },
    },
  ],
});
