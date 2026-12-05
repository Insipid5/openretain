<a href="https://github.com/Insipid5/openretain">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
    <img alt="OpenRetain: Keep the customers who click Cancel. The open-source alternative to Churnkey." src="docs/images/banner-light.png" width="100%">
  </picture>
</a>

<h3 align="center">OpenRetain</h3>

<p align="center">
  OpenRetain is a free, open-source retention tool for SaaS on Stripe.
  <br>
  <br>
  <b><a href="#try-it-in-two-minutes">Try the demo</a></b> ·
  <b><a href="#self-hosting">Self-host</a></b> ·
  <b><a href="https://github.com/Insipid5/openretain/issues">Issues</a></b>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-B07D1A" alt="License: AGPL-3.0-only"></a>
  <a href="https://github.com/Insipid5/openretain/actions/workflows/ci.yml"><img src="https://github.com/Insipid5/openretain/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/Insipid5/openretain/stargazers"><img src="https://img.shields.io/github/stars/Insipid5/openretain?color=B07D1A" alt="GitHub stars"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img alt="OpenRetain overview screen with the demo data" src="docs/images/overview-light.png" width="100%">
</picture>

```bash
git clone https://github.com/Insipid5/openretain.git && cd openretain
npm install
npm run demo
```

## About

OpenRetain is a free, open-source retention tool for SaaS on Stripe. It shows a cancel flow with an exit survey and save offers (discount, pause, plan switch) when a customer clicks Cancel, and emails customers whose card failed with a link to update it. Self-host it, keep your customer data, and stop paying by churn volume.

Churnkey costs about $250/month (Starter, billed yearly; no free plan) on a a price that grows with your churn volume. OpenRetain is free to self-host, with no contract.

## Why OpenRetain?

- **No floor price.** Churnkey starts at about $250/month (billed yearly, checked 4 Dec 2026) and grows with your churn volume. OpenRetain is free to self-host; a small server costs a few dollars a month.
- **Your customer data stays with you.** Cancel reasons, feedback and payment history live in your own Postgres, not in a vendor's.
- **No plan gates.** A/B tests, segments, Slack and webhooks are in the box, not behind a higher tier.
- **Cancel is never hidden.** A direct cancel link on every step of the flow, on by default.
- **Readable and changeable.** AGPL-3.0, a Next.js app with tests you can run in a minute.

## Features

- **Cancel flows with an exit survey**: a cancel page with an exit survey, an optional follow-up question and a confirmation step.
- **Save offers**: five offer kinds applied in Stripe: discount, pause, plan switch, trial extension and a contact link.
- **Embed script and hosted link**: one script tag opens the cancel flow in a modal; the same signed link works without code.
- **Signed customer ids**: the cancel page opens only for a customer id signed with your workspace secret (HMAC-SHA256).
- **Segments**: different flows by plan, billing interval, MRR and customer age; the most specific match wins.
- **A/B tests**: split traffic between flows on the same segment and see when one wins (two-proportion z-test).
- **Translations**: translate every text of a flow; the customer's browser language picks it.
- **Failed-payment emails**: up to six recovery emails on the days you choose, each with a link to update the card.
- **Update-card link and instant retry**: the email link opens Stripe's card form; a new card retries the open invoices at once.
- **Retention metrics**: MRR saved (what stays billed after the offer, discounts at the discounted price), save rate, recovered payments and at-risk revenue, by week, reason and offer.
- **Feedback themes**: free-text answers are tagged into themes by keyword and exported as CSV.
- **Customer timelines**: every cancel attempt, offer, failed payment and email per customer on one page.
- **Cancel is never hidden**: a direct cancel link on every step of the flow (on by default).
- **Slack and signed webhooks**: saves, cancels and recoveries go to Slack or to your endpoint as JSON signed with HMAC-SHA256.
- **Previews that touch nothing**: open any flow as a customer would see it; previews never call Stripe.
- **Stripe webhooks**: failed, paid and recovered invoices and ended subscriptions arrive by a signed Stripe webhook.
- **Demo mode**: `npm run demo` starts the app with generated data; no API keys needed.
- **Encrypted keys**: Stripe keys, webhook secrets and the Slack URL are encrypted with AES-256-GCM before they are stored.
- **One-container self-hosting**: Docker Compose with Postgres, or a single Node process with the embedded database.
- **Team logins with roles**: owners invite admins and viewers by link or email; every session can be signed out on the server.
- **Two-factor sign-in**: authenticator-app codes (TOTP) with single-use recovery codes.
- **Several currencies**: each workspace and connected account keeps its currency; totals convert with cross rates.
- **Themes**: a theme picker with light, dark and system modes.
- **React component**: `@openretain/react` (MIT): a `<CancelButton>` that opens the cancel flow in a modal or links to the hosted page, a `useOpenRetain` hook that reports saved, cancelled or closed, and `signCustomer` for your server.
- **Read-only API**: versioned JSON endpoints for metrics, why churn changed, customers, at-risk customers, cancel attempts and failed payments, with per-workspace tokens stored as SHA-256 hashes, revocable, last-use shown, rate limited; the demo has a public token.
- **MCP server**: an MCP server over streamable HTTP with eight read-only tools, plus a stdio bridge for Claude Desktop and other local clients.
- **Weekly digest**: a weekly email and Slack digest of saves, cancellations, MRR kept and lost, recovered payments, top reasons and at-risk customers against the week before; each member opts in, sent once per week, with a preview in the app.
- **Alerts**: alerts to Slack and email when a high-MRR customer cancels, the save rate drops, failed payments spike, Stripe webhooks go quiet or a webhook event fails; thresholds per rule, each alert sent once, every message logged.
- **Data health**: a log of every Stripe webhook event with its result or error, replay of a failed event from its stored payload, and setup checks with a link to each fix.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/mobile-dark.png"><img src="docs/images/mobile-light.png" alt="OpenRetain on a phone, 390 pixels wide" width="300"></picture>
</p>

## Demo

<img src="docs/images/demo.gif" alt="A customer clicks Cancel, picks a reason, takes the 30% offer and stays" width="100%">

A short video is in [`docs/images/demo.mp4`](docs/images/demo.mp4).

## OpenRetain vs Churnkey

<!-- compare:start -->
| Feature | **OpenRetain** | Churnkey |
|:---|:---:|:---:|
| Price | Free to self-host | about $250/month, billed yearly |
| Price grows with your churn volume | ❌ | ✅ |
| Cancel flows with survey and save offers | ✅ | ✅ |
| Failed-payment emails with update-card link | ✅ | ✅ |
| A/B tests and segments | ✅ | higher plan |
| Slack and webhooks | ✅ | higher plan |
| Adaptive (machine-picked) offers | ❌ | ✅ |
| Billing systems other than Stripe | ❌ | ✅ |
| Source code you can read and change | ✅ | ❌ |
| Data stays in your own database | ✅ | ❌ |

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

Open http://127.0.0.1:3000. The demo is read-only.

### Self-hosting

Set `ADMIN_PASSWORD` (12+ characters), `APP_SECRET` (`openssl rand -base64 32`) and `PUBLIC_URL` (the https:// address your customers will reach it at), then `docker compose up -d`.
Sign in with your email and `ADMIN_PASSWORD` to create the owner account, then invite your team.
Every variable is described in [docs/environment.md](docs/environment.md).

## Add the cancel button to your app

1. In Stripe, create a restricted key and a webhook endpoint (the Install page lists both, with the events to pick), and paste them in **Connections**.
2. Add the script and mark your cancel button. The hash is an HMAC of the Stripe customer id with your workspace secret, made on your server:

```html
<script src="https://retain.your-app.com/embed.js" data-workspace="ws_..." defer></script>
<button data-openretain-cancel data-customer="cus_123" data-hash="<hmac>">Cancel subscription</button>
```

```js
// your server (Node)
import { createHmac } from "node:crypto";
const hash = createHmac("sha256", process.env.OPENRETAIN_SECRET).update(customer.stripeId).digest("hex");
```

3. For recovery emails, set `PUBLIC_URL`, `CRON_SECRET`, one of `BREVO_API_KEY` or `RESEND_API_KEY`, and `MAIL_FROM`, then call `POST /api/cron` with `Authorization: Bearer <CRON_SECRET>` every hour. The same call sends the weekly digest and alerts. **Data health** lists what is missing and every Stripe event with what happened to it.

In React, `@openretain/react` does the same with a `<CancelButton>` component and a `useOpenRetain` hook; see [packages/react](packages/react/README.md).

No code at all? Every customer can also get a signed link to the hosted cancel page. Webhook payloads and signatures are in [docs/webhooks.md](docs/webhooks.md); the read-only API and the MCP server for AI assistants are in [docs/api.md](docs/api.md).

## What it costs to run

- Self-hosting: one small container plus Postgres, or a single Node process with the embedded database. On Railway or a $5 VPS that is about $5 to $10 a month.
- Stripe: no extra fees. OpenRetain uses a restricted API key and webhooks you already pay nothing for.
- Email: the recovery emails go through Brevo or Resend; both have free tiers that cover a few hundred emails a day.

## Tech stack

- [Next.js](https://nextjs.org): app, server rendering and API routes
- [Drizzle ORM](https://orm.drizzle.team) with Postgres, or the embedded [PGlite](https://pglite.dev) by default
- [Vitest](https://vitest.dev) and [Playwright](https://playwright.dev): unit and end-to-end tests

## Project status

OpenRetain is new (0.1.0). Know its limits before you rely on it:

- Version 0.1. Every flow runs end to end against Stripe's API shapes in tests and in the demo, but it has not yet run on a live Stripe account with real customers. Try it in Stripe test mode first.
- Stripe only. Paddle, Chargebee, Recurly and Braintree are not supported.
- Offers are the ones you set up. There is no machine-learned 'adaptive' offer picking.
- Feedback themes are keyword-based, not an AI model.
- The React package is in this repository (`packages/react`) and not yet published to npm.

## Community

- Bugs and ideas: [Issues](https://github.com/Insipid5/openretain/issues)
- Security problems: please report them privately, see [SECURITY.md](SECURITY.md)
- Pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). For anything large, open an issue first.

## License

OpenRetain is open source under the [AGPL-3.0-only licence](LICENSE).
