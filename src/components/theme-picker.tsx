"use client";

import { useState, useTransition } from "react";
import { setDefaultThemeAction, type ActionState } from "@/app/actions";
import { FormMessage } from "@/components/forms";
import { MODE_COOKIE, THEME_COOKIE, THEME_COOKIE_MAX_AGE, THEME_MODES, THEMES, type ThemeMode } from "@/themes/registry";

function writeCookie(name: string, value: string) {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${name}=${value}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax${secure}`;
}

/**
 * Settings › Appearance. The server already rendered <html data-theme data-mode> from the cookies, so a
 * choice only swaps the attributes (tokens change at once, no reload) and writes the cookie.
 */
export function ThemePicker({ theme: initialTheme, mode: initialMode, canSetDefault }: { theme: string; mode: ThemeMode; canSetDefault: boolean }) {
  const [theme, setTheme] = useState(initialTheme);
  const [mode, setMode] = useState(initialMode);
  const [state, setState] = useState<ActionState>({});
  const [pending, start] = useTransition();
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div role="radiogroup" aria-label="Theme" className="themes">
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={theme === t.id}
            data-theme-option={t.id}
            onClick={() => {
              writeCookie(THEME_COOKIE, t.id);
              document.documentElement.dataset.theme = t.id;
              setTheme(t.id);
            }}
          >
            <span data-theme={t.id} data-mode={mode} className="swatch" aria-hidden>
              <i style={{ background: "var(--bg)" }} />
              <i style={{ background: "var(--ink)" }} />
              <i style={{ background: "var(--accent)" }} />
            </span>
            <strong>{t.name}</strong>
            <span className="muted small">{t.description}</span>
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="Colour mode" className="row">
        {THEME_MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            className={mode === m ? undefined : "quiet"}
            onClick={() => {
              writeCookie(MODE_COOKIE, m);
              document.documentElement.dataset.mode = m;
              setMode(m);
            }}
          >
            {m[0]!.toUpperCase() + m.slice(1)}
          </button>
        ))}
      </div>
      {canSetDefault ? (
        <div className="row">
          <button type="button" className="quiet" disabled={pending} onClick={() => start(async () => setState(await setDefaultThemeAction(theme)))}>
            Make this the default for everyone
          </button>
          <FormMessage state={state} />
        </div>
      ) : null}
    </div>
  );
}
