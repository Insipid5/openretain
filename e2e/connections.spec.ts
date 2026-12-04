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

test("saved values are kept, secrets masked and kept when left empty, URLs SSRF-checked", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/connections");
  const form = page.locator('[data-form="connect-acme"]');
  await form.getByLabel("API base URL").fill("http://127.0.0.1:8080");
  await form.getByLabel("Account ID").fill("acc_e2e_1");
  await form.getByLabel("API token").fill("tok-e2e-plain-value-123");
  await form.getByRole("button", { name: /Connect Acme API/ }).click();
  await expect(form.getByRole("alert")).toContainText(/https|public host/);
  await form.getByLabel("API base URL").fill("api.acme.io");
  await form.getByLabel("Account ID").fill("acc_e2e_1");
  await form.getByLabel("API token").fill("tok-e2e-plain-value-123");
  await form.getByRole("button", { name: /Connect Acme API/ }).click();
  await expect(form.getByRole("status")).toContainText("Saved");
  await page.reload();
  const again = page.locator('[data-form="connect-acme"]');
  await expect(again.getByLabel("Account ID")).toHaveValue("acc_e2e_1");
  await expect(again.getByLabel("API base URL")).toHaveValue("https://api.acme.io");
  await expect(again.locator('[data-saved-secret="token"]')).toHaveText("•••• saved");
  expect(await page.content()).not.toContain("tok-e2e-plain-value-123");
  // Reconnect without touching the secret: it is kept.
  await again.getByRole("button", { name: /Reconnect Acme API/ }).click();
  await expect(again.getByRole("status")).toContainText("Saved");
  await page.reload();
  await expect(page.locator('[data-saved-secret="token"]')).toBeVisible();
});
