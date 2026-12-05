import { expect, test } from "@playwright/test";
import { AUTH_URL, CRON_SECRET } from "../playwright.config";
import { signIn, signInToOverview } from "./helpers";

/**
 * A password-protected install with data. Nothing may be readable without a session: not full pages,
 * not RSC payloads that skip the layout (round-1 review fix 1), not API routes.
 * Add every new page to PAGES and a string it shows when signed in to SECRETS.
 */
test.use({ baseURL: AUTH_URL });

const PAGES = [
  { path: "/", segments: [] as string[] },
  { path: "/why", segments: ["why"] },
  { path: "/emails", segments: ["emails"] },
  { path: "/settings", segments: ["settings"] },
  { path: "/connections", segments: ["connections"] },
  { path: "/flows", segments: ["flows"] },
  { path: "/flows/1", segments: ["flows", "1"] },
  { path: "/customers", segments: ["customers"] },
  { path: "/customers/1", segments: ["customers", "1"] },
  { path: "/feedback", segments: ["feedback"] },
  { path: "/recovery", segments: ["recovery"] },
  { path: "/install", segments: ["install"] },
  { path: "/team", segments: ["team"] },
  { path: "/account", segments: ["account"] },
  { path: "/developers", segments: ["developers"] },
  { path: "/alerts", segments: ["alerts"] },
  { path: "/data-health", segments: ["data-health"] },
  { path: "/safety", segments: ["safety"] },
];
// The last three come from the pages added in v0.2: an API token name (/developers), a webhook event id
// (/data-health, the seeded latest event) and an alert subject (/alerts).
const NEW_PAGE_SECRETS = { "/developers": "Metabase weekly board", "/data-health": "evt_Xh4rysMFlYsnB3yhNvNfCrrn", "/alerts": "failed payments in 24 hours" };
const SECRETS = ["Default flow", "Discount first", "maya@northwind", "Too expensive for a team our size", "owner@e2e.test", ...Object.values(NEW_PAGE_SECRETS)];

function rscHeaders(segments: string[]) {
  let tree: unknown = ["__PAGE__", {}];
  for (const s of [...segments].reverse()) tree = [s, { children: tree }];
  // Next 16 router state: no root-layout flag (a 5th element makes the server answer 500).
  const state = ["", { children: ["(app)", { children: tree }] }, null, null];
  return { RSC: "1", "Next-Router-State-Tree": encodeURIComponent(JSON.stringify(state)) };
}

for (const p of PAGES) {
  test(`unauthenticated ${p.path} redirects to login and leaks nothing`, async ({ request }) => {
    const res = await request.get(p.path, { maxRedirects: 0 });
    expect([303, 307, 308]).toContain(res.status());
    expect(res.headers()["location"]).toContain("/login");
    const body = await res.text();
    for (const s of SECRETS) expect(body).not.toContain(s);
  });

  test(`unauthenticated RSC request for ${p.path} returns no data`, async ({ request }) => {
    // Next 16 first answers 307 to ?_rsc=<hash>: follow it, or the page is never rendered and the test passes vacuously.
    // The router state says the client is on ANOTHER page, so the server must render this one (same page = empty answer).
    const from = p.path === "/account" ? ["team"] : ["account"];
    const res = await request.get(`${p.path}?_rsc=e2e`, { headers: rscHeaders(from) });
    // A 500 (a router state header the framework no longer accepts) would pass vacuously: OpenMargin's did.
    expect(res.status(), p.path).toBeLessThan(500);
    const body = await res.text();
    expect(body, `${p.path} did not answer with the login redirect`).toContain("/login");
    for (const s of SECRETS) expect(body, `${p.path} leaked "${s}"`).not.toContain(s);
  });
}

test("API routes need a session or the cron secret", async ({ request }) => {
  const csv = await request.get("/api/export", { maxRedirects: 0 });
  expect(csv.status()).toBe(401);
  expect(await csv.text()).not.toContain("Too expensive");
  expect((await request.post("/api/cron")).status()).toBe(401);
  expect((await request.post("/api/cron", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
  expect((await request.post("/api/cron", { headers: { authorization: `Bearer ${CRON_SECRET}` } })).status()).toBe(200);
  expect(await (await request.get("/api/health")).json()).toEqual({ ok: true });
});

test("the read API and MCP need a token: a session cookie is not enough, and nothing leaks", async ({ page }) => {
  for (const path of ["/api/v1/workspace", "/api/v1/customers", "/api/v1/cancel-flows?range=365", "/api/v1/customers/1"]) {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(401);
    const body = await res.text();
    for (const s of SECRETS) expect(body, `${path} leaked "${s}"`).not.toContain(s);
  }
  const mcp = await page.request.post("/api/mcp", { data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_customers", arguments: {} } } });
  expect(mcp.status()).toBe(401);
  expect(await mcp.text()).not.toContain("maya@northwind");
  // Signed in, the browser still gets 401 from the API: tokens only.
  await signInToOverview(page);
  expect((await page.request.get("/api/v1/workspace")).status()).toBe(401);
});

test("first sign-in creates the owner; a wrong password is refused; the RSC control returns data", async ({ page }) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, "owner@e2e.test", "not-the-password");
  await expect(page.getByText("That email or password is not correct.")).toBeVisible();
  await signInToOverview(page);
  // Control: the same crafted request WITH a session returns the page's data (navigating from /settings to /).
  const res = await page.request.get("/?_rsc=e2e", { headers: rscHeaders(["settings"]) });
  expect(await res.text()).toMatch(/\/customers\/\d+/);
  await page.goto("/team");
  await expect(page.getByRole("cell", { name: "owner@e2e.test" })).toBeVisible();
  // Control for the new pages' strings: signed in, each page shows its own, so the leak checks above are not vacuous.
  for (const [path, secret] of Object.entries(NEW_PAGE_SECRETS)) expect(await (await page.request.get(path)).text(), path).toContain(secret);
});

test("signing out ends the session on the server, so a copied cookie stops working", async ({ page, browser }) => {
  await signInToOverview(page);
  const cookie = (await page.context().cookies()).find((c) => c.name.endsWith("_session"))!;
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  const other = await browser.newContext({ baseURL: AUTH_URL });
  await other.addCookies([{ name: cookie.name, value: cookie.value, url: AUTH_URL }]);
  const res = await other.request.get("/", { maxRedirects: 0 });
  expect(res.headers()["location"]).toContain("/login");
  await other.close();
});

test("responses carry security headers", async ({ request }) => {
  const h = (await request.get("/login")).headers();
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["cross-origin-opener-policy"]).toBe("same-origin");
  expect(h["strict-transport-security"]).toContain("max-age=");
});
