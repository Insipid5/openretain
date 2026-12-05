import { CheckCircle2, CircleAlert, Clock } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

export type ResultTone = "good" | "warn" | "bad";
const ICON = { good: CheckCircle2, warn: Clock, bad: CircleAlert };

/**
 * A customer-facing end page (/u/done, an unknown /flow link): the workspace's brand when known, a round
 * result icon, a title and one line. Same card as the cancel flow, always in the theme's light tokens.
 */
export function ResultCard({ theme, tone, title, body, brandName, accent, children }: { theme: string; tone: ResultTone; title: string; body: string; brandName?: string | null; accent?: string | null; children?: ReactNode }) {
  const Icon = ICON[tone];
  const style = accent ? ({ "--accent": accent } as CSSProperties) : undefined;
  return (
    <main className="flow-page" data-theme={theme} data-mode="light" style={style}>
      <section className="flow-card" role={tone === "bad" ? "alert" : undefined}>
        {brandName ? (
          <header className="flow-head">
            <span className="flow-brand">
              <span className="flow-brand-dot" aria-hidden>
                {brandName.trim().slice(0, 1).toUpperCase()}
              </span>
              {brandName}
            </span>
          </header>
        ) : null}
        <div className="flow-done">
          <span className="flow-result-icon" data-tone={tone} aria-hidden>
            <Icon />
          </span>
          <h1>{title}</h1>
          <p className="flow-body">{body}</p>
          {children}
          <p className="flow-note">You can close this tab{brandName ? ` and go back to ${brandName}` : ""}.</p>
        </div>
      </section>
    </main>
  );
}
