"use server";

import { and, eq, gt, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { invites, memberships, users } from "@/db/schema";
import type { ActionState } from "@/app/actions";
import { audit } from "@/lib/audit";
import {
  endSession,
  hashToken,
  markUsersExist,
  pendingSecondFactorUser,
  setPendingSecondFactor,
  startSession,
  usersExist,
} from "@/lib/auth";
import { decryptAny, safeEqual } from "@/lib/crypto";
import { appSecrets, env } from "@/lib/env";
import { clientKey, LoginThrottle } from "@/lib/login-throttle";
import { BootstrapError, createFirstOwner, setupOwner } from "@/lib/bootstrap";
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { consumeRecoveryCode, verifyTotp } from "@/lib/totp";

const g = globalThis as unknown as { __loginThrottle?: LoginThrottle };
/**
 * Keyed by client address only: wrong guesses are DELAYED, never locked out, and nobody can queue up
 * failures against someone else's email (round-3 P1-7: an account-keyed queue let a stranger keep the owner out).
 */
const throttle = (g.__loginThrottle ??= new LoginThrottle());

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function throttled<T>(fn: (fail: () => void) => Promise<T>): Promise<T> {
  const client = clientKey(await headers());
  const turn = await throttle.enter(client);
  let failed = false;
  try {
    return await fn(() => {
      failed = true;
      throttle.fail(client);
    });
  } finally {
    if (!failed) throttle.succeed(client);
    turn.done();
  }
}

/**
 * Email + password. With no accounts yet, ADMIN_PASSWORD with any email creates the owner and the first
 * workspace (bootstrap). Users with 2FA go on to /login/verify.
 */
export async function loginAction(_: ActionState, form: FormData): Promise<ActionState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!EMAIL_RE.test(email)) return { error: "Enter your email address." };
  const result = await throttled(async (fail) => {
    const db = await getDb();
    if (!(await usersExist())) {
      if (!env.adminPassword) return { error: "Set the ADMIN_PASSWORD environment variable, then restart." } as ActionState;
      if (!safeEqual(password, env.adminPassword)) {
        fail();
        return { error: "That email or password is not correct." } as ActionState;
      }
      let owner: { id: number; workspaceId: number };
      try {
        // Atomic: a second first sign-in at the same moment finds the owner and goes on as a normal sign-in.
        owner = await createFirstOwner(email, email.split("@")[0]!, password);
      } catch (err) {
        if (err instanceof BootstrapError) return { error: err.message } as ActionState;
        throw err;
      }
      await audit({ user: { id: owner.id, email, name: email, totpEnabled: false }, workspaceId: owner.workspaceId }, "owner.created");
      return { userId: owner.id, totp: false };
    }
    const [user] = await db.select().from(users).where(eq(users.email, email));
    const ok = user ? await verifyPassword(password, user.passwordHash) : (await verifyPassword(password, await dummyHash()), false);
    if (!user || !ok) {
      fail();
      await audit(null, "signin.failed", undefined, email);
      return { error: "That email or password is not correct." } as ActionState;
    }
    return { userId: user.id, totp: user.totpEnabled };
  });
  if ("error" in result) return result as ActionState;
  const { userId, totp } = result as { userId: number; totp: boolean };
  if (totp) {
    await setPendingSecondFactor(userId);
    redirect("/login/verify");
  }
  await startSession(userId);
  redirect("/");
}

/**
 * Private first-owner setup without ADMIN_PASSWORD: the setup token (SETUP_TOKEN, or the one-time token the server
 * printed to its log), an email and a new password create the owner. Closed once any account exists.
 */
export async function setupAction(_: ActionState, form: FormData): Promise<ActionState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const password = String(form.get("password") ?? "");
  const token = String(form.get("token") ?? "");
  if (!EMAIL_RE.test(email)) return { error: "Enter your email address." };
  const result = await throttled(async (fail) => {
    try {
      const owner = await setupOwner({ token, email, name, password });
      await audit({ user: { id: owner.id, email, name: name || email, totpEnabled: false }, workspaceId: owner.workspaceId }, "owner.created", "setup token");
      return { userId: owner.id };
    } catch (err) {
      if (err instanceof BootstrapError) {
        fail();
        return { error: err.message };
      }
      throw err;
    }
  });
  if ("error" in result) return { error: result.error };
  await startSession(result.userId);
  redirect("/");
}

/** Second step: a 6-digit authenticator code or a recovery code. */
export async function verifySecondFactorAction(_: ActionState, form: FormData): Promise<ActionState> {
  const userId = await pendingSecondFactorUser();
  if (!userId) return { error: "The sign-in took too long. Start again." };
  const code = String(form.get("code") ?? "").trim();
  const result = await throttled(async (fail) => {
    const db = await getDb();
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    if (!user?.totpEnabled || !user.totpSecret) return { error: "Two-factor sign-in is not set up for this account." };
    const step = verifyTotp(decryptAny(user.totpSecret, appSecrets()).plaintext, code, { lastStep: user.totpLastStep });
    if (step !== null) {
      await db.update(users).set({ totpLastStep: step }).where(eq(users.id, user.id));
      return { ok: true };
    }
    const left = consumeRecoveryCode(user.recoveryCodes, code);
    if (left) {
      await db.update(users).set({ recoveryCodes: left }).where(eq(users.id, user.id));
      return { ok: true, message: `Recovery code used. ${left.length} left.` };
    }
    fail();
    return { error: "That code is not correct. Codes change every 30 seconds." };
  });
  if (!result.ok) return result;
  await startSession(userId);
  redirect("/");
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}

/** Accepting an invitation: creates the account (or adds the workspace to an existing one) and signs in. */
export async function acceptInviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  const token = String(form.get("token") ?? "");
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!EMAIL_RE.test(email)) return { error: "Enter your email address." };
  const db = await getDb();
  const [invite] = await db
    .select()
    .from(invites)
    .where(and(eq(invites.tokenHash, hashToken(token)), isNull(invites.usedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date())));
  if (!invite) return { error: "This invitation link has expired or was already used. Ask for a new one." };
  if (invite.email && invite.email !== email) return { error: "Use the email address the invitation was sent to." };
  const [existing] = await db.select().from(users).where(eq(users.email, email));
  let userId: number;
  if (existing) {
    if (!(await verifyPassword(password, existing.passwordHash))) return { error: "This email already has an account: enter its password." };
    userId = existing.id;
  } else {
    const problem = passwordProblem(password, { email });
    if (problem) return { error: problem };
    const [u] = await db
      .insert(users)
      .values({ email, name: name || email.split("@")[0]!, passwordHash: await hashPassword(password) })
      .returning({ id: users.id });
    userId = u!.id;
  }
  await db.insert(memberships).values({ userId, workspaceId: invite.workspaceId, role: invite.role }).onConflictDoNothing();
  await db.update(invites).set({ usedAt: new Date() }).where(eq(invites.id, invite.id));
  markUsersExist();
  await audit({ user: { id: userId, email, name, totpEnabled: false }, workspaceId: invite.workspaceId }, "invite.accepted", invite.role);
  await startSession(userId);
  redirect("/");
}
