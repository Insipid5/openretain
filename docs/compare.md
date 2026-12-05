# Retention tools for Stripe compared

Entry prices of the hosted retention and failed-payment tools most often compared with OpenRetain. All prices were
read from each vendor's own pricing page on **5 Dec 2026**; they change, so check the source before you decide.

| Tool | What it does | Price | Source |
|:---|:---|:---|:---|
| **OpenRetain** | Cancel flows with adaptive offers, failed-payment, card-expiry and win-back emails, churn reports, read API and MCP | Free to self-host (AGPL-3.0); your server and email costs | this repository |
| **Churnkey** | Cancel flows, failed-payment recovery with precision retries; an open-source React cancel-flow component and MCP server (both MIT) | Starter $250/month billed yearly ($300 monthly); Core from $500/month billed yearly (A/B tests, segments, API); Intelligence from $625/month (adaptive offers). Precision retries on all plans. The React component runs without an account; analytics need a free account, Stripe actions a paid plan | [churnkey.co/pricing.md](https://churnkey.co/pricing.md) (updated 7 Oct 2026), [sdk.churnkey.co](https://sdk.churnkey.co/), [churnkey.co/feature/mcp](https://churnkey.co/feature/mcp) |
| **ProsperStack** | Cancel flows | Grow from $200/month for 50 to 500 sessions; Prosper $750/month | [prosperstack.com/pricing](https://prosperstack.com/pricing) |
| **Churn Buster** | Failed-payment recovery | From $269/month per product, $430/month for both | [churnbuster.io/pricing](https://churnbuster.io/pricing) |
| **Raaft** | Cancel flows | Free, $79/month and $299/month plans | [raaft.io/pricing](https://raaft.io/pricing) |
| **Baremetrics** | Recover (failed payments) and Cancellation Insights | $129/month each, as add-ons to Baremetrics | [baremetrics.com/pricing](https://baremetrics.com/pricing) |
| **Paddle Retain** | Cancel flows and payment recovery | From $500/month | Paddle's pricing page |
| **Stripe (built in)** | Retention rules in the customer portal (a cancellation reason and a coupon), Smart Retries and failed-payment emails | Included in Stripe Billing (0.7% of billing volume) | [stripe.com/billing/pricing](https://stripe.com/billing/pricing), [docs.stripe.com/billing/retention/rules](https://docs.stripe.com/billing/retention/rules) |

## Where OpenRetain fits

- **Next to Stripe, not instead of it.** OpenRetain uses Stripe's Smart Retries for payment retries and adds the
  recovery emails, an in-app banner and a retry the moment a customer adds a card. How to set the two up together:
  [stripe-dunning.md](stripe-dunning.md).
- **Against the hosted tools**, it has no monthly floor and no plan tiers: adaptive offers, A/B tests, segments, the API,
  Slack and webhooks are all included. The hosted tools offer things OpenRetain does not, such as billing systems other
  than Stripe, their own retry engines and account teams.

## Churnkey's open-source parts

Churnkey publishes two MIT-licensed packages (read on [sdk.churnkey.co](https://sdk.churnkey.co/),
[churnkey.co/feature/mcp](https://churnkey.co/feature/mcp) and [docs.churnkey.co](https://docs.churnkey.co/data-integrations/mcp.md)
on 5 Dec 2026):

- **`@churnkey/react`**, "an open-source cancel flow for React": the survey, offers, feedback and confirmation steps as
  one component, with a headless hook. Without a Churnkey account it renders the flow and your own code calls your
  billing API; session analytics need a free Churnkey account, and applying offers in Stripe, Braintree, Chargebee,
  Paddle or Maxio needs a paid plan (Starter and up).
- **`@churnkey/mcp`**, an MCP server for Churnkey workspaces: it reads sessions and recovery data and can also draft
  and publish cancel flows, recovery campaigns, A/B tests and settings (publishing is a separate, confirmed step).

How they differ from OpenRetain: Churnkey's open-source component is the cancel-flow UI; deciding which offer to show,
applying it in Stripe, the analytics, A/B tests and payment recovery stay in the hosted service. OpenRetain is the
whole thing, server included, under AGPL-3.0 (its React package is MIT). OpenRetain's MCP server is read-only; changing
flows or offers is done in the app.

The README's comparison table covers OpenRetain, Churnkey and Stripe row by row.
