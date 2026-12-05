# Security

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: **Security › Report a vulnerability** on
https://github.com/Insipid5/openretain (a private advisory). Do not open a public issue.

You can expect a first reply within 72 hours. Fixes are released as patch versions and credited in the changelog unless
you prefer otherwise. The latest 0.x release gets security fixes.

In scope: anything that lets someone read data without signing in, act on a customer's subscription without that
customer's signed id, run requests from the server to hosts they choose, read stored keys or API tokens, forge a signed
link, or bypass the login throttle or 2FA.

## Threat model

A walk-through of each area with the code and the tests behind it: [docs/security-review.md](docs/security-review.md)
(a self-review by the maintainers, not an audit).

OpenRetain is self-hosted: you run it, your database holds the data, and it talks to Stripe with a key you give it. The
design goal is that each credential can do as little as possible, and that losing one does not hand over the others.

### What is stored, and how

| Data | Where | Protection |
|:---|:---|:---|
| Stripe restricted key, Stripe webhook signing secret, Slack URL, outgoing webhook URL and secret | Database (`connections`) | AES-256-GCM with a key derived from `APP_SECRET`; never sent to the browser (forms show "saved") |
| Customer names, emails, plans, MRR, cancel answers and feedback, failed invoices | Database | Your database's own access control; readable only by signed-in team members of that workspace |
| Passwords | Database | scrypt hashes |
| 2FA secrets | Database | AES-256-GCM; recovery codes as SHA-256 hashes |
| Session cookies, invitation links, API tokens, update-card and comeback links | Database | Only a SHA-256 of each token is stored |
| Card numbers and bank details | Never stored | Stripe keeps them; customers enter new cards on Stripe's own pages |

### Signed links and ids

- **Cancel flow.** A flow opens only with a link token signed with the workspace's embed secret (HMAC-SHA256, made on
  your server). The token names the customer and optionally one subscription, expires (at most 7 days ahead) and
  carries a nonce: it opens one cancel session, opening it again resumes that session while it is undecided, and once
  the customer has accepted an offer or cancelled it is refused. A subscription id passed along must be a live
  subscription of that same customer (and the token's, when it names one). The decision itself is taken once (the
  first request claims the session). The flow page's own id is a random 32-character token, valid for 2 hours, and
  never shown in reports, the API or webhooks. The legacy hash (an HMAC of the customer id alone, without expiry or
  nonce) is off for new workspaces and accepted only while the workspace's "legacy hashes" setting is on (with a
  warning on Install and Data health); turn it off once your server sends tokens, or set `LEGACY_LINK_HASHES=off` for
  the whole install. It is removed in 0.4.0.
- **Update-card links** (recovery, card-expiry and pause emails) open a fresh Stripe page for that one customer and
  expire after 14 days (recovery) or 30 days (card expiry, pause).
- **Comeback links** (win-back) open a Stripe Checkout for the customer's old price, valid 30 days, and only while
  Stripe confirms they have no live subscription.
- **Unsubscribe links** can only turn marketing email off for their own customer.
- **Payment banner** (embed script): answers only for a signed customer id, and only whether a payment is failing and
  the update-card link; an unsigned or wrongly signed id gets the same empty answer as a customer without a problem.

### Restricted key scopes

The Stripe key is a restricted key with Write access to Subscriptions, Coupons, Invoices, Customer portal and Checkout
Sessions, and Read access to Customers, Products, PaymentMethods and PaymentIntents ([docs/webhooks.md](docs/webhooks.md#the-restricted-key)).
It has no access to charges, refunds, payouts, balances, transfers, Connect or account settings.

### What an attacker gets with each credential

| Credential | What it allows | What it does not allow | What to do if it leaks |
|:---|:---|:---|:---|
| **Stripe restricted key** | Read your customers, subscriptions and invoices; add coupons, pause, change price or trial, cancel subscriptions at period end; retry open invoices; open customer-portal and Checkout pages | Refunds, payouts, moving money, reading card numbers, changing account settings | Roll the key in Stripe (Developers › API keys) and save the new one under Connections |
| **Stripe webhook signing secret** (`whsec_`) | Send forged events to your install: mark a recorded failed payment as paid or lost, record failed payments for live customers, start recovery emails | Anything in Stripe. Subscription events are never taken at face value: OpenRetain reads the customer from Stripe again | Roll the endpoint's secret in Stripe and paste the new one under Connections |
| **Embed secret** (`OPENRETAIN_SECRET` on your server) | Open the cancel flow for any customer of that workspace, so accept an offer or cancel at period end on their behalf; see whether their payment is failing | Reports, settings, other workspaces | **Install › Rotate embed secret** (the previous secret keeps working for 7 days while you update your server), or **Rotate workspace id and secret** to cut every old link at once (then update the Stripe webhook URL too) |
| **`APP_SECRET`** | With a copy of the database: decrypt every stored key and secret; forge embed hashes, update-card, comeback and unsubscribe links | Anything without the database or a running install | Treat as a full compromise: rotate every Stripe and Slack credential, set a new `APP_SECRET`, save the credentials again |
| **Database dump** | Customer names, emails, plans, MRR, cancel feedback, failed-invoice amounts | Stored keys (encrypted), passwords (hashed), tokens (hashed), card data (never stored) | Rotate `APP_SECRET` and the stored credentials if the dump might be joined with the secret |
| **Read API / MCP token** (`or_…`) | Read one workspace's metrics, customers (names and emails), at-risk list, cancel attempts and failed payments | Any change, settings, keys, other workspaces; stops working when its creator is no longer an owner or admin there | Revoke it on **API & MCP** |
| **`CRON_SECRET`** | Run the scheduled job early: sends what is due anyway (every email is claimed once), imports from Stripe; the answer names Stripe customer and invoice ids it skipped | Reading reports or changing settings | Set a new `CRON_SECRET` and update the scheduler |
| **Team login** (owner or admin) | Everything in that workspace: settings, connections (replace, never read, saved secrets), flows, team | Reading saved secrets back | Remove the member, rotate any credential they could replace; turn on 2FA for every account |
| **Outgoing webhook signing secret** | Forge messages to your own endpoint that look like OpenRetain's | Anything in OpenRetain or Stripe | Save a new secret under Connections › Webhook and on your endpoint |
| **Mail provider key** (Brevo, Resend, SMTP) | Send email as your sender address | Anything in OpenRetain or Stripe | Rotate it at the provider and in the environment |

### Other protections

- Outgoing requests to user-supplied URLs (webhooks, Slack) go through one client that allows only `https`, follows no
  redirects, caps time and size, and checks every address the host resolves to, so private networks and cloud metadata
  addresses cannot be reached.
- The first owner is created only with a secret the operator has (`ADMIN_PASSWORD`, `SETUP_TOKEN` or a one-time token
  printed to the server log), under a database lock, and owner setup closes for good once an account exists: there is
  no public sign-up.
- Sign-in is throttled per client address (and across all addresses under a flood); 2FA (TOTP) with one-time recovery
  codes; a session cookie holds a random token whose hash alone is stored.
- The read API and MCP server are rate limited per token and per address and cannot change anything.
- Security headers on every response: a Content-Security-Policy locked to the app's own origin, no framing except the
  customer-facing cancel page (which embed.js shows inside your app), HSTS, nosniff and a strict referrer policy.
- Every change to settings, connections and the team is written to an audit log.

## Hardening checklist

1. Set a long random `APP_SECRET` (`openssl rand -base64 32`) and keep it out of the repository and the database host.
2. Serve the app over HTTPS only, set `TRUST_PROXY` to the number of proxies in front and `COOKIE_SECURE=true`.
3. Use a Stripe **restricted** key with exactly the permissions above, never a secret key.
4. Turn on 2FA for every account, and give viewers the viewer role.
5. Keep the embed secret on your server only; sign customer ids there, never in the browser.
6. Back up the database and `APP_SECRET` separately, and keep backups as private as the database itself ([docs/operations.md](docs/operations.md#backups)).

## Maintenance

How the project is maintained, as policy. There is no support contract and no guaranteed response time beyond the
first reply to a vulnerability report above.

### Supported versions

| Version | Security fixes | Other fixes |
|:---|:---|:---|
| Latest 0.x minor release (and `main`) | Yes | Yes |
| Earlier 0.x releases | No: upgrade to the latest | No |

While OpenRetain is 0.x, a minor release may change settings or behaviour; the CHANGELOG says what changed and what
to do. Database migrations run on startup and, so far, only add tables and columns
([operations.md](docs/operations.md#upgrading-and-rolling-back-a-release)).

### Patch policy

- A fix for a reported vulnerability ships as a patch release of the latest minor version, with a CHANGELOG entry and,
  for anything that could have exposed data or credentials, a GitHub security advisory saying who is affected and
  what to do (for example, which secret to rotate).
- Dependencies: CI fails on any high or critical `npm audit` finding (production dependencies and all dependencies are
  two separate steps), so a release does not ship with a known one. Dependabot (`.github/dependabot.yml`) opens weekly
  update pull requests for npm, the GitHub Actions in the workflows and the Docker base image, and CodeQL
  (`.github/workflows/codeql.yml`, javascript-typescript) scans every push and pull request once the repository is
  public.
- Runtime: Node.js 20.9 or newer (the Docker image uses Node 22); PostgreSQL 16 and 17 run in CI and the bundled
  compose file, and the embedded database needs nothing.
- Stripe: requests are pinned to one Stripe API version (`STRIPE_API_VERSION` in `src/lib/stripe.ts`), checked
  against Stripe's published spec for that version. A change of version is its own release with a CHANGELOG entry.
