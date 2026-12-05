# Changelog

## 0.2.0

- Why churn changed, at-risk customers, adaptive offers, lifecycle emails (card expiry, pause ending, win-back),
  the read-only API and MCP server, the weekly digest and alerts, and Data health with the Stripe webhook log.
- Stripe customer import (a backfill, then a daily pass from `/api/cron`, and "Sync now" on Data health).
- Security: cancel-session ids never leave the server (a public reference is shown instead); customer text is
  escaped in Slack; API rate limits per token; win-back emails carry a one-click unsubscribe.

## 0.1.0

- First release.
