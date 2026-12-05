import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { DEMO_URL } from "../playwright.config";

/**
 * Native cancellation fallback: a customer can always cancel, also when OpenRetain is down. The customer's app (its
 * own origin, served here) loads embed.js with a fallback URL. When the cancel page does not report "ready" in time,
 * the browser goes to the fallback; when embed.js cannot load at all, the link button opens its own href.
 */
let app: Server;
let HOST = "";
const pages = new Map<string, string>();
test.beforeAll(async () => {
  app = createServer((req, res) => {
    const body = pages.get((req.url ?? "").split("?")[0]!);
    res.writeHead(body ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(body ?? "not found");
  });
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  HOST = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  pages.set("/portal", "<!doctype html><title>Billing portal</title><h1>Billing portal</h1>");
  pages.set(
    "/account",
    `<!doctype html><title>My app</title>
<a id="cancel" href="${"/portal"}" data-openretain-cancel data-customer="cus_e2efallback1" data-hash="${"a".repeat(64)}" data-timeout="1500">Cancel subscription</a>
<script src="${DEMO_URL}/embed.js" data-workspace="ws_demo_acme"></script>`,
  );
});
test.afterAll(async () => {
  await new Promise((r) => app.close(r));
});

test("OpenRetain does not answer: after the timeout the customer is sent to the fallback URL", async ({ page }) => {
  // The cancel page never answers (a hung server).
  await page.route("**/flow/start**", () => new Promise(() => {}));
  await page.goto(`${HOST}/account`);
  await page.waitForFunction(() => Boolean((window as unknown as { OpenRetain?: unknown }).OpenRetain));
  await page.locator("#cancel").click();
  await expect(page.locator('iframe[title="Cancel subscription"]')).toBeAttached();
  await expect(page).toHaveURL(`${HOST}/portal`, { timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "Billing portal" })).toBeVisible();
});

test("embed.js cannot load: the cancel link opens the fallback itself", async ({ page }) => {
  await page.route("**/embed.js", (route) => route.abort());
  await page.goto(`${HOST}/account`);
  await page.locator("#cancel").click();
  await expect(page).toHaveURL(`${HOST}/portal`);
});

test("the cancel page loads: it reports ready and the modal stays, past the timeout", async ({ page, context }) => {
  // A real cancel page: a preview session from the demo, which posts "ready" like every flow page.
  const admin = await context.newPage();
  await admin.goto(`${DEMO_URL}/flows/1`);
  await admin.getByRole("button", { name: /Preview/ }).first().click();
  await expect(admin).toHaveURL(/\/flow\/pv_/);
  const flowUrl = admin.url();
  await admin.close();
  await page.route("**/flow/start**", (route) => route.fulfill({ status: 303, headers: { location: flowUrl } }));
  await page.goto(`${HOST}/account`);
  await page.waitForFunction(() => Boolean((window as unknown as { OpenRetain?: unknown }).OpenRetain));
  await page.locator("#cancel").click();
  const frame = page.frameLocator('iframe[title="Cancel subscription"]');
  await expect(frame.getByRole("radio").first()).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(page).toHaveURL(`${HOST}/account`);
  await expect(page.locator('iframe[title="Cancel subscription"]')).toBeVisible();
});
