# OpenRetain v2 plan (owner feedback 4 Dec 2026, 23:01)

Owner: "OpenMargin is my ideal project. I require good design, more features than the original, everything working and tested."
Quality bar: `/home/user/openmargin` (same owner, AGPL, code may be reused). Reviewer: Fable (`oss-forge:forge-reviewer`) after every package.

## WP1 Design system (port OpenMargin's, retention-specific signature)
- Tailwind v4 + lucide-react + recharts + shipped OFL fonts, like OpenMargin.
- Shell: coloured sidebar with icons, sections (Retain / Recover / Setup), workspace switcher card, "last webhook" status, mobile nav.
- Page header with a date range picker (7d/30d/90d/12m + custom) and Export CSV.
- UI kit: Panel, ticket-cut KPI card with delta vs the previous period and an info tip, Badge, Button, Info.
- Theme registry with slots and three themes from design/directions.yaml: **Stamp** (default signature: paper form, rubber "KEPT" stamps, perforations),
  **Harbor** (navy + brass), **Pulse**. Each theme overrides the hero slots (overview hero, cancel flow card, login frame).
- Overview hero: the "retention slip" (paper card listing saves, cancels, recovered, MRR kept, stamped KEPT), next to a daily saves/cancels chart.
- Every existing page restyled; the customer-facing cancel flow polished (brandable, still light).

## WP2 Retention features beyond Churnkey
- Adaptive offers: per reason, Thompson sampling over the offers marked as candidates (honest bandit, shown with its numbers).
- "Why churn changed": reason, offer and segment deltas vs the previous period, in sentences.
- At-risk customers: score from failed payments, cancel attempts, downgrades and pause endings; list + customer page.
- Card-expiry emails before a payment fails (pre-dunning), pause-ending reminders, win-back emails to cancelled customers.

## WP3 Platform
- Read API with tokens + MCP endpoint (like OpenMargin's API & MCP).
- Weekly digest email and alerts (Slack, email).
- Data health: webhook event log with replay status and missing-setup checks.
- React component package (`packages/react`, `<CancelButton/>`) with docs.

## WP4 Finish
- Tests for every feature (unit, integration, e2e), visuals, README/site regenerated, claims ledger, forge_check, Fable review until P0 = 0 and P1 = 0.
