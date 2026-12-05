import { expect, test } from "@playwright/test";
import { AUTH_URL } from "../playwright.config";
import { signInToOverview } from "./helpers";

test.use({ baseURL: AUTH_URL });

/**
 * Connections UX (OpenMargin owner correction 6): saved values come back, secrets are masked and kept when
 * left empty, and every field has a "Where do I find this?" helper with real steps and links.
 */
test("helpers are closed by default and open to non-empty steps with https links", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/connections");
  await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
  const helps = page.locator("details.help");
  const n = await helps.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const h = helps.nth(i);
    await expect(h.locator("li")).toHaveCount(0);
    await h.locator("summary").click();
    const items = h.locator("li");
    await expect(items.first()).toBeVisible();
    for (const t of await items.allTextContents()) expect(t.trim().length).toBeGreaterThan(3);
    for (const href of await h.locator("a").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))) expect(href).toMatch(/^https:\/\//);
  }
});

test("Stripe keys are checked, masked after saving and kept when left empty", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/connections");
  // The seeded install already has Stripe: "Change" opens each saved secret.
  const form = page.locator('[data-form="connect-stripe"]');
  while (await form.getByRole("button", { name: "Change" }).count()) await form.getByRole("button", { name: "Change" }).first().click();
  await form.getByLabel("Restricted API key").fill("pk_live_not-a-secret-key");
  await form.getByLabel("Webhook signing secret").fill("whsec_e2eSigningSecret123");
  await form.getByRole("button", { name: /onnect Stripe/ }).click();
  await expect(form.getByRole("alert")).toContainText("does not look right");
  while (await form.getByRole("button", { name: "Change" }).count()) await form.getByRole("button", { name: "Change" }).first().click();
  await form.getByLabel("Restricted API key").fill("rk_test_e2ePlainKeyValue123");
  await form.getByLabel("Webhook signing secret").fill("whsec_e2eSigningSecret123");
  await form.getByRole("button", { name: /onnect Stripe/ }).click();
  await expect(form.getByRole("status")).toContainText("Saved");
  await page.reload();
  const again = page.locator('[data-form="connect-stripe"]');
  await expect(again.locator('[data-saved-secret="secretKey"]')).toHaveText("•••• saved");
  expect(await page.content()).not.toContain("rk_test_e2ePlainKeyValue123");
  expect(await page.content()).not.toContain("whsec_e2eSigningSecret123");
  // Reconnect without touching the secrets: they are kept.
  await again.getByRole("button", { name: /Reconnect Stripe/ }).click();
  await expect(again.getByRole("status")).toContainText("Saved");
  await page.reload();
  await expect(page.locator('[data-saved-secret="webhookSecret"]')).toBeVisible();
});

test("a Slack URL on another host is refused", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/connections");
  const form = page.locator('[data-form="connect-slack"]');
  const change = form.getByRole("button", { name: "Change" });
  if (await change.count()) await change.click();
  await form.getByLabel("Incoming webhook URL").fill("https://evil.example.com/services/T000/B000/xyz");
  await form.getByRole("button", { name: /onnect Slack/ }).click();
  await expect(form.getByRole("alert")).toContainText("does not look right");
});

test("a signing secret without the API key is flagged on Connections and Data health (v2 review round 5, P2 4)", async ({ page }) => {
  await signInToOverview(page);
  // A workspace of its own, so the seeded one keeps its Stripe key.
  await page.goto("/settings");
  const name = `Webhook only ${Date.now() % 100000}`;
  await page.locator('[data-form="workspace"]').getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Add workspace" }).click();
  await expect(page.getByText(`Created ${name}`)).toBeVisible();
  await page.goto("/connections");
  const switcher = page.getByTestId("workspace-switcher");
  await switcher.getByLabel("Workspace").selectOption({ label: name });
  await switcher.getByRole("button", { name: "Switch" }).click();
  await expect(page.getByTestId("workspace-card")).toContainText(name);
  await expect(page.getByTestId("stripe-key-missing")).toHaveCount(0);
  const form = page.locator('[data-form="connect-stripe"]');
  await form.getByLabel("Webhook signing secret").fill("whsec_e2eSigningSecretOnly123");
  await form.getByRole("button", { name: /onnect Stripe/ }).click();
  await expect(form.getByRole("status")).toContainText("Saved");
  await page.reload();
  await expect(page.getByTestId("stripe-key-missing")).toContainText("ignored");
  await page.goto("/data-health");
  const check = page.locator('[data-check="stripe-key"]');
  await expect(check).toHaveAttribute("data-status", "bad");
  await expect(check).toContainText("failed payments and new subscriptions are ignored");
});
