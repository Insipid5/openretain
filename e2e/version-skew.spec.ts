import { expect, test, type Page } from "@playwright/test";
import { AUTH_URL } from "../playwright.config";
import { signInToOverview } from "./helpers";

test.use({ baseURL: AUTH_URL });

/**
 * An open tab after a deploy (OpenMargin owner correction 7: a white page while a form was open).
 * Rewrite the page's next server action to a bogus id and let the real server answer it
 * (x-nextjs-action-not-found), exactly what production answers an old tab.
 */
async function staleNextAction(page: Page) {
  const seen = { count: 0 };
  await page.route("**/*", async (route) => {
    const req = route.request();
    const id = req.headers()["next-action"];
    if (req.method() !== "POST" || !id || seen.count > 0) return route.continue();
    seen.count += 1;
    return route.continue({ headers: { ...req.headers(), "next-action": "00".repeat(21) } });
  });
  return seen;
}

test("a form sent from an old tab reloads once, fills the values back in and asks to paste the secret again", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/connections");
  const form = page.locator('[data-form="connect-acme"]');
  await form.getByLabel("API base URL").fill("api.acme.io");
  await form.getByLabel("Account ID").fill("acc_skew_42");
  const change = form.getByRole("button", { name: "Change" });
  if (await change.count()) await change.click();
  await form.getByLabel("API token").fill("tok-skew-NEVER-STORED");

  const stale = await staleNextAction(page);
  const reloaded = page.waitForEvent("load", { timeout: 15_000 });
  await form.getByRole("button", { name: /onnect Acme API/ }).click();
  await expect(page.getByText(/The app was updated/).first()).toBeVisible();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  await reloaded;
  expect(stale.count).toBe(1);

  const again = page.locator('[data-form="connect-acme"]');
  await expect(again).toHaveAttribute("data-draft-restored", "");
  await expect(again.getByLabel("Account ID")).toHaveValue("acc_skew_42");
  await expect(page.locator('[data-update-reload="paste-again"]')).toContainText("API token");
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("tok-skew-NEVER-STORED");
  await page.waitForTimeout(1500);
  await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
});

test("the build carries a deployment id when one is set (assets are tagged, old tabs hard-reload)", async ({ request }) => {
  const html = await (await request.get("/login")).text();
  test.skip(!process.env.NEXT_DEPLOYMENT_ID, "build without NEXT_DEPLOYMENT_ID");
  expect(html).toContain(`dpl=${process.env.NEXT_DEPLOYMENT_ID}`);
});
