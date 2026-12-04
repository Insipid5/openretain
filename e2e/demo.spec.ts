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
  await expect(page.getByRole("button", { name: "Read-only" }).first()).toBeDisabled();
  await page.goto("/");
  await expect(page.getByText(/last 30 days, in USD/)).toBeVisible();
  await expect(page.getByText(/Add a rate for/)).toHaveCount(0);
  await expect(page.getByTestId("saved-mrr")).toHaveText(/\$\d/);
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
  await expect(page.getByTestId("adaptive-stats")).toContainText("P(best)");
  await expect(page.getByTestId("adaptive-candidates")).toBeVisible();
});

test("lifecycle emails are configurable but read-only in the demo", async ({ page }) => {
  await page.goto("/emails");
  for (const id of ["cardExpiry", "pauseEnding", "winback"]) await expect(page.getByTestId(`lifecycle-${id}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Read-only" })).toBeDisabled();
});
