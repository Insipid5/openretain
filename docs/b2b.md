# B2B subscriptions: several subscriptions, seats, schedules and invoices

Business customers rarely have one card and one plan. This page says what OpenRetain does with customers that have
several subscriptions, seat-based quantities, subscription schedules and invoices they pay by hand. Each rule here is
covered by `tests/b2b.integration.test.ts`.

## Customers with several subscriptions

The signed link and the embed script take the Stripe customer id, signed with your embed secret, and an optional
subscription id:

```html
<button data-openretain-cancel data-customer="cus_123" data-subscription="sub_456" data-hash="<hmac of cus_123>">Cancel</button>
```

```js
OpenRetain.open({ customer: "cus_123", subscription: "sub_456", hash: "..." });
```

- **With a subscription id**, the flow is about that subscription, and only when it is one of the signed customer's
  live subscriptions. The signature covers the customer, so an id of another customer's subscription is refused
  ("not a live subscription of this customer"); nobody can cancel someone else's subscription by changing the id.
- **Without one**, and the customer has exactly one live subscription that is not already set to cancel at period end,
  the flow is about that one. With **several**, OpenRetain does not pick: the cancel page first asks "Which subscription
  do you want to cancel?" and lists them (plan, monthly amount, seats; paying ones first, then the highest MRR). Each
  choice opens the flow again with the same signed link and that subscription id, so the customer decides, and the
  signature still limits the choice to their own subscriptions. Inside the embed's modal that page reports that it
  loaded, so the fallback timer stops. When your app knows which subscription the button belongs to, pass its id (or
  sign it into the link token) and the question is skipped.

The offer the customer accepts and the cancellation both apply to that one subscription only: a discount is added to
it, a pause pauses it, a cancel sets it to cancel at period end. The customer's other subscriptions are not touched.
The customer counts as cancelled (lost MRR, the win-back email) only when no live subscription is left. Save
durability (see [experiments.md](experiments.md)) follows the customer too, so a save stays "active" while any of their
subscriptions is live.

## Seat-based quantities

- **MRR** is the price times the quantity, summed over every item of the subscription, net of its discounts (a
  12-seat subscription at $29 a seat is $348 MRR). Yearly prices count a twelfth a month.
- **A discount offer** adds one coupon to the subscription, so it takes the percentage off every seat and every item.
  "MRR saved" is the subscription's whole MRR after the discount.
- **A pause** pauses collection for the whole subscription.
- **A plan switch** moves the subscription's first item to the new price and keeps its quantity; other items stay.
  "MRR saved" is the subscription's MRR as Stripe reports it after the switch.
- **The win-back comeback link** restarts the old price with the same quantity.
- Seat changes the customer makes in your app arrive as `customer.subscription.updated`; OpenRetain reads the
  subscription again and the MRR follows.

## Subscription schedules

A subscription managed by a [subscription schedule](https://docs.stripe.com/billing/subscriptions/subscription-schedules)
gets its price, discounts, trial and other settings from the schedule's phases. These are often negotiated terms (a
price ramp, a contracted seat count), so OpenRetain does not rewrite them.

- **Discount, plan-switch and longer-trial offers are not shown** for such a subscription: each phase sets its own
  price, discounts and trial, so the next phase would undo the offer, or the offer would overwrite negotiated terms. An
  adaptive answer picks among its other candidates; an answer with only such an offer goes straight to the cancel
  confirmation.
- **A pause** (`pause_collection`) is not a phase setting, so it is offered and applied as usual; a "talk to us" link
  changes nothing in Stripe.
- **Cancelling.** Stripe refuses `cancel_at_period_end` on a subscription a schedule manages, and the next phase would
  restart billing, so OpenRetain reads the schedule (`GET /v1/subscription_schedules/{id}`), releases it
  (`POST .../release`, which leaves the subscription's current price, quantity and discounts as they are) and sets the
  subscription to cancel at period end. The customer keeps what they paid for until the period ends. The phases that
  had not started yet (dates, prices, quantities, discounts, trial) are written to the customer's timeline as
  "schedule released", so the negotiated terms are on record: if the customer stays after all, an admin can recreate
  the schedule from them in Stripe. If Stripe cannot be read at that moment, the cancellation still goes through and the
  timeline says so.

## Invoices paid by hand (`send_invoice`)

Subscriptions with `collection_method: send_invoice` email the customer an invoice instead of charging a card.

- **Cancel flows and offers** work the same as for card subscriptions: the discount appears on the next invoices.
- **A failed payment** is recorded when Stripe reports one (`invoice.payment_failed`, for example a card payment on the
  hosted invoice page that was declined), including the first invoice of a subscription Stripe already holds as live.
  The recovery emails link to Stripe's customer portal, where the customer can see and pay their invoices.
- **No automatic charge.** When such a customer adds a card, OpenRetain does not retry their send_invoice invoices: the
  customer pays them on the invoice. Card invoices of the same customer are retried as usual.
- **Recovery attribution.** A send_invoice invoice paid without a click on an OpenRetain link counts as "other or
  manual", not as Stripe's retry (Stripe does not retry these) and not as OpenRetain's. See
  [stripe-dunning.md](stripe-dunning.md#how-recoveries-are-counted).
- Overdue invoices that nobody tried to pay are not failed payments: Stripe sends no `invoice.payment_failed` for them,
  and OpenRetain does not chase them.
