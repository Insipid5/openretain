import data from "./providers.json";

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

export const PROVIDERS: Provider[] = data.providers as Provider[];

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
