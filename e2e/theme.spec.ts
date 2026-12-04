import { expect, test } from "@playwright/test";

/** Theme tokens + picker: a choice applies at once, survives a reload (cookie, rendered on the server: no flash). */
test("picking a theme and a colour mode applies at once and persists", async ({ page }) => {
  await page.goto("/settings");
  const html = page.locator("html");
  const first = await html.getAttribute("data-theme");
  const options = page.locator("[data-theme-option]");
  expect(await options.count()).toBeGreaterThan(1);
  const target = (await options.nth(1).getAttribute("data-theme-option"))!;
  expect(target).not.toBe(first);
  const bgBefore = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await options.nth(1).click();
  await expect(html).toHaveAttribute("data-theme", target);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(bgBefore);
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(html).toHaveAttribute("data-mode", "dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", target);
  await expect(html).toHaveAttribute("data-mode", "dark");
});
