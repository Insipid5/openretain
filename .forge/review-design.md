# OpenRetain v2 WP1: design review (commits 766d03c..d83e3e7)

## Verdict

**Not at OpenMargin level yet. Fix 1 P0 and the first ten P1s before calling WP1 done.**

The shell, the Overview composition, the slip/buoy/monitor signatures, the customer timeline, the 404 and the
survey step of the cancel flow are good and clearly in the OpenMargin family. Harbor is the most finished theme.
What keeps it below the bar: the page header breaks on every laptop narrower than 1280px, the default Stamp theme
uses one red for brand, primary action, "cancelled" data and destructive action, the main chart is a barcode at
demo volume, tables are squeezed into a 716px column next to 1,100px of empty space, money is formatted three
different ways in one column, and the public demo is full of dead ends (nothing connected, no members, grey
"Read-only" buttons, a 12m range that is 75% empty).

Counts: P0 = 1, P1 = 17, P2 = 12

Screenshot paths are relative to `.forge/review-design/`. Names: `<page>-<theme>-<mode>-<width>.png`,
`cancel-<n>-<step>-<theme>-light-<width>.png`, extra states `x-*.png`, overview sheet `contact-sheet.png`.

## P0

### 1. Page header collapses between 1024px and about 1280px
- Page: every page with a date range (Overview, Feedback, Failed payments); worst on Failed payments.
- Screenshots: `x-overview-1024.png`, `x-recovery-1024.png`, `x-overview-1100.png`, `x-recovery-1100.png`, `x-recovery-1280.png`
- Wrong: `PageHeader` switches to `lg:grid-cols-[minmax(0,1fr)_auto]` at 1024px. The controls column (date label +
  5 segments + Export CSV) is about 580px and never shrinks, so the description gets what is left: about 80px at
  1024 (one word per line, 13 to 16 lines), 159px at 1100 (measured: 96 to 154px tall), 339px at 1280 (4 lines on
  Failed payments). "Failed payments" itself wraps to two lines. Overview also scrolls sideways by 46px at 1024.
  This is the first thing anyone on a 13" laptop or a split window sees.
- Fix (`src/components/shell/page-header.tsx`): stack until `xl` and give the text a floor:
  `grid gap-y-4 xl:grid-cols-[minmax(28rem,1fr)_auto] xl:items-end`; below `xl` the controls sit on their own row
  under the description (`justify-start`). Drop the mono date label below `xl` (the active preset already says
  it) or move it into the Custom button. Find the 46px overflow at 1024 (likely the slip column's fixed width in
  the Overview grid; use `minmax(0,370px)`).

## P1

### 2. Stamp: one red means brand, primary action, "cancelled" and "destructive"
- Page: all Stamp pages; cancel flow.
- Screenshots: `overview-stamp-light-1440.png`, `cancel-3-offer-stamp-light-1440.png`, `cancel-5-confirm-stamp-light-1440.png`
- Wrong: the sidebar is solid #A8261E, the chart's "Cancelled" bars, the negative deltas and the Cancelled badges
  are the same red, and in the customer flow "Continue", "Accept offer" (the good outcome) and "Cancel
  subscription" (the destructive one) are identical red buttons. The offer box is a pink panel with a dashed red
  border: it reads as an error alert, not a gift. OpenMargin keeps blue for brand and red only for loss.
- Fix (`src/themes/tokens/stamp.css`, `globals.css` `.flow-*`): keep the stamp red for the stamp mark, the nav and
  the 4px card top only. `--primary` in the flow = ink (#1f1a14), as the admin already does; `.flow-btn-danger`
  keeps red; `.flow-offer` background = paper with an ink or green border and the green "saved" colour for the
  eyebrow. In charts make Cancelled a muted ink/grey-brown (as Harbor does) so red is not both brand and bad news.

### 3. "Day by day" chart is unreadable at demo volume
- Page: Overview (all themes).
- Screenshots: `overview-stamp-light-1440.png`, `overview-stamp-light-390.png`, `overview-7d-stamp-light-1440.png`
- Wrong: daily counts are 0, 1 or 2, drawn as 3px grouped bars: a barcode. The Y axis runs to 4 when the maximum
  is 2, so half the plot is empty. "Payments recovered" is a smoothed dotted curve through integer counts: it
  draws humps and plateaus between days that mean nothing. On mobile the bars are hairlines.
- Fix (`src/components/charts/daily-chart.tsx`): stack saved + cancelled in one bar per day (`stackId`), raise
  `maxBarSize` to about 28, `domain={[0, 'dataMax']}` with integer ticks, bucket by week when the range total is
  under about 3 per day, and draw recoveries as small dots or a `type="stepAfter"` line, not a curve. Consider
  MRR saved vs lost per day as the default series: money gives the chart a shape, as OpenMargin's profit bars do.

### 4. The 12m range is three quarters empty; 90d has no comparison
- Page: Overview `?range=365`.
- Screenshot: `overview-12m-stamp-light-1440.png`
- Wrong: demo data starts in September, so the 12m chart is a flat line until the last quarter and deltas say
  "no prior data". A visitor clicking the presets concludes the product is broken.
- Fix: seed 24 months of demo events (growing volume), so every preset has data and a previous period.

### 5. Overview: 1,100px of empty column under the slip, tables squeezed beside it
- Page: Overview.
- Screenshots: `overview-stamp-light-1440.png` (below y=950), `overview-harbor-light-1440.png`
- Wrong: the slip ends at about 920px; the right column continues for another 1,300px ("Why customers cancel",
  "Offers", "Latest cancel flows") while the left 370px is blank. The tables then have only 716px.
- Fix (`src/app/(app)/page.tsx`): keep slip + chart + KPI grid as the two-column hero, then close the grid and
  put the lower panels full width: "Why customers cancel" and "Offers" side by side (`lg:grid-cols-2`), "Latest
  cancel flows" full width. Or at minimum `lg:sticky lg:top-6` on the slip.

### 6. Tables wrap names, timestamps and reasons
- Page: Overview "Latest cancel flows", Failed payments "Payments".
- Screenshots: `overview-stamp-light-1440.png`, `recovery-stamp-light-1440.png`
- Wrong: "2026-12-03 / 19:00" breaks over two lines in mono; "Jonas / Nguyen", "Hana / Jensen", "Plan / switch"
  wrap; "Your card does not support this type of purchase." takes three lines, so rows are 80px tall and uneven.
  ISO timestamps are also the least friendly format available.
- Fix (`src/components/ui/data-table.tsx`): `whitespace-nowrap` on customer, date, offer and status cells; format
  dates as "Dec 3, 19:00" (year only when it differs); truncate the reason with `truncate max-w-[28ch]` and a
  `title`; give the tables the full width (item 5, item 9).

### 7. Money is formatted three ways in one column
- Page: Customers, Overview tables, Failed payments, slip.
- Screenshots: `customers-stamp-light-1440.png`, `overview-stamp-light-1440.png`
- Wrong: `$99.00`, `$249`, `€232`, `€92.00`, `$0.00` next to `$996` in the same right-aligned column: decimals
  appear only when cents are non-zero, so digits do not line up. EUR and USD rows are mixed under a header that
  says "in USD".
- Fix (`src/lib/format.ts`): one rule per context: tables always 2 decimals (or always 0), KPI cards 0 decimals
  above 100. Add `tabular-nums`. For other-currency rows show the native amount and a muted converted value, or a
  small currency chip, so the mix looks deliberate.

### 8. Customers: 200 rows, 12,045px, no pagination, odd column rhythm
- Page: Customers.
- Screenshots: `customers-stamp-light-1440.png`, `customers-stamp-light-390.png`, `x-customers-scrolled-1440.png`
- Wrong: the page renders all 200 demo customers (counted: 200 `tbody tr`, no pager). The table header is not
  sticky. "MRR" is right-aligned in the middle of the table, "Cancel flows" (right-aligned) sits 24px from
  "Last activity" (left-aligned), and the last third of the table is empty.
- Fix: 50 per page with a pager and "1 to 50 of 200" (`?page=`), `sticky top-0` on `thead`, explicit column
  widths (customer 30%, plan 16%, status 16%, MRR 12%, flows 10%, activity 16%), activity right-aligned.

### 9. Failed payments: email schedule crammed into a 400px side column
- Page: Failed payments.
- Screenshots: `recovery-stamp-light-1440.png`, `recovery-stamp-dark-1440.png`
- Wrong: each email card nests an icon + "Day" input column beside subject/body, leaving 240px: subjects are cut
  ("Reminder: update your card to kee"), bodies show two and a half lines with text clipped mid-line. The
  payments table beside it is squeezed (item 6). KPI sub-lines collide: "no prior data 3 payments"; "after 0 d"
  under Recovered reads like a bug.
- Fix: table full width; schedule below it as its own panel with the three emails side by side (`lg:grid-cols-3`),
  subject and body stacked full width, "Day" as a small inline field in the card header ("Email 1 · day 0"),
  `rows={6}`. Put the delta and the note on separate lines; "after 0 d" becomes "same day".

### 10. Harbor cancel flow: wave decoration runs through the footer text
- Page: cancel flow, Harbor.
- Screenshots: `cancel-2-picked-harbor-light-1440.png`, `cancel-3-offer-harbor-light-1440.png`, `cancel-4-saved-harbor-light-1440.png`
- Wrong: `.buoy-waves` (absolute, bottom 0, 56px high) is drawn across "Cancel flow by OpenRetain"; the scallops
  cut through the letters. This is the page an end customer sees.
- Fix (`src/themes/harbor/harbor.css`): put the waves behind and below the text: `z-index:0` with the card
  content `position:relative; z-index:1`, height about 22px, and add `padding-bottom: 28px` to `.flow-card` in
  Harbor; or drop the second wave row.

### 11. Login, dark mode: the "Sign in" button is cream on cream
- Page: /login (Stamp dark).
- Screenshot: `login-stamp-dark-1440.png` (compare `login-stamp-light-1440.png`)
- Wrong: the slip stays paper-coloured in dark mode but the button uses the dark-mode primary (cream fill, dark
  text), so the only action on the page has no visible shape.
- Fix: inside paper surfaces force the light tokens (`data-mode="light"` on the slip / `.paper` scope, as the flow
  page already does), so `--primary` is ink there.

### 12. Flow editor: the live preview follows the admin's dark mode; the real flow is always light
- Page: /flows/1 in dark mode.
- Screenshot: `flow-editor-stamp-dark-1440.png` (preview) vs `cancel-1-survey-stamp-dark-1440.png` (real)
- Wrong: the preview card is dark with a coral button; what customers get is the light card. It also says "Your
  app" instead of the configured brand name, although the real flow shows "Acme Analytics".
- Fix (`src/components/flow-editor.tsx`): wrap the preview in `data-theme={theme} data-mode="light"` plus the
  accent style, and pass the workspace brand name.

### 13. Flow editor: translations are a raw JSON textarea; the form is 3,764px with no navigation
- Page: /flows/1.
- Screenshots: `flow-editor-stamp-light-1440.png` (bottom), `flow-editor-stamp-light-390.png` (5,995px)
- Wrong: "Translations" asks the user to edit `{"de": {"title": ...}}` by hand in a 7-line box, after a polished
  form for everything else. The page is one long column of five panels with no section index.
- Fix: language tabs (EN | DE | + Add) above the "Texts", "Survey answers" and "Offers" panels that switch which
  locale the same inputs edit; keep JSON behind "Edit as JSON". Add a small sticky section nav (Basics, Who sees
  it, Texts, Answers, Offers) above the form.

### 14. The public demo is full of dead ends
- Page: Connections, Install, Team, Account, every form.
- Screenshots: `connections-stamp-light-1440.png`, `install-stamp-light-1440.png`, `team-stamp-light-1440.png`, `account-stamp-light-1440.png`
- Wrong: Connections shows Stripe, Slack and Webhook all "Not connected" and Install shows red "API key: missing"
  / "Webhook secret: missing" while the sidebar says "Last Stripe webhook 2 days ago" in green. Team is "No
  members yet", Account is one grey sentence. Every form ends in a grey "Read-only" button (up to three per page).
- Fix: in demo mode render the connected state (masked `rk_live_••••4f2a`, "Connected · last event 2 days ago"),
  seed three demo members (owner, admin, viewer) with role badges, hide Account from the demo or show a sample
  profile, and replace the per-form "Read-only" buttons with one slim banner under the page header ("Read-only
  demo. Deploy your own copy" + link), as OpenMargin's Today page does.

### 15. Cancel flow end states: a paragraph set as a headline, no detail, no way out
- Page: cancel flow "saved" and "cancelled" (all themes).
- Screenshots: `cancel-6-canceled-stamp-light-1440.png`, `cancel-6-canceled-stamp-light-390.png`, `cancel-4-saved-stamp-light-1440.png`
- Wrong: "Your subscription is cancelled. It stays active until the end of the billing period." is one centred
  serif H1 over three or four ragged lines. The saved state says only "Done. Thank you for staying with us.":
  not what was applied or when the next charge is. Neither state has a close or "Back to <app>" button (the X
  disappears on the last step).
- Fix (`src/components/cancel-flow.tsx`): split into title + body ("Your subscription is cancelled" / "It stays
  active until Jan 4, 2027."); saved state lists the offer ("30% off for 3 months · next charge $69.30 on
  Jan 4"); add one primary "Done" button that fires the close event; use `text-wrap: balance` on `.flow-card h1`.

### 16. Feedback: duplicate quotes on the first screen, uneven cards, half-empty Themes panel
- Page: Feedback.
- Screenshot: `feedback-stamp-light-1440.png`
- Wrong: "The app was slow and had bugs with large accounts", "Missing a HubSpot integration we need" and
  "Switching to a competitor that our new CTO prefers" each appear twice under different names within the first
  seven cards: it looks like fake data. Card footers wrap differently left and right, so the two columns drift.
  The Themes panel is stretched to the height of Survey answers and is two thirds empty.
- Fix: at least 25 distinct seed answers; card footer as two fixed rows (who · reason · date / badges) so every
  card has the same height; `items-start` on the top grid, or give Themes a count bar per theme to fill it.

### 17. Empty states are bare grey sentences; an empty range looks broken
- Page: Overview with no data (what a new self-hoster sees first), Customers/Feedback search, Team.
- Screenshots: `x-overview-empty-1440.png`, `x-customers-empty-1440.png`, `x-feedback-empty-1440.png`
- Wrong: empty Overview shows a 0-to-4 axis with a flat dotted line, eight cards saying "no prior data", "$0.00",
  a lone dash for rates, and on the slip a bold "no prior data vs previous 31 days". Empty tables are one 12px
  line ("No customers match.") in a tall blank panel.
- Fix: an `EmptyState` component (icon, title, one line, action) used everywhere; on a workspace with no events
  replace the hero with a "Waiting for your first cancel attempt" card linking to Install and Preview; hide the
  delta row when there is no previous value; no axis without data.

### 18. No favicon or app icon
- Page: all. `/favicon.ico`, `/icon.svg`, `/apple-touch-icon.png` return 404; the HTML has no icon link; the
  console logs a 404 on first load.
- Fix: `src/app/icon.svg` (the check-in-circle mark on the theme red) and `apple-icon.png`.

## P2

### 19. KPI labels that wrap push the number down
- `overview-stamp-light-1440.png`: "Payments recovered" wraps, so $1,574 sits 15px lower than its neighbours.
  Fix: `min-h-[2lh]` on the label row, or shorten to "Recovered".

### 20. Dark mode: eight cream cards and the slip glare against near-black
- `overview-stamp-dark-1440.png`, `recovery-stamp-dark-1440.png`. Same idea as OpenMargin, but the paper here is
  lighter and there are more cards; the notch cut-outs show as black blobs on the card edges. Fix: dim the dark
  paper token by about 8% and match the notch fill exactly to `--bg`.

### 21. Cancel flows: "No clear winner yet" twice, with z-score jargon
- `flows-stamp-light-1440.png`. Badge and footer repeat each other; "(z = -1.63; 1.96 is about 95% confidence)"
  is not user language. Fix: footer "Discount first is ahead by 15 points; about 40 more decisions needed", z in
  a tooltip. The A/B loser column could be muted so the leader stands out.

### 22. Cancel card jumps up and down between steps
- `cancel-1-survey-*` vs `cancel-3-offer-*` vs `cancel-4-saved-*`: the card is vertically centred, so its top
  moves 120 to 185px per step. Fix: `.flow-page { align-items: start; padding-top: min(14vh, 140px) }`.

### 23. Pulse: details
- `overview-pulse-dark-1440.png`, `cancel-2-picked-pulse-light-1440.png`. The ECG line ends about 40px before its
  "dec 4" label; the mono hero reads "31 . 3%" (wide period: tighten `letter-spacing` or use the sans with
  `tabular-nums`); the small triangle on the flow card's top edge looks like a rendering glitch.

### 24. Install: code is clipped with no hint
- `install-stamp-light-1440.png`, `install-stamp-light-390.png`. `defer></` and the curl line are cut at the box
  edge. Fix (`src/components/ui/code-box.tsx`): `overflow-x:auto` with a right fade, or `white-space: pre-wrap`
  for the shell line.

### 25. Flow editor: the sticky save bar covers fields; in the demo it holds only a disabled button
- `x-editor-scrolled-1440.png`, `flow-editor-stamp-light-1440.png`. Labels ("Percent off", "For months") show
  through behind the bar. Fix: `pb-24` on the form, a top border and stronger shadow on the bar, hide it in demo.

### 26. Mobile "Offers" table drops the wrong column and wraps the label
- `overview-stamp-light-390.png`. "Plan / switch" and "Talk to / us" wrap while "MRR kept", the column that
  matters, is hidden. Fix: nowrap the first column; on mobile hide "Shown" and keep "MRR kept".

### 27. Two heading systems on one page
- `feedback-stamp-light-1440.png`. "All written answers (23)" is 22px serif with a mono count; panel titles are
  15px sans. Fix: one section-heading style (the panel title style), count as a muted badge.

### 28. Demo customer detail contradicts itself
- `customer-stamp-light-1440.png`. Status "Cancelled", MRR "$99.00", "Last change 2026-12-04" while the newest
  timeline event is 2026-10-13. Fix the seed; show MRR as "was $99.00" for ended subscriptions.

### 29. Failed payments description is three lines of prose
- `recovery-stamp-light-1440.png`. Fix: one sentence in the header, the rest into the Email schedule panel.

### 30. Survey and offer steps lack orientation and a concrete price
- `cancel-1-survey-stamp-light-1440.png`, `cancel-3-offer-stamp-light-1440.png`. No step hint; the offer says
  "30% less" but not "$99.00 → $69.30 a month". Fix: show the computed price when the plan amount is known.

### 31. Card-update result pages are tiny and anonymous
- `u-done-stamp-light-1440.png`, `x-flow-invalid-1440.png`. A 330px card with 12px text, no brand name, no
  button, on an otherwise empty 1440px page. Fix: reuse the flow card header (brand avatar + name), 15px body, a
  "Back to <brand>" or "Close" action.

### 32. Sidebar workspace card shows "USD · viewer"
- All pages. The role label reads oddly in a demo and the card has no chevron or affordance although it looks
  clickable. Fix: "USD · demo", or add the switcher chevron as OpenMargin does when it is a menu.

## What was run

- `npm run build` in the repo (passes; rewrites `.next`), then `DEMO=true DATA_DIR=<scratchpad> npx next start -H 127.0.0.1 -p 3440`.
- Playwright (Chromium 1243) via `require('playwright')`; theme through cookies `openretain-theme` / `openretain-mode`.
- 15 pages x Stamp light/dark x 1440 and 390; Overview at 7d and 12m; the six cancel-flow steps (Preview on
  /flows/1) in Stamp light/dark and Harbor/Pulse light at both widths; Overview + Settings in Harbor and Pulse
  light/dark; extra states (mobile nav, date popover, chart hover, empty searches, empty range, invalid flow
  link, widths 768/1024/1100/1280/1366 with measured description width).
- /login from a second, temporary non-demo server on 3441 (`ADMIN_PASSWORD` set, own data dir).
- No horizontal overflow at 1440 or 390 on any page; 46px at 1024 on Overview. Customers renders 200 rows.
- Both servers stopped. 153 PNGs in `.forge/review-design/`.

Not covered: the info tooltips (my selector did not open one), Harbor/Pulse on pages other than Overview,
Settings and the cancel flow, the invite and 2FA pages, real keyboard/focus review.
