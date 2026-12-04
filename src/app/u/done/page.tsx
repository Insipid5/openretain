import { CheckCircle2, CircleAlert, Clock } from "lucide-react";
import { brandFor } from "@/lib/retention/service";
import { currentTheme } from "@/themes/server";

export const metadata = { title: "Payment details", robots: { index: false, follow: false } };

type Tone = "good" | "warn" | "bad";
const MESSAGES: Record<string, [string, string, Tone]> = {
  ok: ["Thank you!", "Your card is updated. We retry the open payment right away; you don't need to do anything else.", "good"],
  settled: ["All set", "This payment is already settled, or the link has expired. Nothing else to do.", "good"],
  invalid: ["This link is not valid", "It may have been replaced by a newer email. Use the link in the latest email we sent you.", "bad"],
  back: ["Welcome back!", "Your subscription is active again. Thank you for coming back.", "good"],
  busy: ["Too many tries", "Wait a minute and open the link again.", "warn"],
  error: ["Something went wrong", "We couldn't open the payment page. Please try again in a few minutes.", "bad"],
};
const ICON = { good: CheckCircle2, warn: Clock, bad: CircleAlert };

/** Where Stripe sends the customer back after updating a card or restarting a subscription. */
export default async function Done({ searchParams }: { searchParams: Promise<{ state?: string; w?: string }> }) {
  const q = await searchParams;
  const [title, body, tone] = MESSAGES[q.state ?? "ok"] ?? MESSAGES.ok!;
  const [{ theme }, brand] = await Promise.all([currentTheme(), q.w ? brandFor(String(q.w)) : null]);
  const Icon = ICON[tone];
  const style = brand?.accent ? ({ "--accent": brand.accent } as React.CSSProperties) : undefined;
  return (
    <main className="flow-page" data-theme={theme} data-mode="light" style={style}>
      <section className="flow-card">
        {brand?.brandName ? (
          <header className="flow-head">
            <span className="flow-brand">
              <span className="flow-brand-dot" aria-hidden>
                {brand.brandName.trim().slice(0, 1).toUpperCase()}
              </span>
              {brand.brandName}
            </span>
          </header>
        ) : null}
        <div className="flow-done">
          <span className="flow-result-icon" data-tone={tone} aria-hidden>
            <Icon />
          </span>
          <h1>{title}</h1>
          <p className="flow-body">{body}</p>
          <p className="flow-note">You can close this tab{brand?.brandName ? ` and go back to ${brand.brandName}` : ""}.</p>
        </div>
      </section>
    </main>
  );
}
