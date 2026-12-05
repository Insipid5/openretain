# Retention tools for Stripe compared

Entry prices of the hosted retention and failed-payment tools most often compared with OpenRetain. All prices were
read from each vendor's own pricing page on **5 Dec 2026**; they change, so check the source before you decide.

| Tool | What it does | Price | Source |
|:---|:---|:---|:---|
| **OpenRetain** | Cancel flows with adaptive offers, failed-payment, card-expiry and win-back emails, churn reports, read API and MCP | Free to self-host (AGPL-3.0); your server and email costs | this repository |
| **Churnkey** | Cancel flows, failed-payment recovery with precision retries | Starter $250/month billed yearly ($300 monthly); Core from $500/month billed yearly (A/B tests, segments, API); Intelligence from $625/month (adaptive offers). Precision retries on all plans | [churnkey.co/pricing.md](https://churnkey.co/pricing.md) (updated 7 Oct 2026) |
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

The README's comparison table covers OpenRetain, Churnkey and Stripe row by row.
