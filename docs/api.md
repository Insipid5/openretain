# Read-only API and MCP server

OpenRetain serves its retention numbers as JSON at `/api/v1` and as an MCP server for AI assistants at `/api/mcp`. Both
are read-only, with one exception: a token with the `signals:write` scope can post usage and health signals for the
at-risk score. A token works in one workspace and cannot change settings, start or end cancel flows, send emails or
see keys. The in-app page is **Setup › API & MCP**.

Example responses below are from the demo (`npm run demo`), shortened where marked with `…`.

## Tokens

Owners and admins create tokens under **API & MCP**. A token looks like `or_` followed by 43 characters and is shown
once; only its SHA-256 hash is stored, with the first 9 characters to tell tokens apart. The page shows who created each
token and when it was last used (updated at most once a minute). **Revoke** cuts a token off at once. A workspace has at
most 25 active tokens.

Send it as a header:

```bash
curl -H "Authorization: Bearer $OPENRETAIN_TOKEN" "https://retain.example.com/api/v1/metrics?range=30"
```

A token reads the workspace it was created in, and only while its creator is still an owner or admin there: remove that
person, or make them a viewer, and their tokens stop working (`401`). Signed-in browser sessions do not open the API;
every request needs a token.

### Scopes

Each token has scopes, chosen when it is made and shown in the token list:

| Scope | Allows | Endpoints and tools |
|---|---|---|
| `metrics:read` | Aggregate numbers only: no customer name, email, id or invoice | `/workspace`, `/metrics`, `/why`; `get_workspace`, `get_metrics`, `explain_churn_change` |
| `customers:read` | Customer-level data | `/customers`, `/customers/:id`, `/at-risk`, `/cancel-flows`, `/failed-payments`; the other five MCP tools |
| `signals:write` | Posting usage and health signals for the at-risk score, nothing else | `POST /customers/:id/signals` |

A new token gets `metrics:read`; tick **Customer-level data** or **Write usage signals** to add the others. A dashboard
or an assistant that only charts trends never needs to see who your customers are. Tokens made before scopes existed
(OpenRetain 0.2) keep `metrics:read` and `customers:read`, what they could read then. The demo token has both read
scopes. A valid token without the scope an endpoint needs gets `403` with
`WWW-Authenticate: Bearer error="insufficient_scope", scope="…"`; over MCP, a tool it lacks the scope for is not
listed and calling it is an unknown-tool error. Tests: `tests/platform.integration.test.ts` ("token scopes") and
`tests/migrations.test.ts` (existing tokens keep their reads after the upgrade).

### The demo token

The public demo answers to one documented token, `or_demo_read_only`. It reads only the demo's generated data and works
on nothing but a demo install (`DEMO=true`); on a real install it is just an invalid token.

```bash
curl -H "Authorization: Bearer or_demo_read_only" "https://<the demo>/api/v1/workspace"
```

## Requests and errors

- Ranges: `?range=7`, `30`, `90` or `365` (the last N × 24 hours, default 30), or `?from=YYYY-MM-DD&to=YYYY-MM-DD`
  (UTC days, both inclusive, at most three years). Each response has `range` with the days it touches (`from`, `to`),
  the exact instants (`start` inclusive, `end` exclusive) and `days`; comparisons use `previousRange`, the same length
  just before.
- Lists: `?page=` (from 1) and `?limit=` (1 to 200, default 50). They answer
  `"pagination": { "page", "limit", "total", "pages", "nextPage" }`; `nextPage` is `null` on the last page.
- Money is in minor units (cents) with its `currency`. Totals are converted to the workspace's reporting currency;
  single customers and payments keep their own. Rates are fractions: `saveRate: 0.31` is 31 %.
- Times are ISO 8601 in UTC.
- Responses carry `Cache-Control: no-store`.
- Errors are JSON, `{ "error": "…" }`, with the status:

| Status | When |
|---|---|
| `400` | A bad parameter (range, page, limit, status, outcome). The message says which. |
| `401` | No token, a malformed or unknown token, a revoked token, or a token whose creator lost access. `WWW-Authenticate: Bearer` is set. |
| `403` | A valid token without the scope this endpoint needs (see Scopes). |
| `404` | An unknown customer, or an unknown endpoint under `/api/v1`. |
| `429` | Over the rate limit; wait `Retry-After` seconds. |
| `500` | A bug; the server log has the details, the response does not. |

The rate limit is `API_RATE_LIMIT` requests a minute (default 120) in two separate buckets:

- a request with a valid token counts against that token only (keyed by the token's SHA-256), never against an address,
  so other traffic cannot lock your token out;
- a request without a token, or with a wrong one, counts against the client address, so guessing tokens is slow.
  Every well-formed token is still looked up, so however many wrong tokens an address sends, a valid token from the
  same address keeps working (on the public demo, whose token everyone shares, it counts per token and address).

The address is the TCP peer unless `TRUST_PROXY` says how many reverse proxies are in front (then the matching entry
of `X-Forwarded-For`). Without `TRUST_PROXY` behind a proxy, every anonymous client shares one address ("unknown") and
one anonymous bucket; token holders are not affected, but set it so anonymous clients are told apart.

## Endpoints

### `GET /api/v1/workspace`

```json
{ "workspace": { "id": 1, "name": "Acme Analytics" }, "reportingCurrency": "USD", "apiVersion": "v1", "readOnly": true }
```

### `GET /api/v1/metrics`

Cancel attempts, saves, cancellations, save rate, MRR kept and lost, and failed-payment recovery for the range and the
period before, with the survey answers and how each offer kind did.

```json
{
  "range": { "from": "2026-11-28", "to": "2026-12-05", "start": "2026-11-28T09:00:00.000Z", "end": "2026-12-05T09:00:00.000Z", "days": 7, "label": "last 7 days" },
  "previousRange": { "from": "2026-11-21", "to": "2026-11-28" },
  "currency": "USD",
  "current": {
    "cancelAttempts": 79, "saved": 23, "canceled": 52, "abandoned": 4, "saveRate": 0.3067,
    "mrrKeptCents": 159507, "mrrLostCents": 661644,
    "failedPayments": 25, "recoveredPayments": 2, "lostPayments": 0, "openPayments": 23, "recoveryRate": 1,
    "recoveredCents": 308700, "recoveredByOpenRetainCents": 108800,
    "recoveredByCause": { "openretain": { "count": 1, "cents": 108800 }, "stripeRetry": { "count": 1, "cents": 199900 }, "other": { "count": 0, "cents": 0 } },
    "atRiskCents": 2311980, "offersAccepted": 23
  },
  "previous": { "…": "same fields" },
  "change": { "saved": 0.0455, "canceled": -0.037, "saveRatePts": 0.0172, "mrrKeptCents": -0.1603, "recoveredCents": -0.7346 },
  "reasons": [{ "id": "price", "label": "It is too expensive", "count": 35, "saved": 10, "share": 0.443 }, "…"],
  "offers": [{ "kind": "discount", "shown": 40, "accepted": 14, "rate": 0.35, "mrrKeptCents": 118991 }, "…"],
  "unconvertedCurrencies": []
}
```

`recoveredCents` is every failed payment that was paid later. `recoveredByOpenRetainCents` is the part OpenRetain can
claim: the customer opened the update-card link from a recovery email, or added a new card (which OpenRetain retries at
once), before the invoice was paid. `recoveredByCause` splits all recoveries into `openretain`, `stripeRetry` (paid on
one of Stripe's own retries with no click and no new card) and `other` (marked paid outside Stripe, a `send_invoice`
invoice paid by hand, or a recovery recorded before 0.3.0 without evidence). See
[stripe-dunning.md](stripe-dunning.md).

`change` holds relative changes (`-0.16` = −16 %), except `saveRatePts`, the change of the save rate in points
(`0.017` = +1.7 points). A change from zero is `null`. `saveRate` is saves out of decisions (saved + cancelled);
abandoned visits do not count. `recoveryRate` is recovered out of closed payments (recovered + lost). Both leave out
holdout cases, which saw no offer or got no email ([experiments.md](experiments.md#holdout-groups)); the counts include them.

### `GET /api/v1/why`

Why churn changed against the period before: a summary in sentences and the drivers, biggest MRR effect first (the
**Why churn changed** page). Every `impactCents` is MRR per month in the reporting currency; the `recovery` driver
(failed payments, an annual invoice counted as a twelfth) is outside the cancel flows, so the summary's net figure
and its "biggest single change" leave it out.

```json
{
  "range": { "…": "…" }, "previousRange": { "…": "…" }, "currency": "USD",
  "summary": "In cancel flows, MRR saved fell from $11,338 to $7,992 and MRR lost rose from $26,220 to $27,775: net −$14,882 → −$19,783, so the cancel-flow result got worse. …",
  "hasPrevious": true,
  "current": { "…": "the fields of metrics.current" }, "previous": { "…": "…" },
  "drivers": [
    { "kind": "save-rate", "title": "Save rate", "sentence": "The save rate fell 6.2 points (38.1% → 31.9%): about $2,950 of MRR lost that the old rate would have kept on 214 decisions.", "impactCents": -295040, "before": "38.1%", "after": "31.9%" },
    "…"
  ]
}
```

### `GET /api/v1/customers`

Customers, most recently changed first. `?q=` matches part of a name, email or Stripe id; `?status=active`, `canceled`
or `past_due`.

```json
{
  "data": [{
    "id": 7101, "stripeId": "cus_demo8100", "name": "Hana Fischer", "email": "hana.fischer7100@atlas.com",
    "plan": "Team", "interval": "year", "status": "canceled", "mrrCents": 7900, "currency": "USD",
    "customerSince": "2026-07-02T09:00:00.000Z", "canceledAt": "2026-11-04T22:25:30.000Z",
    "pauseResumesAt": null, "discountEndsAt": null, "updatedAt": "2026-12-04T22:25:30.000Z",
    "lastEventAt": "2026-12-04T22:25:30.000Z", "cancelAttempts": 1
  }],
  "pagination": { "page": 1, "limit": 2, "total": 10000, "pages": 5000, "nextPage": 2 }
}
```

### `GET /api/v1/customers/:id`

One customer by OpenRetain id or Stripe id (`cus_…`): the fields above, the churn-risk score with its reasons, every
cancel attempt, failed payments and the newest 100 timeline events. Unknown: `404`.

```json
{
  "customer": { "id": 4837, "stripeId": "cus_demo5836", "…": "…" },
  "risk": { "score": 60, "level": "high", "reasons": [{ "key": "discount", "label": "Kept by a discount that ends Dec 20", "points": 25 }, "…"] },
  "cancelAttempts": [{ "ref": "9f2c41d07a3b5e18", "startedAt": "…", "completedAt": "…", "outcome": "saved", "reasonId": "price", "feedback": null, "offerId": "discount25", "offerKind": "discount", "mrrCents": 29900, "keptMrrCents": 22425, "currency": "USD" }],
  "failedPayments": [{ "invoiceId": "in_…", "status": "recovered", "amountCents": 29900, "currency": "USD", "failureReason": "Your card was declined.", "emailsSent": 2, "failedAt": "…", "resolvedAt": "…" }],
  "timeline": [{ "type": "payment_recovered", "detail": "Invoice in_…", "amountCents": 29900, "currency": "USD", "at": "…" }]
}
```

### `POST /api/v1/customers/:id/signals`

Usage and health signals your product knows and Stripe does not, for the at-risk score. Needs a token with the
`signals:write` scope (and only that, for a feed from your backend). `:id` is the OpenRetain id or the Stripe id. Every
field is optional; send at least one. A field left out keeps its stored value; `null` clears it.

| Field | Value | Points |
|---|---|---|
| `last_active_at` | ISO 8601 time of the customer's last use of your product (not in the future) | no use for 30 days: 20; for 14 days: 10 |
| `usage_trend` | Change in usage over your own window, `-1` to `10` (`-0.4` is down 40%) | down 50% or more: 20; 25% or more: 10 |
| `health_score` | Your own health score, `0` (worst) to `100` | below 30: 20; below 50: 10 |

The signals add at most 30 points together, so they can put a customer on the at-risk list but never alone make them
high risk; signals not updated for 45 days are ignored. Without signals, the score is what it always was.

```bash
curl -X POST -H "Authorization: Bearer $OPENRETAIN_SIGNALS_TOKEN" -H "Content-Type: application/json" \
  -d '{"last_active_at":"2026-11-02T09:30:00Z","usage_trend":-0.45,"health_score":38}' \
  "https://retain.example.com/api/v1/customers/cus_123/signals"
```

```json
{
  "customer": { "id": 4837, "stripeId": "cus_123" },
  "signals": { "lastActiveAt": "2026-11-02T09:30:00.000Z", "usageTrend": -0.45, "healthScore": 38, "signalsAt": "…" },
  "risk": { "score": 50, "level": "medium" }
}
```

The answer names no person (no name or email). Errors: `400` for a bad body (the message names the field), `403`
without the scope, `404` for a customer not in the token's workspace. Tests: `tests/risk.test.ts` ("usage and health
signals") and `tests/platform.integration.test.ts` ("usage signals").

### `GET /api/v1/at-risk`

Active customers most likely to churn next, highest score first (the **At risk** page). Scores are 0 to 100: `high`
from 60, `medium` from 30, `low` (the watch list: one weak signal) below that. `level=risk` (default) lists high and
medium, `level=high`, `level=medium` or `level=watch` one level. Each row is a customer with `risk`.

```json
{
  "summary": { "total": 1486, "high": 6, "medium": 113, "low": 1367, "highMrrCents": 107572, "mediumMrrCents": 1609948, "currency": "USD" },
  "data": [{ "id": 4837, "name": "Ines Weber", "…": "…", "risk": { "score": 60, "level": "high", "reasons": [
    { "key": "discount", "label": "Kept by a discount that ends Dec 20", "points": 25 },
    { "key": "card", "label": "Card expires Dec 31", "points": 20 },
    { "key": "attempt", "label": "Tried to cancel 45 days ago", "points": 15 } ] } }],
  "pagination": { "…": "…" }
}
```

### `GET /api/v1/cancel-flows`

Every visit to a cancel flow in the range, newest first. `?outcome=saved`, `canceled`, `abandoned` or `open`.

`ref` is a public reference of the visit (16 hex characters, stable). The visit's own id is the credential of the
customer's cancel page, so neither the API, MCP, the app's pages nor outgoing webhooks ever show it.

```json
{
  "range": { "…": "…" },
  "data": [{
    "ref": "4be0c1f9d2a87e36", "startedAt": "2026-12-04T21:43:00.000Z", "completedAt": "2026-12-04T21:44:30.000Z",
    "outcome": "canceled", "customer": { "id": 1324, "name": "Noah Patel", "email": "noah.patel1323@sundial.com", "stripeId": "cus_demo2323" },
    "flow": { "id": 3, "name": "Annual plans" }, "reason": { "id": "not-using", "label": "I am not using it enough" },
    "feedback": null, "themes": [], "offer": { "id": "pause3", "kind": "pause", "title": "Pause for 3 months", "shown": true },
    "mrrCents": 24900, "keptMrrCents": null, "currency": "USD", "locale": "en"
  }],
  "pagination": { "page": 1, "limit": 1, "total": 79, "pages": 79, "nextPage": 2 }
}
```

### `GET /api/v1/failed-payments`

Failed payments that failed in the range and what happened to them. `?status=open`, `recovered` or `lost`. A
recovered payment has `recoveredBy` (`openretain`, `stripeRetry` or `other`) and `recoveryEvidence`, one line on what
happened before it was paid ("2 emails sent, update-card link opened, then paid").

```json
{
  "range": { "…": "…" }, "currency": "USD",
  "totals": { "failed": 84, "recovered": 37, "lost": 21, "open": 26, "recoveryRate": 0.638, "recoveredCents": 3248836,
    "recoveredByOpenRetainCents": 1412050, "recoveredByCause": { "openretain": { "count": 16, "cents": 1412050 }, "stripeRetry": { "count": 18, "cents": 1580786 }, "other": { "count": 3, "cents": 256000 } },
    "atRiskCents": 2466580 },
  "data": [{ "invoiceId": "in_demo5785", "customer": { "id": 3906, "name": "Tom Kowalski", "email": "tom.kowalski3905@lumen.com" },
    "status": "open", "amountCents": 94800, "currency": "USD", "failureReason": "Your card has expired.", "emailsSent": 1,
    "failedAt": "2026-12-04T19:00:00.000Z", "resolvedAt": null, "recoveredBy": null, "recoveryEvidence": null }],
  "pagination": { "…": "…" }
}
```

## MCP server

The same data for AI assistants over the [Model Context Protocol](https://modelcontextprotocol.io). All tools are
read-only and use the same token; a `metrics:read` token sees the first three only.

| Tool | Arguments | Returns |
|---|---|---|
| `get_workspace` | none | `/api/v1/workspace` |
| `get_metrics` | `range` or `from`/`to` | `/api/v1/metrics` |
| `explain_churn_change` | `range` or `from`/`to` | `/api/v1/why` |
| `list_at_risk_customers` | `page`, `limit`, `level` | `/api/v1/at-risk` |
| `list_customers` | `q`, `status`, `page`, `limit` | `/api/v1/customers` |
| `get_customer` | `id` (required: an id or `cus_…`) | `/api/v1/customers/:id` |
| `list_cancel_attempts` | range, `outcome`, `page`, `limit` | `/api/v1/cancel-flows` |
| `list_failed_payments` | range, `status`, `page`, `limit` | `/api/v1/failed-payments` |

Each tool returns its JSON as text and as `structuredContent`. A bad argument (say `range: "5"`) comes back as a result
with `isError: true`, so the assistant can correct itself; an unknown tool or method is a JSON-RPC error.

### Over HTTP

`POST /api/mcp` speaks MCP's streamable HTTP transport with JSON responses: `initialize`, `ping`, `tools/list` and
`tools/call`; notifications get `202`. There is no server-sent event stream (`GET` and `DELETE` answer `405`). Requests
need `Authorization: Bearer or_…`; browser requests from another origin get `403`.

Claude Code:

```bash
claude mcp add --transport http openretain https://retain.example.com/api/mcp --header "Authorization: Bearer or_…"
```

Cursor, Windsurf and other clients with remote servers:

```json
{ "mcpServers": { "openretain": { "url": "https://retain.example.com/api/mcp", "headers": { "Authorization": "Bearer or_…" } } } }
```

By hand:

```bash
curl -X POST "https://retain.example.com/api/mcp" \
  -H "Authorization: Bearer or_…" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

### Over stdio (Claude Desktop and other local clients)

`bin/openretain-mcp.mjs` is a small bridge with no dependencies: it forwards each message from stdin to your server's
`/api/mcp` with your token and prints the answer. From a clone of the repository (Node.js 20.9+):

```json
{ "mcpServers": { "openretain": {
  "command": "node",
  "args": ["/path/to/openretain/bin/openretain-mcp.mjs"],
  "env": { "OPENRETAIN_URL": "https://retain.example.com", "OPENRETAIN_TOKEN": "or_…" } } } }
```

Put it in `claude_desktop_config.json` (Claude Desktop › Settings › Developer › Edit config). The package is not on
npm, so `npx openretain-mcp` works inside the clone only. The bridge stores nothing and talks only to `OPENRETAIN_URL`.

## Not in the API

Changing anything other than usage signals (flows, offers, settings, members), Stripe and mail keys, the embed secret, webhook payloads, the audit
log, and the digest and alert settings. For writes, use the app.
