import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROVIDERS } from "@/config/providers";
import { missingEventTypes, STRIPE_KEY_PERMISSIONS, WEBHOOK_EVENT_TYPES } from "@/lib/stripe-requirements";

/* v2 review P1 2 and 3: one list of Stripe events and key permissions, used everywhere it is documented. */

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("Stripe requirements, one source", () => {
  it("every event the webhook handler acts on is in the list, and nothing else", () => {
    const handler = read("src/lib/retention/service.ts");
    const body = handler.slice(handler.indexOf("export async function handleStripeEvent"), handler.indexOf("export async function workspaceForWebhook"));
    const handled = [...body.matchAll(/case "([a-z_.]+)":/g)].map((m) => m[1]).sort();
    expect([...WEBHOOK_EVENT_TYPES].sort()).toEqual(handled);
  });

  it("docs/webhooks.md lists exactly these events and permissions", () => {
    const doc = read("docs/webhooks.md");
    const inbound = doc.slice(doc.indexOf("### The webhook endpoint"), doc.indexOf("## 2."));
    const events = [...inbound.matchAll(/^\| `([a-z_.]+)` \|/gm)].map((m) => m[1]);
    expect(events).toEqual([...WEBHOOK_EVENT_TYPES]);
    for (const p of STRIPE_KEY_PERMISSIONS) expect(doc).toContain(`| ${p.resource} | ${p.access} |`);
  });

  it("the Connections help names every event and permission", () => {
    const stripe = PROVIDERS.find((p) => p.id === "stripe")!;
    const help = stripe.fields.flatMap((f) => f.help.map((h) => h.text)).join(" ");
    expect(help).not.toMatch(/\{stripe/);
    for (const t of WEBHOOK_EVENT_TYPES) expect(help).toContain(t);
    for (const p of STRIPE_KEY_PERMISSIONS) expect(help).toContain(p.resource);
    expect(help).toContain("Checkout Sessions");
    expect(help).toContain("PaymentMethods");
  });

  it("the Install page renders the shared lists, not its own", () => {
    const page = read("src/app/(app)/install/page.tsx");
    expect(page).toContain("WEBHOOK_EVENT_TYPES");
    expect(page).toContain("permissionSentence()");
    expect(page).not.toContain("<code>invoice.paid</code>");
  });

  it("Data health names the event types that never arrived", () => {
    expect(missingEventTypes(WEBHOOK_EVENT_TYPES)).toEqual([]);
    const missing = missingEventTypes(["invoice.payment_failed", "invoice.paid", "charge.refunded"]);
    expect(missing).toContain("payment_method.automatically_updated");
    expect(missing).toContain("customer.subscription.created");
    expect(missing).not.toContain("invoice.paid");
  });
});
