import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { brand } from "@/config/brand";
import { SkewListener } from "@/components/update-reload";
import { getDb } from "@/db";
import { instance } from "@/db/schema";
import { env } from "@/lib/env";
import { isThemeMode, MODE_COOKIE, resolveTheme, THEME_COOKIE } from "@/themes/registry";
import "@/themes/tokens.css";
import "./globals.css";

export const metadata: Metadata = { title: { default: brand.name, template: `%s · ${brand.name}` }, description: brand.tagline };
export const viewport: Viewport = { width: "device-width", initialScale: 1, colorScheme: "light dark" };

/** The install default theme (owner setting). Public: it is only a theme id. */
async function instanceTheme(): Promise<string | null> {
  try {
    const db = await getDb();
    const [row] = await db.select({ theme: instance.theme }).from(instance).where(eq(instance.id, 1));
    return row?.theme ?? null;
  } catch {
    return null;
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const theme = resolveTheme(jar.get(THEME_COOKIE)?.value, await instanceTheme(), env.defaultTheme);
  const m = jar.get(MODE_COOKIE)?.value;
  const mode = isThemeMode(m) ? m : "system";
  return (
    <html lang="en" data-theme={theme} data-mode={mode} suppressHydrationWarning>
      <body>
        {children}
        <SkewListener />
      </body>
    </html>
  );
}
