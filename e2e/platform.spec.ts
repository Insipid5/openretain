import { expect, test } from "@playwright/test";
import { AUTH_URL } from "../playwright.config";
import { signInToOverview } from "./helpers";

/**
 * API & MCP, Digest & alerts and Data health: on the public demo (read-only, demo token) and on the password install
 * (create, use and revoke a token; save alert rules; replay a failed Stripe event).
 */

const DEMO_TOKEN = "or_demo_read_only";

test.describe("demo", () => {
  test("API & MCP shows the demo token, the endpoints and working examples", async ({ page, request, baseURL }) => {
    await page.goto("/developers");
    await expect(page.getByRole("heading", { level: 1, name: "API & MCP" })).toBeVisible();
    await expect(page.getByTestId("demo-token")).toContainText(DEMO_TOKEN);
    await expect(page.getByTestId("token-table").getByRole("row")).not.toHaveCount(1);
    await expect(page.getByRole("button", { name: "Create token" })).toHaveCount(0);
    await expect(page.getByTestId("curl-example")).toContainText(`${baseURL}/api/v1/metrics?range=30`);
    await expect(page.getByText("GET /api/v1/at-risk", { exact: true })).toBeVisible();
    // The example works as printed.
    const res = await request.get("/api/v1/metrics?range=30", { headers: { authorization: `Bearer ${DEMO_TOKEN}` } });
    expect(res.status()).toBe(200);
    expect((await res.json()).current.saved).toBeGreaterThan(0);
  });

  test("the API needs a token and answers JSON errors", async ({ request }) => {
    const none = await request.get("/api/v1/metrics");
    expect(none.status()).toBe(401);
    expect(none.headers()["www-authenticate"]).toContain("Bearer");
    expect((await none.json()).error).toContain("Bearer");
    const wrong = await request.get("/api/v1/customers", { headers: { authorization: "Bearer or_not_a_real_token" } });
    expect(wrong.status()).toBe(401);
    expect(await wrong.text()).not.toContain("cus_demo");
    const auth = { authorization: `Bearer ${DEMO_TOKEN}` };
    expect((await request.get("/api/v1/metrics?range=5", { headers: auth })).status()).toBe(400);
    const missing = await request.get("/api/v1/nope", { headers: auth });
    expect(missing.status()).toBe(404);
    expect(missing.headers()["content-type"]).toContain("application/json");
    const one = await request.get("/api/v1/customers/1", { headers: auth });
    expect((await one.json()).customer.name).toBe("Maya Fischer");
  });

  test("MCP lists and calls tools with the demo token, and refuses without one", async ({ request }) => {
    const rpc = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${DEMO_TOKEN}` }) => request.post("/api/mcp", { data: body, headers });
    expect((await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {})).status()).toBe(401);
    const list = await (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(["get_metrics", "explain_churn_change", "list_at_risk_customers", "get_customer"]));
    const call = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_at_risk_customers", arguments: { limit: 3 } } })).json();
    expect(call.result.structuredContent.data).toHaveLength(3);
    expect((await request.get("/api/mcp")).status()).toBe(405);
  });

  test("Digest & alerts previews the digest, shows the rules read-only and the sent log", async ({ page }) => {
    await page.goto("/alerts");
    await expect(page.getByRole("heading", { level: 1, name: "Digest & alerts" })).toBeVisible();
    await expect(page.getByTestId("digest-preview")).toContainText("Saves");
    await expect(page.getByTestId("digest-preview")).toContainText("At risk now");
    await expect(page.getByTestId("digest-preview")).toContainText("Top reasons");
    await expect(page.getByRole("checkbox", { name: /^High-MRR customer cancelled/ })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save rules" })).toHaveCount(0);
    const log = page.getByTestId("alert-log");
    await expect(log.getByText("Weekly digest").first()).toBeVisible();
    await expect(log.getByText("High-MRR customer cancelled").first()).toBeVisible();
    await expect(log.getByText("Sent", { exact: true }).first()).toBeVisible();
  });

  test("Data health lists setup checks and the webhook log, and filters failed events", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("webhook-status").first().click();
    await expect(page).toHaveURL(/\/data-health/);
    await expect(page.getByRole("heading", { level: 1, name: "Data health" })).toBeVisible();
    await expect(page.getByTestId("setup-checks").locator("li")).not.toHaveCount(0);
    await expect(page.getByTestId("webhook-log").getByText("invoice.paid").first()).toBeVisible();
    await page.getByRole("navigation", { name: "Filter events" }).getByRole("link", { name: /Failed/ }).click();
    await expect(page).toHaveURL(/status=failed/);
    const rows = page.getByTestId("webhook-log").locator("tbody tr");
    await expect(rows).not.toHaveCount(0);
    for (const row of await rows.all()) await expect(row.getByText("Failed", { exact: true })).toBeVisible();
    // Read-only: failed events say they can be replayed, but there is no button.
    await expect(page.getByText("Replayable").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Replay / })).toHaveCount(0);
  });
});

test.describe("password install", () => {
  test.use({ baseURL: AUTH_URL });

  test("an owner creates a token, uses it for the API and MCP, and revokes it", async ({ page, request }) => {
    await signInToOverview(page);
    await page.goto("/developers");
    await page.getByLabel("Token name").fill("e2e script");
    // Customer-level reads, so MCP lists every read tool (a metrics-only token sees three).
    await page.getByLabel(/Customer-level data/).check();
    await page.getByRole("button", { name: "Create token" }).click();
    await expect(page.getByText("Copy the token now")).toBeVisible();
    const token = ((await page.getByTestId("new-token-value").textContent()) ?? "").trim();
    expect(token).toMatch(/^or_[A-Za-z0-9_-]{43}$/);

    const ws = await request.get("/api/v1/workspace", { headers: { authorization: `Bearer ${token}` } });
    expect(ws.status()).toBe(200);
    expect((await ws.json()).readOnly).toBe(true);
    const mcp = await request.post("/api/mcp", { data: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: { authorization: `Bearer ${token}` } });
    expect((await mcp.json()).result.tools.length).toBeGreaterThan(5);
    // The demo token means nothing outside the demo.
    expect((await request.get("/api/v1/workspace", { headers: { authorization: `Bearer ${DEMO_TOKEN}` } })).status()).toBe(401);

    await page.reload();
    const row = page.getByTestId("token-table").getByRole("row", { name: /e2e script/ });
    await expect(row).toContainText(token.slice(0, 9));
    await expect(row).not.toContainText(token.slice(12));
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Revoke e2e script" }).click();
    await expect(page.getByTestId("token-table").getByRole("row", { name: /e2e script/ })).toContainText("Revoked");
    expect((await request.get("/api/v1/workspace", { headers: { authorization: `Bearer ${token}` } })).status()).toBe(401);
  });

  test("an owner saves alert rules and their own digest opt-in", async ({ page }) => {
    await signInToOverview(page);
    await page.goto("/alerts");
    await page.getByLabel("Save rate dropped threshold").fill("20");
    await page.getByRole("button", { name: "Save rules" }).click();
    await expect(page.getByText("Saved. Rules are checked on every scheduled run.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Save rate dropped threshold")).toHaveValue("20");
    await page.getByRole("checkbox", { name: /Email me the weekly digest/ }).check();
    await page.getByRole("button", { name: "Save my emails" }).click();
    await expect(page.getByText(/Emails go to owner@e2e\.test/)).toBeVisible();
  });

  test("the Emails page says which lifecycle emails are on and whom each would email; the win-back needs a postal address", async ({ page }) => {
    await signInToOverview(page);
    await page.goto("/emails");
    const card = page.getByTestId("lifecycle-cardExpiry");
    await card.getByRole("checkbox", { name: "Send this email" }).uncheck();
    await page.getByRole("button", { name: "Save emails" }).click();
    await expect(page.getByText(/^Saved\./)).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("lifecycle-cardExpiry-state")).toHaveText("Off");
    await expect(page.getByTestId("lifecycle-cardExpiry-due")).toContainText(/Off: nobody is emailed\. If you turn it on, the next run would email [\d,]+ customers?\./);
    await page.getByTestId("lifecycle-cardExpiry").getByRole("checkbox", { name: "Send this email" }).check();
    // A win-back without the sender's postal address is refused.
    const address = page.getByTestId("lifecycle-winback").getByLabel("Your postal address (required to send)");
    const saved = await address.inputValue();
    await address.fill("");
    await page.getByRole("button", { name: "Save emails" }).click();
    await expect(page.getByText(/needs your postal address/)).toBeVisible();
    await address.fill(saved || "1 Main St, Springfield");
    await page.getByRole("button", { name: "Save emails" }).click();
    await expect(page.getByText(/^Saved\./)).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("lifecycle-cardExpiry-state")).toHaveText("On");
    await expect(page.getByTestId("lifecycle-cardExpiry-due")).toContainText(/Next scheduled run: emails [\d,]+ customers?\./);
  });

  test("an owner replays a failed Stripe event", async ({ page }) => {
    await signInToOverview(page);
    await page.goto("/data-health?status=failed");
    const buttons = page.getByRole("button", { name: "Replay invoice.payment_failed" });
    const before = await buttons.count();
    expect(before).toBeGreaterThan(0);
    await buttons.first().click();
    await expect(page).toHaveURL(/status=failed&replayed=\d+/);
    await expect(page.getByTestId("replayed")).toContainText("Replayed invoice.payment_failed");
    await expect(page.getByTestId("replayed")).toContainText("failed payment recorded");
    // It went through, so it left the Failed filter.
    await expect(buttons).toHaveCount(before - 1);
  });

  test("an owner downloads the whole workspace as JSON, without secrets; signed out it is refused", async ({ page, playwright, baseURL }) => {
    const anon = await playwright.request.newContext({ baseURL });
    expect((await anon.get("/api/export?kind=workspace")).status()).toBe(401);
    await anon.dispose();
    await signInToOverview(page);
    await page.goto("/settings");
    await expect(page.getByTestId("workspace-export").getByRole("link", { name: "Download the workspace export (JSON)" })).toHaveAttribute("href", "/api/export?kind=workspace");
    const res = await page.request.get("/api/export?kind=workspace");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-disposition"]).toMatch(/openretain-workspace-\d+-\d{4}-\d{2}-\d{2}\.json/);
    const data = await res.json();
    expect(data.format).toBe("openretain.workspace-export.v1");
    expect(data.customers.length).toBeGreaterThan(0);
    expect(data.cancelSessions.length).toBeGreaterThan(0);
    expect(data.cancelSessions[0].ref).toBeTruthy();
    expect(data.cancelSessions[0].id).toBeUndefined();
    const text = JSON.stringify(data);
    for (const secret of ["passwordHash", "tokenHash", "linkHash", "cardLinkHash", "totpSecret", "linkNonce", "secretKey", "webhookSecret"]) expect(text).not.toContain(`"${secret}"`);
  });
});
