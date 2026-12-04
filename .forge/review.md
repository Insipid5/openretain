# OpenRetain launch review, round 3 re-check (2026-12-04)

Re-test of round-2 items 3, 5 and 8 only, at commit `3ad4258`. Rounds 2 and 1 are kept unchanged below.

## Verdict: READY TO SHOW OWNER
The three code items are fixed and verified by running them. No code P0 or P1 is left open. Not ready to launch until the owner does the one real Stripe test-mode run (item 4).

Counts: P0 = 0, P1 = 0, P2 = 14

## Re-test of round-2 items
| # | Item | Result | Evidence |
|---|---|---|---|
| 3 | Offer limit bypassed with parallel sessions | FIXED | `src/lib/retention/service.ts:202-219` (saved or claimed-in-progress, other sessions), `:234-238` (re-check after `claim()`, unclaim, 409). Scratch test, 3 sessions for one customer, `discount` offered on each: accepted in parallel = 3 x 409, all three left open; accepted again one by one = 1 saved (kept 6,930 of 9,900), 2 x 409; a refused session can still cancel. Interleaved case (A accepts, then B, which already had the offer on screen) = 409. The 409 text is shown in the page's alert line (`src/components/cancel-flow.tsx:42, 188`). See P2 notes 23 and 24. |
| 5 | RSC leak test asserts nothing | FIXED | `e2e/auth.spec.ts:46-55` follows the 307, sends a router state for another page, asserts `/login` in the body and no secret. Run in a scratch copy (production build): the 12 RSC tests and the 12 redirect tests pass. Control done by hand: the same crafted request to the demo server returns `200 text/x-component`, 3,911 bytes, with `maya@northwind.com`, so the request does render the page when nothing guards it. |
| 8 | "MRR saved" definition and numbers disagree | FIXED | Contact saves store 0 (`service.ts:240`, `src/lib/demo/seed.ts:253`); pause and trial count at the resume price, and the definition now says so in visible text under the Overview title (`src/app/(app)/page.tsx:24-25`, seen in the served HTML) and in `README.md:61` and `features.yaml:91`. Demo Overview: $1,651 (30 days), $5,830 (90 days), $6,129 (12 months). |

## What was run (round 3)
| Check | Result |
|---|---|
| `npx vitest run tests/flow.integration.test.ts` in the repo | 13 of 13 pass |
| Scratch copy of `3ad4258`, extra vitest file: parallel accept, sequential retry, cancel after refusal, interleaved accept | Results in row 3 |
| Scratch copy: `next build`, `playwright test e2e/auth.spec.ts` | 26 pass; the 2 tests that need a browser could not start here (no Chromium build for this Playwright version in my environment), so the signed-in RSC control was not run by me |
| Demo on a scratch port: crafted RSC request to `/customers/1`, Overview HTML for 30, 90 and 365 days | Results in rows 5 and 8 |
| Not run | Full unit and e2e suites (caller reports 66 e2e pass), raw SQL recompute of the new MRR saved figure, Docker image, real Stripe, real mail |

## Owner steps (not code)
4. **One run against real Stripe in test mode** before any post: start, each of the five offers, cancel, failed invoice, update card, retry. Still open; launch waits on it.

## P2: new notes
23. **The new parallel test passes when nobody gets the offer.** `tests/flow.integration.test.ts:64-71` asserts "at most one"; in a real parallel run all three are refused (each sees the other two as in progress), so the test would also pass if `acceptOffer` always threw. Add: accept the three again one after another and expect exactly one `saved`. The customer-side effect (three tabs clicked at the same instant, all get "already used", a second click works) is acceptable, but the message is wrong for that case.
24. **A claim that never finishes blocks the offer for a year.** `service.ts:213` counts any session with `completed_at` set and no outcome. If the process dies between `claim()` and `finish()`, that customer is refused the same offer kind for 365 days. Count in-progress claims only when `completed_at` is recent (a few minutes).

---

# OpenRetain launch review, round 2 re-check (2026-12-04)

Re-test of round-1 items 1 to 11 only, at commit `e4ad828`. Round 1 is kept unchanged below.

## Verdict: NOT YET
Seven of the eleven items are fixed and verified by running them (embed loads cross-origin in Chrome, redirects are relative, decisions are atomic, recovery emails check Stripe first). Three blockers remain: the once-a-year offer limit is bypassed by opening several cancel sessions before accepting any (verified: 3 of 3 accepted, and the discounts now stack), the RSC leak test asserts nothing because every request it sends gets a 307 with an empty body, and there is still no run against real Stripe (owner step).

Counts: P0 = 3, P1 = 1, P2 = 12

## Re-test of round-1 P0 and P1
| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | Embed blocked cross-origin | FIXED | `next.config.ts:26-27`, `src/lib/security-headers.ts:37`. `curl -D- /embed.js`: `Cross-Origin-Resource-Policy: cross-origin`, no `X-Frame-Options`. Chrome, page on `localhost:3528` loading `127.0.0.1:3527/embed.js`: `window.OpenRetain` = `{open, close}`, `open()` shows the survey in the iframe. The e2e (`e2e/flow.spec.ts:16`) checks the header only, not a second origin (fine). |
| 2 | Redirect to `localhost` | FIXED | `src/lib/public-url.ts:12-24`, `src/app/flow/start/route.ts:36`, `src/app/u/[token]/route.ts:15,23`. With `Host: retain.example.com` and `X-Forwarded-Host: evil.example`: `location: /flow/<id>` and `location: /u/done?state=invalid`. `docker-compose.yml:14` requires `PUBLIC_URL`; `README.md:121`. |
| 3 | Offers without limit | PARTLY (still P0) | `src/lib/retention/service.ts:187` checks `tookOfferRecently` only in `answer()`; `acceptOffer` (`:220-224`) does not. Scratch test: 3 sessions for one customer, `answer()` on each (3 x `discount`), then `acceptOffer` on each: 3 x accepted. Because `applyDiscount` now appends (`src/lib/stripe.ts:173-175`), the coupons stack: 3 x 30% leaves 34% of the price, 7 x "50% off" leaves under 1%; trial days add up the same way. The sequential case and the keep-existing-discounts part are fixed and tested. |
| 4 | No real Stripe run; basil calls | PARTLY (still P0, owner step) | Code: `src/lib/stripe.ts:147` expands `data.discounts` only, products read separately (`:149-154`), `toSubscriptionInfo` reads `discounts` (`:105`); shapes pinned in `tests/stripe-client.test.ts`. Not verified against Stripe by anyone yet; the checklist keeps this P0 until one real test-mode run. |
| 5 | `/customers/[id]` not in the leak test | PARTLY (still P0) | Page added (`e2e/auth.spec.ts:19`), but the RSC test is vacuous for all 12 pages: `e2e/auth.spec.ts:47` sends `?_rsc=e2e` with `maxRedirects: 0`, and Next 16 answers any unknown `_rsc` value with `307` to `?_rsc=<hash>` and an empty body (production build, password mode: `/`, `/settings`, `/flows/1`, `/customers/1` all 307, 0 bytes). `status < 500` and "no secret in body" pass without the page being rendered. I missed this in round 1. No leak exists: following the redirect gives `200 text/x-component` with `NEXT_REDIRECT;replace;/login` and no data; the same request on the demo returns `maya@northwind.com`. |
| 6 | Accept and cancel not atomic | FIXED | `service.ts:301-313` (`claim`, `unclaim`), called at `:224` and `:275` before Stripe; race test `tests/flow.integration.test.ts:64`. A crash between claim and finish leaves the session closed with no outcome; the customer has to reopen the link (acceptable). |
| 7 | Recovery emails to customers who paid | FIXED | `service.ts:516-521` (status from Stripe, settles non-open rows), `:523-528` (conditional claim), `:538` (rollback), `:473` (stable token), `:447-452` (voided, uncollectible). See P2 note 22. |
| 8 | "MRR saved" overstates | PARTLY (P1) | Discount and plan switch are right (`service.ts:233, 244-245`, `metrics.ts:93, 197`). Pause (`:235-237`), trial extension and contact still count 100% of MRR, which contradicts the tile's own definition ("monthly revenue still billed right after the accepted offer", `src/app/(app)/page.tsx:35`): a paused customer is billed 0, and a contact click changes nothing. The definition is a hover `title` only (not on touch, not in the README). Recovered label is fixed (`recovery/page.tsx:21`). |
| 9 | No way to cancel without reasons | FIXED | `src/components/cancel-flow.tsx:28`. No test added (P2 note 21). |
| 10 | Recovery emails off, undocumented | FIXED | `docker-compose.yml:13-21`, `docs/environment.md` (three rows), `README.md:141`, `src/lib/data.ts:209-217`, `src/app/(app)/recovery/page.tsx:26-30`. |
| 11 | Rate limit trusts client header | FIXED behind a proxy | Both routes use `clientKey()` (`flow/start/route.ts:25`, `u/[token]/route.ts:15`). With a proxy-appended chain (`X-Forwarded-For: 9.9.9.n, 127.0.0.1`): 429 for every spoofed value. See P2 note 20. |

## What was run (round 2)
| Check | Result |
|---|---|
| Scratch clone of `e4ad828`, `npm install`, `next dev` demo on 3527 | OK, `/api/health` 200 |
| `curl -D- /embed.js`; Chrome cross-origin load and `OpenRetain.open()` | CORP `cross-origin`; modal opens with the survey |
| `/flow/start` (valid hash) and `/u/badtoken` with forged `Host` / `X-Forwarded-Host` | Relative `Location` in both |
| 34 requests to `/flow/start`, then spoofed `X-Forwarded-For` | 429 from request 27; spoofed single value sent directly still passes (6 of 6); spoofed value followed by a proxy-appended address is blocked (3 of 3) |
| Scratch vitest: 3 parallel sessions, answer all, accept all | 3 x `discount` offered, 3 x accepted |
| `next build` + `next start`, password mode with `SEED_DEMO`: crafted RSC requests as in the e2e, and with the redirect followed | 307 + 0 bytes for every page; followed: redirect to `/login`, no data |
| forge_check table (`.forge/check.json`, 21:40) | Only `images-current` FAIL (plus the known `personal-info` WARN) |
| Not run | Full unit and e2e suites (caller reports 75 and 66 pass), Docker image, real Stripe, real mail |

## P0: blocks launch
3. **Offer limit bypassed with parallel sessions; discounts now stack.** Fix: in `acceptOffer`, after `claim()`, refuse when another session of the same customer and offer kind was claimed or saved in the last 365 days (`completedAt` not null, different id), unclaim and fall through to the confirm step; add the three-session case to `tests/flow.integration.test.ts`. Also skip a discount offer when the subscription already carries an "OpenRetain save offer" coupon.
4. **No run against real Stripe.** Owner step: one test-mode pass (start, each of the five offers, cancel, failed invoice, update card, retry) before any post.
5. **The RSC leak test checks nothing.** Fix in `e2e/auth.spec.ts:46-52`: follow the redirect (drop `maxRedirects: 0`, or send no `_rsc` parameter), then assert `content-type` is `text/x-component`, the body contains `/login`, and no secret; keep the signed-in control and add one for `/customers/1` that expects the customer email.

## P1: should fix before launch
8. **Pause, trial and contact saves still count full MRR.** Fix: store `keptMrrCents = 0` for pause and for a trial extension on a trialing subscription, and leave contact out of "MRR saved" (still a save in the save rate, shown as "talks"); or keep the numbers and change the definition to "MRR of customers who accepted an offer; discounts at the discounted price", in visible text under the tile and in the README. Either is acceptable; the current mix of a strict definition and loose numbers is not.

## P2: new notes (round-1 items 12 to 20 still open, not re-tested)
20. **Rate limit without a proxy.** Next keeps a client-written `X-Forwarded-For` when it is the only entry, so an install exposed directly on port 3000 can still be bypassed. Say in `docs/environment.md` that the app must sit behind a reverse proxy.
21. **No test for the empty-reasons cancel page** (`cancel-flow.tsx:28`).
22. **`runDunning` sends when Stripe cannot be asked.** `service.ts:516`: `.catch(() => "open")` treats a Stripe error as "still unpaid". Skip the row for this run instead.

`images-current` FAIL: not a real problem. The eight older PNGs (customer, feedback, flow-editor, install; 21:17) show pages whose rendering did not change in `9afabc1` (a new event label and a refactor of the origin helper), and the changed pages were re-rendered at 21:40. The gate compares commit times; a note or an override in the gate is enough.

---

# OpenRetain launch review, round 1 (2026-12-04)

## Verdict: NOT YET
The admin side is solid: loaders are guarded and workspace-scoped, demo writes are refused server-side, the SSRF guard and webhook signature check are right, and the three headline numbers recompute exactly. The customer-facing side is not launchable: the embed script cannot load from another origin (verified in Chromium), the documented self-host path redirects the cancel flow to `localhost`, and every save offer can be taken again and again, so a customer can extend a trial or pause forever. Nothing has run against a real Stripe account, and at least two Stripe calls look wrong for the pinned API version.

Counts: P0 = 5, P1 = 6, P2 = 9

## What was run
| Check | Result |
|---|---|
| forge_check table (`.forge/check.json`, not re-run) | 25 rows, 0 fail; `personal-info` WARN (owner profile not filled), `voice` skipped |
| README install in a scratch clone: `git clone`, `npm install`, `npm run demo -- -p 3517` | OK, `/api/health` up; `npm install` 12s |
| `curl -D- /embed.js` | `Cross-Origin-Resource-Policy: same-origin`, `X-Frame-Options: DENY` (config headers win over the route's `cross-origin`) |
| Chromium, page on `127.0.0.1:3518` loading `localhost:3517/embed.js` | `net::ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`, `window.OpenRetain` undefined, no modal |
| Chromium, cross-origin iframe on `/flow/start` with a valid HMAC, survey, accept offer | Works; parent gets `{"source":"openretain","event":"saved"}` |
| `/flow/start` with valid hash / hash with last char changed | 303 / 401 |
| `/flow/start` with `Host: retain.example.com`, `X-Forwarded-Proto: https`, no `PUBLIC_URL` | `location: https://localhost:3517/flow/<id>` |
| Same signed link requested 3 times | 3 sessions, 3 `flow_opened` events |
| 33 requests to `/flow/start`, then 8 with a different `X-Forwarded-For` each | 429 from request 31; all 8 spoofed pass |
| Demo: `/api/cron`, POST `/api/stripe/webhook/ws_demo_acme`, `/u/<bad token>`, `/flow/<bad id>` | 503, 400, 303 to `/u/done?state=invalid`, "link is not valid" page |
| Password mode (`ADMIN_PASSWORD`, port 3519): `/api/export`, `/install`, webhook for unknown workspace | 401, 307 to login, 404 |
| Password mode: crafted RSC request to `/customers/1` | 500 (my state tree for the dynamic segment was probably wrong: inconclusive) |
| Headline numbers, 90 days, raw SQL on a copy of the demo DB | MRR saved 6,497.00 USD + 1,607.00 EUR x 1.08 = $8,233 (UI $8,233); save rate 55 / 156 = 35.3% (UI 35.3%); recovered 11,992 USD + 3,300 EUR x 1.08 = $15,556, 29 of 48 (UI same); at risk $2,294 (UI same) |
| Contact sheet (22 items) | Real captures, light and dark pairs, key numbers visible, no empty states |
| Not run | Docker image, real Stripe (test or live), real mail send. `churnkey.co/pricing` returned no readable text, so competitor prices are unverified by this review |

## P0: blocks launch
1. **The embed script is blocked in every customer app.** `next.config.ts:26` applies `securityHeaders()` to `/embed.js`, so it ships `Cross-Origin-Resource-Policy: same-origin` and overrides the `cross-origin` set in `src/app/embed.js/route.ts:57`. Chromium refuses the script from any other origin (`ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`). `e2e/flow.spec.ts:8` only fetches it same-origin, so the gate passes. Fix: exclude `embed.js` from the first header rule (`/((?!flow/|u/done|embed\\.js).*)`) and add a rule for `/embed.js` with CORP `cross-origin` and no frame headers; add an e2e that loads the script from a second origin and opens the modal.
2. **The cancel flow redirects to `localhost` on the documented self-host path.** `src/app/flow/start/route.ts:35` and `src/app/u/[token]/route.ts:13` build absolute URLs from `env.publicUrl ?? req.nextUrl.origin`. Without `PUBLIC_URL` the origin is the server's own (`https://localhost:3517` in the test above; the Dockerfile sets `HOSTNAME=0.0.0.0`). `docker-compose.yml` does not pass `PUBLIC_URL`, the README never mentions it, and `docs/environment.md` calls it optional, "used in invitation emails". Fix: send a relative `Location` (`new Response(null, { status: 303, headers: { location: "/flow/" + id } })`, same for `/u/done`), and add `PUBLIC_URL` to compose and the README.
3. **Save offers can be taken without limit.** `src/lib/retention/service.ts:204-246` applies the offer for any open session, and a signed link opens a new session every time (3 in a row above). Nothing checks earlier saves, so a customer can add 14 trial days every two weeks (`src/lib/stripe.ts:176-181` adds to the current `trial_end`), pause again when a pause ends, or renew a discount forever. In addition `applyDiscount` (`src/lib/stripe.ts:161`) sends `discounts: [{ coupon }]`, which replaces any discount the subscription already has: a customer on 50% off who accepts "20% off" pays more. Fix: a per-workspace cooldown (for example one accepted offer per customer per 6 months, by `customerId` and `offerKind`), skip the offer when Stripe shows an active discount, pause or trial, and append to the existing `discounts` instead of replacing them.
4. **No run against real Stripe, and two calls look wrong for `2025-03-31.basil`.** The README says so plainly, which is right, but the checklist keeps this P0 until one real run. Two things to check first: (a) `src/lib/stripe.ts:143` expands `data.items.data.price.product` on a list, five levels where Stripe allows four, so `customer()` and therefore every `/flow/start` is expected to return 400; (b) `src/lib/stripe.ts:102` reads `s.discount`, which basil replaced with `discounts` (ids unless expanded), so MRR ignores existing discounts. Both are from my memory of Stripe's rules, not from a call. Fix: run the whole flow once in Stripe test mode (start, each of the five offers, cancel, failed invoice, update card, retry), expand `data.items.data.price` and fetch products separately, and read `discounts` with `expand: ["data.discounts"]`.
5. **`/customers/[id]` is missing from the RSC leak test.** `e2e/auth.spec.ts:12-24` lists 11 pages; the customer page (name, email, payment history) is not one of them and `SECRETS` has no string from it. I found no leak: `requireViewer()` is the first statement of the page (`src/app/(app)/customers/[id]/page.tsx:25`) and of `getCustomer` (`src/lib/data.ts:170`). The checklist rates a missing page P0 because the test is the only protection against a regression. Fix: add `{ path: "/customers/1", segments: ["customers", ["id", "1", "d"]] }` and a seeded customer email to `SECRETS`.

## P1: should fix before launch
6. **Accept and cancel are not atomic.** `src/lib/retention/service.ts:171-177, 204, 249, 269`: `openSession` reads the outcome, Stripe is called, then `finish` writes without a condition. Two requests at once (double click, or accept in one tab and cancel in another) create two coupons, or apply the discount and also cancel, and both `saved` and `canceled` events are recorded. Fix: claim the session first with `UPDATE cancel_sessions SET outcome = ... WHERE id = ? AND outcome IS NULL RETURNING id`, call Stripe only when a row comes back, and reset the outcome if Stripe fails.
7. **Recovery emails can go to customers who already paid.** `src/lib/retention/service.ts:336-365, 420-457`: Stripe does not guarantee event order, so a late `invoice.payment_failed` after `invoice.paid` opens a row that never closes; `invoice.voided` and `invoice.marked_uncollectible` are not handled; `runDunning` never asks Stripe for the invoice status before sending; two overlapping cron calls send the same step twice (read, send, then `emailsSent + 1`). Each new email also overwrites `linkHash` (line 449), so the link in the previous email stops working. Fix: fetch the invoice before each send and close the row unless it is `open`; handle the two extra events; claim the step with a conditional update (`WHERE emails_sent = ?`) before sending; keep one stable token per failed payment.
8. **"MRR saved" overstates what was kept.** `src/lib/retention/metrics.ts:91-94, 185-196` adds the full MRR at flow start for every accepted offer: a 30% discount counts 100%, a pause (customer pays nothing) counts 100%, and a "Talk to us" click counts 100% although nothing changes in Stripe (`service.ts:230`). A customer saved in week 1 who cancels in week 3 stays in the total. "Payments recovered" (`metrics.ts:102`) also counts invoices Stripe's own retries collected with no email opened. Fix: store the MRR after the offer (discounted amount, 0 while paused, new plan price), count contact offers as "talks" not saves, and label recovered as "all" with a second figure for payments paid after the update-card link was opened; state the definitions under the tiles and in the README.
9. **A customer can be left with no way to cancel.** `src/components/cancel-flow.tsx:28, 78, 123`: when no active flow matches, `reasons` is empty and the page still starts on the survey step; Continue stays disabled, and with "one-click cancel" switched off there is no other button. `service.ts:137` calls this case a "plain cancel confirmation", which is not what is rendered. Fix: start on `confirm` when `reasons.length === 0`, and add a test.
10. **Failed-payment emails are off by default and the docs do not say what turns them on.** `runDunning` (`service.ts:422-425`) skips silently without a mail key or `PUBLIC_URL`; `docs/environment.md` describes `PUBLIC_URL` and `BREVO_API_KEY` / `RESEND_API_KEY` / `MAIL_FROM` as for invitations only, `docker-compose.yml` passes none of them (nor `TRUST_PROXY`), and the README step 3 names only `CRON_SECRET`. Fix: add the variables to compose and the env table with "needed for recovery emails", list all four in README step 3, and show the `skipped` reason on the Failed payments page.
11. **Public rate limits trust a client-written header.** `src/app/flow/start/route.ts:24` and `src/app/u/[token]/route.ts:14` take the first `X-Forwarded-For` entry and ignore `TRUST_PROXY`; a different header value per request passed all 8 tries after the limit was hit. Each pass costs a database lookup, and with a valid hash two Stripe calls. Fix: use `clientKey()` from `src/lib/login-throttle.ts:142` in both routes.

## P2: later
12. **Signed start links never expire and are replayable.** `src/lib/retention/signing.ts:19-26` signs only the customer id. Each request makes a session, two Stripe reads and a `flow_opened` event, which inflates "abandoned". Fix: reuse an open session younger than 2 hours for the same customer and subscription; optionally sign `customer.timestamp`.
13. **Restricted-key permissions differ between places.** `src/lib/stripe.ts:9-10` omits Products read, `src/config/providers.json` includes it; neither says the update-card link needs a saved Customer portal configuration in Stripe. Fix: one list in both, plus the portal step in the Connections helper.
14. **Webhook handlers assume one subscription per customer.** `service.ts:366-385`: `subscription.deleted` marks the customer cancelled and every open failed payment lost even when another subscription is active; `subscription.updated` changes the status but not plan or MRR, so the Customers page goes stale after a plan switch. Fix: match on the subscription id of the invoice, and refresh plan and MRR from the event's items.
15. **Failure reason is read from the wrong field.** `service.ts:344` uses `last_finalization_error`, which is not the card decline. Real rows will show no reason while the demo shows "Your card was declined." on every row. Fix: read the payment intent's `last_payment_error` (or the charge's `failure_message`).
16. **Outgoing webhooks are signed with an empty key when no signing secret is saved.** `service.ts:310` (`hook.signingSecret ?? ""`). Fix: require the secret when a URL is saved, or omit the header.
17. **Notifications block the customer.** `service.ts:237, 259` await Slack and the webhook (15 s timeout each) before the done screen. Fix: do not await; keep the `.catch`.
18. **MRR edge cases.** `src/lib/retention/mrr.ts:17-22`: tiered and metered prices (`unit_amount` null) count as 0; `segment.ts:23` compares `minMrr` to the amount in whatever currency the subscription uses. Fix: note both limits in the README, or read `unit_amount_decimal` and tiers, and convert before comparing.
19. **Copy.** README "Cancel stays one click away ... for click-to-cancel rules": the link leads to a confirm step, so it is two clicks, and the US FTC rule this alludes to was struck down in 2025 as far as I know; say "a direct cancel link on every step". The sentence "Churnkey costs $250/month (Starter plan billed yearly ($300 monthly); no free plan) on a price by churn volume" is hard to read and lacks "about". I could not load Churnkey's pricing page, so the owner should confirm the prices and the plan contents in the comparison table by hand.
20. **Demo is called read-only but a signed start link writes to it.** `service.ts:106-139` has no demo check; only someone with the demo's `APP_SECRET` can do it, so the risk is low. Fix: mark sessions made in demo mode as `test` and leave them out of the metrics.
