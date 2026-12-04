import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { brand } from "@/config/brand";
import { SkewListener } from "@/components/update-reload";
import { currentTheme } from "@/themes/server";
import "./globals.css";

/*
 * Theme fonts (OFL-1.1, licences next to the files in src/themes/fonts). Each theme's tokens pick from
 * these variables; a font no rule uses is never downloaded.
 */
const fraunces = localFont({ src: "../themes/fonts/Fraunces-var.woff2", variable: "--font-fraunces", weight: "100 900", display: "swap" });
const courier = localFont({
  src: [
    { path: "../themes/fonts/CourierPrime-400.woff2", weight: "400" },
    { path: "../themes/fonts/CourierPrime-700.woff2", weight: "700" },
  ],
  variable: "--font-courier",
  display: "swap",
});
const onest = localFont({ src: "../themes/fonts/Onest-var.woff2", variable: "--font-onest", weight: "100 900", display: "swap" });
const bricolage = localFont({
  src: "../themes/fonts/BricolageGrotesque-var.woff2",
  variable: "--font-bricolage",
  weight: "200 800",
  display: "swap",
  preload: false,
  declarations: [{ prop: "font-stretch", value: "75% 100%" }],
});
const geist = localFont({ src: "../themes/fonts/Geist-var.woff2", variable: "--font-geist", weight: "100 900", display: "swap", preload: false });
const geistMono = localFont({ src: "../themes/fonts/GeistMono-var.woff2", variable: "--font-geist-mono", weight: "100 900", display: "swap", preload: false });
const fontVars = [fraunces, courier, onest, bricolage, geist, geistMono].map((f) => f.variable).join(" ");

export const metadata: Metadata = { title: { default: brand.name, template: `%s · ${brand.name}` }, description: brand.tagline };
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#efe8db" },
    { media: "(prefers-color-scheme: dark)", color: "#14110d" },
  ],
};

/** The Overview slip prints in once per browser session; later visits show it at rest. */
const printedScript = `try{if(sessionStorage.getItem("${brand.slug}-printed"))document.documentElement.setAttribute("data-printed","")}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { theme, mode } = await currentTheme();
  return (
    <html lang="en" data-theme={theme} data-mode={mode} suppressHydrationWarning className={fontVars}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: printedScript }} />
      </head>
      <body>
        {children}
        <SkewListener />
      </body>
    </html>
  );
}
