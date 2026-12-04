/**
 * Theme registry (client-safe: no server imports). A theme is three things:
 *   1. a token set: src/themes/tokens/<id>.css, scoped to [data-theme="<id>"] (colours via light-dark(),
 *      so one block covers light, dark and system);
 *   2. chart settings that cannot be CSS (CHART_STYLE below);
 *   3. signature components: src/themes/<id>/slots.ts, registered in src/themes/slots.ts. A slot a
 *      theme leaves out falls back to Stamp's.
 * Names, descriptions and order live in themes.json.
 */
import { brand } from "@/config/brand";
import data from "./themes.json";

export type ThemeId = "stamp" | "harbor" | "pulse";

export interface ThemeMeta {
  id: string;
  name: string;
  description: string;
}

export const THEMES: ThemeMeta[] = data.themes;
export const THEME_IDS = THEMES.map((t) => t.id);
export const PICKER_ENABLED: boolean = data.picker !== false && THEMES.length > 1;
export const FALLBACK_THEME: string = data.default ?? THEMES[0]?.id ?? "stamp";

export const THEME_MODES = ["light", "dark", "system"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export const THEME_COOKIE = `${brand.slug}-theme`;
export const MODE_COOKIE = `${brand.slug}-mode`;
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const isThemeId = (v: unknown): v is ThemeId => typeof v === "string" && THEME_IDS.includes(v);
export const isThemeMode = (v: unknown): v is ThemeMode => typeof v === "string" && (THEME_MODES as readonly string[]).includes(v);

/** Browser choice, else the install default (owner setting), else DEFAULT_THEME, else themes.json's default. */
export function resolveTheme(cookie: string | undefined, instanceDefault: string | null | undefined, envDefault: string | undefined = undefined): ThemeId {
  for (const t of [cookie, instanceDefault, envDefault]) if (isThemeId(t)) return t;
  return (isThemeId(FALLBACK_THEME) ? FALLBACK_THEME : THEME_IDS[0]!) as ThemeId;
}

/** Chart settings Recharts takes as props (colours are CSS tokens, see --chart-* in the token files). */
export interface ChartStyle {
  /** Corner radius of bars, in px. */
  barRadius: number;
  /** Gap between bar groups as Recharts barCategoryGap. */
  barGap: string;
  /** Curve of the recovered line. */
  curve: "monotone" | "linear" | "step";
  /** Dash pattern of the recovered line ("" = solid). */
  dash: string;
  lineWidth: number;
}

export const CHART_STYLE: Record<ThemeId, ChartStyle> = {
  stamp: { barRadius: 0, barGap: "22%", curve: "monotone", dash: "1 4", lineWidth: 2.25 },
  harbor: { barRadius: 6, barGap: "30%", curve: "monotone", dash: "", lineWidth: 2.25 },
  pulse: { barRadius: 1, barGap: "40%", curve: "linear", dash: "", lineWidth: 1.75 },
};
