# Email deliverability: bounces, complaints and duplicate emails

OpenRetain sends recovery emails (failed payments) and lifecycle emails (card expiry, pause ending, win-back) through
your mail provider. This page covers two things: telling OpenRetain when an email bounced or was marked as spam, so it
stops emailing that address, and making sure customers do not get the same email from Stripe as well.

## Bounce and complaint reports

Point your mail provider's webhook at OpenRetain. A **hard bounce** (the address does not exist, or the provider
blocks it) or a **spam complaint** puts the address on the suppression list: OpenRetain sends it no more recovery or
lifecycle email. Soft bounces (a full mailbox, a server that was down) and deliveries are only counted.

The **Emails** page shows, for the last 30 days, the emails sent, bounces, soft bounces, complaints and deliveries,
the bounce and complaint rates, and the latest suppressed addresses. An admin can take an address off the list
(**Email again**), for example once the customer fixed it; that is written to the audit log.

The suppression list belongs to the install, like the mail sender: a bounce reported for an address stops email to it
from every workspace.

### Resend

1. In Resend, add a webhook with the URL `https://<PUBLIC_URL>/api/mail/webhook/resend`, events
   `email.bounced`, `email.complained` and (for the delivered count) `email.delivered`.
2. Copy the endpoint's signing secret (`whsec_...`) into `RESEND_WEBHOOK_SECRET` and restart.

Requests are checked with Resend's signature (the `svix-id`, `svix-timestamp` and `svix-signature` headers, five
minutes of tolerance); anything else gets `400`.

### Brevo

1. Set `MAIL_WEBHOOK_SECRET` to a long random value (`openssl rand -hex 32`) and restart.
2. In Brevo, add a **transactional** webhook (in the dashboard's webhook settings, or with Brevo's API) with the URL
   `https://<PUBLIC_URL>/api/mail/webhook/brevo`, bearer authentication with `MAIL_WEBHOOK_SECRET` as the token (sent
   as `Authorization: Bearer ...`), and the events hard bounce, soft bounce, blocked, invalid email, spam and
   delivered. Requests without that header get `401`.

### Any other sender (SMTP)

SMTP itself has no webhook. If your service has one (Postmark, Mailgun, SES through a small forwarder) or you read a
bounce mailbox with a script, send each report to `POST https://<PUBLIC_URL>/api/mail/webhook/generic` with
`Authorization: Bearer <MAIL_WEBHOOK_SECRET>` and a JSON body (one object or an array):

```json
{ "type": "bounce", "email": "customer@example.com", "id": "your-report-id", "detail": "550 mailbox unavailable" }
```

`type` is `bounce` (hard), `soft_bounce`, `complaint` or `delivered`. `id` is optional; with it, a report sent twice
counts once.

Without `RESEND_WEBHOOK_SECRET` or `MAIL_WEBHOOK_SECRET` the endpoints answer `503` and nothing is stored.

## One sender per email, not two

Stripe can send its own emails about failed payments and expiring cards. With both on, customers get two of each.
Under **Failed payments › Who emails customers about a failed payment**, choose one:

- **OpenRetain sends the emails**: then turn off Stripe's customer emails for failed payments (Stripe Dashboard ›
  Billing › Revenue recovery › Emails). If you turn on OpenRetain's card-expiry email (Emails page), turn off Stripe's
  expiring-card email as well.
- **Stripe sends its own emails**: OpenRetain sends no recovery email. The payment banner in your app and the instant
  retry when a customer adds a card still work.

The full list of Stripe settings to keep on or turn off is in [stripe-dunning.md](stripe-dunning.md).
