import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { connections } from "@/db/schema";
import { getProvider, type Provider } from "@/config/providers";
import { decryptAny, encrypt } from "@/lib/crypto";
import { appSecret, appSecrets } from "@/lib/env";
import { parseSafeUrl } from "@/lib/safe-url";

/*
 * Connections UX (OpenMargin: "Reconnect" made the owner paste every credential again).
 * - Non-secret values are stored as typed and prefilled on the next visit.
 * - Secrets are encrypted together; the browser only learns WHICH secrets are saved, never a value.
 * - A secret field left empty keeps the saved secret; a typed one replaces it.
 */

export class ConnectionInputError extends Error {}

export interface ConnectionView {
  provider: string;
  values: Record<string, string>;
  savedSecrets: string[];
  currency: string | null;
  status: string;
  updatedAt: Date | null;
  /** Demo only: what a saved secret looks like masked (rk_live_••••4f2a). Real installs never show any part of one. */
  masks?: Record<string, string>;
}

function decodeSecrets(blob: string | null): Record<string, string> {
  if (!blob) return {};
  try {
    // The previous APP_SECRET too, during its rotation (reencryptSecrets moves everything to the new one).
    return JSON.parse(decryptAny(blob, appSecrets()).plaintext) as Record<string, string>;
  } catch {
    return {};
  }
}

/**
 * During an APP_SECRET rotation (APP_SECRET_PREVIOUS set): re-encrypts every stored connection secret and 2FA secret
 * that still opens only with the previous secret. Run by the scheduled job; safe to run any number of times. Returns
 * how many were moved and how many open with neither secret (those need to be saved again).
 */
export async function reencryptSecrets(): Promise<{ moved: number; unreadable: number; total: number }> {
  const secrets = appSecrets();
  const out = { moved: 0, unreadable: 0, total: 0 };
  if (secrets.length < 2) return out;
  const db = await getDb();
  const { users } = await import("@/db/schema");
  for (const row of await db.select({ id: connections.id, blob: connections.secretsEncrypted }).from(connections)) {
    if (!row.blob) continue;
    out.total++;
    try {
      const r = decryptAny(row.blob, secrets);
      if (r.index === 0) continue;
      await db.update(connections).set({ secretsEncrypted: encrypt(r.plaintext, secrets[0]!) }).where(eq(connections.id, row.id));
      out.moved++;
    } catch {
      out.unreadable++;
    }
  }
  for (const u of await db.select({ id: users.id, blob: users.totpSecret }).from(users)) {
    if (!u.blob) continue;
    out.total++;
    try {
      const r = decryptAny(u.blob, secrets);
      if (r.index === 0) continue;
      await db.update(users).set({ totpSecret: encrypt(r.plaintext, secrets[0]!) }).where(eq(users.id, u.id));
      out.moved++;
    } catch {
      out.unreadable++;
    }
  }
  return out;
}

/** What a form may show: values, names of saved secrets, status. No secret ever. */
export async function connectionView(workspaceId: number, providerId: string): Promise<ConnectionView> {
  const db = await getDb();
  const [row] = await db.select().from(connections).where(and(eq(connections.workspaceId, workspaceId), eq(connections.provider, providerId)));
  if (!row) return { provider: providerId, values: {}, savedSecrets: [], currency: null, status: "none", updatedAt: null };
  return {
    provider: providerId,
    values: row.values,
    savedSecrets: Object.keys(decodeSecrets(row.secretsEncrypted)).sort(),
    currency: row.currency,
    status: row.status,
    updatedAt: row.updatedAt,
  };
}

/** Validates the form against the provider's fields. Pure, so it is unit-tested. */
export function validateConnectionInput(
  provider: Provider,
  form: Record<string, string>,
  saved: string[],
  /** The saved secrets themselves (server side only), for checks across fields such as the Stripe keys' mode. */
  savedSecret?: Record<string, string>,
): { values: Record<string, string>; secrets: Record<string, string> } {
  const values: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  for (const f of provider.fields) {
    const raw = (form[f.name] ?? "").trim();
    if (f.kind === "secret") {
      if (raw && f.pattern && !new RegExp(f.pattern).test(raw)) throw new ConnectionInputError(`${f.label} does not look right. "Where do I find this?" shows where to copy it from.`);
      if (raw) secrets[f.name] = raw;
      else if (!saved.includes(f.name) && !f.optional) throw new ConnectionInputError(`Paste the ${f.label}.`);
      continue;
    }
    if (!raw) throw new ConnectionInputError(`Fill in ${f.label}.`);
    if (f.pattern && !new RegExp(f.pattern).test(raw)) throw new ConnectionInputError(`${f.label} does not look right. "Where do I find this?" shows where to copy it from.`);
    values[f.name] = f.kind === "url" ? parseSafeUrl(raw, provider.allowHostSuffixes).origin : raw;
  }
  if (provider.needsOneOf?.length && !provider.needsOneOf.some((n) => secrets[n] || saved.includes(n))) {
    const labels = provider.needsOneOf.map((n) => provider.fields.find((f) => f.name === n)?.label.replace(/ \(optional\)$/, "") ?? n);
    throw new ConnectionInputError(`Paste the ${labels[0]}${labels.length > 1 ? ` or the ${labels.slice(1).join(" or the ")}` : ""}.`);
  }
  // Stripe: a read-only key and a write key of different modes would read one account's data and write to another's.
  if (provider.id === "stripe" && (secrets.secretKey || secrets.readKey)) {
    const mode = (k: string | undefined) => (k ? (k.includes("_live_") ? "live" : "test") : null);
    const w = mode(secrets.secretKey ?? savedSecret?.secretKey);
    const r = mode(secrets.readKey ?? savedSecret?.readKey);
    if (w && r && w !== r) throw new ConnectionInputError("The read-only key and the write key must both be live keys or both be test keys.");
  }
  return { values, secrets };
}

export async function saveConnection(workspaceId: number, providerId: string, form: Record<string, string>): Promise<ConnectionView> {
  const provider = getProvider(providerId);
  if (!provider) throw new ConnectionInputError("Unknown provider.");
  const db = await getDb();
  const [row] = await db.select().from(connections).where(and(eq(connections.workspaceId, workspaceId), eq(connections.provider, providerId)));
  const old = decodeSecrets(row?.secretsEncrypted ?? null);
  const { values, secrets } = validateConnectionInput(provider, form, Object.keys(old), old);
  const merged = { ...old, ...secrets };
  const data = { values, secretsEncrypted: encrypt(JSON.stringify(merged), appSecret()), status: "saved", updatedAt: new Date() };
  if (row) await db.update(connections).set(data).where(eq(connections.id, row.id));
  else await db.insert(connections).values({ workspaceId, provider: providerId, ...data });
  return connectionView(workspaceId, providerId);
}

/** Server-side only, for the code that calls the provider's API. Never return this to a component. */
export async function connectionSecrets(workspaceId: number, providerId: string): Promise<Record<string, string>> {
  const db = await getDb();
  const [row] = await db.select({ s: connections.secretsEncrypted }).from(connections).where(and(eq(connections.workspaceId, workspaceId), eq(connections.provider, providerId)));
  return decodeSecrets(row?.s ?? null);
}

export async function removeConnection(workspaceId: number, providerId: string) {
  const db = await getDb();
  await db.delete(connections).where(and(eq(connections.workspaceId, workspaceId), eq(connections.provider, providerId)));
}
