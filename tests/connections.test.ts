import { describe, expect, it } from "vitest";
import { helperProblems, PROVIDERS, type Provider } from "@/config/providers";
import { validateConnectionInput } from "@/lib/connections";

// Fixture provider with every field kind (the shipped providers use secrets only).
const acme: Provider = {
  id: "acme",
  name: "Acme API",
  description: "fixture",
  allowHostSuffixes: [],
  fields: [
    { name: "baseUrl", label: "API base URL", kind: "url", help: [{ text: "Settings" }] },
    { name: "accountId", label: "Account ID", kind: "text", pattern: "^[A-Za-z0-9_-]{3,64}$", help: [{ text: "Account" }] },
    { name: "token", label: "API token", kind: "secret", help: [{ text: "Tokens" }] },
  ],
};

describe("connections UX", () => {
  it("every field has non-empty 'Where do I find this?' steps with https links", () => {
    expect(helperProblems()).toEqual([]);
    expect(PROVIDERS.map((p) => p.id)).toEqual(["stripe", "slack", "webhook"]);
    const broken: Provider = { ...acme, fields: [{ ...acme.fields[0]!, help: [{ text: " " }, { text: "x", href: "http://a.b" }] }] };
    expect(helperProblems([broken])).toHaveLength(2);
  });
  it("keeps a saved secret when the field is left empty, and asks for it when none is saved", () => {
    const form = { baseUrl: "api.acme.io", accountId: "acc_123", token: "" };
    expect(validateConnectionInput(acme, form, ["token"])).toEqual({ values: { baseUrl: "https://api.acme.io", accountId: "acc_123" }, secrets: {} });
    expect(() => validateConnectionInput(acme, form, [])).toThrow(/Paste the API token/);
  });
  it("SSRF-checks URL fields and validates patterns", () => {
    expect(() => validateConnectionInput(acme, { baseUrl: "http://127.0.0.1:8080", accountId: "acc_123", token: "t" }, [])).toThrow();
    expect(() => validateConnectionInput(acme, { baseUrl: "api.acme.io", accountId: "a b", token: "t" }, [])).toThrow(/does not look right/);
  });
  it("checks the shape of Stripe and Slack secrets before saving them", () => {
    const stripe = PROVIDERS.find((p) => p.id === "stripe")!;
    const slack = PROVIDERS.find((p) => p.id === "slack")!;
    expect(() => validateConnectionInput(stripe, { secretKey: "pk_live_publishableKey123", webhookSecret: "whsec_abcdefghijkl" }, [])).toThrow(/does not look right/);
    expect(validateConnectionInput(stripe, { secretKey: "rk_live_abcdefghijkl123", webhookSecret: "whsec_abcdefghijkl" }, []).secrets.secretKey).toBe("rk_live_abcdefghijkl123");
    expect(() => validateConnectionInput(slack, { webhookUrl: "https://evil.example.com/services/T/B/x" }, [])).toThrow(/does not look right/);
  });
});
