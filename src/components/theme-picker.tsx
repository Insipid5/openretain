"use client";

import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setDefaultThemeAction, type ActionState } from "@/app/actions";
import { FormMessage } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MODE_COOKIE, THEME_COOKIE, THEME_COOKIE_MAX_AGE, THEME_MODES, THEMES, type ThemeMode } from "@/themes/registry";

function writeCookie(name: string, value: string) {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${name}=${value}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax${secure}`;
}

const MODE_ICON = { light: Sun, dark: Moon, system: Monitor } as const;

/** A tiny drawing of the theme: its sidebar, desk, paper and accent, in its own tokens. */
function Thumb({ id, mode }: { id: string; mode: ThemeMode }) {
  return (
    <span data-theme={id} data-mode={mode} aria-hidden className="relative block h-[92px] overflow-hidden rounded-[8px] border border-border bg-[var(--bg)]">
      <span className="absolute inset-y-0 left-0 w-[30%] bg-[var(--nav-bg)]">
        <span className="absolute top-3 left-2.5 h-1.5 w-8 rounded-full bg-[var(--nav-fg)] opacity-80" />
        <span className="absolute top-7 left-2 h-3 w-[70%] rounded-[3px] bg-[var(--nav-active-bg)]" />
        <span className="absolute top-12 left-2.5 h-1 w-7 rounded-full bg-[var(--nav-muted)] opacity-70" />
        <span className="absolute top-15 left-2.5 h-1 w-9 rounded-full bg-[var(--nav-muted)] opacity-70" />
      </span>
      <span className="absolute top-3 bottom-0 left-[36%] w-[24%] bg-[var(--paper)] shadow-sm">
        <span className="absolute top-2 left-2 h-1 w-[70%] rounded-full bg-[var(--paper-muted)] opacity-60" />
        <span className="absolute top-5 left-2 h-1 w-[50%] rounded-full bg-[var(--paper-muted)] opacity-60" />
        <span className="absolute top-9 left-2 h-3 w-[62%] rounded-[2px] bg-[var(--paper-ink)]" />
      </span>
      <span className="absolute top-3 right-3 left-[66%] h-9 rounded-[4px] bg-[var(--surface)] shadow-sm" />
      <span className="absolute right-3 bottom-3 left-[66%] flex h-8 items-end gap-0.5 px-1">
        {[40, 70, 55, 90, 65].map((h, i) => (
          <span key={i} className="flex-1 rounded-t-[1px] bg-[var(--chart-saved)]" style={{ height: `${h}%` }} />
        ))}
      </span>
      <span className="absolute top-[54px] left-[46%] -rotate-12 rounded-[3px] border-2 border-[var(--stamp)] px-1 text-[7px] leading-tight font-bold tracking-[0.12em] text-[var(--stamp)]">KEPT</span>
    </span>
  );
}

/**
 * Settings › Appearance. The server rendered <html data-theme data-mode> from the cookies, so a choice
 * swaps the attributes (tokens change at once), writes the cookie and refreshes the server components so
 * the theme's signature components (slip, buoy, monitor) re-render.
 */
export function ThemePicker({ theme: initialTheme, mode: initialMode, canSetDefault }: { theme: string; mode: ThemeMode; canSetDefault: boolean }) {
  const router = useRouter();
  const [theme, setTheme] = useState(initialTheme);
  const [mode, setMode] = useState(initialMode);
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-5">
      <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
        {THEMES.map((t) => {
          const on = theme === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-theme-option={t.id}
              onClick={() => {
                writeCookie(THEME_COOKIE, t.id);
                document.documentElement.dataset.theme = t.id;
                setTheme(t.id);
                router.refresh();
              }}
              className={cn(
                "grid content-start gap-2.5 rounded-[var(--radius-panel)] border-[1.5px] bg-surface p-3 text-left transition-colors hover:border-border-strong",
                on ? "border-primary ring-1 ring-primary" : "border-border",
              )}
            >
              <Thumb id={t.id} mode={mode} />
              <span className="flex min-h-5 items-center justify-between gap-2">
                <strong className="text-[14.5px] text-fg">{t.name}</strong>
                {on ? (
                  <span className="grid size-5 place-items-center rounded-full bg-primary text-on-primary">
                    <Check className="size-3" aria-hidden />
                  </span>
                ) : null}
              </span>
              <span className="text-[12.5px] leading-snug text-muted">{t.description}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[13px] font-medium text-fg">Mode</span>
        <div role="radiogroup" aria-label="Colour mode" className="flex gap-0.5 rounded-[var(--radius-control)] border border-border bg-surface p-0.5">
          {THEME_MODES.map((m) => {
            const Icon = MODE_ICON[m];
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => {
                  writeCookie(MODE_COOKIE, m);
                  document.documentElement.dataset.mode = m;
                  setMode(m);
                }}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-3 text-[13px] font-medium text-fg-2 hover:bg-surface-2 hover:text-fg",
                  mode === m && "bg-primary text-on-primary hover:bg-primary hover:text-on-primary",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {m[0]!.toUpperCase() + m.slice(1)}
              </button>
            );
          })}
        </div>
      </div>
      {canSetDefault ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="quiet" disabled={pending} onClick={() => start(async () => setState(await setDefaultThemeAction(theme)))}>
            Make this the default for everyone
          </Button>
          <FormMessage state={state} />
        </div>
      ) : null}
    </div>
  );
}
