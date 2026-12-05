# Webhooks

OpenRetain talks to webhooks in two directions:

1. **Stripe → OpenRetain**: failed and paid invoices, ended subscriptions and new cards. This is how failed-payment recovery works.
2. **OpenRetain → you**: a signed JSON message every time a customer is saved, cancels, or a failed payment is recovered. Optional.

## 1. Stripe → OpenRetain

### The restricted key

In Stripe, open **Developers › API keys › Create restricted key** and give it exactly these permissions (everything
else stays at None). **Data health › Check the key** tells you which read permissions a saved key is missing.

| Resource | Access | Used for |
| --- | --- | --- |
| Customers | Read | the customer who clicks Cancel, and the customer import |
| Subscriptions | Write | offers (discount, pause, plan switch, trial) and cancel at period end |
| Coupons | Write | the discount offer and the win-back comeback coupon |
| Invoices | Write | retrying a failed invoice and checking it before each recovery email |
| Customer portal | Write | the update-card page in recovery, card-expiry and pause emails |
| Checkout Sessions | Write | the win-back comeback link (Stripe Checkout) |
| Products | Read | plan names |
| PaymentMethods | Read | the default card's expiry (card-expiry emails and the at-risk score) |
| PaymentIntents | Read | the bank's decline message of a failed payment |

Optionally, save a second **read-only restricted key** (Read on Customers, Subscriptions, Coupons, Invoices, Products,
PaymentMethods and PaymentIntents) under Connections. The import, webhook processing and the reconciliation report then
use it, and the key above is only used to write. With the read-only key alone, the cancel flow, save offers, recovery
and lifecycle emails and the payment banner stay off. The per-feature table is in the README, "Connect Stripe".

### The webhook endpoint

The **Install** page shows your endpoint, which looks like:

```
https://retain.your-domain.com/api/stripe/webhook/ws_xxxxxxxx
```

In Stripe, open **Developers › Webhooks › Add endpoint**, paste that URL and select these events (all of them: Data health names any that never arrive):

| Event | What OpenRetain does |
| --- | --- |
| `invoice.payment_failed` | Records a failed subscription payment (once per invoice) and starts the recovery emails. One-off invoices are ignored. The first payment of a new subscription counts only when Stripe already holds that subscription as live (`send_invoice`, a subscription schedule); a declined sign-up on a payment form is not a customer yet. A customer OpenRetain does not know yet is read from Stripe and counts only with a live subscription. Without a saved API key nothing can be read and such a payment is ignored, which is why Connections saves the signing secret only together with the key (Data health says what a missing key costs). |
| `invoice.paid` | Marks a recorded failure as recovered, with its cause: after an OpenRetain email or card update, by Stripe's retry alone, or other (see [stripe-dunning.md](stripe-dunning.md#how-recoveries-are-counted)). Records the amount paid, for the realized revenue of saves on the Overview. |
| `invoice.voided` | Marks a recorded failure as lost and stops its emails. |
| `invoice.marked_uncollectible` | Marks a recorded failure as lost and stops its emails. |
| `customer.subscription.created` | Reads the customer from Stripe again, so a new subscription (a comeback, a plan change) makes them active. |
| `customer.subscription.updated` | Reads the customer from Stripe again: status, plan, pause and downgrades. |
| `customer.subscription.deleted` | Reads the customer from Stripe again; they count as cancelled only when no live subscription is left. Open failures become lost. |
| `customer.discount.created` | Records when the discount ends (the at-risk score watches discounts that run out). |
| `customer.discount.updated` | Same as created. |
| `customer.discount.deleted` | Clears the discount end. |
| `payment_method.attached` | Retries every open failed invoice of that customer right away (on top of Stripe's Smart Retries) and records the card's expiry. A payment recovered this way counts as recovered by OpenRetain. |
| `payment_method.updated` | Records the card's new expiry (no card-expiry email for a renewed card). |
| `payment_method.automatically_updated` | Same, when the card network renews the card for you. |
| `charge.refunded` | Records the amount refunded on the charge so far, taken off the realized revenue of saves. |

Copy the endpoint's **Signing secret** (`whsec_...`) into **Connections › Stripe**. Requests without a valid `Stripe-Signature` header (or older than five minutes) are answered with `400` and nothing is stored. An unknown workspace id gets `404`.

If you rotate your keys on the Install page, the workspace id in this URL changes: update the endpoint in Stripe.

## 2. OpenRetain → your endpoint

In **Connections › Webhook**, set an `https://` endpoint and a signing secret (any random string of 16+ characters). OpenRetain then sends a `POST` with `Content-Type: application/json`:

```json
{
  "type": "customer.saved",
  "created": "2026-12-04T10:15:00.000Z",
  "data": {
    "text": "Saved a customer ($49.00/mo): 30% off for 3 months",
    "session": "4be0c1f9d2a87e36",
    "offer": "discount",
    "mrr_cents": 4900,
    "currency": "usd"
  }
}
```

| `type` | Extra fields in `data` |
| --- | --- |
| `customer.saved` | `session`, `offer`, `mrr_cents`, `currency` |
| `customer.canceled` | `session`, `reason`, `mrr_cents`, `currency` |
| `payment.recovered` | `invoice`, `amount_cents`, `currency`, `recovered_by` (`openretain`, `stripe_retry` or `other`) |

`session` is the public reference of the cancel-flow visit (the same `ref` the API shows), never the visit's own id.

Fields may be added later; ignore the ones you don't know.

### Verify the signature

The header `X-OpenRetain-Signature` is the hex HMAC-SHA256 of the raw request body with your signing secret. Compare it in constant time before you trust the body.

Node.js:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(rawBody, header, secret) {
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  return header?.length === expected.length && timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}
```

Python:

```python
import hashlib, hmac

def verify(raw_body: bytes, header: str, secret: str) -> bool:
    expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header or "")
```

### Delivery

- Every message is stored, then sent at once with a short timeout, so a slow or broken endpoint never blocks a
  customer's cancel flow.
- A try that gets no answer or an answer other than 2xx is retried by the scheduled job (`/api/cron`) with exponential
  backoff: after 1, 4, 16 and 64 minutes, about 4 hours, then every 12 hours, 8 tries in all. The hourly job sends the
  short ones on its next run. After the last try the message is marked as given up.
- Each try sends the same body (the same `created`), signed with the signing secret saved at the time of the try, and
  the headers `X-OpenRetain-Delivery` (the message id, the same on every try) and `X-OpenRetain-Attempt` (1, 2, …). Use
  the delivery id to ignore a message you already handled.
- **Data health › Outgoing webhooks** lists every message with its status, tries, last answer and next try, and has
  **Retry now** for one that is waiting or was given up. Delivered and given-up messages are kept for 30 days.
- The URL must be public `https://`: private and local addresses are refused.
- Previews (opened from the flow editor) never send webhooks or Slack messages.

## Slack

**Connections › Slack** takes an incoming-webhook URL (`https://hooks.slack.com/services/...`) and posts the `text` line of the same events to that channel.
