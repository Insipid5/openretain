import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { base32Decode, base32Encode, consumeRecoveryCode, generateRecoveryCodes, hashRecoveryCode, otpauthUrl, totpCode, totpStep, verifyTotp } from "@/lib/totp";

const FAST = { logN: 10, r: 8, p: 1 };

describe("passwords", () => {
  it("hash with scrypt, verify, and never store the password", async () => {
    const h = await hashPassword("correct horse battery", FAST);
    expect(h).toMatch(/^scrypt\$10\$8\$1\$/);
    expect(h).not.toContain("correct horse");
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("wrong horse battery", h)).toBe(false);
    expect(await verifyPassword("x", "md5$abc")).toBe(false);
  });
  it("refuse short, email-equal or repetitive passwords", () => {
    expect(passwordProblem("short")).toMatch(/12/);
    expect(passwordProblem("owner@acme.io", { email: "owner@acme.io" })).toBeTruthy();
    expect(passwordProblem("aaaaaaaaaaaaaaa")).toBeTruthy();
    expect(passwordProblem("a fine long passphrase")).toBeNull();
  });
});

describe("two-factor codes (RFC 6238)", () => {
  // RFC 6238 test secret "12345678901234567890", SHA-1, T = 59 s -> 94287082 (8 digits) -> 287082 (6 digits)
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  it("matches the RFC test vector and round-trips base32", () => {
    expect(totpCode(secret, totpStep(59_000))).toBe("287082");
    expect(base32Decode(secret).toString()).toBe("12345678901234567890");
  });
  it("accepts one step of drift and refuses a reused code", () => {
    const now = 1_700_000_000_000;
    const code = totpCode(secret, totpStep(now));
    const step = verifyTotp(secret, code, { now: now + 30_000 });
    expect(step).toBe(totpStep(now));
    expect(verifyTotp(secret, code, { now, lastStep: step })).toBeNull();
    expect(verifyTotp(secret, "000000", { now })).toBeNull();
  });
  it("recovery codes work once and are stored only as hashes", () => {
    const codes = generateRecoveryCodes();
    const hashes = codes.map(hashRecoveryCode);
    expect(hashes.join()).not.toContain(codes[0]);
    const left = consumeRecoveryCode(hashes, codes[0]!.toUpperCase());
    expect(left).toHaveLength(9);
    expect(consumeRecoveryCode(left!, codes[0]!)).toBeNull();
  });
  it("builds an otpauth link for authenticator apps", () => {
    expect(otpauthUrl("ABC", "me@x.io", "App")).toMatch(/^otpauth:\/\/totp\/App%3Ame%40x\.io\?secret=ABC/);
  });
});
