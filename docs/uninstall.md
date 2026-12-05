# Uninstalling OpenRetain

How to leave without losing data or leaving anything half-done in Stripe. Plan about an hour; most of it is waiting
for the last scheduled run.

## What keeps working without OpenRetain

Everything OpenRetain changed in Stripe is an ordinary Stripe setting that Stripe carries out on its own:

| What a customer accepted | What it is in Stripe | After OpenRetain is gone |
|:---|:---|:---|
| A discount | A coupon (named "OpenRetain save offer ...", one redemption) added to the subscription's discounts | Stripe applies it for its months and then drops it. |
| A pause | `pause_collection` with `resumes_at` on the subscription | Stripe resumes collecting payments on that date by itself ([Stripe's docs](https://docs.stripe.com/billing/subscriptions/pause-payment)). |
| A longer trial | `trial_end` on the subscription | Stripe bills when the trial ends. |
| A plan switch | The subscription item's new price | Nothing to undo. |
| A cancellation | `cancel_at_period_end` on the subscription | Stripe ends the subscription at the end of the paid period. |
| A cancelled subscription schedule | The schedule was released (its later phases are on the customer's timeline in OpenRetain) | Nothing to undo. |

Subscriptions OpenRetain wrote to also carry an `openretain_action` metadata key (the idempotency marker). It does
nothing on its own; leave it or remove it.

What stops when OpenRetain stops:

- The cancel flow and its offers. The cancel button falls back to its own link (your billing portal) when OpenRetain
  does not answer within 4 seconds, so customers can still cancel, but replace the button first (step 2) so they do not
  wait.
- Recovery, card-expiry, pause-ending and win-back emails, and the in-app payment banner. Turn Stripe's own
  failed-payment emails back on (step 3).
- Retrying open invoices the moment a card is added. Stripe's Smart Retries keep running on their schedule.
- Links in emails already sent (update-card, win-back) stop working.
- Slack messages, outgoing webhooks, the digest, alerts, the API and the MCP server.

## Step by step

1. **Export your data.** Settings › **Export everything** downloads one JSON file with every customer, cancel-flow
   session (answers, feedback, offers, outcomes), failed payment, timeline event, flow, setting, alert rule, sent
   digest and alert, API token name, audit log entry and webhook log entry of the workspace. Keys, secrets, password
   hashes and link hashes are left out. Repeat in each workspace. The CSV exports on each page and the API
   ([api.md](api.md)) are there too. Keep a database backup as well ([operations.md](operations.md#backups)).
2. **Replace the cancel button.** Remove the `embed.js` script tag (or `<CancelButton>` / `<PaymentBanner>` from
   `@openretain/react`) and point the cancel button at your billing portal or your own cancel page. Remove hosted
   cancel links (`/flow/start?...`) from emails and help pages.
3. **Turn Stripe's own emails back on.** Stripe Dashboard › Billing › Revenue recovery › Emails: failed-payment emails
   and, if you used OpenRetain's card-expiry email, the expiring-card email. Leave Smart Retries on.
4. **Stop the scheduled job.** Remove the scheduler that calls `/api/cron` (and the uptime monitor on
   `/api/health/jobs`, if any). Do this after step 3, so no failed payment goes without an email in between.
5. **Revoke what OpenRetain could use:**
   - Stripe: Developers › API keys: delete (roll) the restricted key you pasted in Connections. Developers › Webhooks:
     delete the endpoint that points at `/api/stripe/webhook/...`.
   - Mail: delete the Brevo, Resend or SMTP key (and the bounce webhook pointed at `/api/mail/webhook/...`).
   - Slack: remove the incoming webhook. Your own endpoint: stop accepting OpenRetain's signing secret.
   - API & MCP: revoke every token (API & MCP page), and remove OpenRetain from any assistant that used the MCP
     server.
6. **Shut down and delete.** Stop the container or process, then delete the database (or the data folder of the
   embedded database) and its backups once you no longer need them. Deleting them is the only way to remove the
   customer data OpenRetain held.

## Coming back

The export is a record, not a restore file: to come back with everything, restore the database backup from step 1
([operations.md](operations.md#restoring)). Stripe has kept all the billing state, so a fresh install with a new key
imports every customer again on its first full pass (about 1,000 customers per hourly run).
