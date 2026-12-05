import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { AUTH_URL } from "../playwright.config";

/**
 * Accessibility: axe-core (WCAG 2.0, 2.1 and 2.2 A and AA rules) over every page of the app in each theme (Stamp,
 * Harbor, Pulse), light and dark, and over every step of the cancel flow. Fails on any serious or critical violation;
 * the message lists each one with the page, the theme and the elements.
 */

const THEMES = ["stamp", "harbor", "pulse"] as const;
const MODES = ["light", "dark"] as const;
const PAGES = [
  "/",
  "/customers",
  "/customers/1",
  "/why",
  "/recovery",
  "/feedback",
  "/flows",
  "/flows/1",
  "/emails",
  "/alerts",
  "/developers",
  "/data-health",
  "/safety",
  "/connections",
  "/install",
  "/settings",
  "/team",
  "/account",
];

async function setTheme(page: Page, baseURL: string, theme: string, mode: string) {
  await page.context().addCookies([
    { name: "openretain-theme", value: theme, url: baseURL },
    { name: "openretain-mode", value: mode, url: baseURL },
  ]);
}

type Found = { where: string; id: string; impact: string; help: string; nodes: string[] };
async function scan(page: Page, where: string): Promise<Found[]> {
  // Charts and entrance animations settle first, so colours are measured as a person sees them.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() =>
    document.getAnimations().forEach((a) => {
      // An endless animation (a pulse) cannot finish; it is left running.
      if (Number.isFinite(Number(a.effect?.getComputedTiming().endTime))) a.finish();
    }),
  );
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ where, id: v.id, impact: v.impact!, help: v.help, nodes: v.nodes.slice(0, 40).map((n) => `${n.target.join(" ")}${n.failureSummary ? ` (${n.failureSummary.split("\n").slice(1, 2).join("").trim()})` : ""}`) }));
}
const report = (found: Found[]) => found.map((f) => `${f.where}: ${f.impact} ${f.id} (${f.help})\n    ${f.nodes.join("\n    ")}`).join("\n");

for (const theme of THEMES)
  for (const mode of MODES) {
    test(`every app page and the cancel flow: no serious or critical violation (${theme}, ${mode})`, async ({ page, baseURL }) => {
      test.setTimeout(240_000);
      await setTheme(page, baseURL!, theme, mode);
      const found: Found[] = [];
      for (const path of PAGES) {
        await page.goto(path);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        found.push(...(await scan(page, `${path} [${theme} ${mode}]`)));
      }
      // The cancel flow, step by step, from a preview: survey, offer, kept; then the cancel path to its confirmation.
      await page.goto("/flows/1");
      await page.getByRole("button", { name: /Preview/ }).first().click();
      await expect(page).toHaveURL(/\/flow\/pv_/);
      found.push(...(await scan(page, `cancel flow: survey [${theme} ${mode}]`)));
      await page.getByRole("radio", { name: "It is too expensive" }).check();
      await page.getByRole("button", { name: /Continue/ }).click();
      await expect(page.getByRole("heading", { name: /% off/ })).toBeVisible();
      found.push(...(await scan(page, `cancel flow: offer [${theme} ${mode}]`)));
      await page.getByTestId("accept-offer").click();
      await expect(page.getByText("Thank you for staying with us")).toBeVisible();
      found.push(...(await scan(page, `cancel flow: kept [${theme} ${mode}]`)));
      await page.goto("/flows/1");
      await page.getByRole("button", { name: /Preview/ }).first().click();
      await expect(page).toHaveURL(/\/flow\/pv_/);
      await page.getByRole("button", { name: "Cancel subscription →" }).click();
      await expect(page.getByTestId("confirm-cancel")).toBeVisible();
      found.push(...(await scan(page, `cancel flow: confirm [${theme} ${mode}]`)));
      await page.getByTestId("confirm-cancel").click();
      await expect(page.getByTestId("confirm-cancel")).toHaveCount(0);
      found.push(...(await scan(page, `cancel flow: cancelled [${theme} ${mode}]`)));
      for (const path of ["/u/done?state=ok", `/flow/${"x".repeat(32)}`, "/no-such-page"]) {
        await page.goto(path);
        found.push(...(await scan(page, `${path} [${theme} ${mode}]`)));
      }
      expect(found, report(found)).toEqual([]);
    });
  }

test.describe("password install", () => {
  test.use({ baseURL: AUTH_URL });
  for (const mode of MODES)
    test(`the sign-in page: no serious or critical violation (${mode})`, async ({ page, baseURL }) => {
      await setTheme(page, baseURL!, "stamp", mode);
      await page.goto("/login");
      const found = await scan(page, `/login [${mode}]`);
      expect(found, report(found)).toEqual([]);
    });
});
