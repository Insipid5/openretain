# Contributing to OpenRetain

Thanks for helping. Small fixes: open a pull request. Anything bigger: open an issue first so we agree on the approach.

## Run it

```bash
npm install
npm run demo        # generated data, no API keys
npm test            # unit tests
npm run build && npm run test:e2e   # end-to-end, including the auth leak tests
```

What each suite shows, the Stripe edge cases with their tests, and how to run against Postgres, stripe-mock or a
Stripe test account: [docs/testing.md](docs/testing.md).

## Rules the tests enforce

- Every data loader in `src/lib/data.ts` and every page under `src/app/(app)` calls `requireViewer()` first.
- API routes check the session themselves and answer 401.
- Tokens are encrypted with `encrypt()` before they are stored; never return them to the client.
- URLs and hosts typed by users go through `parseSafeUrl()` / `assertSafeUrl()`.
- New outbound queries go in `src/lib/queries.ts` (the cost-guard test checks them).
- Pages must not scroll sideways at 390px.
- Raw `sql` templates never get a JS `Date`: use `tsParam()` / `dayParam()` from `src/db/sql-params.ts` (Postgres rejects it; PGlite does not).
- Every field in `src/config/providers.json` has "Where do I find this?" steps.
- Every Stripe request (path, method, form and query parameters, `expand[]`) and every field read from a Stripe
  response or webhook payload exists in Stripe's OpenAPI spec for the pinned API version (`tests/stripe-contract.test.ts`
  against `tests/stripe-spec/spec.json`; refresh it with `node scripts/stripe-spec.mjs` when `STRIPE_API_VERSION`
  changes). The same client and flows also run against [stripe-mock](https://github.com/stripe/stripe-mock):
  `STRIPE_MOCK_URL=http://localhost:12111 npx vitest run tests/stripe-mock.integration.test.ts`.
- The Stripe test-mode suite (`tests/stripe-testmode.integration.test.ts`) runs a coupon save, a pause, a cancellation
  at period end, a failed renewal recovered by a new card, and duplicate and out-of-order webhooks against a Stripe
  account in **test mode**, with test clocks it deletes afterwards: `STRIPE_TEST_KEY=sk_test_... npx vitest run
  tests/stripe-testmode.integration.test.ts`. It refuses live keys (`sk_live_`, `rk_live_`) and stops if the account
  answers in live mode. Without a key it runs the same requests against stripe-mock (`STRIPE_MOCK_URL`), where only
  the requests are checked, not Stripe's resulting state.

## How changes reach production

Every push to `main` deploys (Railway). **Never push to `main` while someone is filling a form in the deployed
app**: work on a branch, open a pull request, and merge when CI (PGlite and Postgres 16) is green and nobody is
mid-form. Version-skew protection reloads stale tabs, but a merge at the wrong moment still costs the owner a retry.

```bash
E2E_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432 npm run test:e2e:pg   # the suite on real Postgres
```
