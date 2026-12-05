import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * First-owner setup on a fresh production install without ADMIN_PASSWORD: the login page asks for the setup token
 * (here SETUP_TOKEN; without it the server prints a one-time token to its log), creates the owner once, and is a
 * normal sign-in page afterwards. Its own server, so the shared ones keep their accounts.
 */
const port = Number(process.env.E2E_PORT ?? 3310) + 2;
const URL_ = `http://127.0.0.1:${port}`;
const TOKEN = "e2e-setup-token-0123456789";
let server: ChildProcess | null = null;

test.describe.configure({ mode: "serial" });
test.use({ baseURL: URL_ });

test.beforeAll(async () => {
  const base = process.env.E2E_DATA_DIR ?? tmpdir();
  const dataDir = mkdtempSync(path.join(path.resolve(base), "e2e-setup-"));
  server = spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, DATA_DIR: dataDir, SETUP_TOKEN: TOKEN, APP_SECRET: "e2e-setup-app-secret-0123456789abcdefghij", ADMIN_PASSWORD: "", DATABASE_URL: "", NEXT_TELEMETRY_DISABLED: "1" },
    stdio: "ignore",
    // Its own process group: npx starts next-server as a child, and killing npx alone left that server on the port.
    detached: true,
  });
  for (let i = 0; i < 120; i++) {
    const ok = await fetch(`${URL_}/api/health`).then((r) => r.ok).catch(() => false);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("the setup server did not start");
});

test.afterAll(() => {
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      server.kill();
    }
  }
});

test("a fresh install asks for the setup token, creates the owner once, then only signs in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  const form = page.locator('form[data-form="setup"]');
  await expect(form).toBeVisible();
  await form.getByLabel("Setup token").fill("not-the-token");
  await form.getByLabel("Email").fill("owner@setup.test");
  await form.getByLabel("New password").fill("a long enough owner password");
  await form.getByRole("button", { name: "Create the owner account" }).click();
  await expect(page.getByText("That setup token is not correct")).toBeVisible();

  // A form action resets the form after a refusal: everything is typed again.
  await form.getByLabel("Setup token").fill(TOKEN);
  await form.getByLabel("Email").fill("owner@setup.test");
  await form.getByLabel("New password").fill("a long enough owner password");
  await form.getByRole("button", { name: "Create the owner account" }).click();
  await expect(page).not.toHaveURL(/\/login/);

  // Setup is closed: a new browser sees the normal sign-in form, and the token no longer opens anything.
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.locator('form[data-form="setup"]')).toHaveCount(0);
  await expect(page.locator('form[data-form="login"]')).toBeVisible();
});
