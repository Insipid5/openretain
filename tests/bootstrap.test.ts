import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/*
 * The first owner is created only with a secret the server's operator has (ADMIN_PASSWORD, SETUP_TOKEN or the token
 * printed once to the log), exactly once, and setup is closed for good afterwards.
 */
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-bootstrap-"));
process.env.APP_SECRET = "bootstrap-test-secret-0123456789abcdef";
delete process.env.ADMIN_PASSWORD;
delete process.env.SETUP_TOKEN;

let b: typeof import("@/lib/bootstrap");

beforeAll(async () => {
  b = await import("@/lib/bootstrap");
  await (await import("@/db")).getDb();
}, 60_000);

const PASSWORD = "a long enough owner password";

describe("first-owner setup", () => {
  it("prints a one-time setup token to the log when there is no account and no other way in", async () => {
    const logged: string[] = [];
    expect(await b.announceSetup((m) => logged.push(m))).toBe(true);
    const token = b.setupToken()!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(logged.join("\n")).toContain(token);
    // The same token for the life of the process.
    expect(b.setupToken()).toBe(token);
    // The README's default path reads it from the log (docker compose logs app | grep setup); scripts/selfhost-smoke.mjs
    // parses the same line.
    const line = logged.find((l) => l.includes("[setup]"))!;
    expect(/create the owner account: ([A-Za-z0-9_-]{16,})/.exec(line)?.[1]).toBe(token);
  });

  it("refuses a wrong token and a weak password, and creates nothing", async () => {
    await expect(b.setupOwner({ token: "wrong-token", email: "owner@acme.io", name: "", password: PASSWORD })).rejects.toThrow(/setup token is not correct/);
    await expect(b.setupOwner({ token: b.setupToken()!, email: "owner@acme.io", name: "", password: "short" })).rejects.toThrow();
    const { usersExist } = await import("@/lib/auth");
    expect(await usersExist()).toBe(false);
  });

  it("two setups at once create exactly one owner", async () => {
    const token = b.setupToken()!;
    const results = await Promise.allSettled([
      b.setupOwner({ token, email: "first@acme.io", name: "First", password: PASSWORD }),
      b.setupOwner({ token, email: "second@acme.io", name: "Second", password: PASSWORD }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const { getDb } = await import("@/db");
    const { memberships, users } = await import("@/db/schema");
    const db = await getDb();
    const all = await db.select().from(users);
    expect(all).toHaveLength(1);
    expect((await db.select().from(memberships))[0]!.role).toBe("owner");
  });

  it("is closed once the owner exists: the token is forgotten, no other owner can be created, nothing is printed", async () => {
    expect(b.setupToken()).toBeNull();
    await expect(b.setupOwner({ token: "anything", email: "late@acme.io", name: "", password: PASSWORD })).rejects.toThrow(/Setup is closed/);
    await expect(b.createFirstOwner("late@acme.io", "Late", PASSWORD)).rejects.toThrow(/already exists/);
    process.env.SETUP_TOKEN = "an-operator-chosen-setup-token";
    try {
      await expect(b.setupOwner({ token: "an-operator-chosen-setup-token", email: "late@acme.io", name: "", password: PASSWORD })).rejects.toThrow(/Setup is closed/);
    } finally {
      delete process.env.SETUP_TOKEN;
    }
    const logged: string[] = [];
    expect(await b.announceSetup((m) => logged.push(m))).toBe(false);
    expect(logged).toEqual([]);
  });
});
