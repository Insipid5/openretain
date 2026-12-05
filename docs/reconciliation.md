# Billing reconciliation

OpenRetain keeps its own copy of each customer's subscription (status, plan, MRR, pause and discount), of what each
cancel flow did, and of the failed payments it is working on. Webhooks and the daily import keep that copy current. The
reconciliation report sets the copy against what Stripe says right now, so you can see where the two disagree and why.

**Data health › Billing reconciliation › Download the reconciliation CSV** (owners and admins; `GET /api/reconcile` with
a signed-in session). The report reads Stripe and changes nothing, in Stripe or in OpenRetain. Each download is
written to the audit log.

## What it checks

The report checks up to 100 customers per download (`/api/reconcile?limit=500` for more, at most 500), most relevant
first: customers with an open failed payment, then customers with a cancel-flow decision in the last 90 days, then the
rest by MRR. Each customer takes one or two Stripe reads, plus one per open failed payment. If it runs out of time it
stops, and its last row says how many customers it did not reach.

| `check` | OpenRetain | Stripe | Differs when |
|:---|:---|:---|:---|
| `status` | the customer's status | the status of the subscription that describes the customer (`canceled` when none is live) | they are not the same |
| `plan`, `mrr` | plan name, MRR and currency | the same subscription's | they are not the same |
| `paused_until`, `discount_ends` | the day the pause or discount ends | the same subscription's | the days are not the same |
| `cancellation` | a customer canceled in the cancel flow (last 90 days) | `cancels at period end`, `ended` or `renews` | the subscription still renews |
| `offer` | a discount or pause accepted in the last 28 days | the discount or pause on that subscription | Stripe shows none |
| `invoice` | a failed payment OpenRetain counts as open | the invoice's status | it is paid, void or uncollectible |
| `customer` | a known customer | `not found` | Stripe has no such customer for this key |

Only the latest decision for each subscription is checked: a save after a cancellation replaces it. Plan switches and
longer trials are not checked, because Stripe shows no lasting trace of them on the subscription. Cancel flows run in
shadow mode or as tests wrote nothing to Stripe, so they are left out.

The `result` column is `match`, `differs`, `not_in_stripe` or `error` (Stripe did not answer; the note says why).
The `note` column says what a difference usually means.

## What to do with a difference

- **`status`, `plan`, `mrr`, `paused_until`, `discount_ends`**: OpenRetain missed a webhook or has not imported the
  customer since the change. **Sync now** on the same page imports customers with a live subscription again. A
  customer whose subscription ended is corrected by its `customer.subscription.deleted` event: if Data health lists it
  as failed, replay it there. If the same customers keep showing up, check the Stripe webhook events on Data health.
- **`invoice` paid in Stripe**: OpenRetain missed `invoice.paid`. If Data health lists the event as failed, replay it
  there, so OpenRetain stops emailing the customer about that invoice.
- **`cancellation` that still renews**: the customer canceled in your cancel flow, but Stripe renews the subscription.
  Look at the subscription in the Stripe Dashboard: someone may have resumed it there, or the write failed.
- **`offer` with no discount or pause**: the customer accepted an offer that Stripe does not show. Look at the
  subscription in the Stripe Dashboard. The customer's timeline in OpenRetain shows what was written and when.
- **`not_in_stripe`**: the customer was deleted in Stripe, or the key belongs to another account or mode (test and
  live keys see different customers).

The columns are `stripe_customer, customer, check, ref, openretain, stripe, result, note`. `ref` is the cancel
session or invoice the row is about. Cells that start with `=`, `+`, `-` or `@` get a leading `'`, so a spreadsheet does
not run them as formulas.
