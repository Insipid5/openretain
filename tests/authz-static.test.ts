import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Authorization by construction (docs/security-review.md): every data loader and every server action starts by
 * finding out who is asking. Server actions are public HTTP endpoints in Next.js, so one that forgets the check is
 * callable by anyone. This reads the source and lists each exported function that does not call one of the checks.
 * The few that are meant for signed-out visitors are listed here by name, with what authorizes them instead.
 */
const ROOT = process.cwd();
const CHECKS = /\b(requireViewer|requireAdmin|requireOwner|me)\(\)/;
const PUBLIC: Record<string, string> = {
  "auth-actions.ts:loginAction": "the password (throttled)",
  "auth-actions.ts:setupAction": "the setup token, only while no account exists",
  "auth-actions.ts:verifySecondFactorAction": "the signed pending-2FA cookie and the code",
  "auth-actions.ts:logoutAction": "ends the caller's own session only",
  "auth-actions.ts:acceptInviteAction": "the invitation token (hashed, single use, expiring)",
  "actions.ts:answerAction": "the cancel session id (random, 2 hours, opened by a signed link)",
  "actions.ts:acceptAction": "the cancel session id",
  "actions.ts:cancelAction": "the cancel session id",
};

/** `export async function f(` and `export const f = cache(async (` (the loaders), each with its body. */
function exportedFunctions(file: string): { name: string; body: string }[] {
  const src = readFileSync(file, "utf8");
  const fns = src
    .split(/\nexport async function /)
    .slice(1)
    .map((chunk) => ({ name: chunk.slice(0, chunk.indexOf("(")), body: chunk.split("\n}\n")[0]! }));
  const loaders = src
    .split(/\nexport const (?=\w+ = cache\(async)/)
    .slice(1)
    .map((chunk) => ({ name: chunk.slice(0, chunk.indexOf(" ")), body: chunk.split("\n});\n")[0]! }));
  return [...fns, ...loaders];
}

describe("every loader and server action checks who is asking", () => {
  const files = [
    path.join(ROOT, "src/lib/data.ts"),
    ...readdirSync(path.join(ROOT, "src/app"))
      .filter((f) => f.endsWith("-actions.ts"))
      .map((f) => path.join(ROOT, "src/app", f)),
    path.join(ROOT, "src/app/flow/actions.ts"),
  ];

  it("finds the files and their functions", () => {
    const all = files.flatMap((f) => exportedFunctions(f));
    expect(all.length).toBeGreaterThan(40);
  });

  it("calls requireViewer, requireAdmin or requireOwner first, unless listed as public with its reason", () => {
    const missing: string[] = [];
    for (const file of files) {
      for (const fn of exportedFunctions(file)) {
        const key = `${path.basename(file)}:${fn.name}`;
        if (PUBLIC[key]) continue;
        if (!CHECKS.test(fn.body)) missing.push(key);
      }
    }
    expect(missing).toEqual([]);
  });

  it("the public list names only functions that exist", () => {
    const names = new Set(files.flatMap((f) => exportedFunctions(f).map((fn) => `${path.basename(f)}:${fn.name}`)));
    expect(Object.keys(PUBLIC).filter((k) => !names.has(k))).toEqual([]);
  });
});
