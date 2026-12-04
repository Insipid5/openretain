import { describe, expect, it } from "vitest";
import { addressClass, checkOutboundUrl, safeFetch } from "@/lib/outbound";

describe("outbound SSRF guard", () => {
  it("classifies private, metadata and IPv4-in-IPv6 addresses (round-3 P1-6)", () => {
    for (const ip of ["127.0.0.1", "10.0.0.1", "::1", "::ffff:7f00:1", "fd12::1", "::ffff:127.0.0.1"]) expect(addressClass(ip), ip).toBe("private");
    for (const ip of ["169.254.169.254", "::ffff:a9fe:a9fe", "fe80::1"]) expect(addressClass(ip), ip).toBe("metadata");
    expect(addressClass("93.184.216.34")).toBeNull();
  });
  it("refuses http, credentials, private names and hosts off the allow-list", () => {
    expect(() => checkOutboundUrl("http://api.acme.io")).toThrow(/https/);
    expect(() => checkOutboundUrl("https://u:p@api.acme.io")).toThrow(/password/);
    expect(() => checkOutboundUrl("https://printer.local")).toThrow(/private/);
    expect(() => checkOutboundUrl("https://[::ffff:a9fe:a9fe]/")).toThrow(/private|reserved/);
    expect(() => checkOutboundUrl("https://evil.io", { allowHosts: ["api.brevo.com"] })).toThrow(/api.brevo.com/);
    expect(checkOutboundUrl("https://api.brevo.com/v3", { allowHosts: ["api.brevo.com"] }).hostname).toBe("api.brevo.com");
  });
  it("refuses a public name that resolves to a private address, before connecting", async () => {
    const fakeDns = ((_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) =>
      cb(null, [{ address: "10.1.2.3", family: 4 }])) as never;
    await expect(safeFetch({}, 2000, fakeDns)("https://rebind.example.net/")).rejects.toThrow(/private or reserved/);
  });
});
