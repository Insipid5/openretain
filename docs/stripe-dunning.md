# Running alongside Stripe's dunning settings

Stripe Billing already does part of failed-payment recovery on its own: it retries failed cards (Smart Retries), can
email the customer, and asks the card networks for renewed card numbers. OpenRetain is built to work next to those
settings, not to replace them. This page says what to turn on, what to turn off, and how OpenRetain counts the money
that comes back.

All of these settings are in the Stripe Dashboard under **Billing › Revenue recovery** (Retries, Emails, and what
happens after the last retry). Set them the same way in test mode and in live mode: the two modes have separate settings.

## The short version

| Stripe setting | Set it to | Why |
|:---|:---|:---|
| Smart Retries | **On** (Stripe's recommended schedule is fine) | Stripe charges the card again at the times it is most likely to go through. OpenRetain does not run a retry schedule of its own. |
| Customer emails for failed card payments | **Off** | OpenRetain sends the recovery emails (Failed payments › Email schedule). With both on, customers get two sets of emails. If you prefer Stripe's emails, choose **Stripe sends its own emails** under Failed payments instead ([email-deliverability.md](email-deliverability.md#one-sender-per-email-not-two)). |
| Emails about expiring cards | **Off** if you turn on OpenRetain's card-expiry email (Emails page), otherwise leave as you like | Same reason: one reminder, not two. |
| After all retries fail | **Cancel the subscription** (or mark it unpaid, see below) | OpenRetain closes the failure as lost when the subscription ends, and the win-back email can follow. |
| Invoice after all retries fail | Leave it **past due**, or **mark it uncollectible** | Both work: an uncollectible or voided invoice closes the failure as lost and stops OpenRetain's emails. |
| Card account updater | **On** (Stripe's default where the networks support it) | Renewed cards arrive as `payment_method.automatically_updated`; OpenRetain records the new expiry and skips the card-expiry email for that card. |

## What OpenRetain adds

- **Recovery emails with Stripe's update-card page.** Up to six emails on the days you choose, each with a signed link
  to a fresh Stripe page where the customer adds a new card. Before each email OpenRetain asks Stripe whether the
  invoice is still open, so a customer who already paid is never emailed.
- **A retry the moment a card is updated.** When a new card is added (`payment_method.attached`), OpenRetain retries
  every open failed invoice of that customer at once, instead of waiting for Stripe's next scheduled retry. This needs
  the Invoices: Write permission on the restricted key (see [webhooks.md](webhooks.md#the-restricted-key)). It works
  with Smart Retries on: Stripe's own schedule continues for invoices that are still unpaid.
- **Card-expiry reminders** before a card stops working, and **pause-ending reminders** with the same update-card link.
- **A banner inside your app.** The embed script (an element with `data-openretain-banner`) or `<PaymentBanner>` from
  `@openretain/react` shows a dismissible "payment failed" notice with the same update-card link while the signed
  customer has a failed payment that is still open, so customers who are signed in to your app see it before an email.
  It answers only for a customer id signed with your embed secret; any other id gets the same empty answer.

## After all retries fail

Stripe offers three things to do with the subscription after its last retry:

- **Cancel the subscription.** Stripe sends `customer.subscription.deleted`; OpenRetain marks the open failure as lost,
  records the cancellation date, and the win-back email (if on) goes out on its schedule.
- **Mark the subscription as unpaid.** The invoice stays open, so OpenRetain keeps the failure open and sends the rest of
  its email schedule. It closes when the invoice is paid, voided or marked uncollectible.
- **Leave the subscription past due.** The same as unpaid for OpenRetain.

Set the last OpenRetain email (Failed payments › Email schedule) to go out before Stripe's last retry, so the customer
still has time to add a card.

## How recoveries are counted

Smart Retries bring back a share of failed payments with no help from anyone. Counting all of them as OpenRetain's
would overstate what it does, so every recovered payment records its cause when `invoice.paid` arrives:

| Cause | When | Counted as recovered by OpenRetain |
|:---|:---|:---:|
| **After an OpenRetain email or card update** | Before the invoice was paid, the customer opened the update-card link (from a recovery, card-expiry or pause email, or the in-app banner), or added a new card and OpenRetain retried the invoice. | yes |
| **By Stripe's retry alone** | Paid with no click on the link and no new card, whether or not emails were sent. | no |
| **Other or manual** | Marked paid outside Stripe (`paid_out_of_band` on API versions before 2025-03-31.basil; newer versions do not send the flag, so such a payment counts by the other rules), a `send_invoice` invoice the customer paid by hand, or a recovery recorded before 0.3.0. | no |

The Overview, the Failed payments page, the weekly digest and the API (`recoveredByOpenRetainCents`,
`recoveredByCause`, see [api.md](api.md)) show the headline "recovered by OpenRetain" from the first cause only, next to
the total. Each recovered payment keeps a line of evidence, such as "2 emails sent, update-card link opened, then paid".

Email opens are not tracked (no tracking pixels), so an email that the customer read but did not click counts as
Stripe's retry. A card renewed by the card account updater also counts as Stripe's.

## The Data health check

Stripe's retry settings cannot be read with a restricted key, but their effect shows in the webhook log: each retry
that fails sends `invoice.payment_failed` again for the same invoice. **Data health › Stripe retries and emails** warns
when there were three or more failed payments in the last 90 days (older than a week) and Stripe retried none of them,
which means Smart Retries are off. Customer emails cannot be seen from outside Stripe, so the check reminds you to keep
Stripe's failed-payment emails off.
