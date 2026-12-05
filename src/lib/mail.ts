import "server-only";
import { safeFetch, type FetchLike } from "@/lib/outbound";

/*
 * Email over HTTPS APIs, never SMTP: Railway's Hobby plan blocks outbound SMTP (OpenMargin lost
 * invitation and digest emails to this). Brevo sends from one verified address without a domain;
 * Resend needs a verified domain. With neither key set, nothing is sent and callers show the link
 * (an invitation link) on screen instead.
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  /** Extra headers (List-Unsubscribe on marketing emails). */
  headers?: Record<string, string>;
}

export interface Mailer {
  readonly name: "brevo" | "resend";
  send(mail: Mail): Promise<void>;
}

/** "Name <a@b.c>" or "a@b.c". */
export function parseFrom(from: string): { name?: string; email: string } {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  if (m) return { name: m[1] || undefined, email: m[2]!.trim() };
  return { email: from.trim() };
}

export class BrevoMailer implements Mailer {
  readonly name = "brevo" as const;
  constructor(private key: string, private from: string, private fetch: FetchLike = safeFetch({ allowHosts: ["api.brevo.com"] })) {}
  async send(mail: Mail) {
    const res = await this.fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": this.key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: parseFrom(this.from), to: [{ email: mail.to }], subject: mail.subject, textContent: mail.text, ...(mail.headers ? { headers: mail.headers } : {}) }),
    });
    // Never echo the provider's body (it can contain the key's account details): status only.
    if (!res.ok) throw new Error(`Brevo refused the email (HTTP ${res.status}). Check BREVO_API_KEY and that MAIL_FROM is a verified sender.`);
  }
}

export class ResendMailer implements Mailer {
  readonly name = "resend" as const;
  constructor(private key: string, private from: string, private fetch: FetchLike = safeFetch({ allowHosts: ["api.resend.com"] })) {}
  async send(mail: Mail) {
    const res = await this.fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.key}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.from, to: [mail.to], subject: mail.subject, text: mail.text, ...(mail.headers ? { headers: mail.headers } : {}) }),
    });
    if (!res.ok) throw new Error(`Resend refused the email (HTTP ${res.status}). Check RESEND_API_KEY and the sending domain.`);
  }
}

/** The configured mailer, or null (callers then show the link on screen). MAIL_FROM is required with a key. */
export function getMailer(e: Record<string, string | undefined> = process.env): Mailer | null {
  const from = e.MAIL_FROM;
  if (!from && (e.BREVO_API_KEY || e.RESEND_API_KEY)) throw new Error("Set MAIL_FROM (a verified sender address) together with the mail API key.");
  if (e.RESEND_API_KEY) return new ResendMailer(e.RESEND_API_KEY, from!);
  if (e.BREVO_API_KEY) return new BrevoMailer(e.BREVO_API_KEY, from!);
  return null;
}
