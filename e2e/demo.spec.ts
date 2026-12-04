import { expect, test } from "@playwright/test";

/** The public demo: every page renders with data, no console errors, no sideways scroll at 390px, writes refused. */
const PAGES = [
  { path: "/", heading: "Overview" },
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

test("the demo is read-only and converts every currency into the reporting one", async ({ page }) => {
  await page.goto("/connections");
  await expect(page.getByRole("button", { name: "Read-only" }).first()).toBeDisabled();
  await page.goto("/");
  await expect(page.getByText("Total (USD)")).toBeVisible();
  await expect(page.getByText(/Add a rate for/)).toHaveCount(0);
  await expect(page.getByRole("cell", { name: /€/ }).first()).toBeVisible();
});
