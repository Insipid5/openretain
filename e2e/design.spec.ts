import { expect, test, type Page } from "@playwright/test";
import { DEMO_URL } from "../playwright.config";

/** Design checks from review rounds 2 and 3: tooltips that escape their card, the Pulse trace, read-only views, tables that fit. */
const THEMES = ["stamp", "harbor", "pulse"] as const;

async function useTheme(page: Page, theme: string, mode = "light") {
  await page.context().addCookies([
    { name: "openretain-theme", value: theme, url: DEMO_URL },
    { name: "openretain-mode", value: mode, url: DEMO_URL },
  ]);
}

for (const theme of THEMES) {
  test(`${theme}: the (i) on a KPI card opens a tooltip inside the viewport that nothing covers`, async ({ page }) => {
    await useTheme(page, theme);
    await page.goto("/", { waitUntil: "networkidle" });
    const buttons = page.locator("main [data-info]");
    for (const i of [0, (await buttons.count()) - 1]) {
      const b = buttons.nth(i);
      await b.scrollIntoViewIfNeeded();
      await b.hover();
      const tip = page.getByRole("tooltip");
      await expect(tip).toBeVisible();
      const box = (await tip.boundingBox())!;
      const vw = page.viewportSize()!.width;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vw);
      expect(box.y).toBeGreaterThanOrEqual(0);
      const inside = await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x!, y!)?.closest("[role=tooltip]")), [box.x + box.width / 2, box.y + box.height / 2]);
      expect(inside).toBe(true);
      await page.mouse.move(0, 0);
      await expect(tip).toHaveCount(0);
    }
  });
}

test("the (i) opens by keyboard and closes with Escape", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.locator("main [data-info]").first().focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

test("pulse: the heartbeat trace runs the full width of the monitor", async ({ page }) => {
  await useTheme(page, "pulse", "dark");
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  const svg = (await page.getByTestId("heartbeat").boundingBox())!;
  const line = (await page.getByTestId("heartbeat").locator("polyline").boundingBox())!;
  expect(Math.abs(svg.x + svg.width - (line.x + line.width))).toBeLessThanOrEqual(8);
  const clip = await page.getByTestId("heartbeat").evaluate((el) => getComputedStyle(el).clipPath);
  expect(clip).not.toMatch(/100%/);
});

test("the flow editor's language tabs and JSON view work read-only in the demo", async ({ page }) => {
  await page.goto("/flows/1");
  await page.getByRole("tab", { name: "de" }).click();
  await expect(page.getByRole("heading", { name: "Texts (DE)" })).toBeVisible();
  await page.getByText("View translations as JSON").click();
  await expect(page.getByLabel("Translations JSON")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply JSON" })).toHaveCount(0);
});

for (const width of [1280, 1024, 390]) {
  test(`tables keep money and status in view without a sideways scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/recovery", "/customers", "/customers?view=at-risk", "/flows", "/team", "/data-health", "/alerts", "/developers"]) {
      await page.goto(path, { waitUntil: "networkidle" });
      const over = await page.evaluate(() =>
        [...document.querySelectorAll("table")].map((t) => {
          const box = t.parentElement!;
          return { w: t.scrollWidth, box: box.clientWidth };
        }),
      );
      for (const o of over) expect(o.w, `${path}: table ${o.w}px in a ${o.box}px box`).toBeLessThanOrEqual(o.box + 1);
    }
  });
}

test("the digest preview fits its column and endpoint paths stay on one line", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/alerts", { waitUntil: "networkidle" });
    const slip = page.getByTestId("digest-preview");
    await expect(slip).toContainText("At risk now");
    const fit = await slip.evaluate((el) => ({ w: el.scrollWidth, box: el.clientWidth }));
    expect(fit.w).toBeLessThanOrEqual(fit.box + 1);
    await page.goto("/developers", { waitUntil: "networkidle" });
    const paths = page.getByTestId("endpoints").locator("code");
    for (const c of await paths.all()) {
      const h = await c.evaluate((el) => el.getBoundingClientRect().height);
      expect(h).toBeLessThan(24);
    }
  }
});

test("read-only checkboxes: a checked box keeps its ink fill", async ({ page }) => {
  await page.goto("/alerts", { waitUntil: "networkidle" });
  const box = page.getByRole("checkbox", { name: /^High-MRR customer cancelled/ });
  await expect(box).toBeChecked();
  const bg = await box.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).not.toBe("rgba(0, 0, 0, 0)");
});
