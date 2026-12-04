import { describe, expect, it } from "vitest";
import { decrypt, encrypt, maskSecret, safeEqual, signSession, verifySession } from "@/lib/crypto";

const secret = "test-secret-0123456789abcdefghijklmnop";

describe("token encryption", () => {
  it("round-trips and never stores the plaintext", () => {
    const c = encrypt("tok_live_abc", secret);
    expect(c).not.toContain("tok_live_abc");
    expect(decrypt(c, secret)).toBe("tok_live_abc");
  });
  it("uses a fresh IV each time and rejects the wrong key", () => {
    expect(encrypt("x", secret)).not.toBe(encrypt("x", secret));
    expect(() => decrypt(encrypt("x", secret), "another-secret-0123456789abcdefghij")).toThrow();
  });
});

describe("sessions", () => {
  it("accepts a valid session and rejects tampered or expired ones", () => {
    const v = signSession(Date.now() + 60_000, secret);
    expect(verifySession(v, secret)).toBe(true);
    expect(verifySession(v.replace(/.$/, "x"), secret)).toBe(false);
    expect(verifySession(signSession(Date.now() - 1, secret), secret)).toBe(false);
    expect(verifySession(undefined, secret)).toBe(false);
  });
  it("compares in constant time and masks secrets", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(maskSecret("abcdefgh")).toBe("••••efgh");
  });
});
