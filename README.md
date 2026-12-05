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
  <img alt="OpenRetain Overview with the demo data: a retention slip for the last 30 days (349 cancel attempts, 114 saved, MRR saved and lost, payments recovered, a 35% save rate stamped KEPT, top reasons), the day-by-day chart of saves, cancellations and recovered payments, and ticket stubs for MRR per save, offers shown, offer take rate, failed payments, recovery rate and days to recover" src="docs/images/overview-light.png" width="100%">
</picture>

```bash
git clone https://github.com/Insipid5/openretain.git && cd openretain
npm install
npm run demo
```

## About

OpenRetain is a free, open-source retention tool for SaaS on Stripe. When a customer clicks Cancel it shows an exit survey and a save offer (discount, pause, plan switch), and learns which offer keeps the most MRR. It emails customers whose card failed or is about to expire, reminds them before a pause ends and invites them back after they leave. It explains why churn changed, lists the customers most likely to leave next, and sends a weekly digest and alerts to email and Slack. Self-host it, keep your customer data, and stop paying by churn volume.

Churnkey costs about $250/month (Starter, billed yearly; no free plan) on a price that grows with your churn volume. OpenRetain is free to self-host, with no contract.

## Why OpenRetain?

- **No floor price.** Churnkey starts at about $250/month (billed yearly, checked 4 Dec 2026) and grows with your churn volume. OpenRetain is free to self-host; a small server costs a few dollars a month.
- **Your customer data stays with you.** Cancel reasons, feedback, payment history and risk scores live in your own Postgres, not in a vendor's.
- **No plan gates.** Adaptive offers, A/B tests, segments, the API, Slack and webhooks are all in the box, not behind a higher tier.
- **Cancel is never hidden.** A direct cancel link on every step of the flow, on by default.
- **Readable and changeable.** AGPL-3.0, a Next.js app with tests you can run in a minute; the React component is MIT.

## Features

- **Cancel flows with an exit survey**: a cancel page with an exit survey, an optional follow-up question and a confirmation step.
- **Save offers**: five offer kinds applied in Stripe: discount, pause, plan switch, trial extension and a contact link.
- **Adaptive offers**: mark a survey answer Adaptive with 2-4 candidate offers; the server picks one per customer by Thompson sampling on the share of a year's MRR each kept (a cancel 0, a discount net of its cost), so the bigger giveaway does not win by default; the flow page shows each candidate's numbers and chance of keeping the most MRR.
- **Why churn changed**: compares a period with the previous one and explains it in sentences, biggest MRR effect first: cancel attempts, save rate, survey answers, offers, plans and payment recovery.
- **At-risk customers**: a 0-100 churn-risk score with its reasons (failing payment, expiring card, discount or pause ending, recent cancel attempt, downgrade, new customer) for every Stripe customer with a live subscription, imported from Stripe (a full pass daily from the scheduled job, Sync now on Data health) and kept current by webhooks; listed by score, 50 a page, and the score on every customer page.
- **Failed-payment emails**: up to six recovery emails on the days you choose, each with a link to update the card.
- **Update-card link and instant retry**: the email link opens Stripe's card form; a new card retries the open invoices at once.
- **Card-expiry, pause-ending and win-back emails**: an email before a card expires, a reminder before a pause ends and a win-back email after a cancellation (your link, or a Stripe Checkout with a comeback discount, only once Stripe confirms no live subscription, with a one-click unsubscribe); for every imported Stripe customer, each sent once by the scheduled job and logged on the timeline. All three are off until you turn each on under Emails, and the win-back email also needs your postal address.
- **Retention metrics**: MRR saved (what stays billed after the offer, discounts at the discounted price), save rate, recovered payments and at-risk revenue, by week, reason and offer.
- **Feedback themes**: free-text answers are tagged into themes by keyword and exported as CSV.
- **Customer timelines**: every cancel attempt, offer, failed payment and email per customer on one page.
- **A/B tests**: split traffic between flows on the same segment and see when one wins (two-proportion z-test).
- **Segments**: different flows by plan, billing interval, MRR and customer age; the most specific match wins.
- **Translations**: translate every text of a flow; the customer's browser language picks it.
- **Cancel is never hidden**: a direct cancel link on every step of the flow (on by default).
- **Previews that touch nothing**: open any flow as a customer would see it; previews never call Stripe.
- **Embed script and hosted link**: one script tag opens the cancel flow in a modal; the same signed link works without code.
- **React component**: `@openretain/react` (MIT): a `<CancelButton>` that opens the cancel flow in a modal or links to the hosted page, a `useOpenRetain` hook that reports saved, cancelled or closed, and `signCustomer` for your server.
- **Signed customer ids**: the cancel page opens only for a customer id signed with your workspace secret (HMAC-SHA256).
- **Read-only API**: versioned JSON endpoints for metrics, why churn changed, customers, at-risk customers, cancel attempts and failed payments, with per-workspace tokens stored as SHA-256 hashes, revocable, last-use shown, rate limited; the demo has a public token.
- **MCP server**: an MCP server over streamable HTTP with eight read-only tools, plus a stdio bridge for Claude Desktop and other local clients.
- **Weekly digest**: a weekly email and Slack digest of saves, cancellations, MRR kept and lost, recovered payments, top reasons and at-risk customers against the week before; each member opts in, sent once per week, with a preview in the app.
- **Alerts**: alerts to Slack and email when a high-MRR customer cancels, the save rate drops, failed payments spike, Stripe webhooks go quiet or a webhook event fails; thresholds per rule, each alert sent once, every message logged.
- **Slack and signed webhooks**: saves, cancels and recoveries go to Slack or to your endpoint as JSON signed with HMAC-SHA256.
- **Stripe webhooks**: failed, paid and recovered invoices and ended subscriptions arrive by a signed Stripe webhook.
- **Data health**: a log of every Stripe webhook event with its result or error, replay of a failed event from its stored payload, and setup checks with a link to each fix.
- **Demo mode**: `npm run demo` starts the app with generated data; no API keys needed.
- **One-container self-hosting**: Docker Compose with Postgres, or a single Node process with the embedded database.
- **Team logins with roles**: owners invite admins and viewers by link or email; every session can be signed out on the server.
- **Two-factor sign-in**: authenticator-app codes (TOTP) with single-use recovery codes.
- **Encrypted keys**: Stripe keys, webhook secrets and the Slack URL are encrypted with AES-256-GCM before they are stored.
- **Several currencies**: each workspace and connected account keeps its currency; totals convert with cross rates.
- **Themes**: three themes (Stamp, Harbor and Pulse), each in light, dark and system modes; each person picks their own, the owner sets the install default.

<table>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/cancel-flow-dark.png"><img src="docs/images/cancel-flow-light.png" alt="Cancel flows with an exit survey: a cancel page with an exit survey, an optional follow-up question and a confirmation step"></picture><p align="center"><b>The cancel flow: a reason, one offer, and Cancel always one click away</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/adaptive-dark.png"><img src="docs/images/adaptive-light.png" alt="Adaptive offers: mark a survey answer Adaptive with 2-4 candidate offers; the server picks one per customer by Thompson sampling on the share of a year's MRR each kept (a cancel 0, a discount net of its cost), so the bigger giveaway does not win by default; the flow page shows each candidate's numbers and chance of keeping the most MRR"></picture><p align="center"><b>Adaptive offers: each candidate's MRR kept and its chance of being best</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/why-dark.png"><img src="docs/images/why-light.png" alt="Why churn changed: compares a period with the previous one and explains it in sentences, biggest MRR effect first: cancel attempts, save rate, survey answers, offers, plans and payment recovery"></picture><p align="center"><b>Why churn changed: a receipt whose lines add up, biggest change first</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/at-risk-dark.png"><img src="docs/images/at-risk-light.png" alt="At-risk customers: a 0-100 churn-risk score with its reasons (failing payment, expiring card, discount or pause ending, recent cancel attempt, downgrade, new customer) for every Stripe customer with a live subscription, imported from Stripe (a full pass daily from the scheduled job, Sync now on Data health) and kept current by webhooks; listed by score, 50 a page, and the score on every customer page"></picture><p align="center"><b>At-risk customers: a 0-100 score and its reasons</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/recovery-dark.png"><img src="docs/images/recovery-light.png" alt="Failed-payment emails: up to six recovery emails on the days you choose, each with a link to update the card"></picture><p align="center"><b>Failed payments and the recovery emails</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/emails-dark.png"><img src="docs/images/emails-light.png" alt="Card-expiry, pause-ending and win-back emails: an email before a card expires, a reminder before a pause ends and a win-back email after a cancellation (your link, or a Stripe Checkout with a comeback discount, only once Stripe confirms no live subscription, with a one-click unsubscribe); for every imported Stripe customer, each sent once by the scheduled job and logged on the timeline. All three are off until you turn each on under Emails, and the win-back email also needs your postal address"></picture><p align="center"><b>Card-expiry, pause-ending and win-back emails</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/feedback-dark.png"><img src="docs/images/feedback-light.png" alt="Feedback themes: free-text answers are tagged into themes by keyword and exported as CSV"></picture><p align="center"><b>Feedback: every cancel reason and written answer, tagged into themes</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/customer-dark.png"><img src="docs/images/customer-light.png" alt="Customer timelines: every cancel attempt, offer, failed payment and email per customer on one page"></picture><p align="center"><b>One customer's timeline: a save, a failed payment, a recovery</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/flows-dark.png"><img src="docs/images/flows-light.png" alt="A/B tests: split traffic between flows on the same segment and see when one wins (two-proportion z-test)"></picture><p align="center"><b>Cancel flows by segment, with an A/B test and its verdict</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/api-dark.png"><img src="docs/images/api-light.png" alt="Read-only API: versioned JSON endpoints for metrics, why churn changed, customers, at-risk customers, cancel attempts and failed payments, with per-workspace tokens stored as SHA-256 hashes, revocable, last-use shown, rate limited; the demo has a public token"></picture><p align="center"><b>Read-only API tokens and the MCP server</b></p></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/digest-dark.png"><img src="docs/images/digest-light.png" alt="Weekly digest: a weekly email and Slack digest of saves, cancellations, MRR kept and lost, recovered payments, top reasons and at-risk customers against the week before; each member opts in, sent once per week, with a preview in the app"></picture><p align="center"><b>The weekly digest slip and the alert rules</b></p></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/data-health-dark.png"><img src="docs/images/data-health-light.png" alt="Data health: a log of every Stripe webhook event with its result or error, replay of a failed event from its stored payload, and setup checks with a link to each fix"></picture><p align="center"><b>Data health: every Stripe webhook event, and replay for a failed one</b></p></td>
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
| Feature | **OpenRetain** | Churnkey |
|:---|:---:|:---:|
| Price | Free to self-host | about $250/month, billed yearly |
| Bill rises with your churn volume | ❌ | ✅ |
| Cancel flows with survey and save offers | ✅ | ✅ |
| Adaptive offers picked per customer <sup>1</sup> | ✅ | higher plan |
| Failed-payment emails with update-card link | ✅ | ✅ |
| A/B tests and segments | ✅ | higher plan |
| Slack and webhooks | ✅ | higher plan |
| API | read-only, plus MCP | higher plan |
| Test mode with Stripe test keys <sup>2</sup> | ◐ | ✅ |
| Paddle, Chargebee or Braintree billing | ❌ | ✅ |
| Account team and strategy calls | ❌ | higher plan |
| Source code you can read and change | ✅ | ❌ |
| Data stays in your own database | ✅ | ❌ |

<sup>1</sup> OpenRetain picks among the offers you set up, by Thompson sampling on the MRR each one kept in your own flows. No AI writes the offers and nothing is learned from other companies.  
<sup>2</sup> Supported (a test key works like a live one) but untested: nothing in OpenRetain has run against Stripe test mode yet, only against a recording fake of Stripe's API.

Churnkey prices and plan contents from churnkey.co, checked 4 Dec 2026.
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

Docker Compose runs the app with Postgres. It needs three settings, in a `.env` file next to `docker-compose.yml`:

| Variable | Value |
|:---|:---|
| `APP_SECRET` | Encrypts the stored Stripe keys and secrets (AES-256-GCM). Make it with `openssl rand -base64 32` and keep it: if it changes, the stored keys become unreadable. |
| `ADMIN_PASSWORD` | 12 or more characters. The first sign-in with any email and this password creates the owner account. |
| `PUBLIC_URL` | The https:// address your customers and Stripe reach the app at, e.g. `https://retain.your-app.com`. Update-card, comeback and unsubscribe links in emails are built from it, and the Install page prints your snippets with it. |

```bash
git clone https://github.com/Insipid5/openretain.git && cd openretain
# write the three settings into .env, then:
docker compose up -d
```

Put the app (port 3000) behind HTTPS (Caddy, nginx or your host's proxy) and set `TRUST_PROXY=1`, so rate limits see the real client address. Sign in with your email and `ADMIN_PASSWORD` to create the owner account, then invite your team.

`npm run test:selfhost -- docker` checks this setup end to end (health, sign-in, setup checks, the cron endpoint, a signed Stripe webhook, and that everything survives a restart); CI runs it on every push.

Without Docker, `npm install && npm run build && npm start` runs one Node process with the embedded database (PGlite) in `./data`; set `DATABASE_URL` to use Postgres instead. Every variable is described in [docs/environment.md](docs/environment.md).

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

Then add a **webhook endpoint** at `<PUBLIC_URL>/api/stripe/webhook/<workspace id>` (the Install page shows yours) with these 13 events, and paste its signing secret in Connections:

`invoice.payment_failed`, `invoice.paid`, `invoice.voided`, `invoice.marked_uncollectible`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.discount.created`, `customer.discount.updated`, `customer.discount.deleted`, `payment_method.attached`, `payment_method.updated`, `payment_method.automatically_updated`.

What each event does is in [docs/webhooks.md](docs/webhooks.md). **Data health** shows every event as it arrives, which event types have not been seen yet, and lets you replay a failed one.

## Add the cancel button to your app

Add the script and mark your cancel button. The hash is an HMAC of the Stripe customer id with your workspace secret, made on your server, so nobody can open a flow for someone else's subscription:

```html
<script src="https://retain.your-app.com/embed.js" data-workspace="ws_..." defer></script>
<button data-openretain-cancel data-customer="cus_123" data-hash="<hmac>">Cancel subscription</button>
```

```js
// your server (Node)
import { createHmac } from "node:crypto";
const hash = createHmac("sha256", process.env.OPENRETAIN_SECRET).update(customer.stripeId).digest("hex");
```

No code at all? Every customer can also get a signed link to the hosted cancel page. Saves, cancels and recoveries can go to your endpoint as signed JSON: see [docs/webhooks.md](docs/webhooks.md).

### React

[`@openretain/react`](packages/react) (MIT) wraps the same script: a `<CancelButton>` that opens the flow in a modal (or links to the hosted page), a `useOpenRetain` hook that tells you whether the customer saved, cancelled or closed, and `signCustomer` for your server.

```tsx
import { CancelButton } from "@openretain/react";
// on your server: import { signCustomer } from "@openretain/react/server";

<CancelButton url="https://retain.your-app.com" workspace="ws_..." customer={customerId} hash={hash}
  onClose={(outcome) => outcome !== "close" && location.reload()}>
  Cancel subscription
</CancelButton>
```

It is not on npm yet; [packages/react/README.md](packages/react/README.md) shows how to build and install it from this repository.

## Emails, digest and alerts

Set one of `BREVO_API_KEY` or `RESEND_API_KEY` with `MAIL_FROM`, and `CRON_SECRET`, then call `POST /api/cron` with `Authorization: Bearer <CRON_SECRET>` every hour (Railway cron, GitHub Actions or `crontab`). Each run:

- sends the **failed-payment** recovery emails that are due (up to six, on the days you choose, each with Stripe's update-card link);
- sends **card-expiry**, **pause-ending** and **win-back** emails, each once per customer and only once you turn it on under Emails (all three start off); win-back goes out only after Stripe confirms no live subscription, with your link or a Stripe Checkout comeback discount, a one-click unsubscribe and your postal address (required: without it nothing is sent);
- sends the **weekly digest** to members who opted in, by email and to Slack;
- checks the **alert rules** (a high-MRR customer cancelled, the save rate dropped, a failed-payment spike, Stripe webhooks gone quiet, a webhook event failed) and sends each alert once;
- imports Stripe customers for the at-risk list (a full pass daily, in batches).

The Failed payments, Lifecycle emails and Digest & alerts pages say what is missing, and every message sent is logged.

## API and MCP server

A read-only, versioned JSON API: workspace, metrics, why churn changed, customers, at-risk customers, cancel attempts and failed payments. Owners and admins create tokens on the **API & MCP** page; a token is stored only as a SHA-256 hash, can be revoked, shows when it was last used and is rate limited.

```bash
curl -H "Authorization: Bearer $OPENRETAIN_TOKEN" "https://retain.your-app.com/api/v1/metrics?range=30"
```

The same token works for the MCP server (streamable HTTP, eight read-only tools such as `explain_churn_change` and `list_at_risk_customers`), so you can ask Claude or another assistant about your churn:

```bash
claude mcp add --transport http openretain https://retain.your-app.com/api/mcp --header "Authorization: Bearer or_..."
```

For Claude Desktop and other local clients there is a stdio bridge, `bin/openretain-mcp.mjs`. Every endpoint, parameter and tool is in [docs/api.md](docs/api.md); the demo answers to the public token `or_demo_read_only`.

## Themes

Three themes, each with light, dark and system modes. Everyone picks their own; the owner sets the install default in Settings (or `DEFAULT_THEME`).

<table>
  <tr>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png"><img src="docs/images/overview-light.png" alt="Stamp theme: the Overview as a perforated retention slip with a red KEPT stamp, on a stamp-red sidebar"></picture><p align="center"><b>Stamp</b> (default): paper slips and a rubber stamp</p></td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/theme-harbor-dark.png"><img src="docs/images/theme-harbor-light.png" alt="Harbor theme: the Overview in harbour navy with brass highlights and a save-rate ring"></picture><p align="center"><b>Harbor</b>: navy, brass and big rounded cards</p></td>
    <td width="33%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/theme-pulse-dark.png"><img src="docs/images/theme-pulse-light.png" alt="Pulse theme: the Overview as a monitor with monospace vitals and a coral heartbeat line of saves"></picture><p align="center"><b>Pulse</b>: a monitor with a heartbeat line</p></td>
  </tr>
</table>

## What it costs to run

- Self-hosting: one small container plus Postgres, or a single Node process with the embedded database. On Railway or a $5 VPS that is about $5 to $10 a month.
- Stripe: no extra fees. OpenRetain uses a restricted API key and webhooks, which cost nothing.
- Email: recovery, lifecycle and digest emails go through Brevo or Resend; both have free tiers that cover a few hundred emails a day.

## Tech stack

- [Next.js](https://nextjs.org): app, server rendering and API routes
- [Drizzle ORM](https://orm.drizzle.team) with Postgres, or the embedded [PGlite](https://pglite.dev) by default
- [Recharts](https://recharts.org) for the charts; Fraunces, Onest, Courier Prime and Geist fonts (OFL), shipped with the app
- [Vitest](https://vitest.dev) and [Playwright](https://playwright.dev): unit and end-to-end tests

## Project status

OpenRetain is new (0.2.0). Know its limits before you rely on it:

- Version 0.2. No part of OpenRetain has run against a real Stripe account yet, in test or live mode: every flow is tested only against Stripe's API shapes, through a recording fake of Stripe in the tests and in the demo. Run it with Stripe test keys first, before you paste a live key.
- Stripe only. Paddle, Chargebee, Recurly and Braintree are not supported.
- Adaptive offers choose among the offers you set up and learn from your own cancel flows only; with little traffic they keep exploring for a while. Nothing is shared between installs, and no AI writes the offers.
- Feedback themes are keyword-based, not an AI model.
- The API and the MCP server are read-only: they cannot change settings, send emails or see keys.
- `@openretain/react` is not on npm yet: build it from `packages/react` (its README says how).
- Emails go out through Brevo or Resend over HTTPS; there is no SMTP option. No Docker image is published yet; `docker compose` builds it from this repository.

## Community

- Bugs and ideas: [Issues](https://github.com/Insipid5/openretain/issues)
- Security problems: please report them privately, see [SECURITY.md](SECURITY.md)
- Pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). For anything large, open an issue first.

## License

OpenRetain is open source under the [AGPL-3.0-only licence](LICENSE).
