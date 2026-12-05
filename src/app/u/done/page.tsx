import { ResultCard, type ResultTone } from "@/components/result-card";
import { brandFor } from "@/lib/retention/service";
import { currentTheme } from "@/themes/server";

export const metadata = { title: "Payment details", robots: { index: false, follow: false } };

type Tone = ResultTone;
const MESSAGES: Record<string, [string, string, Tone]> = {
  ok: ["Thank you!", "Your card is updated. We retry the open payment right away; you don't need to do anything else.", "good"],
  settled: ["All set", "This payment is already settled, or the link has expired. Nothing else to do.", "good"],
  invalid: ["This link is not valid", "It may have been replaced by a newer email. Use the link in the latest email we sent you.", "bad"],
  back: ["Welcome back!", "Your subscription is active again. Thank you for coming back.", "good"],
  busy: ["Too many tries", "Wait a minute and open the link again.", "warn"],
  error: ["Something went wrong", "We couldn't open the payment page. Please try again in a few minutes.", "bad"],
};

/** Where Stripe sends the customer back after updating a card or restarting a subscription. */
export default async function Done({ searchParams }: { searchParams: Promise<{ state?: string; w?: string }> }) {
  const q = await searchParams;
  const [title, body, tone] = MESSAGES[q.state ?? "ok"] ?? MESSAGES.ok!;
  const [{ theme }, brand] = await Promise.all([currentTheme(), q.w ? brandFor(String(q.w)) : null]);
  return <ResultCard theme={theme} tone={tone} title={title} body={body} brandName={brand?.brandName} accent={brand?.accent} />;
}
