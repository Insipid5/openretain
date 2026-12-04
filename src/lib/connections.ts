import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { connections } from "@/db/schema";
import { getProvider, type Provider } from "@/config/providers";
import { decrypt, encrypt } from "@/lib/crypto";
import { appSecret } from "@/lib/env";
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
    return JSON.parse(decrypt(blob, appSecret())) as Record<string, string>;
  } catch {
    return {};
  }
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
export function validateConnectionInput(provider: Provider, form: Record<string, string>, saved: string[]): { values: Record<string, string>; secrets: Record<string, string> } {
  const values: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  for (const f of provider.fields) {
    const raw = (form[f.name] ?? "").trim();
    if (f.kind === "secret") {
      if (raw && f.pattern && !new RegExp(f.pattern).test(raw)) throw new ConnectionInputError(`${f.label} does not look right. "Where do I find this?" shows where to copy it from.`);
      if (raw) secrets[f.name] = raw;
      else if (!saved.includes(f.name)) throw new ConnectionInputError(`Paste the ${f.label}.`);
      continue;
    }
    if (!raw) throw new ConnectionInputError(`Fill in ${f.label}.`);
    if (f.pattern && !new RegExp(f.pattern).test(raw)) throw new ConnectionInputError(`${f.label} does not look right. "Where do I find this?" shows where to copy it from.`);
    values[f.name] = f.kind === "url" ? parseSafeUrl(raw, provider.allowHostSuffixes).origin : raw;
  }
  return { values, secrets };
}

export async function saveConnection(workspaceId: number, providerId: string, form: Record<string, string>): Promise<ConnectionView> {
  const provider = getProvider(providerId);
  if (!provider) throw new ConnectionInputError("Unknown provider.");
  const db = await getDb();
  const [row] = await db.select().from(connections).where(and(eq(connections.workspaceId, workspaceId), eq(connections.provider, providerId)));
  const old = decodeSecrets(row?.secretsEncrypted ?? null);
  const { values, secrets } = validateConnectionInput(provider, form, Object.keys(old));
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
