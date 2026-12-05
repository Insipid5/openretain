import "server-only";
import { and, count, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { emailSuppressions, events, mailEvents } from "@/db/schema";
import { suppressionOf, type MailEvent } from "@/lib/mail-events";

/** Customer emails OpenRetain sends (the event types it logs them under): what the bounce and complaint rates are of. */
export const CUSTOMER_EMAIL_EVENTS = ["dunning_email", "card_expiry_email", "pause_reminder_email", "winback_email"];

/** Stores delivery reports (a resent report counts once) and suppresses hard bounces and complaints. */
export async function recordMailEvents(provider: string, list: MailEvent[], now = new Date()): Promise<{ stored: number; suppressed: number }> {
  const db = await getDb();
  let stored = 0;
  let suppressed = 0;
  for (const e of list) {
    const ins = await db
      .insert(mailEvents)
      .values({ provider, type: e.type, email: e.email, providerId: e.providerId, at: now })
      .onConflictDoNothing()
      .returning({ id: mailEvents.id });
    stored += ins.length;
    const reason = suppressionOf(e);
    if (!reason) continue;
    const s = await db
      .insert(emailSuppressions)
      .values({ email: e.email, reason, provider, detail: e.detail, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: emailSuppressions.id });
    suppressed += s.length;
  }
  return { stored, suppressed };
}

/** Suppressed addresses (lower case) among these, with why. */
export async function suppressedAmong(emails: (string | null | undefined)[]): Promise<Map<string, "bounce" | "complaint">> {
  const wanted = [...new Set(emails.filter((e): e is string => Boolean(e)).map((e) => e.toLowerCase()))];
  if (!wanted.length) return new Map();
  const db = await getDb();
  const out = new Map<string, "bounce" | "complaint">();
  for (let i = 0; i < wanted.length; i += 500) {
    const rows = await db.select({ email: emailSuppressions.email, reason: emailSuppressions.reason }).from(emailSuppressions).where(inArray(emailSuppressions.email, wanted.slice(i, i + 500)));
    for (const r of rows) out.set(r.email, r.reason);
  }
  return out;
}

export async function unsuppress(email: string) {
  const db = await getDb();
  return (await db.delete(emailSuppressions).where(eq(emailSuppressions.email, email.toLowerCase())).returning({ id: emailSuppressions.id })).length;
}

export interface Deliverability {
  days: number;
  /** Customer emails this workspace sent in the window. */
  sent: number;
  /** Install-wide reports in the window (the sender is shared by every workspace). */
  delivered: number;
  bounced: number;
  softBounced: number;
  complaints: number;
  /** bounced ÷ sent and complaints ÷ sent (null before any email was sent). */
  bounceRate: number | null;
  complaintRate: number | null;
  suppressedTotal: number;
  recentSuppressions: { email: string; reason: string; provider: string; createdAt: Date }[];
  /** Whether any report ever arrived (the webhook is set up). */
  connected: boolean;
}

export async function deliverability(workspaceId: number, days = 30, now = new Date()): Promise<Deliverability> {
  const db = await getDb();
  const since = new Date(now.getTime() - days * 86_400_000);
  const [[sent], byType, [supp], recent, [any]] = await Promise.all([
    db.select({ n: count() }).from(events).where(and(eq(events.workspaceId, workspaceId), inArray(events.type, CUSTOMER_EMAIL_EVENTS), gte(events.at, since))),
    db.select({ type: mailEvents.type, n: count() }).from(mailEvents).where(gte(mailEvents.at, since)).groupBy(mailEvents.type),
    db.select({ n: count() }).from(emailSuppressions),
    db.select().from(emailSuppressions).orderBy(desc(emailSuppressions.createdAt)).limit(10),
    db.select({ n: count() }).from(mailEvents),
  ]);
  const n = (t: string) => Number(byType.find((x) => x.type === t)?.n ?? 0);
  const s = Number(sent?.n ?? 0);
  return {
    days,
    sent: s,
    delivered: n("delivered"),
    bounced: n("bounce"),
    softBounced: n("soft_bounce"),
    complaints: n("complaint"),
    bounceRate: s ? n("bounce") / s : null,
    complaintRate: s ? n("complaint") / s : null,
    suppressedTotal: Number(supp?.n ?? 0),
    recentSuppressions: recent.map((r) => ({ email: r.email, reason: r.reason, provider: r.provider, createdAt: r.createdAt })),
    connected: Number(any?.n ?? 0) > 0,
  };
}

/** Delivery reports older than 90 days go (the suppression list stays). Run by the scheduled job. */
export async function pruneMailEvents(now = new Date()) {
  const db = await getDb();
  await db.delete(mailEvents).where(lt(mailEvents.at, new Date(now.getTime() - 90 * 86_400_000)));
}
