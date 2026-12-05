import { expect, test } from "@playwright/test";
import { AUTH_URL, MAIL_WEBHOOK_SECRET } from "../playwright.config";
import { signInToOverview } from "./helpers";

/** Bounce and complaint reports: the webhook, the Emails page's deliverability panel and the suppression list. */
test.use({ baseURL: AUTH_URL });

test("a complaint report suppresses the address; the Emails page lists it and an admin can lift it", async ({ page, request }) => {
  const url = "/api/mail/webhook/generic";
  expect((await request.post(url, { data: { type: "complaint", email: "e2e-complaint@example.com" } })).status()).toBe(401);
  expect((await request.post(url, { headers: { authorization: "Bearer wrong" }, data: { type: "complaint", email: "e2e-complaint@example.com" } })).status()).toBe(401);
  // Resend needs its own signing secret, which this server does not have.
  expect((await request.post("/api/mail/webhook/resend", { data: {} })).status()).toBe(503);
  const ok = await request.post(url, { headers: { authorization: `Bearer ${MAIL_WEBHOOK_SECRET}` }, data: { type: "complaint", email: "E2E-Complaint@example.com", id: "e2e-1" } });
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toEqual({ received: 1, stored: 1, suppressed: 1 });

  await signInToOverview(page);
  await page.goto("/emails");
  const panel = page.getByTestId("deliverability");
  await expect(panel).toContainText("Spam complaints");
  const item = page.getByTestId("suppressions").locator("li", { hasText: "e2e-complaint@example.com" });
  await expect(item).toContainText("spam complaint · generic");
  await item.getByRole("button", { name: "Email e2e-complaint@example.com again" }).click();
  // The list refreshes without the address.
  await expect(item).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("suppressions").locator("li", { hasText: "e2e-complaint@example.com" })).toHaveCount(0);
});

test("Failed payments asks who emails customers, OpenRetain or Stripe, and links the Stripe settings", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/recovery");
  const who = page.getByTestId("who-emails");
  await expect(who.getByRole("radio", { name: /OpenRetain sends the emails below/ })).toBeChecked();
  await expect(who.getByRole("radio", { name: /Stripe sends its own emails/ })).not.toBeChecked();
  await expect(who.getByRole("link", { name: /Running alongside Stripe/ })).toHaveAttribute("href", /docs\/stripe-dunning\.md$/);
});
