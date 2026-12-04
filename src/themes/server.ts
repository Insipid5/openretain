import "server-only";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { cache } from "react";
import { getDb } from "@/db";
import { instance } from "@/db/schema";
import { env } from "@/lib/env";
import { isThemeMode, MODE_COOKIE, resolveTheme, THEME_COOKIE, type ThemeId, type ThemeMode } from "./registry";

/** The install default theme (owner setting). Public: it is only a theme id, read without a session (login needs it). */
export const instanceTheme = cache(async (): Promise<string | null> => {
  try {
    const db = await getDb();
    const [row] = await db.select({ theme: instance.theme }).from(instance).where(eq(instance.id, 1));
    return row?.theme ?? null;
  } catch {
    return null;
  }
});

/** This browser's theme and mode: its cookies, else the install default and the system mode. */
export const currentTheme = cache(async (): Promise<{ theme: ThemeId; mode: ThemeMode }> => {
  const jar = await cookies();
  const theme = resolveTheme(jar.get(THEME_COOKIE)?.value, await instanceTheme(), env.defaultTheme);
  const m = jar.get(MODE_COOKIE)?.value;
  return { theme, mode: isThemeMode(m) ? m : "system" };
});
