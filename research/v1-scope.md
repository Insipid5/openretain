# v1 scope: OpenRetain vs Churnkey

Decided before any code. 20 features in v1; the incumbent still wins 4 rows after v1 (limit 3).

| # | Feature | Why | Them |
|---|---|---|---|
| 1 | Cancel flows with exit survey | on their table | yes |
| 2 | Save offers: discount, pause, plan switch, trial extension, contact | on their table | yes |
| 3 | Hosted cancel flow link (no code) | on their table | yes |
| 4 | Embed script and React component | on their table | yes |
| 5 | Dunning email campaigns for failed payments | on their table | yes |
| 6 | Payment retries (Stripe Smart Retries + instant retry after card update) | on their table | yes |
| 7 | Metrics (saved MRR | on their table | yes |
| 8 | Customer timelines | on their table | yes |
| 9 | A/B testing of flows | on their table; answers: only on Core ($500/mo) and up | partial |
| 10 | Segmentation by plan | on their table; answers: only on Core ($500/mo) and up | partial |
| 11 | API | on their table; answers: only on Core ($500/mo) and up | partial |
| 12 | Feedback insights (free-text answers auto-tagged into themes) | on their table | partial |
| 13 | Flow translations | on their table; answers: AI translations only on Intelligence | partial |
| 14 | Cancel always one click away (click-to-cancel compliance) | on their table | partial |
| 15 | White label (your brand | on their table | partial |
| 16 | Human support | on their table; answers: GitHub issues; email on hosted plan | yes |
| 17 | Test mode with Stripe test keys | 1 review mentions; answers: missing sandbox support (Trustpilot, Nov 2025) | yes |
| 18 | Hosted update-card page from dunning emails |  | yes |
| 19 | Free self-host | ; answers: $250-1,425/mo by churn volume | no |
| 20 | Customer data and cancel reasons in your own database |  | no |

## Not in v1 (and why)

- AI adaptive offers: needs months of save data per account; v1 ships rule-based segments and A/B tests first
- AI account agent: out of scope: OpenRetain does not talk to your customers through an AI agent
- Recurring strategy call and shared Slack: open-source project: GitHub issues and discussions; the hosted plan includes email support
- Billing providers beyond Stripe (Chargebee, Paddle, Braintree, Maxio): Stripe first; the provider interface is pluggable and Paddle is next
