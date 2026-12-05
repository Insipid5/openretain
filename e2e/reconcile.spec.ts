import { expect, test } from "@playwright/test";
import { AUTH_URL } from "../playwright.config";
import { signInToOverview } from "./helpers";

/** Billing reconciliation CSV: admins only, and only with a Stripe key to compare with. Never calls Stripe here. */
test.use({ baseURL: AUTH_URL });

test("the reconciliation CSV needs a signed-in admin and a Stripe key; Data health explains it", async ({ page, request }) => {
  expect((await request.get("/api/reconcile")).status()).toBe(401);
  await signInToOverview(page);
  await page.goto("/data-health");
  const panel = page.getByTestId("reconcile");
  await expect(panel.getByRole("heading", { name: "Billing reconciliation" })).toBeVisible();
  await expect(panel).toContainText("Reads Stripe and changes nothing");
  // connections.spec saves a placeholder key in this workspace; without one the endpoint refuses before any Stripe call.
  if (await panel.getByText("Waiting for the Stripe key").isVisible()) {
    const res = await page.request.get("/api/reconcile");
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toContain("Connect a Stripe key first");
  } else {
    await expect(panel.getByRole("link", { name: "Download the reconciliation CSV" })).toHaveAttribute("href", "/api/reconcile");
  }
});
