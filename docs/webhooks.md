# Webhooks

OpenRetain talks to webhooks in two directions:

1. **Stripe → OpenRetain**: failed and paid invoices, ended subscriptions and new cards. This is how failed-payment recovery works.
2. **OpenRetain → you**: a signed JSON message every time a customer is saved, cancels, or a failed payment is recovered. Optional.

## 1. Stripe → OpenRetain

The **Install** page shows your endpoint, which looks like:

```
https://retain.your-domain.com/api/stripe/webhook/ws_xxxxxxxx
```

In Stripe, open **Developers › Webhooks › Add endpoint**, paste that URL and select these events:

| Event | What OpenRetain does |
| --- | --- |
| `invoice.payment_failed` | Records a failed subscription payment (once per invoice) and starts the recovery emails. One-off invoices are ignored. |
| `invoice.paid` | Marks a recorded failure as recovered. |
| `payment_method.attached` | Retries every open failed invoice of that customer right away. |
| `customer.subscription.deleted` | Marks that subscription's open failures as lost and stops the emails. |
| `customer.subscription.updated` | Keeps the customer's subscription status current. |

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
| `payment.recovered` | `invoice`, `amount_cents`, `currency` |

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

- One attempt per event, with a short timeout. A slow or broken endpoint never blocks a customer's cancel flow.
- The URL must be public `https://`: private and local addresses are refused.
- Previews (opened from the flow editor) never send webhooks or Slack messages.

## Slack

**Connections › Slack** takes an incoming-webhook URL (`https://hooks.slack.com/services/...`) and posts the `text` line of the same events to that channel.
