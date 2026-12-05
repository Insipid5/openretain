import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { AUTH_URL } from "../playwright.config";
import { signInToOverview } from "./helpers";

/**
 * The in-app payment banner: embed.js on another origin asks /api/banner for a signed customer and shows a dismissible
 * notice with the update-card link while their payment is failing. Unsigned ids get the same empty answer.
 */
test.use({ baseURL: AUTH_URL });

const APP_SECRET = "e2e-app-secret-0123456789abcdefghijklmnopqrstuvwxyz";
const WS = "ws_demo_acme";
const secret = "sk_ret_" + createHmac("sha256", APP_SECRET).update(`embed:${WS}`).digest("base64url").slice(0, 40);
const sign = (c: string) => createHmac("sha256", secret).update(c).digest("hex");
// The customer's app: another origin than OpenRetain (its own port on 127.0.0.1), served by the test itself. A real
// loopback server, not page.route: Chromium refuses requests from a routed page to the loopback address space.
let app: Server;
let HOST = "";
const pages = new Map<string, string>();
test.beforeAll(async () => {
  app = createServer((req, res) => {
    const body = pages.get(req.url ?? "");
    res.writeHead(body ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(body ?? "not found");
  });
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  HOST = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});
test.afterAll(async () => {
  await new Promise((r) => app.close(r));
});

test("a signed customer with a failing payment sees the banner in their app; others see nothing", async ({ page, request }) => {
  await signInToOverview(page);
  await page.goto("/recovery");
  const links = await page.locator('a[href^="/customers/"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
  let customer: string | null = null;
  for (const href of links.slice(0, 15)) {
    await page.goto(href);
    const id = (await page.getByText(/^cus_/).first().textContent())?.trim() ?? "";
    const s = await (await request.get(`/api/banner?w=${WS}&c=${id}&h=${sign(id)}`)).json();
    if (s.failing) {
      expect(s.url).toMatch(new RegExp(`^${AUTH_URL}/u/[A-Za-z0-9_-]{32}$`));
      customer = id;
      break;
    }
  }
  expect(customer, "a demo customer with an open failed payment").not.toBeNull();

  const unsigned = await request.get(`/api/banner?w=${WS}&c=${customer}&h=${"0".repeat(64)}`);
  expect(unsigned.status()).toBe(200);
  expect(await unsigned.json()).toEqual({ failing: false });
  expect(unsigned.headers()["access-control-allow-origin"]).toBe("*");
  expect(await (await request.get(`/api/banner?w=${WS}&c=${customer}`)).json()).toEqual({ failing: false });

  const html = (c: string, h: string) =>
    `<!doctype html><title>My app</title><div id="slot" data-openretain-banner data-customer="${c}" data-hash="${h}"></div><script src="${AUTH_URL}/embed.js" data-workspace="${WS}"></script>`;
  pages.set("/account", html(customer!, sign(customer!)));
  pages.set("/other", html(customer!, "0".repeat(64)));

  await page.goto(`${HOST}/other`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-openretain-banner-shown]")).toHaveCount(0);

  await page.goto(`${HOST}/account`);
  const banner = page.locator("#slot [data-openretain-banner-shown]");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("did not go through");
  await expect(banner.getByRole("link", { name: "Update card" })).toHaveAttribute("href", new RegExp(`^${AUTH_URL}/u/`));
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-openretain-banner-shown]")).toHaveCount(0);
});
