import { expect, test } from "@playwright/test";
import { base32Decode } from "../src/lib/totp";
import { totpCode, totpStep } from "../src/lib/totp";
import { AUTH_URL } from "../playwright.config";
import { signIn, signInToOverview } from "./helpers";

test.use({ baseURL: AUTH_URL });

const VIEWER = { email: `viewer-${Date.now()}@e2e.test`, password: "viewer-password-long" };

test("owner invites a viewer; the viewer joins, can see but not change, and turns on 2FA", async ({ page, browser }) => {
  await signInToOverview(page);
  await page.goto("/team");
  await page.getByLabel(/^Email/).fill(VIEWER.email);
  await page.getByRole("button", { name: "Create invitation" }).click();
  const link = (await page.locator("[data-secret-once]").textContent())!.trim();
  expect(link).toMatch(/\/invite\/[\w-]+$/);

  const ctx = await browser.newContext({ baseURL: AUTH_URL });
  const v = await ctx.newPage();
  await v.goto(link);
  await v.getByLabel("Your name").fill("Vera Viewer");
  await v.getByLabel(/^Password/).fill(VIEWER.password);
  await v.getByRole("button", { name: "Join" }).click();
  await expect(v.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  // The link works once.
  const again = await (await browser.newContext({ baseURL: AUTH_URL })).newPage();
  await again.goto(link);
  await expect(again.getByText(/expired or was already used/)).toBeVisible();

  // Viewer: sees connections, cannot save; no Team link.
  await v.goto("/connections");
  await expect(v.getByTestId("read-only-banner")).toContainText("Your role is Viewer");
  await expect(v.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await expect(v.getByRole("link", { name: "Team" })).toHaveCount(0);

  // 2FA: set up, confirm with a code, sign out, sign in with the next code.
  await v.goto("/account");
  await v.getByRole("button", { name: "Set up two-factor sign-in" }).click();
  const lines = (await v.locator("[data-secret-once]").textContent())!.trim().split("\n");
  const secret = lines[1]!.trim();
  expect(base32Decode(secret).length).toBe(20);
  await v.getByLabel("6-digit code from the app").fill(totpCode(secret, totpStep()));
  await v.getByRole("button", { name: "Turn on" }).click();
  await expect(v.getByText(/recovery codes/)).toBeVisible();
  await v.getByRole("button", { name: "Sign out" }).click();
  await signIn(v, VIEWER.email, VIEWER.password);
  await expect(v).toHaveURL(/\/login\/verify$/);
  await v.getByLabel("Authenticator code").fill(totpCode(secret, totpStep() + 1));
  await v.getByRole("button", { name: "Continue" }).click();
  await expect(v.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await ctx.close();
});

test("WORKSPACES=multi: the owner adds a workspace and switches to it; data stays per workspace", async ({ page }) => {
  await signInToOverview(page);
  await page.goto("/settings");
  const name = `Client ${Date.now() % 100000}`;
  await page.locator('[data-form="workspace"]').getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Add workspace" }).click();
  await expect(page.getByText(`Created ${name}`)).toBeVisible();
  await page.goto("/");
  const switcher = page.getByTestId("workspace-switcher");
  await switcher.getByLabel("Workspace").selectOption({ label: name });
  await switcher.getByRole("button", { name: "Switch" }).click();
  await expect(page.getByTestId("workspace-card")).toContainText(name);
  await expect(page.getByRole("cell", { name: "Starter plan 1" })).toHaveCount(0);
});
