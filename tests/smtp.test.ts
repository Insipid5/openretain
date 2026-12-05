import { createServer, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getMailer, mailerLabel, SmtpMailer, smtpConfig } from "@/lib/mail";

/*
 * SMTP mail transport (gap E) against a local SMTP sink: a plain-text SMTP server on 127.0.0.1 that records every
 * message, the credentials it was given, and can refuse a recipient.
 */

interface Received {
  from: string;
  to: string[];
  data: string;
  auth: string | null;
}

class SmtpSink {
  server: Server;
  port = 0;
  messages: Received[] = [];
  refuse = new Set<string>();
  constructor() {
    this.server = createServer((socket) => this.session(socket));
  }
  start() {
    return new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", () => {
        this.port = (this.server.address() as { port: number }).port;
        resolve();
      }),
    );
  }
  stop() {
    return new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
  private session(socket: Socket) {
    let buf = "";
    let inData = false;
    let msg: Received = { from: "", to: [], data: "", auth: null };
    const say = (line: string) => socket.write(`${line}\r\n`);
    say("220 sink.test ESMTP");
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buf.indexOf("\r\n.\r\n");
          if (end < 0) return;
          msg.data = buf.slice(0, end).replace(/^\.\./gm, ".");
          buf = buf.slice(end + 5);
          inData = false;
          this.messages.push(msg);
          msg = { from: "", to: [], data: "", auth: msg.auth };
          say("250 2.0.0 queued");
          continue;
        }
        const nl = buf.indexOf("\r\n");
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO") socket.write("250-sink.test\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n");
        else if (cmd === "HELO") say("250 sink.test");
        else if (cmd === "AUTH") {
          msg.auth = Buffer.from(line.split(" ")[2] ?? "", "base64").toString("utf8");
          say("235 2.7.0 Authentication successful");
        } else if (cmd === "MAIL") {
          msg.from = /<([^>]*)>/.exec(line)?.[1] ?? "";
          say("250 2.1.0 OK");
        } else if (cmd === "RCPT") {
          const to = /<([^>]*)>/.exec(line)?.[1] ?? "";
          if (this.refuse.has(to)) say("550 5.1.1 No such user");
          else {
            msg.to.push(to);
            say("250 2.1.5 OK");
          }
        } else if (cmd === "DATA") {
          inData = true;
          say("354 End data with <CR><LF>.<CR><LF>");
        } else if (cmd === "RSET") say("250 OK");
        else if (cmd === "QUIT") {
          say("221 Bye");
          socket.end();
        } else say("250 OK");
      }
    });
  }
}

const sink = new SmtpSink();
beforeAll(() => sink.start());
afterAll(() => sink.stop());

describe("SMTP settings", () => {
  it("reads SMTP_URL, with implicit TLS on smtps and STARTTLS required for a remote server", () => {
    expect(smtpConfig({ SMTP_URL: "smtp://AKIA%2Fuser:p%40ss@email-smtp.eu-west-1.amazonaws.com:587" })).toEqual({
      host: "email-smtp.eu-west-1.amazonaws.com",
      port: 587,
      secure: false,
      user: "AKIA/user",
      pass: "p@ss",
      requireTLS: true,
    });
    expect(smtpConfig({ SMTP_URL: "smtps://u:p@smtp.postmarkapp.com" })).toMatchObject({ port: 465, secure: true, requireTLS: false });
    expect(smtpConfig({ SMTP_URL: "smtp://127.0.0.1:2525" })).toMatchObject({ requireTLS: false, user: undefined });
    expect(() => smtpConfig({ SMTP_URL: "http://smtp.example.com" })).toThrow(/smtp:\/\//);
    expect(() => smtpConfig({ SMTP_URL: "not a url" })).toThrow(/not a valid URL/);
  });
  it("reads SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_SECURE", () => {
    expect(smtpConfig({ SMTP_HOST: "smtp.mailgun.org", SMTP_USER: "postmaster@mg.example.com", SMTP_PASS: "x" })).toEqual({
      host: "smtp.mailgun.org",
      port: 587,
      secure: false,
      user: "postmaster@mg.example.com",
      pass: "x",
      requireTLS: true,
    });
    expect(smtpConfig({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "465" })).toMatchObject({ secure: true });
    expect(smtpConfig({ SMTP_HOST: "smtp.example.com", SMTP_REQUIRE_TLS: "false" })).toMatchObject({ requireTLS: false });
    expect(() => smtpConfig({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "lots" })).toThrow(/SMTP_PORT/);
    expect(smtpConfig({})).toBeNull();
  });
  it("is used when no HTTPS mail key is set, and needs MAIL_FROM", () => {
    const m = getMailer({ SMTP_URL: `smtp://127.0.0.1:${sink.port}`, MAIL_FROM: "Acme <billing@acme.test>" });
    expect(m?.name).toBe("smtp");
    expect(mailerLabel(m!)).toBe(`SMTP (127.0.0.1:${sink.port})`);
    expect(getMailer({ SMTP_URL: "smtp://127.0.0.1:2525", RESEND_API_KEY: "re_x", MAIL_FROM: "a@b.test" })?.name).toBe("resend");
    expect(() => getMailer({ SMTP_URL: "smtp://127.0.0.1:2525" })).toThrow(/MAIL_FROM/);
  });
});

describe("SMTP delivery to a local sink", () => {
  it("sends the email with its headers, authenticated", async () => {
    const m = new SmtpMailer(smtpConfig({ SMTP_URL: `smtp://sink-user:s3cret@127.0.0.1:${sink.port}` })!, "Acme Billing <billing@acme.test>");
    await m.send({
      to: "jane@example.com",
      subject: "Your payment didn't go through · Ünïcode",
      text: "Hi Jane,\n.\nUpdate your card: https://retain.example.com/u/abc\n",
      headers: { "List-Unsubscribe": "<https://retain.example.com/u/unsubscribe/1.x>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", Bcc: "spy@evil.test" },
    });
    const got = sink.messages.at(-1)!;
    expect(got.from).toBe("billing@acme.test");
    expect(got.to).toEqual(["jane@example.com"]);
    expect(got.auth).toBe("\u0000sink-user\u0000s3cret");
    expect(got.data).toMatch(/^From: Acme Billing <billing@acme\.test>$/m);
    expect(got.data).toMatch(/^To: jane@example\.com$/m);
    expect(got.data).toMatch(/^Subject: =\?UTF-8\?/m);
    expect(got.data).toMatch(/^List-Unsubscribe: <https:\/\/retain\.example\.com\/u\/unsubscribe\/1\.x>$/m);
    expect(got.data).toMatch(/^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m);
    // A caller cannot add recipients through the extra headers.
    expect(got.data).not.toMatch(/spy@evil/);
    expect(got.data).toContain("Update your card: https://retain.example.com/u/abc");
  });
  it("reports a refused recipient by its SMTP code, never with the password", async () => {
    sink.refuse.add("nobody@example.com");
    const m = new SmtpMailer(smtpConfig({ SMTP_URL: `smtp://sink-user:s3cret@127.0.0.1:${sink.port}` })!, "billing@acme.test");
    const err = await m.send({ to: "nobody@example.com", subject: "x", text: "y" }).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toMatch(/SMTP 550/);
    expect(err?.message).not.toContain("s3cret");
  });
  it("says when nothing answers", async () => {
    const m = new SmtpMailer({ host: "127.0.0.1", port: 1, secure: false, requireTLS: false }, "billing@acme.test");
    await expect(m.send({ to: "a@example.com", subject: "x", text: "y" })).rejects.toThrow(/refused the email \((ECONNECTION|ESOCKET|ETIMEDOUT|no answer)\)/);
  });
});
