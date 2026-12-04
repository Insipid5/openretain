import { describe, expect, it } from "vitest";
import { helperProblems, PROVIDERS, type Provider } from "@/config/providers";
import { validateConnectionInput } from "@/lib/connections";

const acme = PROVIDERS[0]!;

describe("connections UX", () => {
  it("every field has non-empty 'Where do I find this?' steps with https links", () => {
    expect(helperProblems()).toEqual([]);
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
});
