import { expect, test } from "@playwright/test";
import { AUTH_URL } from "../playwright.config";
import { signInToOverview } from "./helpers";

/** The Safety page (kill switches, offer guardrails) and the Install page's link-signing controls, as an owner. */
test.use({ baseURL: AUTH_URL });

test("an owner switches save offers off and on again; the page says what is off", async ({ page }) => {
  await signInToOverview(page);
  await page.getByRole("link", { name: "Safety" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Safety" })).toBeVisible();
  const form = page.locator('form[data-form="safety"]');
  const offers = form.locator('input[data-switch="cancelOffers"]');
  await offers.check();
  await form.getByRole("button", { name: "Save switches" }).click();
  await expect(form.getByText("Saved. Switched off: 1 feature.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("safety-status")).toContainText("Switched off: save offers.");
  await expect(offers).toBeChecked();
  await offers.uncheck();
  await form.getByRole("button", { name: "Save switches" }).click();
  await expect(form.getByText("Saved. Everything is on.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("safety-status")).toHaveCount(0);
});

test("an owner sets offer guardrails; they are listed as in force, and a bad value is refused", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/safety");
  const form = page.locator('form[data-form="guardrails"]');
  await form.getByLabel("Largest discount (%)").fill("25");
  await form.getByLabel("Minimum days as a customer").fill("30");
  await form.getByLabel("Plans that get offers").fill("Team, price_pro_monthly");
  await form.getByRole("button", { name: "Save guardrails" }).click();
  await expect(form.getByText("Saved. The limits apply")).toBeVisible();
  await page.reload();
  const summary = page.getByTestId("guardrails-summary");
  await expect(summary).toContainText("Discounts above 25% are never shown.");
  await expect(summary).toContainText("Only customers of at least 30 days get offers.");
  await expect(summary).toContainText("Only these plans get offers: Team, price_pro_monthly.");
  await expect(form.getByLabel("Largest discount (%)")).toHaveValue("25");

  // Out of range: refused on the server too (the browser's own check is bypassed here).
  await form.evaluate((f) => f.setAttribute("novalidate", ""));
  await form.getByLabel("Days between offers of one kind").fill("9999");
  await form.getByRole("button", { name: "Save guardrails" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("guardrails-summary")).toContainText("at most once every 365 days");

  // Back to no limits.
  await page.reload();
  for (const label of ["Largest discount (%)", "Minimum days as a customer", "Plans that get offers"]) await form.getByLabel(label).fill("");
  await form.getByLabel("Days between offers of one kind").fill("365");
  await form.getByRole("button", { name: "Save guardrails" }).click();
  await expect(form.getByText("Saved. The limits apply")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("guardrails-summary").locator("li")).toHaveCount(1);
});

test("Install: legacy customer hashes start off, warn while on, and the embed secret rotates", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/install");
  const legacy = page.locator('form[data-form="legacy-hashes"]');
  await expect(page.getByTestId("legacy-last-used")).toBeVisible();
  const box = legacy.getByRole("checkbox", { name: /legacy customer hashes/ });
  // Off for a new workspace, with no warning.
  await expect(box).not.toBeChecked();
  await expect(page.getByTestId("legacy-warning")).toHaveCount(0);
  await box.check();
  await legacy.getByRole("button", { name: "Save" }).click();
  await expect(legacy.getByText("Legacy hashes still open the cancel flow.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("legacy-warning")).toContainText("removed in 0.4.0");
  await page.locator('form[data-form="legacy-hashes"]').getByRole("checkbox", { name: /legacy customer hashes/ }).uncheck();
  await page.locator('form[data-form="legacy-hashes"]').getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Only signed link tokens open the cancel flow now.")).toBeVisible();

  const before = await page.getByTestId("embed-secret").textContent();
  const rotate = page.locator('form[data-form="rotate-secret"]');
  await rotate.getByRole("button", { name: "Rotate embed secret" }).click();
  await expect(rotate.getByText(/Rotated\. Put the new secret on your server/)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("embed-secret")).not.toHaveText(before ?? "");
  await expect(page.locator('form[data-form="rotate-secret"]')).toContainText("The previous secret works until");
});

test("an owner sets holdout groups; Cancel flows and Failed payments show the comparison panel", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/safety");
  const form = page.locator('form[data-form="holdout"]');
  await form.getByLabel("Cancel attempts shown no offer (%)").fill("10");
  await form.getByLabel("Failed payments left to Stripe (%)").fill("5");
  await form.getByRole("button", { name: "Save holdouts" }).click();
  await expect(form.getByText("Saved. Holdouts: 10% of cancel attempts, 5% of failed payments.")).toBeVisible();
  try {
    await page.goto("/flows");
    await expect(page.getByTestId("holdout-cancel")).toContainText("10% of cancel attempts shown no offer, picked at random.");
    await page.goto("/recovery");
    await expect(page.getByTestId("holdout-recovery")).toContainText("5% of failed payments left to Stripe's retries alone");
    await page.goto("/");
    await expect(page.getByTestId("incremental-cancel")).not.toContainText("Not measured");
  } finally {
    await page.goto("/safety");
    await form.getByLabel("Cancel attempts shown no offer (%)").fill("0");
    await form.getByLabel("Failed payments left to Stripe (%)").fill("0");
    await form.getByRole("button", { name: "Save holdouts" }).click();
    await expect(form.getByText("Saved. Holdouts are off.")).toBeVisible();
  }
  await page.goto("/flows");
  await expect(page.getByTestId("holdout-cancel")).toContainText("Off. Set a holdout share on the Safety page");
});
