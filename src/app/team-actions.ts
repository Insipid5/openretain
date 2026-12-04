"use server";

import { randomBytes } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { invites, memberships, users } from "@/db/schema";
import type { ActionState } from "@/app/actions";
import { audit } from "@/lib/audit";
import { endAllSessions, hashToken, requireOwner, requireViewer } from "@/lib/auth";
import { brand } from "@/config/brand";
import { decrypt, encrypt } from "@/lib/crypto";
import { appSecret, env } from "@/lib/env";
import { getMailer } from "@/lib/mail";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, otpauthUrl, verifyTotp } from "@/lib/totp";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const err = (e: unknown): ActionState => ({ error: e instanceof Error ? e.message : "Something went wrong." });

async function baseUrl(): Promise<string> {
  if (env.publicUrl) return env.publicUrl;
  const h = await headers();
  const proto = (h.get("x-forwarded-proto") ?? "http").split(",")[0]!.trim();
  return `${proto}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

/** Owner invites an admin or viewer to the current workspace. Emailed when a mail key is set, else shown once. */
export async function inviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireOwner();
    const role = String(form.get("role")) === "admin" ? "admin" : "viewer";
    const email = String(form.get("email") ?? "").trim().toLowerCase() || null;
    const token = randomBytes(24).toString("base64url");
    const db = await getDb();
    await db.insert(invites).values({ tokenHash: hashToken(token), email, workspaceId: v.workspaceId, role, createdBy: v.user?.id ?? null, expiresAt: new Date(Date.now() + INVITE_TTL_MS) });
    const link = `${await baseUrl()}/invite/${token}`;
    await audit(v, "invite.created", `${role}${email ? ` ${email}` : ""}`);
    revalidatePath("/team");
    const mailer = email ? getMailer() : null;
    if (mailer && email) {
      await mailer.send({
        to: email,
        subject: `You are invited to ${brand.name}`,
        text: `${v.user?.name ?? "The owner"} invited you to ${v.workspaceName} on ${brand.name} as ${role}.\n\nAccept within 7 days: ${link}\n`,
      });
      return { ok: true, message: `Invitation emailed to ${email}.` };
    }
    return { ok: true, message: "Copy this link and send it yourself. It works once, for 7 days:", secretOnce: [link] };
  } catch (e) {
    return err(e);
  }
}

export async function revokeInviteAction(form: FormData) {
  const v = await requireOwner();
  const db = await getDb();
  await db.update(invites).set({ revokedAt: new Date() }).where(and(eq(invites.id, Number(form.get("id"))), eq(invites.workspaceId, v.workspaceId)));
  await audit(v, "invite.revoked");
  revalidatePath("/team");
}

async function ownersLeft(workspaceId: number) {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(memberships).where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, "owner")));
  return row?.n ?? 0;
}

export async function changeRoleAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireOwner();
    const userId = Number(form.get("userId"));
    const role = String(form.get("role"));
    if (!["owner", "admin", "viewer"].includes(role)) return { error: "Unknown role." };
    if (userId === v.user?.id && role !== "owner" && (await ownersLeft(v.workspaceId)) <= 1) return { error: "A workspace needs at least one owner." };
    const db = await getDb();
    await db.update(memberships).set({ role: role as "owner" | "admin" | "viewer" }).where(and(eq(memberships.userId, userId), eq(memberships.workspaceId, v.workspaceId)));
    await audit(v, "member.role", `${userId} ${role}`);
    revalidatePath("/team");
    return { ok: true, message: "Role changed." };
  } catch (e) {
    return err(e);
  }
}

export async function removeMemberAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireOwner();
    const userId = Number(form.get("userId"));
    if (userId === v.user?.id) return { error: "You cannot remove yourself." };
    const db = await getDb();
    await db.delete(memberships).where(and(eq(memberships.userId, userId), eq(memberships.workspaceId, v.workspaceId)));
    await endAllSessions(userId);
    await audit(v, "member.removed", String(userId));
    revalidatePath("/team");
    return { ok: true, message: "Removed, and signed out everywhere." };
  } catch (e) {
    return err(e);
  }
}

/* ---------- Account: password and two-factor sign-in ---------- */

async function me() {
  const v = await requireViewer();
  if (!v.user) throw new Error("Accounts are off on this server (local development or demo).");
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, v.user.id));
  return { v, u: u!, db };
}

export async function changePasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const { v, u, db } = await me();
    const current = String(form.get("current") ?? "");
    const next = String(form.get("next") ?? "");
    if (!(await verifyPassword(current, u.passwordHash))) return { error: "The current password is not correct." };
    const problem = passwordProblem(next, { email: u.email });
    if (problem) return { error: problem };
    await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, u.id));
    await endAllSessions(u.id, v.sessionId);
    await audit(v, "password.changed");
    return { ok: true, message: "Password changed. Other browsers were signed out." };
  } catch (e) {
    return err(e);
  }
}

/** Step 1: a new secret, shown as an otpauth link (and its text for manual entry). Not active until confirmed. */
export async function startTotpAction(): Promise<ActionState> {
  try {
    const { u, db } = await me();
    if (u.totpEnabled) return { error: "Two-factor sign-in is already on." };
    const secret = generateTotpSecret();
    await db.update(users).set({ totpSecret: encrypt(secret, appSecret()) }).where(eq(users.id, u.id));
    return { ok: true, message: "Add this to your authenticator app, then type the 6-digit code it shows.", secretOnce: [otpauthUrl(secret, u.email, brand.name), secret] };
  } catch (e) {
    return err(e);
  }
}

/** Step 2: the first code turns 2FA on and returns ten recovery codes, shown once. */
export async function confirmTotpAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const { v, u, db } = await me();
    if (!u.totpSecret) return { error: "Start the setup first." };
    const step = verifyTotp(decrypt(u.totpSecret, appSecret()), String(form.get("code") ?? ""));
    if (step === null) return { error: "That code is not correct. Check the time on your phone." };
    const codes = generateRecoveryCodes();
    await db.update(users).set({ totpEnabled: true, totpLastStep: step, recoveryCodes: codes.map(hashRecoveryCode) }).where(eq(users.id, u.id));
    await endAllSessions(u.id, v.sessionId);
    await audit(v, "2fa.enabled");
    revalidatePath("/account");
    return { ok: true, message: "Two-factor sign-in is on. Keep these recovery codes somewhere safe; each works once:", secretOnce: codes };
  } catch (e) {
    return err(e);
  }
}

export async function disableTotpAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const { v, u, db } = await me();
    if (!(await verifyPassword(String(form.get("password") ?? ""), u.passwordHash))) return { error: "The password is not correct." };
    await db.update(users).set({ totpEnabled: false, totpSecret: null, totpLastStep: null, recoveryCodes: [] }).where(eq(users.id, u.id));
    await audit(v, "2fa.disabled");
    revalidatePath("/account");
    return { ok: true, message: "Two-factor sign-in is off." };
  } catch (e) {
    return err(e);
  }
}
