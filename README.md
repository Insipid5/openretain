<a href="https://github.com/Insipid5/openretain">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
    <img alt="OpenRetain: Keep the customers who click Cancel. The open-source alternative to Churnkey." src="docs/images/banner-light.png" width="100%">
  </picture>
</a>

<h3 align="center">OpenRetain</h3>

<p align="center">
  Cancel flows with adaptive save offers, failed-payment and win-back emails, and churn reports for SaaS on Stripe. Self-hosted.
  <br>
  <br>
  <b><a href="#try-it-in-two-minutes">Try the demo</a></b> ·
  <b><a href="#self-hosting">Self-host</a></b> ·
  <b><a href="https://github.com/Insipid5/openretain/issues">Issues</a></b>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-B02C22" alt="License: AGPL-3.0-only"></a>
  <a href="https://github.com/Insipid5/openretain/actions/workflows/ci.yml"><img src="https://github.com/Insipid5/openretain/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/Insipid5/openretain/stargazers"><img src="https://img.shields.io/github/stars/Insipid5/openretain?color=B02C22" alt="GitHub stars"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img alt="OpenRetain Overview with the demo data: a retention slip for the last 30 days (341 cancel attempts, 112 saved, MRR saved and lost, payments recovered by OpenRetain, a 35% save rate stamped KEPT, top reasons), the day-by-day chart of saves, cancellations and recovered payments, and ticket stubs for MRR per save, offer take rate, still active after 90 days, failed payments, recovery rate and days to recover" src="docs/images/overview-light.png" width="100%">
</picture>

```bash
git clone https://github.com/Insipid5/openretain.git && cd openretain
npm install
npm run demo
```

## About

OpenRetain is a free, open-source retention tool for SaaS on Stripe. When a customer clicks Cancel it shows an exit survey and a save offer (discount, pause, plan switch), and learns which offer keeps the most MRR. It emails customers whose card failed or is about to expire, reminds them before a pause ends and invites them back after they leave. It explains why churn changed, lists the customers most likely to leave next, and sends a weekly digest and alerts to email and Slack. Self-host it, keep your customer data, and stop paying by churn volume.

Churnkey costs $250/month (Starter, billed yearly; $300 billed monthly; no free plan) on a price that grows with your churn volume. OpenRetain is free to self-host, with no contract.

## Why OpenRetain?

- **No floor price.** Churnkey starts at $250/month billed yearly ($300 monthly, checked 5 Dec 2026) and grows with your churn volume. OpenRetain is free to self-host; hosting the app and a database is roughly $10 a month on a usage-billed host ([what it costs to run](#what-it-costs-to-run)).
- **Your customer data stays with you.** Cancel reasons, feedback, payment history and risk scores live in your own Postgres, not in a vendor's.
- **No plan gates.** Adaptive offers, A/B tests, segments, the API, Slack and webhooks are all in the box, not behind a higher tier.
- **Cancel is never hidden.** A direct cancel link on every step of the flow, on by default.
- **Honest numbers.** Recovered revenue is split by cause, so Stripe's own retries are not counted as OpenRetain's, and saves are followed for 180 days to see whether the customer stayed.
- **Readable and changeable.** AGPL-3.0, a Next.js app with tests you can run in a minute; the React component is MIT.

## Features

- **Cancel flows with an exit survey**: a cancel page with an exit survey, an optional follow-up question and a confirmation step.
- **Save offers**: five offer kinds applied in Stripe: discount, pause, plan switch, trial extension and a contact link.
- **Adaptive offers**: mark a survey answer Adaptive with 2-4 candidate offers; the server picks one per customer by Thompson sampling on the share of a year's MRR each kept (a cancel 0, a discount net of its cost), so the bigger giveaway does not win by default; the flow page shows each candidate's numbers and chance of keeping the most MRR.
- **Save durability**: every accepted offer is checked at 30, 90 and 180 days (still active, cancelled during the offer, cancelled after it ended), shown on the Overview, the flows list and each flow per offer; once 20 saves of a kind of offer are 90 days old, the observed stay is blended into the adaptive reward and the MRR-kept estimate, with the value horizon (12 months by default, 3 to 36 on the Safety page) as the prior.
- **Why churn changed**: compares a period with the previous one and explains it in sentences, biggest MRR effect first: cancel attempts, save rate, survey answers, offers, plans and payment recovery.
- **At-risk customers**: a 0-100 churn-risk score with its reasons (failing payment, expiring card, discount or pause ending, recent cancel attempt, downgrade, new customer, and optional usage and health signals your product posts) for every Stripe customer with a live subscription, imported from Stripe (a full pass daily from the scheduled job, Sync now on Data health) and kept current by webhooks; listed by score, 50 a page, and the score on every customer page.
- **Failed-payment emails**: up to six recovery emails on the days you choose, each with a link to update the card.
- **Recoveries counted by cause**: every recovered payment records why it came back: after an OpenRetain email or card update, by Stripe's retry alone, or other (paid outside Stripe, a hand-paid invoice); the headline "recovered by OpenRetain" on the Overview, Failed payments, the digest and the API counts only the first.
- **Payment-failed banner in your app**: the embed script or `<PaymentBanner>` shows a dismissible notice with the update-card link while a signed customer has a failed payment that is still open; any unsigned or wrongly signed id gets the same empty answer.
- **Update-card link and instant retry**: the email link opens Stripe's card form (or, when the bank asks the customer to confirm the payment, the invoice's Stripe page to confirm it); a new card retries the open invoices at once.
- **Card-expiry, pause-ending and win-back emails**: an email before a card expires, a reminder before a pause ends and a win-back email after a cancellation (your link, or a Stripe Checkout with a comeback discount, only once Stripe confirms no live subscription, with a one-click unsubscribe); for every imported Stripe customer, each sent once by the scheduled job and logged on the timeline. All three are off until you turn each on under Emails, and the win-back email also needs your postal address.
- **Bounce and complaint handling**: Resend, Brevo and any other sender (a JSON webhook) report hard bounces and spam complaints; the address goes on a suppression list and gets no more recovery or lifecycle email. The Emails page shows sent, bounces, complaints and their rates for the last 30 days; an admin can email an address again. Under Failed payments you choose who emails customers, OpenRetain or Stripe, so nobody gets two ([docs/email-deliverability.md](docs/email-deliverability.md)).
- **Billing reconciliation** (CSV, admins): each customer's status, plan, MRR, pause and discount, recent cancellations and offers, and open failed payments, set against what Stripe says now, with a note on what each difference means. Reads Stripe, changes nothing ([docs/reconciliation.md](docs/reconciliation.md)).
- **Export everything and leave cleanly**: one JSON file with every customer, cancel-flow session, failed payment, timeline event, flow and setting of a workspace (keys, secrets and link hashes left out), and an uninstall guide: every offer a customer accepted is an ordinary Stripe setting that keeps working without OpenRetain ([docs/uninstall.md](docs/uninstall.md)).
- **Retention metrics**: MRR saved (what stays billed after the offer, discounts at the discounted price), save rate, recovered payments and at-risk revenue, by week, reason and offer.
- **Feedback themes**: free-text answers are tagged into themes by keyword and exported as CSV.
- **Customer timelines**: every cancel attempt, offer, failed payment and email per customer on one page.
- **A/B tests**: split traffic between flows on the same segment and see when one wins (two-proportion z-test).
- **Segments**: different flows by plan, billing interval, MRR and customer age; the most specific match wins.
- **Translations**: translate every text of a flow; the customer's browser language picks it.
- **Cancel is never hidden**: a direct cancel link on every step of the flow (on by default).
- **Your brand on the cancel page**: your name, accent colour and support email on the cancel page; the small "Cancel flow by OpenRetain" link is on by default and can be turned off under Install.
- **Previews that touch nothing**: open any flow as a customer would see it; previews never call Stripe.
- **Embed script and hosted link**: one script tag opens the cancel flow in a modal; the same signed link works without code.
- **Native cancel fallback**: the cancel button is a link to your billing portal; if OpenRetain does not answer within a timeout (4 seconds by default) or embed.js cannot load, the customer is sent there, in the embed and in `<CancelButton fallbackUrl>`.
- **Shadow mode and kill switches**: a Safety page (and environment variables) to run flows without writing to Stripe or emailing customers, and to switch off the cancel flow, save offers, recovery emails, the payment banner or lifecycle emails one by one.
- **Realized revenue per save**: what Stripe collected from saved customers after the save, less refunds, until they cancelled, on the Overview (from `invoice.paid` and `charge.refunded`).
- **Holdout groups**: a random share of cancel attempts sees no offer and a random share of failed payments gets no OpenRetain email, banner or retry; the Overview leads with the incremental lift and its 95% interval and labels the other totals attributed, the Cancel flows and Failed payments pages show each group's rate, and holdout cases are left out of the save and recovery rates and A/B stats. While a group is smaller than a test of the observed rates needs (80% power), the holdout panels and A/B tests say **too few cases to call** next to the interval, and an A/B test names no winner.
- **Offer guardrails**: server-side limits, checked when an offer is chosen and again when it is accepted: days between offers of one kind per customer (a year by default), minimum customer age, eligible plans, minimum MRR, and the largest discount percent and months.
- **React component**: `@openretain/react` (MIT): a `<CancelButton>` that opens the cancel flow in a modal or links to the hosted page, a `useOpenRetain` hook that reports saved, cancelled or closed, a `<PaymentBanner>`, and `signCustomer` for your server.
- **Signed, expiring customer links**: the cancel page and the banner open only for a link token signed with your workspace secret (HMAC-SHA256), scoped to the customer and optionally one subscription, valid for at most 7 days, and good for one cancel session (opened again it resumes that session; once the customer decided it is refused). The embed secret rotates with a 7-day overlap.
- **Read-only API**: versioned JSON endpoints for metrics, why churn changed, customers, at-risk customers, cancel attempts and failed payments, with per-workspace tokens stored as SHA-256 hashes, scoped (aggregate metrics by default, customer-level data only when granted), revocable, last-use shown, rate limited; the demo has a public token.
- **MCP server**: an MCP server over streamable HTTP with eight read-only tools, plus a stdio bridge for Claude Desktop and other local clients.
- **Weekly digest**: a weekly email and Slack digest of saves, cancellations, MRR kept and lost, recovered payments, top reasons and at-risk customers against the week before; each member opts in, sent once per week, with a preview in the app.
- **Alerts**: alerts to Slack and email when a high-MRR customer cancels, the save rate drops, failed payments spike, Stripe webhooks go quiet or a webhook event fails; thresholds per rule, each alert sent once, every message logged.
- **Slack and signed webhooks**: saves, cancels and recoveries go to Slack or to your endpoint as JSON signed with HMAC-SHA256; a webhook that gets no 2xx answer is retried with exponential backoff (1 minute up to every 12 hours, 8 tries), and Data health shows the delivery log with Retry now.
- **Email through Brevo, Resend or SMTP**: recovery, lifecycle, digest and alert emails go out through Brevo or Resend over HTTPS, or any SMTP server (Amazon SES, Postmark, Mailgun or your own) set by SMTP_URL or SMTP_HOST and friends, with STARTTLS required for a remote server.
- **Several subscriptions, seats, schedules and hand-paid invoices**: a signed link can name the subscription; without one, a customer with several is asked which to cancel (never picked silently); offers and cancels touch only that subscription; MRR counts every seat; discount, plan-switch and trial offers are hidden on schedule-managed subscriptions, and before a cancel the schedule is released with its later phases kept on the customer timeline; send_invoice invoices are never charged when a card is added.
- **Stripe webhooks**: failed, paid and recovered invoices and ended subscriptions arrive by a signed Stripe webhook.
- **Data health**: a log of every Stripe webhook event with its result or error, replay of a failed event from its stored payload, setup checks with a link to each fix, and the scheduled jobs (one run at a time; last run, duration and failures of each, and /api/health/jobs for an uptime monitor).
- **Demo mode**: `npm run demo` starts the app with generated data; no API keys needed.
- **One-container self-hosting**: Docker Compose with Postgres, or a single Node process with the embedded database.
- **Team logins with roles**: owners invite admins and viewers by link or email; every session can be signed out on the server.
- **Two-factor sign-in**: authenticator-app codes (TOTP) with single-use recovery codes.
- **Encrypted keys**: Stripe keys, webhook secrets and the Slack URL are encrypted with AES-256-GCM before they are stored.
- **Several currencies**: each workspace and connected account keeps its currency; totals convert with cross rates.
- **Themes**: three themes (Stamp, Harbor and Pulse), each in light, dark and system modes; each person picks their own, the owner sets the install default.

<table>
  <tr>
    <td width="50%"><img src="docs/images/cancel-flow-light.png" alt="Cancel flows with an exit survey: a cancel page with an exit survey, an optional follow-up question and a confirmation step"><p align="center"><b>Cancel flows with an exit survey</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/adaptive-dark.png"><img src="docs/images/adaptive-light.png" alt="Adaptive offers: mark a survey answer Adaptive with 2-4 candidate offers; the server picks one per customer by Thompson sampling on the share of a year's MRR each kept (a cancel 0, a discount net of its cost), so the bigger giveaway does not win by default; the flow page shows each candidate's numbers and chance of keeping the most MRR"></picture><p align="center"><b>Adaptive offers: each candidate's MRR kept and its chance of being best</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/why-dark.png"><img src="docs/images/why-light.png" alt="Why churn changed: compares a period with the previous one and explains it in sentences, biggest MRR effect first: cancel attempts, save rate, survey answers, offers, plans and payment recovery"></picture><p align="center"><b>Why churn changed: a receipt whose lines add up, biggest change first</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/at-risk-dark.png"><img src="docs/images/at-risk-light.png" alt="At-risk customers: a 0-100 churn-risk score with its reasons (failing payment, expiring card, discount or pause ending, recent cancel attempt, downgrade, new customer, and optional usage and health signals your product posts) for every Stripe customer with a live subscription, imported from Stripe (a full pass daily from the scheduled job, Sync now on Data health) and kept current by webhooks; listed by score, 50 a page, and the score on every customer page"></picture><p align="center"><b>At-risk customers: a 0-100 score and its reasons</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/recovery-dark.png"><img src="docs/images/recovery-light.png" alt="Failed-payment emails: up to six recovery emails on the days you choose, each with a link to update the card"></picture><p align="center"><b>Failed payments, recoveries by cause and the recovery emails</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/emails-dark.png"><img src="docs/images/emails-light.png" alt="Card-expiry, pause-ending and win-back emails: an email before a card expires, a reminder before a pause ends and a win-back email after a cancellation (your link, or a Stripe Checkout with a comeback discount, only once Stripe confirms no live subscription, with a one-click unsubscribe); for every imported Stripe customer, each sent once by the scheduled job and logged on the timeline. All three are off until you turn each on under Emails, and the win-back email also needs your postal address"></picture><p align="center"><b>Card-expiry, pause-ending and win-back emails</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/feedback-dark.png"><img src="docs/images/feedback-light.png" alt="Feedback themes: free-text answers are tagged into themes by keyword and exported as CSV"></picture><p align="center"><b>Feedback: every cancel reason and written answer, tagged into themes</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/customer-dark.png"><img src="docs/images/customer-light.png" alt="Customer timelines: every cancel attempt, offer, failed payment and email per customer on one page"></picture><p align="center"><b>One customer's timeline: a save, a failed payment, a recovery and its cause</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/flows-dark.png"><img src="docs/images/flows-light.png" alt="A/B tests: split traffic between flows on the same segment and see when one wins (two-proportion z-test)"></picture><p align="center"><b>Cancel flows by segment, with an A/B test and its verdict</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/api-dark.png"><img src="docs/images/api-light.png" alt="Read-only API: versioned JSON endpoints for metrics, why churn changed, customers, at-risk customers, cancel attempts and failed payments, with per-workspace tokens stored as SHA-256 hashes, scoped (aggregate metrics by default, customer-level data only when granted), revocable, last-use shown, rate limited; the demo has a public token"></picture><p align="center"><b>Read-only API tokens and the MCP server</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/digest-dark.png"><img src="docs/images/digest-light.png" alt="Weekly digest: a weekly email and Slack digest of saves, cancellations, MRR kept and lost, recovered payments, top reasons and at-risk customers against the week before; each member opts in, sent once per week, with a preview in the app"></picture><p align="center"><b>The weekly digest slip and the alert rules</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/data-health-dark.png"><img src="docs/images/data-health-light.png" alt="Data health: a log of every Stripe webhook event with its result or error, replay of a failed event from its stored payload, setup checks with a link to each fix, and the scheduled jobs (one run at a time; last run, duration and failures of each, and /api/health/jobs for an uptime monitor)"></picture><p align="center"><b>Data health: every Stripe webhook event, replay for a failed one, and the outgoing webhook log</b></p></td>
  </tr>
</table>

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/mobile-dark.png"><img src="docs/images/mobile-light.png" alt="OpenRetain on a phone, 390 pixels wide" width="300"></picture>
</p>

## Demo

<img src="docs/images/demo.gif" alt="The demo: a customer clicks Cancel, picks a reason, gets one offer picked for them, takes it and stays (KEPT); then the Overview with MRR saved and the save rate" width="100%">

A short video is in [`docs/images/demo.mp4`](docs/images/demo.mp4).

## OpenRetain vs Churnkey

<!-- compare:start -->
| Feature | **OpenRetain** | Churnkey | Stripe (built in) |
|:---|:---:|:---:|:---:|
| Price | Free to self-host | $250/month billed yearly ($300 monthly) | Included in Stripe Billing (0.7% of billing volume) |
| Bill rises with your churn volume | ❌ | ✅ | ❌ |
| Cancel flows with survey and save offers <sup>1</sup> | ✅ | ✅ | ◐ |
| Adaptive offers picked per customer <sup>2</sup> | ✅ | Intelligence plan ($625+/month) | ❌ |
| Failed-payment emails with update-card link | ✅ | ✅ | ✅ |
| Payment retries | Stripe's Smart Retries, plus a retry when the card is updated | precision retries, all plans | Smart Retries |
| A/B tests and segments | ✅ | Core plan ($500+/month) | ❌ |
| Slack and webhooks | ✅ | higher plan | webhooks |
| API | read-only | Core plan ($500+/month) | ✅ |
| MCP server for AI assistants | read-only | reads and writes, open source (MIT) | ❌ |
| Test mode with Stripe test keys <sup>3</sup> | ✅ | ✅ | ✅ |
| Paddle, Chargebee or Braintree billing | ❌ | ✅ | ❌ |
| Account team and strategy calls | ❌ | higher plan | ❌ |
| Source code you can read and change <sup>4</sup> | ✅ | ◐ | ❌ |
| Data stays in your own database | ✅ | ❌ | ❌ |

<sup>1</sup> Stripe's retention rules can ask for a cancellation reason and offer a coupon in the customer portal.  
<sup>2</sup> OpenRetain picks among the offers you set up, by Thompson sampling on the MRR each one kept in your own flows. No AI writes the offers and nothing is learned from other companies.  
<sup>3</sup> OpenRetain takes a Stripe test key (rk_test_) the same way as a live key.
<sup>4</sup> Churnkey publishes a React cancel-flow component (`@churnkey/react`, MIT; without an account it renders the flow in your app and your code calls your billing API) and its MCP server (`@churnkey/mcp`, MIT). The hosted service, its analytics, offers applied in Stripe and payment recovery are not open source.

Churnkey from churnkey.co/pricing (updated 7 Oct 2026), sdk.churnkey.co and churnkey.co/feature/mcp; Stripe from stripe.com/billing/pricing and docs.stripe.com/billing/retention/rules; all fetched 5 Dec 2026. ProsperStack, Churn Buster, Raaft, Baremetrics and Paddle Retain: docs/compare.md.
<!-- compare:end -->

## Getting started

### Try it in two minutes

You need [Node.js](https://nodejs.org) 20.9 or newer. No database and no API keys.

```bash
git clone https://github.com/Insipid5/openretain.git && cd openretain
npm install
npm run demo
```

Open http://127.0.0.1:3000. The demo is read-only: you can open every page and run the cancel flow as a customer, and saving is switched off. Its read API answers to the public token `or_demo_read_only`.

### Self-hosting

Docker Compose runs the app with Postgres. It needs two settings, in a `.env` file next to `docker-compose.yml`:

| Variable | Value |
|:---|:---|
| `APP_SECRET` | Encrypts the stored Stripe keys and secrets (AES-256-GCM). Make it with `openssl rand -base64 32` and keep it: if it changes, the stored keys become unreadable. |
| `PUBLIC_URL` | The https:// address your customers and Stripe reach the app at, e.g. `https://retain.your-app.com`. Update-card, comeback and unsubscribe links in emails are built from it, and the Install page prints your snippets with it. |

```bash
git clone https://github.com/Insipid5/openretain.git && cd openretain
# write the two settings into .env, then:
docker compose up -d
docker compose logs app | grep setup   # the one-time setup token
```

Put the app (port 3000) behind HTTPS (Caddy, nginx or your host's proxy) and set `TRUST_PROXY=1`, so rate limits see the real client address. Open `/login`, enter the one-time setup token from the log with your email and a new password: that creates the owner account, and the token stops working. Owner setup then closes for good: new people join only by invitation. (Alternatives: set `SETUP_TOKEN` to choose the token yourself, or `ADMIN_PASSWORD` to create the owner with the first sign-in.)

Without Docker, `npm install && npm run build && npm start` runs one Node process with the embedded database (PGlite) in `./data`; set `DATABASE_URL` to use Postgres instead. Every variable is described in [docs/environment.md](docs/environment.md); backups, restores, scheduled jobs, secret rotation, the emergency switches, upgrades and rollbacks, and an incident checklist are in [docs/operations.md](docs/operations.md). What the tests cover, including the Stripe edge cases (seats, annual plans, schedules, SCA, payments made outside Stripe, crashes and retries), is in [docs/testing.md](docs/testing.md).

## Connect Stripe

In Stripe, create a **restricted key** with exactly these permissions (Developers > API keys > Create restricted key) and paste it in **Connections**. **Check the key** on Data health tries one read per resource and names any the key is missing; a missing write permission shows up as a Stripe error that names it on the first offer that needs it.

| Resource | Access | Used for |
|:---|:---|:---|
| Customers | Read | the customer who clicks Cancel, and the customer import |
| Subscriptions | Write | offers (discount, pause, plan switch, trial) and cancel at period end |
| Coupons | Write | the discount offer and the win-back comeback coupon |
| Invoices | Write | retrying a failed invoice and checking it before each recovery email |
| Customer portal | Write | the update-card page in recovery, card-expiry and pause emails |
| Checkout Sessions | Write | the win-back comeback link (Stripe Checkout) |
| Products | Read | plan names |
| PaymentMethods | Read | the default card's expiry (card-expiry emails and the at-risk score) |
| PaymentIntents | Read | the bank's decline message of a failed payment |

**Least privilege, per feature.** You can also save a second, **read-only restricted key** (Read on Customers, Subscriptions, Coupons, Invoices, Products, PaymentMethods and PaymentIntents, nothing else). The import, dashboards, webhook processing and the reconciliation report then use it, and the write key is used only by the features that change something in Stripe. Save only the read-only key and OpenRetain runs read-only: the write features stay off, and Connections, Safety and Data health say so.

| Feature | Key | Permissions |
|:---|:---|:---|
| Customer import, dashboards and the at-risk score | Read-only key | Read: Customers, Subscriptions, Coupons, Products, PaymentMethods |
| Webhook events (statuses, failed payments, decline reasons) | Read-only key | Read: Customers, Subscriptions, Invoices, PaymentIntents |
| Reconciliation report | Read-only key | Read: Customers, Subscriptions |
| Cancel flow and save offers (discount, pause, plan switch, trial, cancel at period end) | Write key | Write: Subscriptions, Coupons; Read: Customers, Products |
| Recovery emails, the payment banner, the update-card page and the retry after a new card | Write key | Write: Invoices, Customer portal; Read: PaymentIntents |
| Card-expiry and pause-ending emails, win-back comeback checkout | Write key | Write: Customer portal, Checkout Sessions, Coupons |

Then add a **webhook endpoint** at `<PUBLIC_URL>/api/stripe/webhook/<workspace id>` (the Install page shows yours) with these 14 events, and paste its signing secret in Connections:

`invoice.payment_failed`, `invoice.paid`, `invoice.voided`, `invoice.marked_uncollectible`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.discount.created`, `customer.discount.updated`, `customer.discount.deleted`, `payment_method.attached`, `payment_method.updated`, `payment_method.automatically_updated`, `charge.refunded`.

What each event does is in [docs/webhooks.md](docs/webhooks.md). **Data health** shows every event as it arrives, which event types have not been seen yet, and lets you replay a failed one.

## Add the cancel button to your app

Add the script and mark your cancel button. The hash is a link token made on your server with your workspace secret: it names the Stripe customer (and optionally one subscription), expires, and opens one cancel session, so nobody can open a flow for someone else's subscription or replay a link after the customer decided:

```html
<script src="https://retain.your-app.com/embed.js" data-workspace="ws_..." defer></script>
<a href="https://billing.stripe.com/p/login/..." data-openretain-cancel data-customer="cus_123" data-hash="<token>">Cancel subscription</a>
```

Make the button a link to your Stripe customer portal (or your own cancel page): it is the **fallback**. If the cancel page does not report that it loaded within 4 seconds (`data-timeout`), the modal closes and the customer goes there; if `embed.js` cannot load at all, the link simply opens. `<CancelButton fallbackUrl>` does the same in React. Cancelling never depends on OpenRetain being up.

```js
// your server (Node): a token valid for one hour
import { createHmac, randomBytes } from "node:crypto";
const claims = { c: customer.stripeId, e: Math.floor(Date.now() / 1000) + 3600, n: randomBytes(16).toString("base64url") };
const body = "t1." + Buffer.from(JSON.stringify(claims)).toString("base64url");
const hash = body + "." + createHmac("sha256", process.env.OPENRETAIN_SECRET).update(body).digest("base64url");
```

`signLinkToken` in `@openretain/react/server` does the same; the Install page has a Python version. The older hash (an HMAC of the customer id alone, no expiry) is deprecated and off for new workspaces; a workspace that already used it keeps it, with a warning, until **Install › Also accept legacy customer hashes** is turned off. OpenRetain 0.4.0 removes it.

No code at all? Every customer can also get a signed link to the hosted cancel page. Saves, cancels and recoveries can go to your endpoint as signed JSON, retried with backoff until it answers: see [docs/webhooks.md](docs/webhooks.md). Customers with several subscriptions, seats, subscription schedules, invoices paid by hand and usage-based prices, cancel buttons for account owners only, and keeping your app's entitlements in sync: [docs/b2b.md](docs/b2b.md).

### Payment-failed banner

The same script can show a dismissible "payment failed" notice with the update-card link inside your app, only while the signed customer has a failed payment that is still open. Any other id gets the same empty answer.

```html
<div data-openretain-banner data-customer="cus_123" data-hash="<token>"></div>
```

### Your brand on the cancel page

The cancel page shows your name, colour and support email. A small "Cancel flow by OpenRetain" link sits at the bottom; turn it off under **Install › Branding and rules**.

### React

[`@openretain/react`](packages/react) (MIT) wraps the same script: a `<CancelButton>` that opens the flow in a modal (or links to the hosted page), a `useOpenRetain` hook that tells you whether the customer saved, cancelled or closed, a `<PaymentBanner>`, and `signCustomer` for your server.

```tsx
import { CancelButton } from "@openretain/react";
// on your server: import { signCustomer } from "@openretain/react/server";

<CancelButton url="https://retain.your-app.com" workspace="ws_..." customer={customerId} hash={hash}
  onClose={(outcome) => outcome !== "close" && location.reload()}>
  Cancel subscription
</CancelButton>
```

Install and build steps are in [packages/react/README.md](packages/react/README.md).

## Emails, digest and alerts

Set one of `BREVO_API_KEY`, `RESEND_API_KEY` or `SMTP_URL` (Amazon SES, Postmark, Mailgun or your own server) with `MAIL_FROM`, and `CRON_SECRET`, then call `POST /api/cron` with `Authorization: Bearer <CRON_SECRET>` every hour (Railway cron, GitHub Actions or `crontab`). Each run:

- sends the **failed-payment** recovery emails that are due (up to six, on the days you choose, each with Stripe's update-card link); a card added in the meantime retries the open invoices at once;
- sends **card-expiry**, **pause-ending** and **win-back** emails, each once per customer and only once you turn it on under Emails (all three start off); win-back goes out only after Stripe confirms no live subscription, with your link or a Stripe Checkout comeback discount, a one-click unsubscribe and your postal address (required: without it nothing is sent);
- skips addresses that bounced or marked an email as spam (reported by your mail provider's webhook, [docs/email-deliverability.md](docs/email-deliverability.md)), and prunes delivery reports older than 90 days;
- sends the **weekly digest** to members who opted in, by email and to Slack;
- checks the **alert rules** (a high-MRR customer cancelled, the save rate dropped, a failed-payment spike, Stripe webhooks gone quiet, a webhook event failed) and sends each alert once;
- imports Stripe customers for the at-risk list (a full pass daily, in batches);
- retries outgoing webhooks that have not been delivered yet.

The Failed payments, Lifecycle emails and Digest & alerts pages say what is missing, and every message sent is logged. Recovered payments are counted by cause: after an OpenRetain email or card update, by Stripe's retry alone, or other. Which Stripe settings to keep on and which to turn off: [docs/stripe-dunning.md](docs/stripe-dunning.md).

## Saves that last

A save only counts if the customer stays. OpenRetain checks every accepted offer at 30, 90 and 180 days: still active, cancelled while the offer ran, or cancelled after it ended. The Overview shows "still active after 90 days", each flow shows it per offer, and once 20 saves of a kind of offer are 90 days old, what they kept replaces part of the assumption that a save stays for the whole value horizon (12 months by default; 3 to 36 under Safety) in the adaptive offers and the "MRR kept" figures. "MRR saved" is a projection (the run rate still billed after the offer); the Overview also shows the realized revenue saves brought in: what Stripe collected from saved customers after the save (at the discounted price where there was one), less refunds, until they cancelled, per save. A/B tests, adaptive offers, holdout groups and how much traffic each needs, with worked numbers: [docs/experiments.md](docs/experiments.md).

## API and MCP server

A read-only, versioned JSON API: workspace, metrics, why churn changed, customers, at-risk customers, cancel attempts and failed payments. Owners and admins create tokens on the **API & MCP** page; a token is stored only as a SHA-256 hash, can be revoked, shows when it was last used and is rate limited. Each token has scopes: new tokens read aggregate metrics only, and customer-level data needs `customers:read` ([docs/api.md](docs/api.md#scopes)). One write endpoint, `POST /api/v1/customers/:id/signals` (scope `signals:write`), lets your product send last activity, usage trend and a health score into the at-risk score.

```bash
curl -H "Authorization: Bearer $OPENRETAIN_TOKEN" "https://retain.your-app.com/api/v1/metrics?range=30"
```

The same token works for the MCP server (streamable HTTP, eight read-only tools such as `explain_churn_change` and `list_at_risk_customers`), so you can ask Claude or another assistant about your churn:

```bash
claude mcp add --transport http openretain https://retain.your-app.com/api/mcp --header "Authorization: Bearer or_..."
```

For Claude Desktop and other local clients there is a stdio bridge, `bin/openretain-mcp.mjs`. Every endpoint, parameter and tool is in [docs/api.md](docs/api.md); the demo answers to the public token `or_demo_read_only`.

## Security

Stripe access is a restricted key with only the permissions above, or a read-only key for the features that only read ([Connect Stripe](#connect-stripe)); CI fails on high or critical `npm audit` findings, Dependabot checks dependencies weekly, and a CodeQL workflow scans the code once the repository is public; stored keys and secrets are encrypted with AES-256-GCM, and session, invitation, API and email-link tokens are stored as hashes. What each credential allows, what to do if one leaks, and how to report a vulnerability privately: [SECURITY.md](SECURITY.md). How each part is protected, with the tests behind it: [docs/security-review.md](docs/security-review.md) (a self-review, not an audit).

## Themes

Three themes, each with light, dark and system modes. Everyone picks their own; the owner sets the install default in Settings (or `DEFAULT_THEME`).

<table>
  <tr>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png"><img src="docs/images/overview-light.png" alt="Stamp theme: the Overview as a perforated retention slip with a red KEPT stamp, on a stamp-red sidebar"></picture><p align="center"><b>Stamp</b> (default): paper slips and a rubber stamp</p></td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/theme-harbor-dark.png"><img src="docs/images/theme-harbor-light.png" alt="Harbor theme: the Overview in harbour navy with brass highlights and a save-rate ring"></picture><p align="center"><b>Harbor</b>: navy, brass and big rounded cards</p></td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/theme-pulse-dark.png"><img src="docs/images/theme-pulse-light.png" alt="Pulse theme: the Overview as a monitor with monospace vitals and a coral heartbeat line of saves"></picture><p align="center"><b>Pulse</b>: a monitor with a heartbeat line</p></td>
  </tr>
</table>

## Licence in plain English

OpenRetain is AGPL-3.0. Running it unmodified for your own business is fine, with no fee and nothing to publish. If you change the code and let your customers use the changed version over the network (the cancel page, for example), offer them the source of your changes. `@openretain/react`, the part that goes into your own app, is MIT, so it can sit in closed-source code.

- **Does my app become AGPL if it uses OpenRetain?** No. Your app talks to OpenRetain over the network (the embed script, `@openretain/react`, the API, webhooks); that does not make your code part of OpenRetain, and the React package is MIT.
- **Do I have to publish anything if I only change settings, flows, texts or themes?** No. Those are data in your database, not changes to the code.
- **I changed the code. What do I publish, and to whom?** The source of your modified OpenRetain, offered to the people who use it over the network: your customers who open the cancel page or the banner, and your team. A link to a public fork is enough. Your own app's code stays yours.
- **Can an agency run it for clients, or can I sell hosting?** Yes. The same rule applies: if you changed the code, offer the changed source to the people using it.
- **Is this legal advice?** No. It is how the maintainers read the licence; the [AGPL-3.0 text](LICENSE) is what counts.

## Support and maintainers

OpenRetain is maintained on GitHub by [Insipid5](https://github.com/Insipid5). Questions, bugs and ideas go to [GitHub issues](https://github.com/Insipid5/openretain/issues); security problems go privately through [SECURITY.md](SECURITY.md). Releases and their notes are in [CHANGELOG.md](CHANGELOG.md).

## What it costs to run

OpenRetain itself is free. What you pay for is the hosting and the email, from providers you choose:

| Part | What it needs | Example price (read 5 Dec 2026) |
|:---|:---|:---|
| The app | One Node process, always on. It used about 550 MB of memory after start-up and some page views, with the embedded database (measured with `next start`; not a load test). | Railway Hobby: $5 a month, which includes $5 of usage; memory is $10 per GB a month and CPU $20 per vCPU a month, so the app's memory alone is about $5.50 a month. |
| The database | Postgres, or the embedded database on a persistent volume | On Railway a Postgres service is billed the same way (its memory, CPU and $0.15 per GB of volume a month). |
| Backups | A daily `pg_dump` kept for a week or more ([docs/operations.md](docs/operations.md#backups)) | Object storage for a few small files, or your host's backups. |
| Email | Recovery, lifecycle and digest emails | Brevo's free plan sends 300 emails a day; Resend's free plan 3,000 a month (100 a day), its Pro plan $20 a month for 50,000. Any SMTP service (Amazon SES, Postmark, Mailgun) works too. |
| Stripe | A restricted key and webhooks | Nothing extra. |

So a small install on Railway, app and Postgres, comes to roughly $10 a month at low traffic, plus email if you outgrow a free plan. On a server you already run, it is the memory above and a database. Check your host's usage page after the first week: memory and CPU depend on your traffic and on how many customers the Stripe import brings in.
Sources: [Railway pricing](https://docs.railway.com/pricing/plans), [Brevo free plan](https://help.brevo.com/hc/en-us/articles/208580669), [Resend pricing](https://resend.com/pricing).

## Tech stack

- [Next.js](https://nextjs.org): app, server rendering and API routes
- [Drizzle ORM](https://orm.drizzle.team) with Postgres, or the embedded [PGlite](https://pglite.dev) by default
- [Recharts](https://recharts.org) for the charts; Fraunces, Onest, Courier Prime and Geist fonts (OFL), shipped with the app
- [Vitest](https://vitest.dev) and [Playwright](https://playwright.dev): unit and end-to-end tests

## Project status

OpenRetain 0.2.0:

- **Beta.** OpenRetain is in beta (0.x). Report issues on [GitHub](https://github.com/Insipid5/openretain/issues).
- Stripe only: Paddle, Chargebee, Recurly and Braintree are not supported.
- Adaptive offers choose among the offers you set up and learn from your own cancel flows; nothing is shared between installs. How much traffic they need: [docs/experiments.md](docs/experiments.md).
- The API and the MCP server are read-only, except one endpoint for usage and health signals (scope `signals:write`).

## Community

- Bugs and ideas: [Issues](https://github.com/Insipid5/openretain/issues)
- Security problems: please report them privately, see [SECURITY.md](SECURITY.md)
- Pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). For anything large, open an issue first.

## License

OpenRetain is open source under the [AGPL-3.0-only licence](LICENSE).
