import "server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { cache } from "react";
import { requireViewer } from "@/lib/auth";
import { getDb } from "@/db";
import { auditLog, connections, instance, invites, items, memberships, users } from "@/db/schema";
import { PROVIDERS } from "@/config/providers";
import { connectionView } from "@/lib/connections";
import { missingRates, type FxTable } from "@/lib/fx";

/*
 * EVERY exported loader starts with `await requireViewer()` and filters by the viewer's workspace.
 * Round-1 review fix 1: the check lived only in the layout, and Next can render a page segment WITHOUT its
 * layout for an RSC request, so data was readable with no login. forge_check's auth-guard gate and
 * e2e/auth.spec.ts enforce it.
 */

export const listItems = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  return db.select().from(items).where(eq(items.workspaceId, v.workspaceId)).orderBy(desc(items.amount));
});

export const totalsByCategory = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  return db
    .select({ category: items.category, total: sql<number>`sum(${items.amount})::float`, count: sql<number>`count(*)::int` })
    .from(items)
    .where(eq(items.workspaceId, v.workspaceId))
    .groupBy(items.category)
    .orderBy(asc(items.category));
});

/** Install-wide settings (theme default, reporting currency, rates). Not secret. */
export const getInstance = cache(async () => {
  await requireViewer();
  const db = await getDb();
  const [row] = await db.select().from(instance).where(eq(instance.id, 1));
  if (row) return row;
  await db.insert(instance).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(instance).where(eq(instance.id, 1)))[0]!;
});

/** Currencies in use in this workspace and which of them have no rate into the reporting currency. */
export const currencyStatus = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const inst = await getInstance();
  const rows = await db.selectDistinct({ c: items.currency }).from(items).where(eq(items.workspaceId, v.workspaceId));
  const conn = await db.selectDistinct({ c: connections.currency }).from(connections).where(eq(connections.workspaceId, v.workspaceId));
  const used = [...rows.map((r) => r.c), ...conn.map((r) => r.c).filter((c): c is string => Boolean(c))];
  const table: FxTable = { base: inst.fxBase ?? inst.reportingCurrency, rates: inst.fxRates };
  return { reporting: inst.reportingCurrency, table, used: [...new Set(used)].sort(), missing: missingRates(table, inst.reportingCurrency, used) };
});

/** Connection status for every provider: values and NAMES of saved secrets only. */
export const listConnectionViews = cache(async () => {
  const v = await requireViewer();
  return Promise.all(PROVIDERS.map((p) => connectionView(v.workspaceId, p.id)));
});

export const listTeam = cache(async () => {
  const v = await requireViewer();
  const db = await getDb();
  const members = await db
    .select({ id: users.id, email: users.email, name: users.name, role: memberships.role, totp: users.totpEnabled, lastSignInAt: users.lastSignInAt })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.workspaceId, v.workspaceId))
    .orderBy(asc(users.id));
  const open = v.isOwner
    ? await db
        .select({ id: invites.id, email: invites.email, role: invites.role, expiresAt: invites.expiresAt })
        .from(invites)
        .where(and(eq(invites.workspaceId, v.workspaceId), isNull(invites.usedAt), isNull(invites.revokedAt)))
    : [];
  return { members, invites: open };
});

export const recentAudit = cache(async () => {
  const v = await requireViewer();
  if (!v.isOwner) return [];
  const db = await getDb();
  return db.select().from(auditLog).where(eq(auditLog.workspaceId, v.workspaceId)).orderBy(desc(auditLog.at)).limit(20);
});
