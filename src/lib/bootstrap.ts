import "server-only";
import { randomBytes } from "node:crypto";
import { and, count, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { apiTokens, memberships, users } from "@/db/schema";
import { ensureWorkspace, markUsersExist, usersExist } from "@/lib/auth";
import { safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { hashPassword, passwordProblem } from "@/lib/password";

/*
 * Creating the first owner. It is private: it needs a secret only the person who runs the server has.
 *
 * - ADMIN_PASSWORD (as before): the first sign-in with any email and this password creates the owner.
 * - SETUP_TOKEN, or without either of them a one-time setup token that the server prints to its log at startup: the
 *   /login page asks for the token, an email and a new password, and creates the owner.
 *
 * Once an owner exists, all of this is closed: ADMIN_PASSWORD and SETUP_TOKEN are ignored, the generated token is
 * forgotten, and new people join only by invitation. The owner is created under a lock, so two setup requests at
 * once cannot both create an owner.
 */

const g = globalThis as unknown as { __setupToken?: string; __setupClosed?: boolean };

/** The setup token: SETUP_TOKEN, else one generated per process (printed once by announceSetup). null once closed. */
export function setupToken(): string | null {
  if (g.__setupClosed) return null;
  if (process.env.SETUP_TOKEN) return process.env.SETUP_TOKEN;
  return (g.__setupToken ??= randomBytes(18).toString("base64url"));
}

/** Prints the generated setup token once, at startup, when the server has no accounts and no other way to create the owner. */
export async function announceSetup(log: (msg: string) => void = console.warn): Promise<boolean> {
  if (env.demo || env.adminPassword || process.env.SETUP_TOKEN) return false;
  if (await usersExist()) return false;
  log(
    `[setup] No accounts yet. Open /login on this server and enter this one-time setup token to create the owner account: ${setupToken()}\n` +
      "[setup] It works once and changes when the server restarts. To choose your own, set SETUP_TOKEN (or ADMIN_PASSWORD).",
  );
  return true;
}

export class BootstrapError extends Error {}

/**
 * Creates the owner and the first workspace, if no account exists yet. Atomic: under a transaction-scoped advisory
 * lock the user table is counted again, so a second concurrent call finds the owner and fails.
 */
export async function createFirstOwner(email: string, name: string, password: string): Promise<{ id: number; workspaceId: number }> {
  const db = await getDb();
  const passwordHash = await hashPassword(password);
  const ws = await ensureWorkspace();
  const owner = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(727274)`);
    const [n] = await tx.select({ n: count() }).from(users);
    if ((n?.n ?? 0) > 0) return null;
    const [u] = await tx.insert(users).values({ email, name, passwordHash }).returning({ id: users.id });
    await tx.insert(memberships).values({ userId: u!.id, workspaceId: ws.id, role: "owner" });
    return u!;
  });
  if (!owner) throw new BootstrapError("The owner account already exists. Sign in, or ask the owner for an invitation.");
  markUsersExist();
  g.__setupClosed = true;
  // API tokens made before there were accounts have no creator to check: they end with that mode (v2 review P2 20).
  await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(isNull(apiTokens.createdBy), isNull(apiTokens.revokedAt)));
  return { id: owner.id, workspaceId: ws.id };
}

/** The setup form: checks the token, the account fields, and that no account exists, then creates the owner. */
export async function setupOwner(input: { token: string; email: string; name: string; password: string }): Promise<{ id: number; workspaceId: number }> {
  if (env.demo) throw new BootstrapError("The demo has no accounts.");
  if (await usersExist()) throw new BootstrapError("Setup is closed: the owner account already exists. Sign in, or ask the owner for an invitation.");
  const expected = setupToken();
  if (!expected || !input.token || !safeEqual(input.token.trim(), expected)) throw new BootstrapError("That setup token is not correct. It is in the server log, or in SETUP_TOKEN.");
  const problem = passwordProblem(input.password, { email: input.email });
  if (problem) throw new BootstrapError(problem);
  return createFirstOwner(input.email, input.name || input.email.split("@")[0]!, input.password);
}
