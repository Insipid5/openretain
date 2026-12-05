# Testing

What the test suites cover, how to run each one, and what each one shows. Everything here runs without a Stripe
account, a mail provider or Slack: Stripe is replaced by fakes or by stripe-mock, mailers and webhooks by recorders.
The opt-in Stripe test-mode suite is the only one that talks to Stripe, and it refuses a live key.

```bash
npm test                 # unit and integration tests (Vitest), embedded Postgres (PGlite)
npm run build && npm run test:e2e   # end-to-end in Chromium (Playwright) against the built app
```

## The suites

| Suite | Runs in CI | What it shows |
|:---|:---|:---|
| Unit tests (`tests/*.test.ts`) | yes | Metrics, risk score, the adaptive sampler, durability, segments, templates, signing, rate limits, the Stripe client's requests and parsing (`stripe-client.test.ts`), and the pinned Stripe contract below. |
| Stripe contract (`tests/stripe-contract.test.ts`) | yes | Every request the Stripe client makes is an endpoint of the pinned API version (2025-03-31.basil) with known parameters and valid expand paths, checked against Stripe's OpenAPI spec in `tests/stripe-spec`. Regenerate the spec with `node scripts/stripe-spec.mjs`. |
| Integration tests (`tests/*.integration.test.ts`) | yes, on PGlite and again on Postgres 16 | The cancel flow, webhooks, recovery, lifecycle emails, the API and MCP server, reconciliation and scheduled jobs, through the real code paths and a real database, with Stripe faked (`tests/fake-stripe.ts`). |
| Upgrades (`tests/migrations.test.ts`) | yes | The migrations applied one by one, with rows made the way older versions made them: existing installs keep what they had. |
| Event properties (`tests/events.property.test.ts`) | yes, on both databases | Random orders, duplicates and replays of Stripe events end in the same state as the events in order. |
| Backup and restore (`tests/backup-restore.test.ts`, `scripts/backup-restore-check.mjs`) | yes | The recipes in [operations.md](operations.md) restore a working install. |
| stripe-mock (`tests/stripe-mock.integration.test.ts`) | yes | Stripe's own mock server accepts every request of the cancel, recovery and import flows and the client reads its answers. stripe-mock is stateless, so this checks requests, not Stripe's resulting state. |
| Stripe test mode (`tests/stripe-testmode.integration.test.ts`) | no (opt-in) | The cancel and recovery paths against a real Stripe account in test mode; see below. |
| End-to-end (`e2e/*.spec.ts`) | yes | Every page in the browser: sign-in and roles, the cancel flow and its fallback when OpenRetain is down or slow, the banner, Data health, design checks at phone and desktop widths, accessibility (axe). |
| Self-host smoke (`npm run test:selfhost`) | yes | `docker compose up` as the README documents it: setup token, first owner, a cron call. |

## Stripe edge cases

Each case below has a test; the file and test name are given so you can read or run it.

| Case | What is checked | Where |
|:---|:---|:---|
| Seats (quantity > 1) | MRR counts every seat; a discount applies to the whole subscription; a win-back restarts the same quantity | `b2b.integration.test.ts` |
| Annual plans | An annual price counts a twelfth a month in MRR and in recovered revenue | `b2b.integration.test.ts`, `why.test.ts` |
| Several subscriptions | The customer chooses which one to cancel; cancelling one leaves the customer active on the other | `b2b.integration.test.ts` |
| Subscription schedules | No offer that a schedule would undo; the schedule is released before the cancel and its later phases are kept on the timeline | `b2b.integration.test.ts` |
| Proration | A plan switch asks Stripe to prorate | `idempotency.test.ts` ("Stripe edge cases") |
| Existing discounts | A save discount is added next to the subscription's discounts, never replacing them, and once on a replay | `stripe-client.test.ts`, `idempotency.test.ts` |
| SCA (`requires_action`) | The recovery link opens the invoice's page to confirm the payment instead of the card form | `flow.integration.test.ts`, `stripe-client.test.ts` |
| Paid outside Stripe | An invoice marked paid out of band closes the failure as "other" and stops the emails | `flow.integration.test.ts` |
| Paid while an email is prepared | `invoice.paid` arriving between the check with Stripe and the send: no email | `flow.integration.test.ts` |
| Stripe down | No email goes out unchecked; the next run asks again | `flow.integration.test.ts` |
| Lost answer from Stripe | A retried write (same idempotency key and action marker) is applied once | `idempotency.test.ts` |
| Crash between the Stripe write and the database | The customer's next click, once the claim expires (5 minutes), replays the write (applied once by Stripe) and records the outcome | `idempotency.test.ts` |
| Concurrent clicks | Several cancel pages or clicks at once grant one offer | `flow.integration.test.ts` |
| Events out of order or replayed | The state ends the same as with the events in order | `events.property.test.ts`, `flow.integration.test.ts` |
| Overlapping scheduled runs | The jobs run once; a crashed run's lease is taken over | `jobs.integration.test.ts` |

## Running against Postgres

The integration tests run on PGlite by default. To run one on Postgres, give it an empty database:

```bash
createdb it_flow
DATABASE_URL=postgres://postgres@127.0.0.1:5432/it_flow npx vitest run tests/flow.integration.test.ts
E2E_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432 npm run test:e2e:pg   # the e2e suite on Postgres
```

## stripe-mock

```bash
docker run --rm -p 12111:12111 stripe/stripe-mock:latest
STRIPE_MOCK_URL=http://localhost:12111 npx vitest run tests/stripe-mock.integration.test.ts tests/stripe-testmode.integration.test.ts
```

## Stripe test mode (opt-in)

This suite is not run in CI and needs your own Stripe account in **test mode**. It refuses a live key (`sk_live_`,
`rk_live_`) before any request.

```bash
STRIPE_TEST_KEY=sk_test_... npx vitest run tests/stripe-testmode.integration.test.ts
```

It creates a product and a price, then for each case a test clock with a customer and a subscription (test clocks let
a renewal fail without waiting a month), and deletes the clocks, with their customers, at the end. It covers a save
with a coupon (and a retry of it that adds nothing), a pause, a cancellation at period end, a failed renewal recovered
by a new card, and duplicate and out-of-order webhooks.
