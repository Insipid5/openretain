import "server-only";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  alertRules,
  apiTokens,
  auditLog,
  cancelSessions,
  customerPayments,
  customers,
  events,
  failedPayments,
  flows,
  memberships,
  notifications,
  retentionSettings,
  stripeEvents,
  users,
  webhookDeliveries,
  workspaces,
} from "@/db/schema";
import { sessionRef } from "@/lib/retention/facts";

/*
 * Full workspace export (docs/uninstall.md): everything OpenRetain holds about one workspace, as JSON, so leaving
 * loses nothing. Left out on purpose: secrets and credentials (Stripe and mail keys, webhook signing secrets, password
 * and TOTP hashes, API token hashes, link hashes and nonces) and cancel-session ids, which open the session's page (each session
 * is exported under its public ref instead). Stripe event payloads are left out too (Stripe keeps them, and the CSV
 * exports and the API cover the same facts).
 */
export const EXPORT_FORMAT = "openretain.workspace-export.v1";

/** Columns that are credentials or would let someone act as the customer: never exported. */
const SECRET_COLUMNS = new Set(["linkHash", "cardLinkHash", "tokenHash", "passwordHash", "totpSecret", "recoveryCodes", "linkNonce", "payload"]);

function clean<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) if (!SECRET_COLUMNS.has(k)) out[k] = v instanceof Date ? v.toISOString() : v;
  return out;
}

export async function workspaceExport(workspaceId: number, now = new Date()) {
  const db = await getDb();
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!workspace) throw new Error("No such workspace.");
  const [settings, flowRows, customerRows, sessionRows, paymentRows, failedRows, eventRows, ruleRows, sentRows, memberRows, tokenRows, auditRows, stripeRows, deliveryRows] = await Promise.all([
    db.select().from(retentionSettings).where(eq(retentionSettings.workspaceId, workspaceId)),
    db.select().from(flows).where(eq(flows.workspaceId, workspaceId)).orderBy(asc(flows.id)),
    db.select().from(customers).where(eq(customers.workspaceId, workspaceId)).orderBy(asc(customers.id)),
    db.select().from(cancelSessions).where(eq(cancelSessions.workspaceId, workspaceId)).orderBy(asc(cancelSessions.startedAt)),
    db.select().from(customerPayments).where(eq(customerPayments.workspaceId, workspaceId)),
    db.select().from(failedPayments).where(eq(failedPayments.workspaceId, workspaceId)).orderBy(asc(failedPayments.failedAt)),
    db.select().from(events).where(eq(events.workspaceId, workspaceId)).orderBy(asc(events.id)),
    db.select().from(alertRules).where(eq(alertRules.workspaceId, workspaceId)),
    db.select().from(notifications).where(eq(notifications.workspaceId, workspaceId)),
    db.select({ email: users.email, name: users.name, role: memberships.role, weeklyDigest: memberships.weeklyDigest, alertEmails: memberships.alertEmails }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.workspaceId, workspaceId)),
    db.select().from(apiTokens).where(eq(apiTokens.workspaceId, workspaceId)),
    db.select().from(auditLog).where(eq(auditLog.workspaceId, workspaceId)).orderBy(asc(auditLog.id)),
    db.select().from(stripeEvents).where(eq(stripeEvents.workspaceId, workspaceId)).orderBy(asc(stripeEvents.id)),
    db.select().from(webhookDeliveries).where(eq(webhookDeliveries.workspaceId, workspaceId)).orderBy(asc(webhookDeliveries.id)),
  ]);
  return {
    format: EXPORT_FORMAT,
    exportedAt: now.toISOString(),
    workspace: clean(workspace),
    settings: settings[0] ? clean(settings[0]) : null,
    flows: flowRows.map(clean),
    customers: customerRows.map(clean),
    cancelSessions: sessionRows.map(({ id, ...s }) => ({ ref: sessionRef(id), ...clean(s) })),
    customerPayments: paymentRows.map(clean),
    failedPayments: failedRows.map(clean),
    timeline: eventRows.map(clean),
    alertRules: ruleRows.map(clean),
    notificationsSent: sentRows.map(clean),
    members: memberRows,
    apiTokens: tokenRows.map(clean),
    auditLog: auditRows.map(clean),
    stripeEvents: stripeRows.map(clean),
    outgoingWebhooks: deliveryRows.map(clean),
  };
}
