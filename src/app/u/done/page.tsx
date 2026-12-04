import { currentTheme } from "@/themes/server";

export const metadata = { title: "Payment details", robots: { index: false, follow: false } };

const MESSAGES: Record<string, [string, string]> = {
  ok: ["Thank you!", "Your card is updated. We retry the open payment right away; you don't need to do anything else."],
  settled: ["All set", "This payment is already settled, or the link has expired. Nothing else to do."],
  invalid: ["This link is not valid", "It may have been replaced by a newer email. Use the link in the latest email we sent you."],
  back: ["Welcome back!", "Your subscription is active again. Thank you for coming back."],
  busy: ["Too many tries", "Wait a minute and open the link again."],
  error: ["Something went wrong", "We couldn't open the payment page. Please try again in a few minutes."],
};

export default async function Done({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  const [title, body] = MESSAGES[(await searchParams).state ?? "ok"] ?? MESSAGES.ok!;
  const { theme } = await currentTheme();
  return (
    <main className="flow-page" data-theme={theme} data-mode="light">
      <section className="flow-card flow-done">
        <h1>{title}</h1>
        <p>{body}</p>
      </section>
    </main>
  );
}
