# Example: a Next.js account page

`app/account/page.tsx` signs the customer id on the server and `app/account/cancel-plan.tsx` shows three ways to open
the cancel flow: the modal button, a link to the hosted page, and the hook for your own UI.

Environment:

```bash
OPENRETAIN_SECRET=sk_ret_...                           # Install page; server only
NEXT_PUBLIC_OPENRETAIN_URL=https://retain.example.com  # your OpenRetain
NEXT_PUBLIC_OPENRETAIN_WORKSPACE=ws_...                # Install page
```

To try it against the public demo, use the demo workspace `ws_demo_acme` with your demo's URL; the demo signs with its
own secret, shown on its Install page.
