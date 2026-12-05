import { createHmac } from "node:crypto";
import { safeEqual } from "@/lib/crypto";

/*
 * Bounce and complaint reports from the mail provider (POST /api/mail/webhook/<provider>, docs/email-deliverability.md).
 * A hard bounce or a spam complaint puts the address on the suppression list: OpenRetain sends it no more recovery or
 * lifecycle email. Soft bounces and deliveries are only counted. Pure parsing and checking here; the route stores.
 */

export type MailEventType = "delivered" | "bounce" | "soft_bounce" | "complaint";
export interface MailEvent {
  type: MailEventType;
  email: string;
  providerId: string | null;
  detail: string | null;
}

export const MAIL_WEBHOOK_PROVIDERS = ["resend", "brevo", "generic"] as const;
export type MailWebhookProvider = (typeof MAIL_WEBHOOK_PROVIDERS)[number];

const EMAIL = /^[^\s@]{1,200}@[^\s@]{1,200}$/;
const clean = (e: unknown): string | null => (typeof e === "string" && EMAIL.test(e.trim()) ? e.trim().toLowerCase() : null);
const str = (v: unknown, max = 300): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);

/**
 * Resend signs webhooks the Svix way: HMAC-SHA256 of "<svix-id>.<svix-timestamp>.<body>" with the base64 part of the
 * "whsec_..." secret, sent as one or more "v1,<base64>" in svix-signature. Five minutes of tolerance.
 */
export function verifySvix(body: string, headers: { id: string | null; timestamp: string | null; signature: string | null }, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!headers.id || !headers.timestamp || !headers.signature || !secret) return false;
  const ts = Number(headers.timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) return false;
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  const expected = createHmac("sha256", key).update(`${headers.id}.${headers.timestamp}.${body}`).digest("base64");
  return headers.signature
    .split(" ")
    .map((s) => s.split(",")[1] ?? "")
    .some((sig) => sig.length === expected.length && safeEqual(sig, expected));
}

/** Resend: email.delivered, email.bounced (data.bounce.type "Transient" is a soft bounce), email.complained. */
export function parseResend(payload: unknown, svixId: string | null): MailEvent[] {
  const p = payload as { type?: string; data?: { to?: unknown; email_id?: string; bounce?: { type?: string; message?: string } } };
  const type: MailEventType | null =
    p?.type === "email.delivered" ? "delivered" : p?.type === "email.complained" ? "complaint" : p?.type === "email.bounced" ? (/transient/i.test(p.data?.bounce?.type ?? "") ? "soft_bounce" : "bounce") : null;
  if (!type) return [];
  const to = Array.isArray(p.data?.to) ? p.data!.to : [p.data?.to];
  return to
    .map(clean)
    .filter((e): e is string => Boolean(e))
    .map((email, i) => ({ type, email, providerId: svixId ? `${svixId}:${i}` : (str(p.data?.email_id) ?? null), detail: str(p.data?.bounce?.message) }));
}

/** Brevo transactional webhooks: hard_bounce, invalid_email, blocked -> bounce; soft_bounce; spam -> complaint; delivered. */
export function parseBrevo(payload: unknown): MailEvent[] {
  const list = Array.isArray(payload) ? payload : [payload];
  const out: MailEvent[] = [];
  for (const item of list) {
    const p = item as { event?: string; email?: string; id?: number | string; "message-id"?: string; reason?: string; ts_event?: number };
    const e = (p?.event ?? "").toLowerCase();
    const type: MailEventType | null =
      e === "delivered" ? "delivered" : e === "soft_bounce" ? "soft_bounce" : e === "spam" || e === "complaint" ? "complaint" : ["hard_bounce", "invalid_email", "blocked"].includes(e) ? "bounce" : null;
    const email = clean(p?.email);
    if (!type || !email) continue;
    out.push({ type, email, providerId: `${str(p["message-id"]) ?? str(String(p.id ?? "")) ?? email}:${e}`, detail: str(p.reason) });
  }
  return out;
}

/** Anything else (an SMTP service's own webhook, a script reading a bounce mailbox): {type, email, id?, detail?}. */
export function parseGeneric(payload: unknown): MailEvent[] {
  const list = Array.isArray(payload) ? payload : [payload];
  const out: MailEvent[] = [];
  for (const item of list) {
    const p = item as { type?: string; email?: string; id?: string; detail?: string };
    const type = (["delivered", "bounce", "soft_bounce", "complaint"] as const).find((t) => t === p?.type);
    const email = clean(p?.email);
    if (type && email) out.push({ type, email, providerId: str(p.id), detail: str(p.detail) });
  }
  return out;
}

/** Whether the event puts the address on the suppression list, and why. */
export function suppressionOf(e: MailEvent): "bounce" | "complaint" | null {
  return e.type === "bounce" ? "bounce" : e.type === "complaint" ? "complaint" : null;
}
