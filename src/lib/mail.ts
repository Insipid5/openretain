import "server-only";
import { createTransport, type Transporter } from "nodemailer";
import { safeFetch, type FetchLike } from "@/lib/outbound";

/*
 * Email through Brevo or Resend over HTTPS, or any SMTP server (Amazon SES, Postmark, Mailgun, your own). The HTTPS
 * APIs work on hosts that block outbound SMTP (Railway's Hobby plan does). Brevo sends from one verified address without
 * a domain; Resend needs a verified domain; SMTP takes SMTP_URL or SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS. With none of
 * them set, nothing is sent and callers show the link (an invitation link) on screen instead.
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  /** Extra headers (List-Unsubscribe on marketing emails). */
  headers?: Record<string, string>;
}

export interface Mailer {
  readonly name: "brevo" | "resend" | "smtp";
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

export interface SmtpConfig {
  host: string;
  port: number;
  /** Implicit TLS from the first byte (port 465). Otherwise STARTTLS, required unless the host is this machine. */
  secure: boolean;
  user?: string;
  pass?: string;
  requireTLS: boolean;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * SMTP settings from SMTP_URL (smtp://user:pass@host:587, smtps://user:pass@host:465; user and password URL-encoded)
 * or SMTP_HOST, SMTP_PORT (587), SMTP_USER, SMTP_PASS and SMTP_SECURE. null when neither is set.
 */
export function smtpConfig(e: Record<string, string | undefined> = process.env): SmtpConfig | null {
  let cfg: Omit<SmtpConfig, "requireTLS"> | null = null;
  if (e.SMTP_URL) {
    let u: URL;
    try {
      u = new URL(e.SMTP_URL);
    } catch {
      throw new Error("SMTP_URL is not a valid URL. Use smtp://user:password@host:587 or smtps://user:password@host:465.");
    }
    if (u.protocol !== "smtp:" && u.protocol !== "smtps:") throw new Error("SMTP_URL must start with smtp:// or smtps://.");
    const secure = u.protocol === "smtps:";
    cfg = {
      host: u.hostname,
      port: u.port ? Number(u.port) : secure ? 465 : 587,
      secure,
      user: u.username ? decodeURIComponent(u.username) : undefined,
      pass: u.password ? decodeURIComponent(u.password) : undefined,
    };
  } else if (e.SMTP_HOST) {
    const port = Number(e.SMTP_PORT || 587);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a port number (587, 465 or 25).");
    cfg = { host: e.SMTP_HOST, port, secure: e.SMTP_SECURE ? e.SMTP_SECURE === "true" : port === 465, user: e.SMTP_USER || undefined, pass: e.SMTP_PASS || undefined };
  }
  if (!cfg) return null;
  if (!cfg.host) throw new Error("SMTP_URL has no host.");
  // Credentials never travel in clear text: STARTTLS is required unless the server is on this machine (a local relay or a test sink).
  const requireTLS = !cfg.secure && e.SMTP_REQUIRE_TLS !== "false" && !LOOPBACK.has(cfg.host.toLowerCase());
  return { ...cfg, requireTLS };
}

/** RFC 5322 headers that callers may not set through `headers` (the mailer sets them). */
const RESERVED = new Set(["from", "to", "subject", "date", "message-id", "mime-version", "content-type", "content-transfer-encoding", "bcc", "cc"]);

export class SmtpMailer implements Mailer {
  readonly name = "smtp" as const;
  private transport: Transporter;
  constructor(
    readonly config: SmtpConfig,
    private from: string,
  ) {
    this.transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      requireTLS: config.requireTLS,
      ignoreTLS: !config.secure && !config.requireTLS && LOOPBACK.has(config.host.toLowerCase()),
      auth: config.user ? { user: config.user, pass: config.pass ?? "" } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }
  async send(mail: Mail) {
    const headers = Object.fromEntries(Object.entries(mail.headers ?? {}).filter(([k]) => !RESERVED.has(k.toLowerCase())));
    try {
      await this.transport.sendMail({ from: this.from, to: mail.to, subject: mail.subject, text: mail.text, headers });
    } catch (err) {
      // The code only: a server's reply can echo the account name, and the error never carries the password.
      const e = err as { responseCode?: number; code?: string };
      const what = e.responseCode ? `SMTP ${e.responseCode}` : (e.code ?? "no answer");
      throw new Error(`The SMTP server refused the email (${what}). Check SMTP_URL (or SMTP_HOST, SMTP_USER, SMTP_PASS) and that MAIL_FROM may send through it.`);
    }
  }
}

/** The configured mailer, or null (callers then show the link on screen). MAIL_FROM is required with a key or SMTP. */
export function getMailer(e: Record<string, string | undefined> = process.env): Mailer | null {
  const from = e.MAIL_FROM;
  const smtp = smtpConfig(e);
  if (!from && (e.BREVO_API_KEY || e.RESEND_API_KEY || smtp)) throw new Error("Set MAIL_FROM (a verified sender address) together with the mail API key or SMTP settings.");
  if (e.RESEND_API_KEY) return new ResendMailer(e.RESEND_API_KEY, from!);
  if (e.BREVO_API_KEY) return new BrevoMailer(e.BREVO_API_KEY, from!);
  if (smtp) return cachedSmtp(smtp, from!);
  return null;
}

/** One SMTP transport per configuration, so every email of a cron run does not open a new pool. */
const smtpCache = new Map<string, SmtpMailer>();
function cachedSmtp(cfg: SmtpConfig, from: string): SmtpMailer {
  const key = JSON.stringify([cfg, from]);
  let m = smtpCache.get(key);
  if (!m) smtpCache.set(key, (m = new SmtpMailer(cfg, from)));
  return m;
}

/** "Brevo", "Resend" or "SMTP (smtp.example.com:587)": for Data health. */
export function mailerLabel(m: Mailer): string {
  if (m instanceof SmtpMailer) return `SMTP (${m.config.host}:${m.config.port})`;
  return m.name === "brevo" ? "Brevo" : "Resend";
}
