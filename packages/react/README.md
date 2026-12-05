# @openretain/react

A cancel button and a hook for [OpenRetain](https://github.com/Insipid5/openretain), the open-source alternative to
Churnkey. The button opens your OpenRetain cancel flow (survey, offer, then save or cancel) in a modal over your page
and tells you how it ended.

- `<CancelButton>`: a button that opens the flow in a modal, or a plain link to the hosted cancel page (`mode="page"`).
- `useOpenRetain()`: open the flow from your own menu item or dialog, with `ready`, `opening`, `outcome` and `error`.
- `signCustomer()` from `@openretain/react/server`: the hash your server makes so nobody can open a flow for someone
  else's subscription.

It loads the same `embed.js` as the script-tag install, once per page, and renders no styles of its own. React 18 or 19.
About 2 KB gzipped.

## Install

The package is not published to npm yet. Until it is, build it from a clone of this repository (after `npm install` in the
root) and install the folder from your app:

```bash
npm run build --prefix packages/react
npm install /path/to/openretain/packages/react
```

Once it is published, this becomes `npm install @openretain/react`.

You need three values from the Install page of your OpenRetain: its address (`https://retain.example.com`), the
workspace id (`ws_…`) and the embed secret (`sk_ret_…`, server only).

## Use

Sign the Stripe customer id on your server. The secret must never reach the browser:

```tsx
// app/account/page.tsx (a server component)
import { signCustomer } from "@openretain/react/server";
import { CancelPlan } from "./cancel-plan";

export default async function AccountPage() {
  const me = await currentCustomer(); // your session lookup
  const hash = signCustomer(process.env.OPENRETAIN_SECRET!, me.stripeCustomerId);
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

Not on Node? The hash is HMAC-SHA256 (hex) of the customer id with the embed secret, in any language:
`hmac_sha256(secret, "cus_…").hex()`.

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
