import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, count, eq, gt, lt, ne } from "drizzle-orm";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { brand } from "@/config/brand";
import { env, appSecret } from "@/lib/env";
import { cookieSecure } from "@/lib/cookie";
import { getDb } from "@/db";
import { memberships, sessions, users, workspaces, type Role } from "@/db/schema";

/*
 * Team logins from day 1 (OpenMargin added them after v1 and reworked auth twice).
 * - The first sign-in with ADMIN_PASSWORD (any email) creates the owner and the first workspace.
 * - Owners invite admins and viewers per workspace (src/app/team-actions.ts); optional TOTP 2FA.
 * - Sessions are random tokens; only a SHA-256 is stored, so sign-out ends a copied cookie too.
 * - EVERY page and loader calls requireViewer() (RSC requests can skip the layout: round-1 fix 1).
 */

export const SESSION_COOKIE = `${brand.slug}_session`;
export const PENDING_COOKIE = `${brand.slug}_2fa`;
export const WORKSPACE_COOKIE = `${brand.slug}_ws`;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PENDING_TTL_MS = 5 * 60 * 1000;
const TOUCH_MS = 5 * 60 * 1000;

/**
 * demo:     public, read-only
 * password: accounts exist, or ADMIN_PASSWORD is set so the first sign-in can create the owner
 * open:     local development without accounts or password (acts as the owner)
 * locked:   production without accounts and without ADMIN_PASSWORD: nothing is served except /login, which asks for the
 *           setup token (SETUP_TOKEN, or the one-time token printed to the log; src/lib/bootstrap.ts)
 */
export type AuthMode = "demo" | "password" | "open" | "locked";

export const isDemo = () => env.demo;

const g = globalThis as unknown as { __usersExist?: boolean };

export async function usersExist(): Promise<boolean> {
  if (g.__usersExist) return true;
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(users);
  if ((row?.n ?? 0) > 0) g.__usersExist = true;
  return Boolean(g.__usersExist);
}

export function markUsersExist() {
  g.__usersExist = true;
}

export async function authMode(): Promise<AuthMode> {
  if (env.demo) return "demo";
  if (env.adminPassword || (await usersExist())) return "password";
  return env.production ? "locked" : "open";
}

export interface Viewer {
  /** "api": a read-only API or MCP token (src/lib/api/route.ts), never able to edit. */
  kind: "user" | "open" | "demo" | "api";
  user: { id: number; email: string; name: string; totpEnabled: boolean } | null;
  role: Role;
  workspaceId: number;
  workspaceName: string;
  /** Workspaces this viewer may switch to. */
  workspaces: { id: number; name: string; role: Role }[];
  canEdit: boolean;
  isOwner: boolean;
  sessionId: string | null;
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The first workspace, created on demand (open/demo mode and the owner's first sign-in). */
export async function ensureWorkspace(name = "Default workspace"): Promise<{ id: number; name: string }> {
  const db = await getDb();
  const [first] = await db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces).orderBy(asc(workspaces.id)).limit(1);
  if (first) return first;
  const [created] = await db.insert(workspaces).values({ name }).returning({ id: workspaces.id, name: workspaces.name });
  return created!;
}

async function allWorkspaces(): Promise<{ id: number; name: string }[]> {
  const db = await getDb();
  return db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces).orderBy(asc(workspaces.id));
}

/** Picks the workspace from the cookie when the viewer may see it, else the first one. */
function pick<T extends { id: number }>(list: T[], wanted: string | undefined): T | undefined {
  const id = Number(wanted);
  return list.find((w) => w.id === id) ?? list[0];
}

/*
 * API and MCP requests carry a bearer token, not a cookie. After the token is verified, the request runs inside
 * runAsViewer() with a read-only viewer for the token's workspace, so it reads through the same loaders (and the
 * same workspace filter) as the pages. Kept on globalThis: route handlers and pages may load separate module copies.
 */
const gAls = globalThis as unknown as { __viewerAls?: AsyncLocalStorage<Viewer> };
const trusted = (gAls.__viewerAls ??= new AsyncLocalStorage<Viewer>());

/** Runs `fn` as `viewer`. Only for callers that have authenticated the request themselves (API tokens). */
export function runAsViewer<T>(viewer: Viewer, fn: () => Promise<T>): Promise<T> {
  return trusted.run(viewer, fn);
}

export const getViewer = cache(async (): Promise<Viewer | null> => {
  const asApi = trusted.getStore();
  if (asApi) return asApi;
  const mode = await authMode();
  const jar = await cookies();
  if (mode === "locked") return null;
  if (mode === "demo" || mode === "open") {
    await ensureWorkspace();
    const list = (await allWorkspaces()).map((w) => ({ ...w, role: "owner" as Role }));
    const ws = pick(list, jar.get(WORKSPACE_COOKIE)?.value)!;
    const demo = mode === "demo";
    return {
      kind: demo ? "demo" : "open",
      user: null,
      role: demo ? "viewer" : "owner",
      workspaceId: ws.id,
      workspaceName: ws.name,
      workspaces: list,
      canEdit: !demo,
      isOwner: !demo,
      sessionId: null,
    };
  }
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  return viewerForSession(hashToken(token), jar.get(WORKSPACE_COOKIE)?.value);
});

export async function viewerForSession(sessionId: string, wantedWorkspace?: string, now = new Date()): Promise<Viewer | null> {
  const db = await getDb();
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, now)));
  if (!row) return null;
  if (now.getTime() - row.session.lastSeenAt.getTime() > TOUCH_MS) {
    await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, sessionId));
  }
  const list = await db
    .select({ id: workspaces.id, name: workspaces.name, role: memberships.role })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, row.user.id))
    .orderBy(asc(workspaces.id));
  const ws = pick(list, wantedWorkspace);
  if (!ws) return null; // removed from every workspace
  return {
    kind: "user",
    user: { id: row.user.id, email: row.user.email, name: row.user.name, totpEnabled: row.user.totpEnabled },
    role: ws.role,
    workspaceId: ws.id,
    workspaceName: ws.name,
    workspaces: list,
    canEdit: ws.role === "owner" || ws.role === "admin",
    isOwner: ws.role === "owner",
    sessionId,
  };
}

export async function isSignedIn(): Promise<boolean> {
  return (await getViewer()) !== null;
}

/** First line of every page and data loader. */
export async function requireViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  return viewer;
}

export class ReadOnlyError extends Error {
  constructor(message = "This is a read-only demo. Deploy your own copy to change anything.") {
    super(message);
  }
}

/** For server actions that change the current workspace: owners and admins. */
export async function requireAdmin(): Promise<Viewer> {
  if (env.demo) throw new ReadOnlyError();
  const viewer = await getViewer();
  if (!viewer) throw new Error("Sign in to continue.");
  if (!viewer.canEdit) throw new ReadOnlyError("Your role is Viewer: you can see everything but not change it. Ask an owner or admin.");
  return viewer;
}

/** For the team, workspaces and install-wide settings: owners only. */
export async function requireOwner(): Promise<Viewer> {
  const viewer = await requireAdmin();
  if (!viewer.isOwner) throw new ReadOnlyError("Only an owner can do this.");
  return viewer;
}

export async function cookieOptions(expires: Date) {
  const proto = (await headers()).get("x-forwarded-proto");
  return { httpOnly: true, sameSite: "lax" as const, secure: cookieSecure(proto), path: "/", expires };
}

export async function startSession(userId: number) {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({ id: hashToken(token), userId, expiresAt });
  await db.update(users).set({ lastSignInAt: new Date() }).where(eq(users.id, userId));
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, await cookieOptions(expiresAt));
  jar.delete(PENDING_COOKIE);
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  jar.delete(SESSION_COOKIE);
  if (!token || token.length > 100) return;
  const db = await getDb();
  await db.delete(sessions).where(eq(sessions.id, hashToken(token)));
}

/** Ends every session of a user except, optionally, the one that asked (password change, 2FA change, removal). */
export async function endAllSessions(userId: number, keep?: string | null) {
  const db = await getDb();
  await db.delete(sessions).where(keep ? and(eq(sessions.userId, userId), ne(sessions.id, keep)) : eq(sessions.userId, userId));
}

/* Between the password and the authenticator code: a short-lived signed cookie naming the user. */
function pendingSignature(payload: string) {
  return createHmac("sha256", createHash("sha256").update(`2fa:${appSecret()}`).digest()).update(payload).digest("base64url");
}

export async function setPendingSecondFactor(userId: number) {
  const expires = Date.now() + PENDING_TTL_MS;
  const payload = `${userId}.${expires}.${randomBytes(8).toString("base64url")}`;
  (await cookies()).set(PENDING_COOKIE, `${payload}.${pendingSignature(payload)}`, await cookieOptions(new Date(expires)));
}

export function readPendingValue(value: string | undefined, now = Date.now()): number | null {
  if (!value || value.length > 200) return null;
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const payload = parts.slice(0, 3).join(".");
  const expected = Buffer.from(pendingSignature(payload));
  const actual = Buffer.from(parts[3]!);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  const userId = Number(parts[0]);
  if (!Number.isInteger(userId) || Number(parts[1]) < now) return null;
  return userId;
}

export async function pendingSecondFactorUser(): Promise<number | null> {
  return readPendingValue((await cookies()).get(PENDING_COOKIE)?.value);
}
