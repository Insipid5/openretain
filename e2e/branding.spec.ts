import { expect, test } from "@playwright/test";
import { AUTH_URL } from "../playwright.config";
import { signInToOverview } from "./helpers";

/** The "Cancel flow by OpenRetain" footer is on by default and an admin can turn it off under Install › Branding. */
test.use({ baseURL: AUTH_URL });

async function setFooter(page: import("@playwright/test").Page, on: boolean) {
  await page.goto("/install");
  const box = page.getByRole("checkbox", { name: /Cancel flow by OpenRetain/ });
  await box.setChecked(on);
  await box.locator("xpath=ancestor::form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
}

async function previewFooter(page: import("@playwright/test").Page) {
  await page.goto("/flows/1");
  await page.getByRole("button", { name: /Preview/ }).first().click();
  await expect(page).toHaveURL(/\/flow\/pv_/);
  await expect(page.getByTestId("preview-badge")).toBeVisible();
  return page.getByRole("link", { name: "Cancel flow by OpenRetain" }).count();
}

test("the OpenRetain footer on the cancel page can be turned off", async ({ page }) => {
  await signInToOverview(page);
  expect(await previewFooter(page)).toBe(1);
  await setFooter(page, false);
  try {
    expect(await previewFooter(page)).toBe(0);
  } finally {
    await setFooter(page, true);
  }
});
