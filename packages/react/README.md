# @openretain/react

A cancel button and a hook for [OpenRetain](https://github.com/Insipid5/openretain), the open-source alternative to
Churnkey. The button opens your OpenRetain cancel flow (survey, offer, then save or cancel) in a modal over your page
and tells you how it ended.

- `<CancelButton>`: a button that opens the flow in a modal, or a plain link to the hosted cancel page (`mode="page"`).
- `useOpenRetain()`: open the flow from your own menu item or dialog, with `ready`, `opening`, `outcome` and `error`.
- `<PaymentBanner>`: a "payment failed" notice with the update-card link, shown only while the customer has a failed
  payment that is still open.
- `signLinkToken()` from `@openretain/react/server`: the link token your server makes (scoped to the customer and
  optionally one subscription, expiring, single-session), so nobody can open a flow for someone else; `signCustomer()`
  makes the deprecated legacy hash. Formerly: the hash your server makes so nobody can open a flow for someone
  else's subscription.

It loads the same `embed.js` as the script-tag install, once per page, and renders no styles of its own. React 18 or 19.
About 2 KB gzipped.

## Install

Releases go to npm as `@openretain/react` from a workflow on `react-v*` tags (`npm install @openretain/react`). Until the
first release is out, or to try a change, build it from a clone (after `npm install` in the root) and install the folder
from your app:

```bash
npm run build --prefix packages/react
npm install /path/to/openretain/packages/react
```

You need three values from the Install page of your OpenRetain: its address (`https://retain.example.com`), the
workspace id (`ws_…`) and the embed secret (`sk_ret_…`, server only).

## Use

Make a link token on your server. The secret must never reach the browser. A token names the customer (and, with
`subscription`, one subscription), expires (one hour by default, at most 7 days) and opens one cancel session: opened
again it resumes that session, and once the customer has decided it is refused. Make a fresh one per page view.

```tsx
// app/account/page.tsx (a server component)
import { signLinkToken } from "@openretain/react/server";
import { CancelPlan } from "./cancel-plan";

export default async function AccountPage() {
  const me = await currentCustomer(); // your session lookup
  const hash = signLinkToken(process.env.OPENRETAIN_SECRET!, me.stripeCustomerId, { subscription: me.stripeSubscriptionId });
  return <CancelPlan customer={me.stripeCustomerId} subscription={me.stripeSubscriptionId} hash={hash} />;
}
```

Then render the button in the browser:

```tsx
// app/account/cancel-plan.tsx
"use client";
import { CancelButton } from "@openretain/react";

export function CancelPlan(props: { customer: string; subscription?: string; hash: string }) {
  return (
    <CancelButton
      url="https://retain.example.com"
      workspace="ws_..."
      {...props}
      className="btn"
      onClose={(outcome) => {
        if (outcome !== "close") location.reload(); // "saved" or "canceled": the plan changed
      }}
    >
      Cancel subscription
    </CancelButton>
  );
}
```

Not on Node? A token is `t1.` + base64url(JSON claims) + `.` + base64url(HMAC-SHA256 of everything before the last
dot, with the embed secret). The claims are `c` (customer id), `s` (subscription id, optional), `e` (expiry, unix
seconds) and `n` (a random nonce of 16 to 64 URL-safe characters). The Install page has a Python version.

The legacy hash, HMAC-SHA256 (hex) of the customer id alone (`signCustomer`), works only in a workspace whose
"legacy hashes" setting is on (Install page; off for workspaces made from OpenRetain 0.3.0 on). It has no expiry and
no replay protection: move to tokens. OpenRetain 0.4.0 stops accepting it.

### When OpenRetain is down

Pass `fallbackUrl` (your Stripe customer portal link or your own cancel page): when the embed script does not load
within `timeoutMs` (8000 by default), or the cancel page in the modal does not report that it loaded in that time, the
customer is sent there instead. Without it, a failed load opens the hosted cancel page (`fallbackToPage`), which is
OpenRetain too.

```tsx
<CancelButton url="https://retain.example.com" workspace="ws_..." customer={id} hash={token}
  fallbackUrl="https://billing.stripe.com/p/login/..." timeoutMs={6000} />
```

### The hook

```tsx
const { open, opening, outcome, error } = useOpenRetain({ url, workspace, onClose: refetchPlan });

<button disabled={opening} onClick={() => open({ customer, hash, subscription, locale: "de" })}>Cancel plan</button>
```

| Returns | |
| --- | --- |
| `open(target)` | Opens the flow for `{ customer, hash, subscription?, locale? }`. Loads the embed first if needed. |
| `close()` | Closes the modal. |
| `ready` | The embed script has loaded. |
| `opening` | `open()` is waiting for the script. |
| `outcome` | `"saved"`, `"canceled"` or `"close"` (closed without deciding) after the first flow; `null` before. |
| `error` | Why the script could not load. |

| Options | |
| --- | --- |
| `url`, `workspace` | Your OpenRetain and the workspace id. |
| `onClose(outcome)` | Called when the modal closes. |
| `preload` | Load the script when the component mounts (default `true`) or on the first `open()`. |
| `fallbackToPage` | When the script cannot load (a strict CSP, an ad blocker), go to the hosted cancel page instead (default `true`). |

### Payment banner

```tsx
import { PaymentBanner } from "@openretain/react";

<PaymentBanner url="https://retain.example.com" workspace="ws_..." customer={customerId} hash={hash} className="notice" />
```

It asks your OpenRetain (`GET /api/banner`) whether this signed customer has a failed payment that is still open. If so
it renders a `role="status"` box with the amount, an "Update card" link (the same link as the recovery emails) and a
dismiss button; otherwise it renders nothing. An unsigned or wrongly signed id gets the same empty answer as a customer
without a problem. A dismissed banner stays hidden for the browser session.

| Props | |
| --- | --- |
| `url`, `workspace`, `customer`, `hash` | As for the button. |
| `text` | The message; `{amount}` is replaced with the failed amount. |
| `button` | The link's label (default "Update card"). |
| `dismissible` | Show the dismiss button (default `true`). |
| `children(status, dismiss)` | Render it yourself: `status` has `amount`, `amountCents`, `currency`, `invoice` and `url`. |

`paymentStatus({ url, workspace }, { customer, hash })` returns the same answer without rendering anything.

### Without JavaScript

`<CancelButton mode="page" …>` renders a link to the hosted cancel page, and `cancelFlowUrl({ url, workspace }, { customer, hash })`
returns the same address, for an email or a server redirect.

## Content-Security-Policy

Allow your OpenRetain in `script-src` (for `embed.js`) and `frame-src` (for the modal).

## Tests

From the repository root: `npx vitest run packages/react`. Build: `npm run build` in this folder (tsup, ESM and CJS
with types). A Next.js example is in [example/](example/).

## License

MIT, so it can go in closed-source apps. OpenRetain itself is AGPL-3.0.
