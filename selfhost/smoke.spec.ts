import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

/*
 * The self-host smoke test (scripts/selfhost-smoke.mjs runs it against a fresh install, restarts the install, and runs
 * it again with SMOKE_PHASE=after-restart). It needs only what the README asks for: APP_SECRET, PUBLIC_URL and
 * CRON_SECRET, and the one-time setup token the server printed to its log. It never calls Stripe or a mail provider:
 * the made-up Stripe key it saves is never used.
 */
const PASSWORD = process.env.SMOKE_OWNER_PASSWORD!;
const SETUP_TOKEN = process.env.SMOKE_SETUP_TOKEN!;
const CRON = process.env.SMOKE_CRON_SECRET!;
const PUBLIC_URL = process.env.SMOKE_PUBLIC_URL!;
const AFTER_RESTART = process.env.SMOKE_PHASE === "after-restart";
const EMAIL = "owner@selfhost.test";
const WHSEC = "whsec_selfhostSmokeSecret0123456789";
const EVENT_ID = "evt_selfhost_smoke_1";

const sign = (body: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", WHSEC).update(`${t}.${body}`).digest("hex")}`;
const event = (id: string) =>
  JSON.stringify({ id, object: "event", type: "customer.discount.created", created: Math.floor(Date.now() / 1000), data: { object: { id: "di_smoke", object: "discount", customer: "cus_smoke", subscription: "sub_smoke", end: null } } });

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
}

async function webhookUrl(page: Page) {
  await page.goto("/install");
  const url = ((await page.getByTestId("webhook-url").textContent()) ?? "").trim();
  expect(url).toMatch(new RegExp(`^${PUBLIC_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/api/stripe/webhook/ws_`));
  return new URL(url).pathname;
}

test.describe.configure({ mode: "serial" });

test("health answers and the database is up", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

test("the scheduled job needs CRON_SECRET and runs every job with it", async ({ request }) => {
  // Only before Stripe is connected: with the (made-up) key saved, the import would call api.stripe.com.
  test.skip(AFTER_RESTART, "runs on the fresh install");
  expect((await request.post("/api/cron")).status()).toBe(401);
  expect((await request.post("/api/cron", { headers: { authorization: "Bearer wrong-secret-0123456789" } })).status()).toBe(401);
  const ok = await request.post("/api/cron", { headers: { authorization: `Bearer ${CRON}` } });
  expect(ok.status()).toBe(200);
  expect((await ok.json()).ran).toEqual(["stripe-sync", "dunning", "lifecycle", "digest", "alerts", "webhook-retries"]);
});

test("the owner is created with the one-time setup token from the log; the token then stops working", async ({ page }) => {
  await page.goto("/login");
  const form = page.locator('form[data-form="setup"]');
  if (!AFTER_RESTART) {
    await form.getByLabel("Setup token").fill(SETUP_TOKEN);
    await form.getByLabel("Email").fill(EMAIL);
    await form.getByLabel("New password").fill(PASSWORD);
    await form.getByRole("button", { name: "Create the owner account" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await page.context().clearCookies();
    await page.goto("/login");
  }
  // Used once (and after a restart): only the sign-in form is left.
  await expect(page.locator('form[data-form="setup"]')).toHaveCount(0);
  await expect(page.locator('form[data-form="login"]')).toBeVisible();
});

test("the owner signs in with their own password, and pages need a session", async ({ page, request }) => {
  const anon = await request.get("/customers", { maxRedirects: 0 });
  expect([303, 307, 308]).toContain(anon.status());
  await signIn(page);
});

test("setup checks see PUBLIC_URL, CRON_SECRET and APP_SECRET", async ({ page }) => {
  await signIn(page);
  await page.goto("/data-health");
  for (const id of ["public-url", "cron", "app-secret"]) await expect(page.locator(`[data-check="${id}"]`)).toHaveAttribute("data-status", "ok");
  await expect(page.locator('[data-check="public-url"]')).toContainText(PUBLIC_URL);
});

test("a signed Stripe webhook is accepted and logged; an unsigned one is refused", async ({ page, request }) => {
  await signIn(page);
  if (!AFTER_RESTART) {
    await page.goto("/connections");
    const form = page.locator('[data-form="connect-stripe"]');
    // A made-up key: saving it calls nothing; nothing in this test makes the app use it.
    await form.getByLabel("Restricted API key").fill("rk_test_selfhostSmokeNotAKey123");
    await form.getByLabel("Webhook signing secret").fill(WHSEC);
    await form.getByRole("button", { name: /onnect Stripe/ }).click();
    await expect(form.getByRole("status")).toContainText("Saved");
  }
  const path = await webhookUrl(page);
  const id = AFTER_RESTART ? `${EVENT_ID}_after` : EVENT_ID;
  const body = event(id);
  expect((await request.post(path, { data: body, headers: { "content-type": "application/json" } })).status()).toBe(400);
  expect((await request.post(path, { data: body, headers: { "content-type": "application/json", "stripe-signature": sign(body, Math.floor(Date.now() / 1000) - 3600) } })).status()).toBe(400);
  const ok = await request.post(path, { data: body, headers: { "content-type": "application/json", "stripe-signature": sign(body) } });
  expect(ok.status()).toBe(200);
  expect((await ok.json()).received).toBe(true);
  await page.goto("/data-health");
  await expect(page.getByTestId("webhook-log")).toContainText(id);
  await expect(page.locator('[data-check="webhook-secret"]')).toHaveAttribute("data-status", "ok");
});

test("after a restart the owner, the saved secret and the webhook log are still there", async ({ page }) => {
  test.skip(!AFTER_RESTART, "runs after the restart");
  await signIn(page);
  await page.goto("/data-health");
  // The event from before the restart is still in the log.
  await expect(page.getByTestId("webhook-log")).toContainText(EVENT_ID);
});
