# Contributing to OpenRetain

Thanks for helping. Small fixes: open a pull request. Anything bigger: open an issue first so we agree on the approach.

## Run it

```bash
npm install
npm run demo        # generated data, no API keys
npm test            # unit tests
npm run build && npm run test:e2e   # end-to-end, including the auth leak tests
```

## Rules the tests enforce

- Every data loader in `src/lib/data.ts` and every page under `src/app/(app)` calls `requireViewer()` first.
- API routes check the session themselves and answer 401.
- Tokens are encrypted with `encrypt()` before they are stored; never return them to the client.
- URLs and hosts typed by users go through `parseSafeUrl()` / `assertSafeUrl()`.
- New outbound queries go in `src/lib/queries.ts` (the cost-guard test checks them).
- Pages must not scroll sideways at 390px.
- Raw `sql` templates never get a JS `Date`: use `tsParam()` / `dayParam()` from `src/db/sql-params.ts` (Postgres rejects it; PGlite does not).
- Every field in `src/config/providers.json` has "Where do I find this?" steps.

## How changes reach production

Every push to `main` deploys (Railway). **Never push to `main` while someone is filling a form in the deployed
app**: work on a branch, open a pull request, and merge when CI (PGlite and Postgres 16) is green and nobody is
mid-form. Version-skew protection reloads stale tabs, but a merge at the wrong moment still costs the owner a retry.

```bash
E2E_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432 npm run test:e2e:pg   # the suite on real Postgres
```
