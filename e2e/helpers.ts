import { expect, type Page } from "@playwright/test";
import { AUTH_PASSWORD, OWNER_EMAIL } from "../playwright.config";

/** Signs in on the password server. The first call ever creates the owner (ADMIN_PASSWORD bootstrap). */
export async function signIn(page: Page, email = OWNER_EMAIL, password = AUTH_PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function signInToOverview(page: Page, email = OWNER_EMAIL, password = AUTH_PASSWORD) {
  await signIn(page, email, password);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
}
