# Changelog

## Unreleased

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
