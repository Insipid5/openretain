import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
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
<a id="cancel-default" href="${"/portal"}" data-openretain-cancel data-customer="cus_e2efallback1" data-hash="${"a".repeat(64)}">Cancel (default timeout)</a>
<script src="${DEMO_URL}/embed.js" data-workspace="ws_demo_acme"></script>`,
  );
});

/** A real cancel page: a preview session from the demo, which posts "ready" like every flow page. */
async function previewUrl(context: BrowserContext): Promise<string> {
  const admin = await context.newPage();
  await admin.goto(`${DEMO_URL}/flows/1`);
  await admin.getByRole("button", { name: /Preview/ }).first().click();
  await expect(admin).toHaveURL(/\/flow\/pv_/);
  const url = admin.url();
  await admin.close();
  return url;
}

async function openCancel(page: Page, button = "#cancel") {
  await page.goto(`${HOST}/account`);
  await page.waitForFunction(() => Boolean((window as unknown as { OpenRetain?: unknown }).OpenRetain));
  const t0 = Date.now();
  await page.locator(button).click();
  return t0;
}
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
  const flowUrl = await previewUrl(context);
  await page.route("**/flow/start**", (route) => route.fulfill({ status: 303, headers: { location: flowUrl } }));
  await openCancel(page);
  const frame = page.frameLocator('iframe[title="Cancel subscription"]');
  await expect(frame.getByRole("radio").first()).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(page).toHaveURL(`${HOST}/account`);
  await expect(page.locator('iframe[title="Cancel subscription"]')).toBeVisible();
});

test("OpenRetain is down (connection refused): the default 4-second timeout sends the customer to the fallback", async ({ page }) => {
  await page.route("**/flow/start**", (route) => route.abort("connectionrefused"));
  const t0 = await openCancel(page, "#cancel-default");
  await expect(page).toHaveURL(`${HOST}/portal`, { timeout: 8_000 });
  const waited = Date.now() - t0;
  expect(waited).toBeGreaterThanOrEqual(3_500);
  expect(waited).toBeLessThan(7_000);
});

test("a slow network: a cancel page that takes longer than the timeout loses to the fallback", async ({ page, context }) => {
  const flowUrl = await previewUrl(context);
  await page.route("**/flow/start**", async (route) => {
    await new Promise((r) => setTimeout(r, 6_000));
    await route.fulfill({ status: 303, headers: { location: flowUrl } }).catch(() => {});
  });
  const t0 = await openCancel(page, "#cancel-default");
  await expect(page).toHaveURL(`${HOST}/portal`, { timeout: 8_000 });
  expect(Date.now() - t0).toBeLessThan(6_000);
});

test("a slow network inside the timeout: the cancel page arrives late, reports ready and stays", async ({ page, context }) => {
  const flowUrl = await previewUrl(context);
  await page.route("**/flow/start**", async (route) => {
    await new Promise((r) => setTimeout(r, 1_000));
    await route.fulfill({ status: 303, headers: { location: flowUrl } });
  });
  await openCancel(page, "#cancel-default");
  await expect(page.frameLocator('iframe[title="Cancel subscription"]').getByRole("radio").first()).toBeVisible();
  await page.waitForTimeout(4_500);
  await expect(page).toHaveURL(`${HOST}/account`);
});

test("a partial load: the page's HTML arrives but its scripts never do, so it never reports ready: fallback", async ({ page, context }) => {
  const flowUrl = await previewUrl(context);
  await page.route("**/flow/start**", (route) => route.fulfill({ status: 303, headers: { location: flowUrl } }));
  // The flow page's HTML loads in the frame; every script chunk fails, so the page never hydrates.
  await page.route("**/_next/static/**", (route) => route.abort("failed"));
  await openCancel(page);
  await expect(page.locator('iframe[title="Cancel subscription"]')).toBeAttached();
  await expect(page).toHaveURL(`${HOST}/portal`, { timeout: 8_000 });
});

test("a partial load: the server answers 200 with a page that never reports ready (a proxy error page): fallback", async ({ page }) => {
  await page.route("**/flow/start**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>502</title><h1>Bad gateway</h1>" }));
  await openCancel(page);
  await expect(page).toHaveURL(`${HOST}/portal`, { timeout: 8_000 });
});

test("OpenRetain answers with an error page (5xx): the customer still reaches the fallback", async ({ page }) => {
  await page.route("**/flow/start**", (route) => route.fulfill({ status: 503, contentType: "text/html", body: "<!doctype html><h1>Service unavailable</h1>" }));
  await openCancel(page);
  await expect(page).toHaveURL(`${HOST}/portal`, { timeout: 8_000 });
});
