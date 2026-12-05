import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const VERSION = "v1";

function keyFrom(secret: string, purpose: string): Buffer {
  return createHash("sha256").update(`${purpose}:${secret}`).digest();
}

/** Encrypts a string with AES-256-GCM. Output: `v1.<iv>.<tag>.<ciphertext>` (base64url). */
export function encrypt(plaintext: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret, "token"), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv, tag, ciphertext].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function decrypt(payload: string, secret: string): string {
  const [version, iv, tag, ciphertext] = payload.split(".");
  if (version !== VERSION || !iv || !tag || ciphertext === undefined) throw new Error("Unrecognised ciphertext format");
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret, "token"), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}

/** Decrypts with the first secret that opens the payload; `index` says which one (0: the current one). */
export function decryptAny(payload: string, secrets: string[]): { plaintext: string; index: number } {
  let last: unknown = new Error("No secret given");
  for (let i = 0; i < secrets.length; i++) {
    try {
      return { plaintext: decrypt(payload, secrets[i]!), index: i };
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

/** HMAC-signed, expiring session value: `<expiresAtMs>.<signature>`. */
export function signSession(expiresAt: number, secret: string): string {
  const sig = createHmac("sha256", keyFrom(secret, "session")).update(String(expiresAt)).digest("base64url");
  return `${expiresAt}.${sig}`;
}

export function verifySession(value: string | undefined, secret: string, now = Date.now()): boolean {
  if (!value) return false;
  const [exp, sig] = value.split(".");
  const expiresAt = Number(exp);
  if (!sig || !Number.isFinite(expiresAt) || expiresAt < now) return false;
  const expected = Buffer.from(signSession(expiresAt, secret).split(".")[1]!);
  const actual = Buffer.from(sig);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Constant-time string comparison for passwords and bearer secrets. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Shows only the last 4 characters of a secret. */
export function maskSecret(value: string): string {
  return value.length <= 4 ? "••••" : `••••${value.slice(-4)}`;
}
