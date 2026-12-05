import data from "./providers.json";
import { eventSentence, permissionSentence, READ_KEY_PERMISSIONS } from "@/lib/stripe-requirements";

export type FieldKind = "text" | "url" | "secret";

export interface HelpStep {
  text: string;
  href?: string;
  linkText?: string;
}

export interface ProviderField {
  name: string;
  label: string;
  kind: FieldKind;
  placeholder?: string;
  pattern?: string;
  /** A secret that may be left out (the provider's needsOneOf can still require one of several). */
  optional?: boolean;
  help: HelpStep[];
}

export interface Provider {
  id: string;
  name: string;
  description: string;
  allowHostSuffixes: string[];
  fields: ProviderField[];
  /** At least one of these secrets must be saved (Stripe: the write key or the read-only key). */
  needsOneOf?: string[];
}

/** Placeholders in the help texts, filled from the one list of Stripe requirements (src/lib/stripe-requirements.ts). */
const readSentence = `Read access to ${READ_KEY_PERMISSIONS.map((p) => p.resource).slice(0, -1).join(", ")} and ${READ_KEY_PERMISSIONS.at(-1)!.resource}`;
const FILL: Record<string, string> = { "{stripePermissions}": permissionSentence(), "{stripeReadPermissions}": readSentence, "{stripeEvents}": eventSentence() };
const fill = (text: string) => text.replace(/\{stripe(Permissions|ReadPermissions|Events)\}/g, (m) => FILL[m] ?? m);

export const PROVIDERS: Provider[] = (data.providers as Provider[]).map((p) => ({ ...p, fields: p.fields.map((f) => ({ ...f, help: f.help.map((h) => ({ ...h, text: fill(h.text) })) })) }));

export function getProvider(id: string): Provider | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

/** Problems with the helper lists (also checked by forge_check's `connections` gate and tests/connections.test.ts). */
export function helperProblems(providers: Provider[] = PROVIDERS): string[] {
  const out: string[] = [];
  for (const p of providers)
    for (const f of p.fields) {
      if (!f.help?.length) out.push(`${p.id}.${f.name}: no "Where do I find this?" steps`);
      for (const [i, s] of (f.help ?? []).entries()) {
        if (!s.text?.trim()) out.push(`${p.id}.${f.name}: step ${i + 1} is empty`);
        if (s.href && !/^https:\/\//.test(s.href)) out.push(`${p.id}.${f.name}: step ${i + 1} link is not https`);
      }
    }
  return out;
}
