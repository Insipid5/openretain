# Environment variables

| Variable | Needed | What it does |
|---|---|---|
| `APP_SECRET` | production | Encrypts stored secrets (AES-256-GCM) and signs the 2FA step. Generate with `openssl rand -base64 32` and keep it: if it changes, stored secrets become unreadable. A production server refuses to start without it. |
| `ADMIN_PASSWORD` | first start | The first sign-in with any email and this password creates the owner account and the first workspace. Afterwards accounts sign in with their own passwords; owners invite the rest of the team. At least 12 characters. |
| `DATABASE_URL` | optional | Postgres connection string. Empty = embedded database (PGlite) in `DATA_DIR`. |
| `DATA_DIR` | optional | Where the embedded database lives (default `./data`, `/data` in Docker). |
| `WORKSPACES` | optional | `multi` lets owners add workspaces (one per store, client or team), each with its own members, currency and connections. |
| `DEFAULT_THEME` | optional | Theme for browsers that have not picked one, until an owner sets a default in Settings. |
| `PUBLIC_URL` | **yes, for Stripe** | Public `https://` address of this install, e.g. `https://retain.your-app.com`. Builds the update-card links in recovery emails, the snippets on the Install page and invitation links. Without it, recovery emails are not sent. |
| `BREVO_API_KEY` / `RESEND_API_KEY` + `MAIL_FROM` | **yes, for recovery emails** | Email over HTTPS: failed-payment recovery emails and invitations. Railway Hobby blocks SMTP, so there is no SMTP option. Without a key, no recovery emails go out and invitation links are shown on screen to copy. |
| `CRON_SECRET` | **yes, for recovery emails** | Bearer token for `POST /api/cron`; call it hourly. Each run sends the due recovery emails, the card-expiry, pause-ending and win-back emails (all three off until an admin turns each on under Emails; the first import never emails about cards or pauses that were already due), imports Stripe customers (a full pass a day; each run imports for at most about 20 seconds, so the first backfill takes about 1,000 customers per run at best: a few hours for 10,000 customers with an hourly job; a slow or rate-limited Stripe account is asked for smaller pages and simply takes more runs), the weekly digest (Mondays to Wednesdays, once per week), the alerts whose rules fired, and prunes the webhook log (90 days) and the sent-message log (a year). Empty keeps the endpoint off (503). |
| `API_RATE_LIMIT` | optional | Requests a minute to `/api/v1` and `/api/mcp`, counted per token for requests with a valid token, and per client address for requests without one or with an unknown or revoked one (default `120`). A flood of wrong tokens from one address never blocks a valid token, because every well-formed token is looked up. Over it: `429` with `Retry-After`. |
| `TRUST_PROXY` | behind a proxy | Number of reverse proxies in front (Railway: `1`), so rate limits see the real client address (the matching `X-Forwarded-For` entry). Unset or `0`: forwarded headers are ignored, and behind a proxy every client shares one address, so sign-in throttling and the anonymous API bucket treat them as one. API and MCP requests with a valid token are always counted per token, not per address (only on the public demo, whose token every visitor shares, per token and address). |
| `COOKIE_SECURE` | optional | Force the Secure cookie flag; by default it follows the request (HTTPS or X-Forwarded-Proto). |
| `NEXT_DEPLOYMENT_ID` | build time | Version-skew protection. Railway's `RAILWAY_GIT_COMMIT_SHA` is used automatically. |
| `DEMO` | optional | `true` = public, read-only demo with generated data (`npm run demo`). |

For Docker Compose, put `APP_SECRET`, `ADMIN_PASSWORD` and `PUBLIC_URL` (Compose refuses to start without any of them) in a file named `.env` next to `docker-compose.yml` (one `NAME=value` per line).
