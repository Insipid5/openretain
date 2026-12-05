# Security self-review

**This is a self-review by the project's maintainers, not an independent audit or a certification.** It walks through
how OpenRetain protects each part of the system, where in the code that happens, and which automated tests hold it in
place. Its purpose is to let you check the claims yourself. The threat model, what is stored and what each credential
allows are in [SECURITY.md](../SECURITY.md); reporting a vulnerability is described there too.

Reviewed: the `main` branch, December 2026 (Unreleased section of the [CHANGELOG](../CHANGELOG.md)).

## Method

For each area: read the code paths that handle untrusted input, write down the rule they must follow, and check that a
test fails if the rule is broken. The rules that matter most are also enforced by source checks that run with the unit
tests (every loader and server action checks the caller; every Stripe request and field exists in Stripe's spec).

## Who uses the system

| Actor | Reaches | Authenticated by |
|:---|:---|:---|
| Team member (owner, admin, viewer) | the app's pages, server actions | session cookie (random token, hash stored), optional TOTP 2FA |
| Your customer | the cancel flow, the payment banner, update-card, comeback and unsubscribe links | a link signed by your server (embed secret) or by OpenRetain (`APP_SECRET`) |
| Stripe | `/api/stripe/webhook/<workspace>` | Stripe's signature with the endpoint's signing secret |
| Your scripts and AI tools | read API, MCP | API token (`or_…`, hash stored), read-only |
| Your scheduler | `/api/cron` | `CRON_SECRET` |
| Your mail provider | `/api/mail/webhook/<provider>` (bounce and complaint reports) | Resend's signature (`RESEND_WEBHOOK_SECRET`), or `MAIL_WEBHOOK_SECRET` as a bearer token for Brevo and other senders; off (503) without them |
| The operator | first-owner setup | `ADMIN_PASSWORD`, `SETUP_TOKEN` or a token printed once to the server log |

## Areas

### Authentication

- Passwords: scrypt; weak, short and email-equal passwords refused. `src/lib/password.ts`.
- Sign-in throttle per client address (progressive delay, never a lockout of the real admin) and a small global delay
  under a flood; `TRUST_PROXY` decides which address is the client's. `src/lib/login-throttle.ts`.
- Sessions: a random token in an `httpOnly`, `SameSite=Lax` cookie, `Secure` behind HTTPS; only its SHA-256 is stored,
  so signing out ends it on the server. 2FA (RFC 6238) with one step of drift, no code reuse, and single-use recovery
  codes stored as hashes. Changing the password or turning on 2FA ends the user's other sessions.
- First owner: only with an operator secret, under a database lock, closed once any account exists.
  `src/lib/bootstrap.ts`.

Tests: `tests/accounts.test.ts`, `tests/security.test.ts` (throttle, cookie flag, production config),
`tests/crypto.test.ts` (sessions), `tests/bootstrap.test.ts` (wrong token, two setups at once, closed afterwards),
`e2e/auth.spec.ts` (every page redirects and leaks nothing without a session, sign-out kills a copied cookie),
`e2e/setup.spec.ts`, `e2e/team.spec.ts` (viewer turns on 2FA).

### Authorization and workspace isolation

- Every data loader (`src/lib/data.ts`) and every server action starts with `requireViewer`, `requireAdmin` or
  `requireOwner`, and filters by the caller's workspace. Viewers can read, not change. Server actions that signed-out
  visitors use (sign-in, setup, 2FA step, invitations, the cancel flow) are listed by name with what authorizes them.
- API tokens belong to one workspace and stop working when their creator is no longer an owner or admin there.
- The cancel flow's session id never leaves the server in reports, the API, webhooks or alerts; a public reference is
  shown instead.

Tests: `tests/authz-static.test.ts` (reads the source: any exported loader or action without a check fails the build),
`tests/platform.integration.test.ts` ("read only their own workspace", tokens after a role change, session ids never
leave the server), `tests/banner.integration.test.ts` (another workspace's customer gets the empty answer),
`e2e/team.spec.ts` (viewer cannot change; `WORKSPACES=multi` keeps data per workspace), `e2e/auth.spec.ts`.

### Customer links

- Cancel flow and payment banner: a `t1.` link token signed by your server with the workspace's embed secret
  (HMAC-SHA256, constant-time compare), naming the customer and optionally one subscription, expiring at most 7 days
  ahead, carrying a nonce. One token opens one cancel session (unique index on workspace and nonce); it is refused once
  the customer has decided. The decision is claimed once, so two tabs cannot apply two offers.
- The legacy hash (no expiry, no nonce) is off for new workspaces. A workspace that had it on before 0.3.0 keeps it
  until an admin turns it off; while it is on, the Install page and Data health show a warning with its last use.
  `LEGACY_LINK_HASHES=off` refuses it everywhere. Removal is planned for 0.4.0.
- Embed secret rotation keeps the previous secret for 7 days; a full rotation cuts old links at once.
- Update-card, comeback and unsubscribe links are derived with `APP_SECRET`, stored as hashes, and expire (14 or 30
  days); an unsubscribe link only turns marketing email off for its own customer.

Tests: `tests/links.integration.test.ts` (wrong secret, expired, too long, malformed, replay, scope, concurrent opens,
legacy switch, rotation), `tests/flow.integration.test.ts` (unsigned and wrongly signed customers refused, a
once-a-year offer granted once with several pages open), `tests/banner.integration.test.ts`,
`tests/secret-rotation.test.ts`.

### Stripe webhooks

- Signature checked over the raw body with a 5-minute tolerance; any of the `v1` signatures may match, so a rolled
  secret loses no event. Bodies over 512 KB are refused.
- Each event runs once per workspace (event id), and a resend is logged but not run again.
- Subscription events are not taken at face value: with a key, OpenRetain reads the customer from Stripe again, and
  an older event never overwrites newer state.
- Failed events keep only the fields the handlers read, for replay from Data health.

Tests: `tests/retention.test.ts` (signature: body, secret, tolerance), `tests/secret-rotation.test.ts` (two
signatures during a roll), `tests/events.property.test.ts` (shuffled, duplicated and malformed histories against
invariants), `tests/platform.integration.test.ts` (webhook log, no double run, minimal payloads),
`tests/stripe-testmode.integration.test.ts` (duplicate and out-of-order delivery; opt-in).

### Writes to Stripe

- A restricted key with the permissions listed in `src/lib/stripe-requirements.ts`; **Data health › Check the key** tests each one.
- Every write carries an `Idempotency-Key` derived from the action (cancel session, card event, win-back email), and
  subscription updates record the action in metadata, so a retry after a timeout is not applied twice.
- Every request and every field read exists in Stripe's OpenAPI spec for the pinned API version.
- Shadow mode and the kill switches stop writes and emails without a deploy.

Tests: `tests/idempotency.test.ts`, `tests/stripe-contract.test.ts`, `tests/stripe-client.test.ts`,
`tests/stripe-requirements.test.ts`, `tests/safety.integration.test.ts` (shadow mode writes nothing),
`tests/stripe-mock.integration.test.ts` and `tests/stripe-testmode.integration.test.ts` (opt-in).

### Outgoing requests (SSRF)

User-supplied URLs (outgoing webhooks, Slack) go through one client: `https` only, no credentials in the URL, no
redirects, time and size caps, and every address the host resolves to is checked against private, loopback,
link-local, metadata and IPv4-in-IPv6 ranges before connecting. The Stripe client is locked to `api.stripe.com`.

Tests: `tests/outbound.test.ts`, `tests/security.test.ts`, `tests/connections.test.ts`.

### Secrets at rest

AES-256-GCM with a fresh IV, key derived from `APP_SECRET`; saved secrets are never sent back to the browser.
`APP_SECRET_PREVIOUS` lets a rotation proceed without downtime, and the scheduled job re-encrypts what is left.

Tests: `tests/crypto.test.ts`, `tests/connections.test.ts`, `tests/secret-rotation.test.ts`.

### Read API, MCP and the scheduled job

Read-only; tokens shown once and stored as hashes; rate limited per token and per address, and a flood of junk
tokens cannot lock out a valid one; MCP refuses other origins. `/api/cron` needs `CRON_SECRET`.

Tests: `tests/platform.test.ts`, `tests/platform.integration.test.ts`, `e2e/platform.spec.ts`, `e2e/auth.spec.ts`.

### Browser

Content-Security-Policy locked to the app's origin, framing allowed only for the customer cancel page, HSTS,
`nosniff`, strict referrer policy (`src/lib/security-headers.ts`). Server actions are POSTs that Next.js checks
against the request's origin. Customer text is escaped in Slack messages.

Tests: `e2e/auth.spec.ts` ("responses carry security headers"), `tests/platform.integration.test.ts` (Slack escaping).

### Dependencies and supply chain

CI fails on high or critical `npm audit` findings, in production dependencies (`--omit=dev`) and in all of them, as two
steps. Dependabot (`.github/dependabot.yml`) checks npm, GitHub Actions and the Docker base image weekly. CodeQL
(`.github/workflows/codeql.yml`, javascript-typescript, `security-extended` queries) runs on pushes and pull requests;
the job skips itself while the repository is private, where code scanning needs GitHub Advanced Security. Third-party
licences are listed in `THIRD_PARTY_LICENSES`.

## Choices to know about

- **Legacy customer hashes stay on in workspaces that had them on** before 0.3.0, so an upgrade does not break a
  live cancel button. They have no expiry and no replay protection: Install and Data health warn until you turn
  them off. New workspaces start with them off; the code that accepts them is removed in 0.4.0.
- **The generated setup token lives in one server process.** With several app instances, set `SETUP_TOKEN` (or
  `ADMIN_PASSWORD`) so each instance accepts the same secret.
- **Shadow mode still opens Stripe's update-card page** for a customer who clicks an update-card link: the customer
  changes their own card there; OpenRetain writes nothing.
- **The embed secret signs links on your server.** Anyone holding it can open the cancel flow for any customer of the
  workspace; keep it out of the browser and rotate it if it leaks ([operations.md](operations.md#rotating-secrets)).
