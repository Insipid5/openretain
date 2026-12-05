# OpenRetain v2: design review, round 3 (commit ac0ddfd)

## Verdict

**The round-2 work is done and holds. The three new pages are not at the same level yet: fix the 4 P1s, then the design is ready.**

The round-2 P0 and all 8 P1s are fixed and measured (7 fully, 1 with a small rest in the demo data). On Overview,
Why churn changed, Failed payments, Customers, the editor and the cancel flow the product now stands next to
OpenMargin at 1440, 1280, 1024 and 390 in all three themes. "Why churn changed" is now the best page of the
product.

What keeps it from "done" is only on the pages added after round 2:

- Data health: the Event column shrinks to "invoi…" at 1280 and 1024 while the Result column next to it is
  half empty;
- API & MCP: every endpoint path breaks in the middle of a word, at every width;
- Digest & alerts: the "Sent" table loses its Status column at 1280 and 1024, and the digest preview is a grey
  code box that is cut off on the right, where OpenMargin prints its digest on the receipt.

Counts: P0 = 0, P1 = 4, P2 = 10

Screenshot paths are relative to `.forge/review-design-3/`. Names: `<page>-<theme>-<mode>-<width>.png` (19 pages
x 3 themes x light/dark x 1440/1280/1024/390 = 456), `cancel-<n>-<step>-<theme>-<mode>-<width>.png`, extra
states `x-*.png`, a fresh non-demo install `fresh-*.png`, annotated crops `c-*.png`.

## Round 2 items

| # | Round 2 item | Status | Evidence |
|---|---|---|---|
| 1 (P0) | Info tooltips hidden or cut | FIXED | Every (i) hovered on Overview, Why, Failed payments, At risk in 3 themes at 1440, 1024, 390: 255 tooltips, all inside the viewport, on top, not covering their button; open on keyboard focus, close on Escape (`x-tip-first-stamp-1440.png`, `x-tip-last-harbor-1440.png`, `x-tip-first-pulse-390.png`) |
| 2 (P1) | Tables hide money and status behind a scroll | FIXED | No scrolling table left on Overview, Failed payments, Customers, At risk, Cancel flows, Team at 1024 and 390 (`recovery-stamp-light-1024.png`, `at-risk-stamp-light-390.png`). The same fault is back on the three new pages, see new items 1 to 3 |
| 3 (P1) | Why churn changed repeats itself, no signature piece | FIXED | Receipt with Before / Now / Effect, big net number, drivers as one table with a diverging bar, two-sentence "In short" (`why-stamp-light-1440.png`). One sign problem, see new item 5 |
| 4 (P1) | Pulse heartbeat stops at 57% | FIXED | Line right edge = SVG right edge (1051 = 1051 at 1440, 353 = 353 at 390), light and dark (`x-pulse-monitor-light-1440.png`) |
| 5 (P1) | Pulse cancel flow: pink offer, one red | FIXED | Ink primary, green offer box, red only on "Cancel subscription", full trace on the top edge (`cancel-3-offer-pulse-light-1440.png`, `cancel-5-confirm-pulse-light-1440.png`) |
| 6 (P1) | Language tabs dead in the demo | FIXED | Clicking DE in the demo gives "Texts (DE)" and "Survey answers (DE)" at all four widths (`x-editor-de-stamp-light-1440.png`) |
| 7 (P1) | "$287,4..." on 12 months | FIXED | No clipped value on Overview, Why, Failed payments at 7d/30d/90d/12m, 3 themes, 1440/1024/390 (`x-overview-r365-stamp-light-1440.png`) |
| 8 (P1) | Text cut off inside fields | FIXED | 0 clipped inputs or textareas on 8 pages at 4 widths |
| 9 (P1) | At risk lists 1,463 customers | PARTLY | Default view is 232 with tabs High 19 / Medium 213 / Watch 1,483, chips coloured by level. Rows 3 to 17 are still one pattern, see new item 9 |
| 10 | Empty dashed footer on KPI cards | FIXED | Every card has a delta or a sub-line |
| 11 | Recovered dots on the cancel axis | FIXED | Separate green strip under the bars |
| 12 | Empty range prints the zero slip | FIXED | "Nothing in Jan 1 to Jan 31, 2019" with a "Show the last 30 days" button (`x-overview-empty-stamp-light-1440.png`) |
| 13 | Lifecycle emails: uneven cards, third date style | FIXED | `emails-stamp-light-1440.png` |
| 14 | "Emails sent 0" above an email | FIXED | "1 · 1 lifecycle · 0 recovery" (`customer-harbor-dark-1440.png`) |
| 15 | Adaptive offers table narrow, "P(BEST)" | FIXED | Full width, "Chance it is best", one decimal |
| 16 | Editor nav without active state; heavy read-only fields | PARTLY | Nav highlights the section. Read-only checkboxes are now so pale that on and off look alike, see new item 7 |
| 17 | Keyboard focus gaps | FIXED | "Skip to content" is the first stop; logo ring is white on the red sidebar; 0 stops without a ring on 5 pages in 3 themes |
| 18 | Sign-in error under the button | FIXED | Error above the first field with `role="alert"` (`x-login-error-stamp-light-1440.png`) |
| 19 | Saved state repeats itself | FIXED | "30% off for 3 months · $69.30 a month instead of $99.00" |
| 20 | /flow/<unknown id> is a bare card | FIXED | Same result card with icon (`x-flow-invalid-stamp-1440.png`) |
| 21 | Cancelled state has no end date | FIXED | "Active until Jan 5, 2027" (demo: today plus one month, as declared) |
| 22 | Connections half empty | FIXED | Stripe on top, Slack and Webhook under it |
| 23 | Pulse sign-in ignores the mode | FIXED | Light page in light mode (`x-login-error-pulse-light-1440.png`) |
| 24 | 12m pushes Export CSV down | FIXED | Header is 72px at every preset |
| 25 | Slip and cards repeat four numbers | FIXED | New set: MRR per save, offers shown, offer take rate, failed payments, recovery rate, days to recover |
| 26 | "Talk to us": $0.00 kept | FIXED | Dash with an explanation |
| 27 | Editor 4,264px tall | FIXED | 2,980px at 1440; answers and offers are one-line rows |

Declared deviations: all accepted. Compact money, the new KPI set, the always-light cancel flow and the status
under the name on phones read well. The net-churn receipt is right in substance; its sign needs one more step
(new item 5).

## P0

None.

## P1

### 1. Data health: the Event column collapses to "invoi…" at 1280 and 1024
- Page: /data-health, all themes.
- Screenshots: `c-datahealth-event-col.png` (left 1280, right 1024), `data-health-harbor-light-1024.png`,
  `data-health-pulse-light-1280.png`
- Wrong: the event name is the content of this table. At 1280 it gets 61 to 69px ("invoic…", "custom…",
  "paymen…") and at 1024 50px ("invoi…", "cust…", "pay…"), with the event id cut the same way, while the Result
  column beside it has 300px of blank. At 1024 the table also scrolls sideways (929 to 940px in a 694px box),
  so Tries and the Replay column are off screen. At 1440 "customer.subscription.updated" is still cut (226px
  in 192px).
- Cause: the column widths in `src/components/ui/data-table.tsx:170` apply only from a 896px box
  (`@4xl:w-(--col-w)`); below that the layout is automatic, and the Event cell is a `grid min-w-0` with
  `truncate` children (`src/app/(app)/data-health/page.tsx`), so its minimum width is 0.
- Fix: in `data-health/page.tsx` give the Event cell a floor (`min-w-[15rem]` on the grid span, or drop
  `truncate` on the `<code>` and keep it only on the event id), set `hideBelow` on Tries and Received for a
  box under 896px (the date is already repeated under the event on phones; show it there up to `@4xl`), and
  let Result take what is left with `truncate`. Add the page to the e2e table-fit check at 1280 and 1024.

### 2. API & MCP: endpoint paths break in the middle of a word; the tokens table is cut on phones
- Page: /developers, all themes.
- Screenshots: `c-developers-endpoints.png` (left 1440, right 390), `developers-stamp-light-1440.png`,
  `developers-pulse-dark-390.png`
- Wrong: at 1440 the list reads "GET /api/v1/workspac | e", "/api/v1/customer | s", "/api/v1/customer | s/:id",
  "/api/v1/failed- | payments"; at 390 "/api/v1/w | orkspace", "/api/v1/m | etrics". This is the page a
  developer reads first, and nothing on it can be read or copied as a path. On phones the tokens table is
  460 to 468px in a 356px box: "Last used" is cut to "Nev", "2 h a", and the Active / Revoked badge is off
  screen.
- Cause: `developers/page.tsx:134` sets `width: "42%"`, which never applies because the panel is narrower
  than 896px, and `:139` puts `[overflow-wrap:anywhere]` on the path, so the column shrinks to a few letters.
- Fix: `:139` use `whitespace-nowrap` on the path and remove `overflow-wrap:anywhere` and the 42% width (the
  longest path is about 200px); below `sm` stack the row (path on the first line, description under it).
  Tokens table (`:95-100`): `hideOnMobile` for Token, and show the status as a dot before the name on phones.

### 3. Digest & alerts: the "Sent" table loses Status at 1280 and To + Status at 1024
- Page: /alerts, all themes.
- Screenshots: `c-alerts-sent.png` (1280: the Status column is gone), `alerts-harbor-light-1024.png`
- Wrong: the table is 1,025 to 1,032px wide in a 950px box at 1280 and in a 694px box at 1024. The page shows
  When, Kind, Message and at 1024 nothing else; the digest row's message is cut at "... MRR kept (No". This is
  the round-2 item 2 fault on a new page.
- Fix (`src/app/(app)/alerts/page.tsx:149-154`): `wrap: true` (or `truncate` with a title) on Message,
  `hideBelow` a 896px box for To, keep Status always. Add /alerts to the e2e table-fit check.

### 4. The digest preview is a grey code box, cut off on the right
- Page: /alerts, "Next digest", all themes and widths.
- Screenshots: `c-alerts-preview.png` (left 1440, middle 390, right OpenMargin's digest),
  `alerts-stamp-dark-390.png`
- Wrong: the preview text is 413px wide in a 396px box at 1440 and 1280, so "12 of 35 stayed" touches the
  border and the box scrolls sideways; at 390 it is 413px in 314px and the comparison column is cut to
  "-2 vs previ", "($2", "12", "3 o". The second reason is shortened inside the digest itself ("It is missing a
  feature I…"). And this is the one place where the product shows what lands in the inbox every Monday:
  OpenMargin prints it on its receipt; here Stamp's slip, Harbor's buoy and Pulse's monitor are absent and all
  three themes show the same grey `<pre>`.
- Fix (`src/app/(app)/alerts/page.tsx:74`, digest text builder in `src/lib`): render the preview through the
  theme's receipt rows (`src/themes/receipt-rows.tsx`, as /why does): label, value, change per line, the three
  reasons, a rule and the subject as the footer. Keep the plain text behind a "Plain text, as sent" disclosure
  with `white-space: pre-wrap`. In the plain text use at most 34 columns so it fits a phone, and do not
  shorten the reason labels.

## P2

### 5. The Why receipt subtracts where it looks like it adds
- `c-why-receipt-signs.png`. "Net churn before $16,544", then eight effects that are mostly red and negative
  (sum -$4,540), then "Net churn now $21,084". Read top to bottom, 16,544 - 4,540 is not 21,084; the reader
  has to work out that a negative effect raises churn. OpenMargin's receipt adds as printed. Fix
  (`src/app/(app)/why/page.tsx`, receipt rows): print the effect on churn with its real sign and keep the
  colour for the meaning ("+$1,782" in red, "-$651" in green, total "+$4,540"), or name the column "Effect on
  MRR kept" and print "Net churn now = before - effect" as the rule line.

### 6. The digest says 1,715 customers are at risk; the At risk page says 232
- `alerts-stamp-light-1440.png` ("At risk now 1,715 customers 19 high"), `at-risk-stamp-light-1440.png`
  (At risk 232, Watch 1,483). The digest still counts the watch list. Fix (digest builder): "At risk now 232
  customers, 19 high ($2,683 MRR)".

### 7. In the read-only demo a checked box looks like an unchecked one
- `c-demo-checkboxes.png` (left demo, right a real install). All toggles on /alerts, /recovery, /emails and
  the editor are pale grey with a white tick, so the five alert rules look switched off. Fix
  (`src/app/globals.css`, read-only scope): `input[type=checkbox]:disabled:checked` keeps the ink fill at
  full opacity with `cursor: default`; only the unchecked box is pale.

### 8. Alert rule cards: "Email" drops alone to a second line; one empty slot
- `alerts-stamp-light-1440.png`. In three of five cards the row is "[250] per month [x] Slack" and "Email"
  wraps under the number field; in "Save rate dropped" at 1024 both fit, so cards differ. Five cards in two
  columns leave a hole beside "Stripe event failed". Fix (`src/components/platform-forms.tsx`): threshold on
  its own line, "Slack" and "Email" together on the next; make the fifth card span both columns or move
  "Also post the weekly digest to Slack" into that slot.

### 9. At risk: fifteen rows in a row are the same; on phones every reason is cut
- `c-at-risk-rows.png`. Rows 3 to 17 all read "Payment failing (1 open invoice) · Card on file has expired",
  score 70. At 390 the reason is one line cut at 156px, so 14 rows read "Payment failing (1 open in…". Fix
  (`src/lib/demo/*`): mix the signals of the top 30 (expiring card, pause ending, downgrade, tenure). Phone
  (`src/app/(app)/customers/page.tsx`): show the first signal in full and "+2" for the rest.

### 10. Error and decline texts are cut with room to spare
- `x-datahealth-failed-stamp-light-1440.png`: on the Failed filter the error is cut at 52ch ("Stripe did not
  answer in 10 s (POST /v1/invoices/in_1QdemoA7/pay). The…") although this is what one came to read.
  `recovery-stamp-light-1440.png`: "Your card does not support this type of purcha…" at 34ch beside 200px of
  blank. Fix: let both wrap to two lines (`wrap: true`), or drop the `max-w-[..ch]`.

### 11. At 1024 the chart comes before the slip, buoy or monitor
- `overview-stamp-dark-1024.png`, `overview-harbor-light-1024.png`. The signature object starts 500px down;
  in Harbor the KPI column ends 250px above the buoy's bottom edge. Fix (`src/app/(app)/page.tsx`): keep the
  hero first below `xl`, and give the KPI grid `content-between` or a fourth row so both columns end together.

### 12. API & MCP: a 300px blank under the REST panel; JSON breaks inside strings
- `developers-stamp-light-1440.png`. The left panel is stretched to the height of the MCP column. Snippets
  wrap as `"/path/to/openretain/bin/openretain-` / `mcp.mjs"`. Fix: `items-start` on the grid and move the
  curl box up beside the table; `white-space: pre` with a sideways scroll inside JSON boxes only.

### 13. Feedback: theme labels cut at a fixed 144px
- `feedback-stamp-light-1440.png`. "Switching to anoth…", "Business closed or ch…" at 1440 with a 500px bar
  beside them. Fix (`src/app/(app)/feedback/page.tsx`): label column `max-content` up to 220px.

### 14. Small things
- Data health: nine checks in two columns leave an empty bordered cell (`data-health-stamp-light-1440.png`);
  let the last one span both columns.
- Cancelled state says it twice: "It stays active until the end of the billing period." and "Active until
  Jan 5, 2027" (`cancel-6-canceled-pulse-light-1440.png`); print the date in the sentence.
- Overview at 1440: the Offers panel ends well above "Why customers cancel" beside it
  (`overview-stamp-light-1440.png`); `items-stretch`.

## Compared with OpenMargin

- Typography, spacing, colour: on par in all three themes and both modes.
- Signature object: on par on Overview, Why and sign-in. Behind on Digest & alerts (item 4).
- Charts: on par. The separate recovered strip is cleaner than round 2.
- Tables: on par on the old pages. Behind on the three new ones (items 1 to 3).
- Empty and first-run states: on par, including the new pages (`fresh-alerts-stamp-light-1440.png`,
  `fresh-data-health-pulse-dark-1440.png`, `fresh-developers-created-stamp-light-1440.png`).
- Cancel flow: better than the reference has anything to compare with; steady card, clear end states.
- Phones: on par except the digest preview and the tokens table.

## What was run

- Worktree `/home/user/forge/review-wt` at ac0ddfd. First `npm run build` failed in the type check
  (`packages/react/tsup.config.ts: Cannot find module 'tsup'`): the worktree's copy of `node_modules` was older
  than `package.json`. I added the missing packages from the main checkout's `node_modules` (copy without
  overwrite, no source file touched); the build then passed. A fresh `npm ci` would not have this problem.
- Demo on 127.0.0.1:3570 (`DEMO=true`, own data dir), fresh non-demo install on 3571 (`ADMIN_PASSWORD`,
  `APP_SECRET`, own data dir, no seed). Both stopped by PID; both ports answer nothing now.
- Playwright from `/opt/node-tools` with `/opt/pw-browsers/chromium`; theme and mode through the two cookies.
- 456 full-page shots (19 pages x 3 themes x 2 modes x 4 widths) with per-page measurements: no sideways page
  overflow, no console errors (only the 404 page's own 404), every clipped or scrolling box listed.
- Tooltips: 255 hovered at 1440/1024/390 in 3 themes, box and stacking checked, focus and Escape.
- Heartbeat edges; 7d/90d/12m/empty range on Overview, Why, Failed payments in 3 themes at 3 widths;
  language tabs at 4 widths; clipped fields on 8 pages at 4 widths.
- Cancel flow through Preview: six steps in Stamp light/dark, Harbor light, Pulse light/dark at 1440 and 390,
  colours and card position read from the page; `/flow/<bad id>`; `/u/done` in four states.
- Keyboard: up to 70 tab stops on Overview, Why, Data health, API & MCP, Digest & alerts in 3 themes.
- Fresh install: sign-in, wrong password, the three new pages empty, a token created (shown once, with copy
  boxes), Overview and Why empty, at 1440 and 390.
- Data health filters Failed / Ignored and page 2.
- Numbers re-added: 106 + 210 + 23 = 339 attempts; 106 of 316 = 33.5%; 27,775 - 6,691 = 21,084 net churn;
  the eight receipt effects sum to -4,541 (shown -4,540); 37 of 58 = 63.8%.
- OpenMargin compared from `docs/images` (overview, profit-change, digest, setup); not run.

Not covered: Safari and Firefox; real touch devices; the DE cancel flow; Replay and "Send a test" on a real
install (no Stripe events or mail key there); screen-reader output; 2FA and invitation pages (unchanged since
round 2).
