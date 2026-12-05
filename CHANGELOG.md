# Changelog

## Unreleased

Trust and reliability:
- **Least-privilege Stripe keys.** Connections takes an optional second, read-only restricted key (Read on Customers,
  Subscriptions, Coupons, Invoices, Products, PaymentMethods, PaymentIntents). The customer import, webhook processing,
  checks before each email and the reconciliation report use it; the write key is used only by offers, cancelling,
  card-update pages, retries and comeback checkouts. With only the read-only key saved, the cancel flow, save offers,
  recovery and lifecycle emails and the payment banner are off, and Connections, Safety and Data health say why.
  Connections lists what each feature needs; the README has the same table. Both keys must be of the same mode.
- **Too few cases to call.** The holdout panels, the Overview's incremental panel and the A/B test now work out how
  many cases each group needs to detect the observed difference (80% power, 5% level) and warn while either group has
  fewer, next to the 95% interval. An A/B test no longer names a winner below that count, even past |z| 1.96.
- **Usage-based (metered) prices.** A subscription with a metered item gets no pause, plan-switch or longer-trial offer
  (their cost depends on usage OpenRetain does not see); a discount and cancelling work as before, and a blocked offer
  is also refused when accepted. Metered items count 0 MRR instead of their per-unit price (migration 0017 records the
  flag on the cancel session). [docs/b2b.md](docs/b2b.md) now also covers account-owner-only cancellation and keeping
  your app's entitlements in sync (Stripe events, and OpenRetain's outbound events).
- **Upgrade, rollback and incident response** in [docs/operations.md](docs/operations.md): backup, pinned version,
  migrations on start, checks (`/api/health`, `/api/health/jobs`, Data health); forward-only migrations and when a
  rollback needs the backup; an incident checklist that starts with shadow mode or a kill switch and ends with the
  reconciliation report.
- **Dependency scanning.** Dependabot (npm, GitHub Actions, Docker; weekly), a CodeQL workflow (javascript-typescript;
  it skips itself while the repository is private) and an `npm audit --omit=dev --audit-level=high` CI step next to the
  full audit.
- **Legacy customer hashes are off for new workspaces.** Workspaces that had them on keep them (an upgrade does not
  break a live cancel button), with a warning on Install and a new Data health check until an admin turns them off.
  Removal schedule: deprecated and off for new workspaces in this release (0.3.0), **removed in 0.4.0**. Installs
  upgraded from 0.2.0 keep accepting them (0.2.0 had no other kind of link).
- **Owner setup uses the one-time setup token by default.** `docker-compose.yml` no longer requires `ADMIN_PASSWORD`:
  the server prints a single-use token to its log, `/login` asks for it, and it stops working once the owner exists.
  `ADMIN_PASSWORD` and `SETUP_TOKEN` stay as optional alternatives. The self-host smoke test now creates the owner
  from the token in the log, as the README describes, and checks that setup stays closed after a restart.
- **Cancel fallback after 4 seconds instead of 8** (embed.js `data-timeout`, `<CancelButton timeoutMs>`). New
  end-to-end tests: OpenRetain refusing connections, a response slower than the timeout, a slow response inside it, a
  cancel page whose scripts never load, a 200 page that never reports ready, and a 5xx answer.
- **Subscription schedules keep their negotiated terms.** Discount offers are no longer shown for a subscription a
  schedule manages (the next phase would replace the discount), next to plan switches and longer trials. Before a
  cancel releases the schedule, OpenRetain reads it and writes the phases that had not started (prices, quantities,
  discounts, trial) to the customer's timeline, so they can be recreated; the subscription's current terms are kept to
  the end of the period. The Stripe contract test now covers the schedule read and release.
- **Several subscriptions: the customer chooses.** When a link names no subscription and the customer has more than
  one that could be cancelled, the cancel page asks which one (plan, amount, seats) instead of picking the highest MRR.
  Each choice reopens the flow with the same signed link and that subscription. A link that names one, or a customer
  with only one, goes straight to the flow as before.
- **API and MCP token scopes**: `metrics:read` (aggregates only), `customers:read` (customer-level data) and
  `signals:write`. New tokens get `metrics:read` unless more is ticked; tokens that existed before keep both read scopes
  (migration 0014). A token without the scope gets `403 insufficient_scope`; MCP lists only the tools it may call.
- **Usage and health signals for the at-risk score**: `POST /api/v1/customers/:id/signals` (scope `signals:write`)
  takes `last_active_at`, `usage_trend` and `health_score`. They add at most 30 points, are ignored after 45 days, and
  change nothing for customers without them ([docs/api.md](docs/api.md#post-apiv1customersidsignals)).
- **Scheduled jobs: one run at a time, and job health**: `/api/cron` takes a lease, so an overlapping call is skipped
  (`"skipped": true`) instead of sending emails twice; a crashed run's lease expires after 15 minutes. Each job is
  timed and recorded; a failing job no longer stops the ones after it and the call answers `500`. Data health shows a
  *Scheduled jobs* panel, and `GET /api/health/jobs` answers `503` when a job is late (`JOB_STALE_HOURS`, default 3),
  failing or never ran, for an uptime monitor ([docs/operations.md](docs/operations.md#scheduled-jobs)).
- **SCA payments**: when the bank asks the customer to confirm a failed payment (3-D Secure, `requires_action`), the
  recovery link opens the invoice's Stripe page to confirm it instead of the card form, where a new card would not help.
- **A decision interrupted by a crash converges**: a cancel-flow session whose process died between the Stripe write
  and recording the outcome is no longer stuck as "already finished"; after 5 minutes the customer's next click replays
  the write (Stripe applies it once, by idempotency key and action marker) and records the outcome.
- **Recovery emails and Stripe's retries**: a test for `invoice.paid` arriving while an email is being prepared (no
  email), and [docs/stripe-dunning.md](docs/stripe-dunning.md) explains how the two stay out of each other's way.
- **[docs/testing.md](docs/testing.md)**: every suite, what it shows, the Stripe edge cases with the test for each, and
  how to run the opt-in Stripe test-mode suite.
- **Export everything and an uninstall guide**: Settings › Export everything (`/api/export?kind=workspace`, owners and
  admins) downloads the whole workspace as JSON without keys, secrets or link hashes; [docs/uninstall.md](docs/uninstall.md)
  lists what keeps working in Stripe without OpenRetain, what stops, and the keys to revoke.
- **Overview leads with the incremental result**: a first panel shows the holdout lift with its 95% interval for save
  offers and for recovery, and says the totals below are attributed. Holdout cancel attempts and failed payments are
  left out of the save rate, the recovery rate and the A/B and per-flow save rates (they were counted before, which
  understated both rates and blurred A/B tests); they stay in the counts and MRR lost.
- **AGPL questions answered** in the README's "Licence in plain English": your app does not become AGPL, settings and
  flows are not code changes, what to publish after a code change and to whom, agencies and hosting.
- **Comparison updated for Churnkey's open-source parts**: its MIT React cancel-flow component and MIT MCP server
  (read on sdk.churnkey.co and churnkey.co/feature/mcp), in the README table and [docs/compare.md](docs/compare.md).
- **What it costs to run, itemised**: the README replaces "$5 to $10 a month" with the parts you pay for (app,
  database, backups, email) with the measured memory of the app and providers' prices as read on 5 Dec 2026.
- **Value horizon** (Safety page, 3 to 36 months, default 12): the months over which adaptive offers weigh an offer's
  cost against the MRR it keeps, and over which observed save durability is measured. The Save durability panel says
  whether it is using the assumption or observed stays; "MRR saved" is labelled a projection and the realized-revenue
  panel what Stripe collected.

Measurement:
- **Realized revenue per save** (Overview): what Stripe collected from saved customers after the save, less refunds,
  until they cancelled, per save. OpenRetain now records the amount of every paid invoice (`invoice.paid`) and handles
  a new event, `charge.refunded`: **add it to your Stripe webhook endpoint** (Data health lists it until it arrives).
- **Holdout groups** (Safety page, 0-50%): a random share of cancel attempts is shown no offer, and a random share of
  failed payments gets no recovery email, banner or card-update retry from OpenRetain (Stripe's retries continue).
  The Cancel flows and Failed payments pages compare each holdout with everyone else: both rates, the lift and its 95%
  interval (Newcombe), from the first holdout item on ([docs/experiments.md](docs/experiments.md#holdout-groups)).

Billing reconciliation:
- **Reconciliation CSV** (Data health, owners and admins): OpenRetain's copy of each customer (status, plan, MRR, pause
  and discount end), recent cancellations, discounts and pauses, and open failed payments, against Stripe now; one row
  per check with `match` or `differs` and a note on what to do. Reads Stripe, writes nothing; most relevant customers
  first, 100 per download by default ([docs/reconciliation.md](docs/reconciliation.md)).

Email deliverability:
- **Bounce and complaint reports** (`/api/mail/webhook/resend`, `/brevo`, `/generic`): a hard bounce or spam complaint
  puts the address on an install-wide suppression list, and recovery and lifecycle emails skip it. Resend requests are
  checked with its signature (`RESEND_WEBHOOK_SECRET`); Brevo and any other sender use `MAIL_WEBHOOK_SECRET`. The Emails
  page shows sent, bounces, soft bounces, complaints and deliveries for 30 days, the bounce and complaint rates, and the
  latest suppressed addresses; an admin can email an address again (audited).
- **Who emails customers** (Failed payments): OpenRetain or Stripe, with the Stripe settings to turn off so customers
  never get two ([docs/email-deliverability.md](docs/email-deliverability.md)).

Production safety:
- **Offer guardrails** (Safety page): days between offers of one kind per customer (replaces the fixed year; 0 turns
  it off), minimum customer age, eligible plans or prices, minimum MRR, and the largest discount percent and length.
  Enforced on the server when an offer is chosen (an offer outside them is not shown, never shrunk; the reason is on
  the customer's timeline) and again when it is accepted.
- **Operations guide** ([docs/operations.md](docs/operations.md)): backups (`pg_dump` and the embedded database folder),
  restores, rotating every secret, the emergency rollback and rolling back a release.
  `scripts/backup-restore-check.mjs` dumps a Postgres database, restores it into a scratch database and compares every
  table; CI runs it, and a test runs the embedded-database round trip.
- **Maintenance policy** in [SECURITY.md](SECURITY.md#maintenance): supported versions, how security fixes ship,
  dependency, runtime and Stripe API version policy.
- **Security self-review** ([docs/security-review.md](docs/security-review.md)): each area (sign-in, authorization,
  customer links, webhooks, Stripe writes, outgoing requests, secrets) with its code and tests. A new source check
  fails the tests when an exported data loader or server action does not check who is calling.
- **Stripe test-mode suite** (opt-in, `STRIPE_TEST_KEY=sk_test_...`): a coupon save and its retry, a pause, a
  cancellation at period end, a failed renewal recovered by a new card (test clocks), and duplicate and out-of-order
  webhooks, through the real client and webhook handling. Live keys are refused. CI runs the same requests against
  stripe-mock.
- **Shadow mode and kill switches** (new **Safety** page, admins). Shadow mode runs cancel flows and records every
  decision, but writes nothing to Stripe and sends no customer email: no offer is shown, the timeline records the offer
  and the cancellation it would have made, and the customer is sent to the fallback cancel URL to cancel there; recovery
  and lifecycle emails, the payment banner, card-update retries and comeback coupons stop. Five kill switches turn one
  feature off each: the cancel flow (links go to the fallback URL), save offers, recovery emails, the payment banner and
  lifecycle emails. `OPENRETAIN_SHADOW_MODE=true` and `OPENRETAIN_KILL=...|all` do the same install-wide and win over
  the page. Every change is in the audit log. Emergency rollback: [docs/operations.md](docs/operations.md#emergency-rollback).
- **Native cancellation fallback.** The embed takes a fallback URL (`data-fallback-url` on the script or the button,
  or the button's own `href` when it is a link): when the cancel page has not reported that it loaded within
  `data-timeout` ms (8000 by default), the modal closes and the customer goes there; when `embed.js` cannot load, the
  link opens by itself. `<CancelButton fallbackUrl timeoutMs>` and `useOpenRetain` do the same, also when the script
  does not load in time. Error pages of the cancel link (Stripe not answering, flow switched off) link to the
  workspace's fallback URL (Safety page).
- **Private first-owner setup, closed afterwards.** Next to `ADMIN_PASSWORD`, a server without accounts accepts a
  setup token: `SETUP_TOKEN`, or a one-time token it prints to its log at startup when neither is set (production used
  to refuse every sign-in until `ADMIN_PASSWORD` was set). The owner is created under a database lock, so two first
  sign-ins at once create one owner. Once the owner exists, `ADMIN_PASSWORD` and `SETUP_TOKEN` are ignored and the
  generated token is forgotten; new people join by invitation only.
- **Expiring, scoped, single-session customer links.** The `hash` that opens the cancel flow and the payment banner
  can now be a link token, `t1.<claims>.<signature>`: it names the customer and optionally one subscription, expires
  (at most 7 days ahead) and carries a nonce. One token opens one cancel session: opened again it resumes that session
  while it is undecided, and it is refused once the customer has decided. `signLinkToken()` in
  `@openretain/react/server`; Node and Python snippets on the Install page. The legacy hash (HMAC of the customer id
  alone) is deprecated: it keeps working while **Install › Also accept legacy customer hashes** is on (the page shows when one was last
  used), and `LEGACY_LINK_HASHES=off` refuses it install-wide.
- **Embed secret rotation with overlap.** **Install › Rotate embed secret** issues a new secret and keeps the previous
  one valid for 7 days; the workspace id and the Stripe webhook URL stay the same. `APP_SECRET_PREVIOUS` keeps links
  signed under the previous `APP_SECRET` working while it is rotated, stored Stripe, Slack, webhook and 2FA secrets
  encrypted under it readable, and the scheduled job re-encrypts them under the new secret
  ([docs/operations.md](docs/operations.md#rotating-secrets)).
- **Idempotent Stripe writes.** Every write (coupon, discount, pause, plan switch, trial, cancel at period end,
  schedule release, invoice retry, comeback coupon) carries an `Idempotency-Key` derived from the action it belongs to
  (a hash of the cancel session, the card event, the win-back email), and dates in it (a pause's end) come from the
  moment of the decision, so a retry after a timeout or a lost answer is answered from Stripe's record instead of being
  applied twice. Subscription updates also record the action in the subscription's metadata (`openretain_action`), so a
  retry after Stripe's 24-hour key window is still skipped.

Recovery:
- **Recoveries counted by cause.** Every recovered payment records why it came back: after an OpenRetain email or card
  update (the update-card link opened, or a new card added before the payment), by Stripe's retry alone, or other
  (paid outside Stripe, a hand-paid `send_invoice` invoice, or recorded before this version). The headline "recovered
  by OpenRetain" on the Overview, Failed payments, the weekly digest and the API (`recoveredByOpenRetainCents`,
  `recoveredByCause`) counts only the first; each payment keeps a line of evidence.
- **[docs/stripe-dunning.md](docs/stripe-dunning.md)**: which Stripe revenue-recovery settings to keep on (Smart
  Retries, card updater) and which to turn off (Stripe's failed-payment emails), linked from Install and Data health.
  A new Data health check warns when several failures stay open for over a week and no Stripe retry of a recorded failure has arrived (Smart Retries look off).
- **Payment-failed banner in your app.** An element with `data-openretain-banner` (embed.js) or `<PaymentBanner>`
  (`@openretain/react`) shows a dismissible notice with the update-card link while the signed customer has a failed
  payment that is still open. `GET /api/banner` answers only for a customer id signed with the embed secret; any other
  id gets the same empty answer.

Retention:
- **Save durability.** Every accepted offer is checked at 30, 90 and 180 days: still active, cancelled during the offer,
  or cancelled after it ended. The Overview shows "Still active after 90 days" (in place of "Offers shown", which moved
  into the take-rate card), the flows list shows it per flow and each flow page per offer. Once 20 saves of a kind of
  offer are 90 days old, the observed stay is blended into the adaptive reward and the "MRR kept" figures, with the
  12-month assumption as the prior. [docs/experiments.md](docs/experiments.md) explains A/B tests, adaptive offers and
  how much traffic each needs, with worked numbers.
- **B2B subscriptions** ([docs/b2b.md](docs/b2b.md)): without a subscription id the flow picks one of the customer's
  paying subscriptions by MRR, and offers and cancels touch only that one; MRR counts every seat; plan-switch and
  longer-trial offers are hidden on subscriptions managed by a schedule, and cancelling releases the schedule first;
  adding a card never charges a `send_invoice` invoice.
- The "Cancel flow by OpenRetain" link on the cancel page is documented, with a test that turning it off under Install
  removes it.

Operations:
- **SMTP.** `SMTP_URL` (or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`) sends every email through
  any SMTP server, such as Amazon SES, Postmark or Mailgun, next to Brevo and Resend. STARTTLS is required for a server
  that is not on the same machine; errors name the SMTP code, never the password.
- **Outgoing webhook retries.** A webhook that gets no 2xx answer is retried by the scheduled job after 1, 4, 16 and 64
  minutes, about 4 hours, then every 12 hours, 8 tries in all, with the same body and an `X-OpenRetain-Delivery` id.
  Data health shows the delivery log with Retry now; delivered and failed messages are pruned after 30 days.
- **SECURITY.md** has a threat model: what is stored and how, the signed links, the restricted key's scopes, and what
  an attacker gets with each credential and what to do if it leaks.
- Release workflows (not run yet): a multi-arch Docker image to GHCR on `v*` tags, and `@openretain/react` to npm on
  `react-v*` tags.

Docs:
- The comparison adds a Stripe (built in) column and a payment-retries row, with prices fetched 5 Dec 2026;
  [docs/compare.md](docs/compare.md) lists ProsperStack, Churn Buster, Raaft, Baremetrics and Paddle Retain too.
- New README sections: licence in plain English, support and maintainers, security, saves that last.
- The README drops the cancel flow's dark screenshot: the cancel page is always light, so it was a copy.

Fixes:
- A failed first invoice of a subscription Stripe already holds as live (`send_invoice`, a subscription schedule) is
  now recorded and gets recovery emails; a declined sign-up on a payment form is still ignored.
- Data health's Stripe key check says what a missing key costs: failed payments and new subscriptions of customers
  OpenRetain does not know yet are ignored (Connections already refuses the signing secret without the key).
- Connections: a secret field no longer reads "•••• saved" after Remove or after switching workspace on the page,
  and shows as saved right after a save (its open/closed state followed the first render only).
- Accessibility: every page in Stamp, Harbor and Pulse, light and dark, and every cancel-flow step now pass axe-core's
  WCAG 2.2 AA rules without a serious or critical violation (low-contrast change labels on the KPI cards, the dimmed
  A/B-test card on Flows, Stamp's muted and green ink on the dark-mode paper, Harbor's brass pill).
- Recovery emails keep their spacing when the scheduled job catches up after a gap: the reminder no longer follows
  the first email in the next hourly run (or the same minute when two runs overlap).
- A malformed webhook payload can no longer store a negative or NaN amount, a negative MRR or a downgrade to $0, or a
  card expiry month outside 1-12, and a subscription event without a subscription id no longer cancels a customer.
- The scheduled Stripe import takes turns one page at a time across workspaces, so every workspace mid-import gets an
  equal share and time left by finished imports goes to the others.

Tests:
- A Stripe contract test checks every request and every field read from responses and webhook payloads against
  Stripe's OpenAPI spec for the pinned API version (a trimmed copy is committed), and an opt-in suite runs the client
  and the cancel, recovery and import flows against stripe-mock (also a CI job).
- An e2e accessibility test (`e2e/a11y.spec.ts`, @axe-core/playwright) fails on any serious or critical violation on
  any page, theme and mode, the cancel flow and the sign-in page.
- A seeded property test (fast-check) delivers random Stripe histories out of order, twice, mixed with malformed
  events and replays, with and without a key, runs the scheduled jobs over 60 days and checks the invariants (never
  live and cancelled, cancellation dates only from real ends, no email or alert twice, one win-back per cancellation,
  no negative amounts).
- A self-host smoke test (`npm run test:selfhost -- docker`, or `-- node` on Postgres) starts the Docker Compose setup
  as the README documents it, checks health, sign-in, setup checks, the cron endpoint and a signed Stripe webhook,
  restarts it and checks that the owner, the saved secret and the webhook log are still there. CI runs it.

## 0.2.0

Retention:
- **Adaptive offers.** Mark a survey answer Adaptive with 2-4 offers; each customer gets one picked by Thompson
  sampling on the share of a year's MRR it kept (a cancel counts 0, a discount net of its cost). The flow page shows
  each offer's numbers and its chance of being best.
- **Why churn changed.** A receipt of net churn against the previous period whose lines add up, then the changes behind
  it (plans, cancel attempts, survey answers, offers, payment recovery), biggest MRR effect first.
- **At-risk customers.** A 0-100 churn-risk score with its reasons for every Stripe customer with a live subscription,
  on its own list and on every customer page. Stripe customers are imported (a backfill, a daily pass from
  `/api/cron`, "Sync now" on Data health) and kept current by webhooks.
- **Lifecycle emails.** A card-expiry email, a reminder before a pause ends, and a win-back email after a cancellation
  (your link or a Stripe Checkout comeback discount, only once Stripe confirms no live subscription, with a one-click
  unsubscribe). Each is sent once and logged on the customer's timeline.

Platform:
- **Read-only API** (`/api/v1`) with per-workspace tokens (SHA-256 hashed, revocable, last use shown, rate limited) and
  an **MCP server** (`/api/mcp`, eight read-only tools) plus a stdio bridge, `bin/openretain-mcp.mjs`. See `docs/api.md`.
- **Weekly digest** by email and Slack, printed as a slip in the app, and **alerts** (high-MRR cancellation, save rate
  drop, failed-payment spike, silent Stripe webhooks, failed webhook event) with thresholds per rule.
- **Data health:** setup checks with a link to each fix, a log of every Stripe webhook event, and replay of a failed one.
- **`@openretain/react`** (MIT, in `packages/react`, not on npm yet): `<CancelButton>`, `useOpenRetain` and
  `signCustomer`.

Design:
- A design system with three themes, Stamp (the new default: paper slips and a rubber stamp), Harbor and Pulse, each in
  light, dark and system modes. Everyone picks their own; the owner sets the install default.
- The Overview's retention slip, ticket-stub KPIs and the KEPT stamp; a gift-style offer card in the cancel flow.

Security and fixes:
- Cancel-session ids never leave the server (a public reference is shown instead); customer text is escaped in Slack;
  API rate limits per token; one Stripe requirement list (`src/lib/stripe-requirements.ts`) drives the Connections
  help, the Install page, Data health and `docs/webhooks.md`.
- A failed payment's reason comes from the payment intent's last payment error.
- Stripe events are ordered per customer by their own time, so a late or replayed event never undoes newer state; the
  customer import backs off on rate limits, shrinks its page on slow answers and works within a time budget per run.

Upgrading from 0.1.0:
- **Lifecycle emails start off.** Turn card-expiry and pause-ending emails on under Emails; nothing is mailed before
  that. The first Stripe import marks emails that were already due as handled, so connecting Stripe never mails your
  whole customer base at once.
- **Win-back emails need your postal address** (`{address}` placeholder) and an `{unsubscribe}` link before they can be
  turned on.
- The alert key format changed: a flow cancellation alerted in the 48 hours before the upgrade may be alerted once more.

Docs: README, landing page and every screenshot, banner, social preview and demo GIF regenerated for 0.2.0.

## 0.1.0

- First release.
