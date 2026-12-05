import { expect, test } from "@playwright/test";

/** The public demo: every page renders with data, no console errors, no sideways scroll at 390px, writes refused. */
const PAGES = [
  { path: "/", heading: "Overview" },
  { path: "/why", heading: "Why churn changed" },
  { path: "/emails", heading: "Lifecycle emails" },
  { path: "/customers?view=at-risk", heading: "Customers" },
  { path: "/customers/1", heading: "Maya Fischer" },
  { path: "/flows", heading: "Cancel flows" },
  { path: "/flows/1", heading: "Default flow" },
  { path: "/feedback", heading: "Feedback" },
  { path: "/recovery", heading: "Failed payments" },
  { path: "/customers", heading: "Customers" },
  { path: "/install", heading: "Install" },
  { path: "/connections", heading: "Connections" },
  { path: "/settings", heading: "Settings" },
  { path: "/team", heading: "Team" },
  { path: "/alerts", heading: "Digest & alerts" },
  { path: "/data-health", heading: "Data health" },
  { path: "/safety", heading: "Safety" },
  { path: "/developers", heading: "API & MCP" },
];

for (const p of PAGES) {
  test(`${p.path} renders demo data without console errors`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(p.path, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: p.heading })).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test(`${p.path} has no horizontal scroll at 390px`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(p.path, { waitUntil: "networkidle" });
    const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    expect(sw, `page is ${sw}px wide at 390px`).toBeLessThanOrEqual(cw);
  });
}

test("the demo is read-only and reports in one currency", async ({ page }) => {
  await page.goto("/connections");
  await expect(page.getByTestId("read-only-banner")).toContainText("Read-only demo");
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await expect(page.locator("[data-provider=stripe]")).toContainText("Connected");
  await page.goto("/");
  await expect(page.getByText(/last 30 days, in USD/)).toBeVisible();
  await expect(page.getByText(/Add a rate for/)).toHaveCount(0);
  await expect(page.getByTestId("mrr-per-save")).toHaveText(/\$\d/);
  // The Overview leads with what is incremental (here: not measured, no holdout in the demo) and calls the rest attributed.
  const incremental = page.getByTestId("incremental");
  await expect(incremental).toContainText("Incremental: what OpenRetain adds");
  await expect(incremental.getByTestId("incremental-cancel")).toContainText("Not measured: the holdout is off.");
  await expect(incremental).toContainText("the totals below are attributed");
});

test("the Overview shows the realized revenue of saves: collected after the save, less refunds, until cancellation", async ({ page }) => {
  await page.goto("/");
  const panel = page.getByTestId("realized-revenue");
  await expect(panel).toContainText("Revenue from saves, realized");
  await expect(page.getByTestId("realized-per-save")).toHaveText(/\$\d/);
  await expect(panel).toContainText(/\d+ cancelled later; their revenue stops there/);
});

test("the install page never shows a real embed secret in the demo", async ({ page }) => {
  await page.goto("/install");
  await expect(page.getByText("ws_demo_acme").first()).toBeVisible();
  expect(await page.content()).not.toMatch(/sk_ret_[0-9a-f]{20,}/);
});

test("why churn changed ranks drivers in sentences", async ({ page }) => {
  await page.goto("/why");
  await expect(page.getByTestId("why-summary")).toContainText(/MRR saved (rose|fell) from/);
  await expect(page.getByTestId("why-drivers").locator("li").first()).toBeVisible();
  expect(await page.getByTestId("why-drivers").locator("li").count()).toBeGreaterThanOrEqual(3);
});

test("at-risk customers are listed with scores and reasons, and the customer page shows them", async ({ page }) => {
  await page.goto("/customers?view=at-risk");
  const rows = page.getByTestId("at-risk").locator("tbody tr");
  expect(await rows.count()).toBe(50);
  await rows.first().getByRole("link").click();
  await expect(page.getByTestId("risk-card")).toContainText(/High risk|Medium risk/);
});

test("an adaptive answer shows its candidates' numbers on the flow page", async ({ page }) => {
  await page.goto("/flows/1");
  await expect(page.getByTestId("adaptive-stats")).toContainText("It is too expensive");
  await expect(page.getByTestId("adaptive-stats")).toContainText("Chance it is best");
  // What "best" means (v2 review P1 10): the MRR kept, not the acceptance rate alone.
  await expect(page.getByTestId("adaptive-stats")).toContainText("MRR kept");
  // Answers are one-line rows until opened.
  await page.getByTestId("reason").filter({ hasText: "It is too expensive" }).locator("summary").click();
  await expect(page.getByTestId("adaptive-candidates")).toBeVisible();
});

test("lifecycle emails are configurable but read-only in the demo", async ({ page }) => {
  await page.goto("/emails");
  for (const id of ["cardExpiry", "pauseEnding", "winback"]) {
    await expect(page.getByTestId(`lifecycle-${id}`)).toBeVisible();
    // The demo shows them on; each card says how many customers the next run emails.
    await expect(page.getByTestId(`lifecycle-${id}-state`)).toHaveText("On");
    await expect(page.getByTestId(`lifecycle-${id}-due`)).toContainText(/Next scheduled run: emails [\d,]+ customers?\./);
  }
  await expect(page.getByTestId("read-only-banner")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
});

test("report pages carry no read-only banner; every settings page carries exactly one", async ({ page }) => {
  for (const path of ["/", "/why", "/feedback", "/customers"]) {
    await page.goto(path);
    await expect(page.getByTestId("read-only-banner")).toHaveCount(0);
  }
  for (const path of ["/recovery", "/emails", "/flows/1", "/install", "/connections", "/settings", "/team", "/alerts", "/data-health", "/safety", "/developers"]) {
    await page.goto(path);
    await expect(page.getByTestId("read-only-banner"), path).toHaveCount(1);
  }
});

test("customers are paged 50 at a time and the pager moves between pages", async ({ page }) => {
  await page.goto("/customers");
  const rows = page.getByTestId("customers").locator("tbody tr");
  expect(await rows.count()).toBe(50);
  const pager = page.getByTestId("pager");
  await expect(pager).toContainText(/^1 to 50 of [\d,]+/);
  const first = await rows.first().textContent();
  await pager.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByTestId("pager")).toContainText(/51 to 100 of/);
  expect(await rows.first().textContent()).not.toBe(first);
  await page.getByTestId("pager").getByRole("link", { name: "Previous" }).click();
  await expect(page.getByTestId("pager")).toContainText(/^1 to 50 of/);
});

test("the at-risk view is paged too", async ({ page }) => {
  await page.goto("/customers?view=at-risk");
  const pager = page.getByTestId("pager");
  await expect(pager).toContainText(/^1 to 50 of/);
  await pager.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/view=at-risk&page=2/);
  await expect(page.getByTestId("pager")).toContainText(/51 to/);
});

test("recoveries are split by cause, saves are followed for 180 days, and outgoing webhooks are logged", async ({ page }) => {
  await page.goto("/recovery");
  const causes = page.getByTestId("recovered-by-cause");
  await expect(causes).toBeVisible();
  for (const c of ["openretain", "stripe_retry", "other"]) await expect(causes.getByTestId(`cause-${c}`)).toBeVisible();
  await expect(page.getByTestId("recovered-by").first()).toBeVisible();

  await page.goto("/");
  await expect(page.getByTestId("still-active-90")).toHaveText(/\d|–|—/);

  await page.goto("/flows/1");
  const durability = page.getByTestId("save-durability");
  await expect(durability).toBeVisible();
  for (const h of [30, 90, 180]) await expect(durability.getByTestId(`durability-${h}`)).toBeVisible();

  await page.goto("/data-health");
  const outgoing = page.getByTestId("outgoing-webhooks");
  await expect(outgoing).toBeVisible();
  await expect(outgoing.getByTestId("delivery-log")).toBeVisible();
  const jobs = page.getByTestId("scheduled-jobs");
  await expect(jobs.getByTestId("jobs-table")).toContainText("Recovery emails");
  await expect(page.locator('[data-check="jobs"]')).toHaveAttribute("data-status", "ok");

  await page.goto("/install");
  await expect(page.getByTestId("dunning-settings")).toContainText("Smart Retries");
  await expect(page.getByText("data-openretain-banner").first()).toBeVisible();
});
