import data from "./providers.json";
import { eventSentence, permissionSentence } from "@/lib/stripe-requirements";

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
  help: HelpStep[];
}

export interface Provider {
  id: string;
  name: string;
  description: string;
  allowHostSuffixes: string[];
  fields: ProviderField[];
}

/** Placeholders in the help texts, filled from the one list of Stripe requirements (src/lib/stripe-requirements.ts). */
const FILL: Record<string, string> = { "{stripePermissions}": permissionSentence(), "{stripeEvents}": eventSentence() };
const fill = (text: string) => text.replace(/\{stripe(Permissions|Events)\}/g, (m) => FILL[m] ?? m);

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
