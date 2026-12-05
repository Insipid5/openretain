/**
 * Where the opt-in Stripe suite (tests/stripe-testmode.integration.test.ts) sends its requests:
 * - STRIPE_TEST_KEY=sk_test_... or rk_test_...: a Stripe account in TEST mode;
 * - else STRIPE_MOCK_URL=http://localhost:12111: stripe-mock (stateless fixtures; state checks are skipped);
 * - else nowhere: the suite is skipped.
 * A live key (sk_live_, rk_live_) or anything that is not a test key is refused before any request is made.
 */
export interface StripeTarget {
  kind: "stripe" | "mock";
  key: string;
  base: string;
}

export function stripeTestTarget(env: Record<string, string | undefined> = process.env): StripeTarget | null {
  const key = env.STRIPE_TEST_KEY?.trim();
  if (key) {
    if (/^(sk|rk)_live_/.test(key)) throw new Error("STRIPE_TEST_KEY is a LIVE key. This suite creates and cancels subscriptions: use a test-mode key (sk_test_ or rk_test_).");
    if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key)) throw new Error("STRIPE_TEST_KEY must be a test-mode key (sk_test_... or rk_test_...).");
    return { kind: "stripe", key, base: "https://api.stripe.com" };
  }
  const mock = env.STRIPE_MOCK_URL?.trim().replace(/\/$/, "");
  return mock ? { kind: "mock", key: "sk_test_123", base: mock } : null;
}
