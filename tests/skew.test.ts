import { describe, expect, it } from "vitest";
import { isVersionSkewError, shouldReload } from "@/lib/version-skew";
import { draftFromEntries, parseDraft } from "@/lib/form-draft";

describe("version-skew protection", () => {
  it("recognises a stale server action, a missing chunk and a router mismatch", () => {
    expect(isVersionSkewError(new Error('Server Action "abc" was not found on the server.'))).toBe(true);
    expect(isVersionSkewError(Object.assign(new Error("x"), { name: "ChunkLoadError" }))).toBe(true);
    expect(isVersionSkewError(new Error("Failed to fetch dynamically imported module"))).toBe(true);
    expect(isVersionSkewError(new Error("Cannot read properties of undefined"))).toBe(false);
  });
  it("reloads at most once a minute, so a lasting error cannot loop", () => {
    expect(shouldReload(null, 100_000)).toBe(true);
    expect(shouldReload(90_000, 100_000)).toBe(false);
    expect(shouldReload(30_000, 100_000)).toBe(true);
  });
  it("keeps typed values but only the LABEL of a secret", () => {
    const d = draftFromEntries("/connections", "form:connect-acme", [
      { name: "accountId", type: "text", label: "Account ID", value: "acc_1" },
      { name: "token", type: "password", label: "API token", value: "s3cret" },
      { name: "$ACTION_ID_x", type: "hidden", label: "", value: "1" },
    ]);
    expect(JSON.stringify(d)).not.toContain("s3cret");
    expect(d?.fields).toEqual([
      { name: "accountId", label: "Account ID", secret: false, value: "acc_1" },
      { name: "token", label: "API token", secret: true },
    ]);
    expect(parseDraft(JSON.stringify(d), "/connections", d!.at + 1000)).not.toBeNull();
    expect(parseDraft(JSON.stringify(d), "/other", d!.at)).toBeNull();
    expect(parseDraft(JSON.stringify(d), "/connections", d!.at + 10 * 60_000)).toBeNull();
  });
});
