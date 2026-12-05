# OpenRetain v2: design review, round 2 (commit 3e0b924)

## Verdict

**Close, not there yet. Fix the 1 P0 and the 8 P1s before calling the design done.**

Round 1 is largely handled: 22 of 32 items are fixed, 9 partly, 1 not fixed. At 1440px in Stamp and Harbor the
product is now clearly in the OpenMargin family: the header no longer collapses, the chart has a shape, the
tables are full width with one money format, the demo shows a connected product, and the Stamp and Harbor
cancel flow is good from the first step to "Done".

What still keeps it below OpenMargin:

- the info tooltips ("how is this calculated") do not show at all in Stamp (the default theme) and Pulse, and
  are cut off in Harbor;
- every table hides its money or status column behind an unmarked sideways scroll at 1024px and on phones;
- Pulse got the least care: the monitor's heartbeat line stops at 57% of its width and its cancel flow still
  has the pink "error" offer box and one red for accept and cancel;
- "Why churn changed", the headline page of WP2, is a list that says each thing three times, where
  OpenMargin's equivalent is a receipt that adds up.

Counts: P0 = 1, P1 = 8, P2 = 18

Screenshot paths are relative to `.forge/review-design-2/`. Names: `<page>-<theme>-<mode>-<width>.png` (16 pages
x 3 themes x light/dark x 1440/1280/1024/390), `cancel-<n>-<step>-<theme>-<mode>-<width>.png`, extra states
`x-*.png`, a fresh non-demo install `fresh-*.png`, auth pages `login-*`, `invite-*`, `verify-*`, and annotated
crops `c-*.png`.

## Round 1 items

| # | Round 1 item | Status | Evidence |
|---|---|---|---|
| 1 | Page header collapses 1024 to 1280 | FIXED | 384 full-page shots, no sideways page overflow; header stacks at 1024 (`overview-stamp-light-1024.png`). New small issue at 12m, see 24 |
| 2 | Stamp: one red for brand, action, cancelled, destructive | PARTLY | Stamp fixed (ink primary, green offer box, tan "Cancelled"). Pulse flow untouched, see 5 |
| 3 | Day-by-day chart unreadable | FIXED | Stacked bars, integer axis, weekly buckets at 12m (`c-overview-ranges.png`) |
| 4 | 12m range empty, no comparison | FIXED | 12m has data and deltas |
| 5 | Empty column under the slip | FIXED | Lower panels are full width |
| 6 | Tables wrap names, dates, reasons | FIXED | At 1440. At 1024 the same tables now scroll sideways, see 3 |
| 7 | Money formatted three ways | FIXED | Tables always 2 decimals, EUR chip |
| 8 | Customers: 200 rows, no pager | FIXED | 50 per page, pager; header sticks at 1440 (measured top = 0 after scroll), not at 1024 as declared |
| 9 | Email schedule crammed | PARTLY | Three cards side by side, "same day". Bodies are still cut mid-line, see 9 |
| 10 | Harbor waves through the footer | FIXED | `cancel-4-saved-harbor-light-1440.png` |
| 11 | Login dark: cream on cream button | FIXED | `login-stamp-dark-1440.png` |
| 12 | Editor preview follows dark mode | FIXED | Light card with brand name in dark admin (`flow-editor-pulse-dark-1440.png`) |
| 13 | Translations as raw JSON, no section nav | PARTLY | Tabs and nav exist, but the tabs are disabled in the demo, see 6. Page is still 4,264px |
| 14 | Demo dead ends | FIXED | Connected state, three members, one banner |
| 15 | Cancel end states | PARTLY | Title and body split, offer detail, Done button. No end date (declared) |
| 16 | Feedback duplicates, uneven cards | FIXED | `feedback-stamp-light-1440.png` |
| 17 | Empty states | PARTLY | EmptyState everywhere and a welcome card on a fresh install (`c-fresh-install.png`). An empty range still shows the zero slip, see 12 |
| 18 | No favicon | FIXED | `/icon.svg` 200, `/apple-icon.png` 200, link tags present |
| 19 | KPI labels push the number down | FIXED | |
| 20 | Dark mode glare, notch blobs | FIXED | `overview-stamp-dark-1440.png` |
| 21 | "No clear winner yet" twice, z-score | FIXED | `flows-stamp-light-1440.png` |
| 22 | Cancel card jumps between steps | FIXED | Card top is 108px on all six steps (101px at 390) |
| 23 | Pulse details | NOT FIXED | Number fixed. The ECG line is worse (ends at 57%), see 4. Triangle left as is |
| 24 | Install code clipped | FIXED | Code wraps |
| 25 | Sticky save bar covers fields | FIXED | Hidden for the demo |
| 26 | Mobile Offers table | PARTLY | "MRR kept" is kept, but the table is 376px in a 356px box |
| 27 | Two heading systems | FIXED | |
| 28 | Demo customer contradicts itself | FIXED | "was $249.00", dates agree |
| 29 | Failed payments description | FIXED | |
| 30 | No step hint, no price | FIXED | Reason / Offer / Confirm and "$99.00 -> $69.30" |
| 31 | Result pages tiny and anonymous | PARTLY | `/u/done` fixed. `/flow/<bad id>` is still a bare 400px card, see 20 |
| 32 | "USD · viewer" | FIXED | "USD · sample data" |

## P0

### 1. Info tooltips do not show in Stamp and Pulse, and are cut off in Harbor
- Page: every page with an (i): Overview (10), Failed payments (4), At risk (2), Why churn changed (1).
- Screenshots: `c-tooltips-3-themes.png` (rows: KPI card, hero, right-edge card; columns: Stamp, Harbor,
  Pulse), `x-tip-kpi-hover-stamp-light.png`, `x-tip-kpi-focus-stamp-light.png`,
  `x-tip-recovery-last-harbor-light.png`, `x-tooltip-bad-why-stamp-light-1440-1.png`
- Wrong: hovering or tabbing to the (i) on a KPI card shows nothing in Stamp and Pulse; at most a 6px sliver
  above the card. Cause: the tooltip is a child of the card and the card clips it. Stamp's `.ticket` has a CSS
  `mask` for the notches (`src/themes/stamp/stamp.css:170`), Pulse's `.vital-card` and `.monitor` have
  `overflow: hidden` (`src/themes/pulse/pulse.css:14,77`), Harbor's `.buoy` has `overflow: hidden`
  (`src/themes/harbor/harbor.css:12`). The slip and buoy tooltips are cut on the left ("RR still billed..."),
  and in Harbor the right-most card's tooltip runs off the viewport (right edge at 1500px of 1440). At 390 the
  slip tooltip is positioned at x = -21 and y = -103. This is the "how is this number calculated" answer, on
  the first screen, in the default theme. Round 1 could not open one either.
- Fix (`src/components/ui/info.tsx`): take the tooltip out of the clipped box. Either render it with
  `position: fixed` and coordinates from the button's `getBoundingClientRect()` (small client component,
  clamp left to `8px .. innerWidth - 264px`, flip to bottom when top < 8px), or use the Popover API
  (`popover="hint"` plus anchor positioning with a fixed fallback). Do not rely on `left-1/2 -translate-x-1/2`.
  Add a Playwright check per theme: hover the first KPI (i), expect the tooltip's box to be inside the viewport
  and `elementFromPoint` at its centre to be inside it.

## P1

### 2. Tables hide their money and status columns behind an unmarked sideways scroll at 1024px and on phones
- Page: Failed payments, Overview (Offers, Latest cancel flows), Customers, At risk, Cancel flows, Team.
- Screenshots: `c-clipped-tables-1024-390.png`, `recovery-stamp-light-1024.png`, `overview-stamp-light-1024.png`,
  `at-risk-stamp-light-390.png`, `recovery-stamp-light-390.png`, `c-mobile-sheet.png`
- Wrong (measured, content width > box width): at 1024 Failed payments 931 > 694 (the Amount column is gone
  and the "Recovered" badge is cut to "Recovere"), Customers 909 > 694, Cancel flows 867 > 694, Offers
  452 > 336 ("MRR kept" gone, "Rate" cut). At 390: Customers 456 > 356, Cancel flows 536 > 356 (Save rate
  gone), Failed payments 446 > 356 (only name and status remain, with a stray "EUR" chip at the edge), At risk
  391 > 356 (every MRR reads "$299."), Team 406 > 356. Nothing shows that the table scrolls. Also at 1024 the
  "Read the feedback" link in "Why customers cancel" runs under the Offers panel (header 391 > 336).
- Fix (`src/components/ui/data-table.tsx`, page column definitions): make the tables fit instead of scroll.
  Failed payments: `hideOnMobile` for Failed and Emails, hide Why below `lg`, keep Customer, Status, Amount.
  Customers: hide Plan and Cancel flows below `lg`. Cancel flows: hide Weight and Who sees it on phones, keep
  Save rate. At risk at 390: drop the fixed widths so MRR fits. Where a scroll must stay, add a right-edge
  fade (`mask-image: linear-gradient(to left, transparent, #000 24px)` while `scrollLeft < max`). Overview
  (`src/app/(app)/page.tsx`): keep the two lower panels stacked until `xl`, and let the panel header wrap
  (`min-w-0` on the title, link on its own line).

### 3. "Why churn changed" says everything three times and has no signature piece
- Page: /why (all themes).
- Screenshots: `why-stamp-light-1440.png`, `why-harbor-light-1440.png`; reference
  `/home/user/openmargin/docs/images/profit-change-light.png`
- Wrong: each driver has a title with values ("Payment recovery rate 71.4% -> 66.1%"), then a sentence
  repeating them ("The recovery rate of failed payments fell 5.4 points (71.4% -> 66.1%)..."), and "In short"
  prints the same sentences a third time. Ten rows of this is a wall of text. The intro says "Green kept MRR,
  red cost it" but the losing bars are tan. The bar tracks are different widths (they end at 882px in rows 1 to
  5 and 896px in rows 6 to 10) because the track shares a row with the badge. Only one of six KPI cards has an
  (i). OpenMargin's same page is a receipt with Before / Now / Effect columns that add up to one big number;
  here the theme's signature object (slip, buoy, monitor) is absent from the page that explains the product.
- Fix (`src/app/(app)/why/page.tsx`): one row per driver as a table: label with kind chip, Before, Now, Effect
  per month (right-aligned, tabular), and one diverging bar from a shared zero line (green right, `--bad`
  left). Keep the sentence only in a tooltip or an expandable row. "In short" gets two sentences (net effect
  and the top driver). Put the net result in the theme's hero slot (`src/themes/*/slots`): "Churn cost $6,536
  more per month" on the slip, buoy or monitor, with kept and cost as its two lines.

### 4. Pulse: the heartbeat line on the monitor stops at 57% of its width
- Page: Overview, Pulse light and dark.
- Screenshots: `c-pulse-monitor-half-trace.png`, `x-pulse-monitor-settled-light-1440.png` (taken 2.5s after
  load, after the 1.6s sweep), `overview-pulse-dark-1440.png`
- Wrong: the trace ends in the middle of the plot while its axis runs from "nov 4" to "dec 4", so the
  signature element of the theme looks broken or stuck. Round 1 saw a 40px gap; with more data it is half.
  Cause (`src/themes/pulse/slots.tsx:67`, `pulse.css:54`): the reveal uses `stroke-dasharray: var(--len)` with
  a length computed in viewBox units, but the SVG is stretched (`preserveAspectRatio="none"`) with
  `vector-effect: non-scaling-stroke`, so dashes are measured in screen pixels and the path is longer than
  `--len`.
- Fix: drop the dash trick. Reveal the line with `clip-path: inset(0 100% 0 0)` -> `inset(0)` on the SVG (same
  1.6s), and leave the polyline undashed. Add an e2e check that the polyline's right edge is within 8px of
  the SVG's right edge after 2s.

### 5. Pulse cancel flow: the offer still looks like an error, and accept, done and cancel are the same red
- Page: customer cancel flow, Pulse.
- Screenshots: `cancel-3-offer-pulse-light-1440.png`, `cancel-5-confirm-pulse-light-1440.png`,
  `cancel-6-canceled-pulse-light-390.png`, `c-cancel-states.png` (bottom left)
- Wrong: round 1 item 2 was fixed for Stamp only. In Pulse the offer is a pink panel with a dashed red
  border and a red eyebrow, "Accept offer" and "Continue" are red, "Cancel subscription" is the same red, and
  the "Done" button after cancelling is red too. The small triangle on the card's top edge still reads as a
  rendering glitch.
- Fix (`src/themes/tokens/pulse.css`, `.flow-*` in `src/app/globals.css`): in the flow scope set
  `--primary` to ink (#0d1312) as Stamp does, keep red for `.flow-btn-danger` only, give `.flow-offer` the
  surface colour with the green border and green eyebrow used in Stamp and Harbor. Remove the top-edge beat
  or make it a full, clearly intended trace across the top border.

### 6. The language tabs and "Edit translations as JSON" are dead in the demo and for viewers
- Page: /flows/1.
- Screenshot: `c-editor-top.png` (Language EN | DE)
- Wrong: both tabs report `:disabled` and the JSON `<summary>` sits in the same disabled fieldset
  (`src/components/flow-editor.tsx:275`, `<fieldset disabled={readOnly}>`). A demo visitor sees "en · de" on
  the flow list and "Preview (de)", clicks DE in the editor, and nothing happens. The feature round 1 asked
  for cannot be seen by the people it is meant to convince.
- Fix: move the language tablist and the JSON `<details>` outside the disabled fieldset (they change the view,
  not the data); keep only inputs disabled. Add a demo e2e step: click DE, expect the Texts heading to read
  "Texts (DE)".

### 7. A headline number is cut to "$287,4..." on the 12-month range
- Page: Overview `?range=365`, Stamp at 1440 and 1024, Harbor at 1024.
- Screenshots: `x-overview-12m-stamp-light-1440.png`, `c-overview-ranges.png` (bottom left)
- Wrong: "Payments recovered" shows `$287,4...` (140px of text in a 131px card). A KPI card must never
  truncate its number.
- Fix (`src/themes/stamp/kpi-grid.tsx`, `src/components/kpi.tsx`): remove `truncate` from the value; size it
  with a container query (`font-size: clamp(22px, 13cqi, 30px)` on a `container-type: inline-size` card) or
  switch to compact notation above 6 digits ("$287.4k").

### 8. Text you are meant to read is cut off inside fields
- Page: Failed payments (email schedule), Lifecycle emails at 1024, flow editor.
- Screenshots: `recovery-stamp-light-1440.png` (bottom), `c-editor-texts.png`, `emails-stamp-light-1024.png`
- Wrong: the three recovery email bodies are 241, 146 and 165px of text in 127px boxes, so each ends
  mid-line ("Update your card here and we'll retry right"). In the editor, "Message after cancelling" shows
  "Your subscription is cancelled. It stays active" (497px in 283px) and the follow-up question is cut too;
  at 1280 four of seven text fields are cut. Subjects are cut at 1280 and 1024 ("Reminder: update your card to
  keep {bran"). In a read-only demo the visitor cannot even scroll comfortably to read them.
- Fix: `field-sizing: content` on these textareas (with `min-height: 6lh`, `max-height: 16lh`), or `rows` set
  from the line count. In `flow-editor.tsx` make "Message after a save", "Message after cancelling" and the
  follow-up question two-row textareas spanning both columns.

### 9. At risk lists 1,463 customers, 1,347 of them with one weak signal
- Page: /customers?view=at-risk.
- Screenshot: `at-risk-stamp-light-1440.png`
- Wrong: the page promises "the customers most likely to churn next" and then pages through 30 pages. Six
  customers are high risk and 110 medium; the other 1,347 are "watch". From row 9 on, 25 rows in a row read
  "Kept by a discount that ends Dec N · Tried to cancel N days ago" at score 40. The same chip is red on an
  amber-scored row. Names repeat on one screen (Liam Nguyen four times, Ines Weber three, Hana Haddad three),
  which makes the demo look generated.
- Fix (`src/app/(app)/customers/page.tsx`): default the view to score 25 and up (116 rows), with level tabs
  "High 6 · Medium 110 · Watch 1,347" that the KPI cards link to. Colour chips by the row's level, not by
  points. Seed (`src/lib/demo/*`): at least 60 first and 60 last names, and vary the risk mix so the top 50
  are not one pattern.

## P2

### 10. KPI cards without a delta keep an empty dashed footer
- `overview-stamp-light-1440.png` (At-risk revenue), `recovery-stamp-light-1440.png` (Still open). The
  dashed rule with nothing under it looks like missing data. Fix: put the sub-line there ("25 open
  invoices") or drop the rule when there is no delta.

### 11. Recovered payments are dots on the cancel-count axis
- `overview-stamp-light-1440.png`, `c-overview-ranges.png` (90d). The green dots sit inside the black
  "Saved" bars at y = 1 to 4 and turn to noise at 90 days. Fix (`src/components/charts/daily-chart.tsx`): a
  thin separate strip under the bars, or a third stacked segment, and hide the dots above 45 buckets.

### 12. An empty date range still prints the zero slip
- `x-overview-emptyrange-stamp-light-1440.png`. A dash for the save rate, bold "no prior data vs previous 31
  days", "0 kept of 0 decisions", eight cards of $0.00, and a chart titled "Day by day" with "per week" in the
  corner. Fix: reuse the fresh-install card for an empty range ("Nothing in Jan 1 to Jan 31, 2019" with a
  "Last 30 days" button), and derive title and unit from the same bucket value.

### 13. Lifecycle emails: uneven cards and a third date style
- `emails-stamp-light-1440.png`. Two cards end 220 to 290px above the third. "Recently sent" dates are sans
  ("Dec 4, 16:49") while Overview and the timeline use mono. Fix: move the per-card help text to the top
  under the title so the fields align, and use one date component.

### 14. Customer page: "Emails sent 0" above a timeline that shows an email
- `customer-stamp-light-1440.png`. The card counts only recovery emails; the timeline lists "Card-expiry
  email sent". Fix: count all emails and say "1 lifecycle · 0 recovery" in the sub-line.

### 15. Adaptive offers table: narrow, with jargon
- `c-editor-top.png`. The table is 780px in a 1,110px panel with 330px blank on the right; the header says
  "P(BEST)"; values read "98.1%" and "2%". Fix (`src/app/(app)/flows/[id]/page.tsx`): full-width table,
  header "Chance it is best", one decimal on both.

### 16. Flow editor: section nav has no active state; read-only fields look heavier than editable ones
- `c-editor-top.png`, `x-editor-scrolled-stamp-light-1440.png`. Fix: highlight the section in view
  (IntersectionObserver), and style `input:disabled` with the normal background, a lighter border and
  `cursor: default` when the page is read-only.

### 17. Keyboard focus: three gaps
- `c-focus-sidebar.png`, `x-focus-logo-stamp-light.png`. Stamp: the logo's focus ring is rgb(177,38,28)
  on the rgb(168,41,31) sidebar, so it is invisible (Harbor and Pulse are fine). The chart SVG is a tab stop
  with `outline: none` in all themes. There is no "Skip to content" link, so reaching the page takes 14 tabs.
  Everything else has a visible 2px ring. Fix: `--ring` inside the sidebar scope = the sidebar text colour;
  `tabIndex={-1}` on the chart or a ring on its panel; a visually hidden skip link in
  `src/app/(app)/layout.tsx`.

### 18. Sign-in errors appear under the button; the paper form says "SIGN IN" on other pages
- `x-login-error-stamp-light-1440.png`, `x-verify-error-stamp-light-1440.png`, `invite-stamp-light-1440.png`.
  Fix: error above the first field with `role="alert"`; eyebrow "FORM OR-2 · JOIN" and "FORM OR-3 · VERIFY".

### 19. Saved state repeats itself
- `cancel-4-saved-stamp-light-1440.png`. "30% off for the next 3 months · $99.00 $69.30 a month for 3
  months". Fix (`src/components/cancel-flow.tsx`): "30% off for 3 months · $69.30 a month instead of $99.00".

### 20. /flow/<unknown id> is still a bare card
- `x-flow-invalid-1440.png`, `c-result-pages.png`. No icon, no brand, 13px body, while `/u/done?state=invalid`
  now has all three. Fix: render the same result component.

### 21. Cancelled state has no end date
- `cancel-6-canceled-stamp-light-1440.png`. "Until the end of the billing period" (declared deviation). The
  pause offer already shows "No charges until Feb 4, 2027", so a date is expected here too. Fix: store
  `current_period_end` from the subscription webhook and print it.

### 22. Connections: half the page is empty
- `connections-stamp-light-1440.png`. Slack's short card sits beside Stripe's tall one and Webhook wraps
  under Stripe, leaving the right column blank. Fix: Stripe full width on top, Slack and Webhook side by side
  under it.

### 23. Pulse light is a light page with a black sidebar, black monitor and black sign-in page
- `overview-pulse-light-1440.png`, `login-pulse-light-1440.png`. The sign-in page is identical in light and
  dark except for the card. Fine as a choice for the monitor; the sign-in background should follow the mode.

### 24. 12m: "Export CSV" drops to its own row at 1440
- `x-overview-12m-stamp-light-1440.png`. The longer date label pushes the button down, so the header changes
  height between presets. Fix: hide the mono date label when a preset is active, or give the controls
  `flex-nowrap` and let the description shrink.

### 25. Slip and KPI grid repeat four numbers side by side
- `overview-stamp-light-1440.png`. MRR saved, save rate, cancel attempts and payments recovered appear on the
  slip and again in the first cards 20px away. OpenMargin's cards add metrics the receipt does not have (AOV,
  MER, CAC). Fix: swap the duplicates for average MRR per save, median days to recover, offers shown, win-backs.

### 26. "Talk to us": 11 accepted, $0.00 kept
- `overview-stamp-light-1440.png` (Offers). Reads as a bug. Fix: a dash with a tooltip ("counted when the
  customer is still subscribed 30 days later"), or count it.

### 27. Editor is still 4,264px tall (5,900px on a phone)
- `flow-editor-stamp-light-1440.png`. The nav helps; the offers and answers are still fully expanded. Fix:
  collapse each offer and answer to a one-line summary row that opens on click.

## Compared with OpenMargin

- Typography and spacing: on par at 1440 in Stamp and Harbor. The display serif, mono labels and 20px panel
  rhythm match the reference's discipline.
- Charts: on par for the daily chart. Behind on /why (item 3) and on Pulse's trace (item 4).
- Signature object: on par on Overview and sign-in; missing on /why, where the reference uses it best.
- Empty states: on par for a fresh install (`c-fresh-install.png`), slightly behind for an empty range.
- Motion: slip print, stamp hit and buoy rise are tasteful and respect `prefers-reduced-motion`; the Pulse
  sweep is the one that fails.
- Small screens and 1024px: behind. OpenMargin's tables keep their money column; these lose it (item 2).

## What was run

- Worktree `/home/user/forge/review-wt` at 3e0b924. `npm run build` failed with the symlinked `node_modules`
  ("Could not find the Next.js package", Turbopack does not follow the link), so I replaced the symlink with a
  real copy of the same folder; the build then passed. The copy is still there (see note below).
- `DEMO=true DATA_DIR=<scratch> npx next start -H 127.0.0.1 -p 3470`; a non-demo server on 3471 with
  `ADMIN_PASSWORD`, `APP_SECRET` and its own data dir. Both stopped by PID at the end.
- Playwright 1.63 from `/opt/node-tools` with Chromium 1243 (the repo's own Playwright wants build 1255, which
  is not installed). Theme and mode through the two cookies.
- 384 full-page shots: 16 pages x 3 themes x light/dark x 1440/1280/1024/390. No sideways page overflow and no
  console errors on any of them (other than the 404 page's own 404).
- Cancel flow through Preview on /flows/1: six steps in Stamp light/dark, Harbor light, Pulse light at 1440 and
  390, plus every other answer (pause, call, discount, no offer) and the free-text field; card top measured per
  step. `/u/done` in four states with and without brand, `/flow/<bad id>`.
- Tooltips: every (i) on eight pages hovered in four theme/mode pairs and at 390 and 1024, bounding boxes and
  clipping ancestors measured, close-up shots on hover and on keyboard focus.
- Keyboard: 34 tab stops on Overview, 30 on the editor, 16 on Customers in all six theme/mode pairs, computed
  outline per stop; focus shots of sidebar, range picker, table row and cancel flow.
- Inner overflow audit at 1440/1280/1024/768/390 on 14 pages: scroll containers, clipped inputs and textareas.
- Ranges 7d/90d/12m and an empty custom range on Overview, Why, Failed payments, Feedback; empty searches;
  page 2; chart hover; date popover; mobile nav; extra widths 768/1100/1366/1920.
- Non-demo server: sign-in in six theme/mode pairs, wrong password, 13 pages on a fresh install, invitation
  created and opened in five variants, joined as viewer, 2FA set up and turned on, `/login/verify` in five
  variants, wrong code, used invitation link.
- Headline numbers re-added from their parts: 100 kept of 307 decisions = 32.6%; 100 + 207 + 22 = 329
  attempts; 37 recovered of 56 closed = 66.1%. They agree across slip, cards, /why and Failed payments.
- OpenMargin compared from `/home/user/openmargin/docs/images/overview-light.png` and
  `profit-change-light.png`; I did not run it.

Not covered: Safari and Firefox; real touch devices; the DE customer flow (only the EN preview); the date
popover's keyboard handling; screen-reader output; Harbor and Pulse on the non-demo pages beyond Overview, Why,
Connections, Account and Team.
