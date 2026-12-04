import { expect, test } from "@playwright/test";

/**
 * The customer-facing side on the public demo: the embed script, the cancel page (frameable, everything else is not),
 * signed starts, the Stripe webhook endpoint and a preview clicked through from the flow editor.
 */

test("embed.js is served as JavaScript and opens the modal API", async ({ request }) => {
  const res = await request.get("/embed.js");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("javascript");
  const js = await res.text();
  expect(js).toContain("OpenRetain");
  expect(js).toContain("/flow/start");
  // Loaded by the customer's app on another origin: a same-origin resource policy would block it.
  expect(res.headers()["cross-origin-resource-policy"]).toBe("cross-origin");
});

test("only the cancel page may be framed", async ({ request }) => {
  const app = (await request.get("/flows")).headers();
  expect(app["x-frame-options"]).toBe("DENY");
  expect(app["content-security-policy"]).toContain("frame-ancestors 'none'");
  const done = (await request.get("/u/done?state=ok")).headers();
  expect(done["x-frame-options"]).toBeUndefined();
  expect(done["content-security-policy"]).toContain("frame-ancestors *");
});

test("a start link with a wrong signature is refused", async ({ request }) => {
  const res = await request.get(`/flow/start?w=ws_demo_acme&c=cus_e2e12345&h=${"0".repeat(64)}`, { maxRedirects: 0 });
  expect(res.status()).toBe(401);
  expect(await res.text()).toContain("couldn't open the cancel page");
  const unknown = await request.get(`/flow/start?w=ws_nope_123&c=cus_e2e12345&h=${"0".repeat(64)}`, { maxRedirects: 0 });
  expect(unknown.status()).toBe(404);
});

test("the Stripe webhook needs a valid signature and a known workspace", async ({ request }) => {
  const body = JSON.stringify({ id: "evt_e2e", type: "invoice.paid", data: { object: {} } });
  const unknown = await request.post("/api/stripe/webhook/ws_nope_123", { data: body, headers: { "stripe-signature": "t=1,v1=00" } });
  expect(unknown.status()).toBe(404);
  const bad = await request.post("/api/stripe/webhook/ws_demo_acme", { data: body, headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=00" } });
  expect([400, 403]).toContain(bad.status());
});

test("an unknown session or update-card token shows a friendly page", async ({ page }) => {
  await page.goto(`/flow/${"x".repeat(32)}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link is not valid");
  await page.goto(`/u/${"a".repeat(43)}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/not valid|All set|Too many/);
});

test("a preview runs the whole flow: answer, offer, kept", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/flows/1");
  await page.getByRole("button", { name: /Preview/ }).first().click();
  await expect(page).toHaveURL(/\/flow\/pv_/);
  await expect(page.getByTestId("preview-badge")).toBeVisible();
  await page.getByRole("radio", { name: "It is too expensive" }).check();
  await page.getByRole("button", { name: /Continue/ }).click();
  await expect(page.getByRole("heading", { name: /% off/ })).toBeVisible();
  await page.getByTestId("accept-offer").click();
  await expect(page.getByText("Thank you for staying with us")).toBeVisible();
  expect(errors).toEqual([]);
});

test("cancel is one click away from the survey and the offer", async ({ page }) => {
  await page.goto("/flows/1");
  await page.getByRole("button", { name: /Preview/ }).first().click();
  await expect(page).toHaveURL(/\/flow\/pv_/);
  await page.getByRole("button", { name: "Cancel subscription →" }).click();
  await expect(page.getByTestId("confirm-cancel")).toBeVisible();
  await page.getByTestId("confirm-cancel").click();
  await expect(page.getByTestId("confirm-cancel")).toHaveCount(0);
});
