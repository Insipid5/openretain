# A/B tests, adaptive offers, save durability and holdouts

OpenRetain has two ways to find the offer that keeps the most revenue: **A/B tests** between whole flows, and
**adaptive offers** inside one flow. Both learn from your own cancel flows only. This page explains how each decides,
how long a save has to last before it counts as kept, and how much traffic each needs. [Holdout groups](#holdout-groups)
measure what OpenRetain adds over doing nothing.

## A/B tests

Two active flows on the same segment are an A/B test: each customer gets one of them by the flows' weights. The Cancel
flows page compares their save rates (saved ÷ (saved + cancelled); abandoned visits are not decisions) with a
two-proportion z-test, and names a winner at about 95% confidence (|z| ≥ 1.96) once both flows have at least 20
decisions and enough decisions for the rates seen (below). Until then it says which flow is ahead.

**Too few to call.** A z-test can pass 1.96 by luck on a few dozen decisions. So the page also works out how many
decisions per flow a test of the save rates seen so far needs to find that difference 80% of the time (two-sided, 5%
level; the formula under "How much traffic they need", never fewer than 20). While either flow has fewer, the test is
marked **Too few to call**, names no winner, and says how many it needs and how many the smaller flow has. A difference
under one point is never called. The same check runs on the holdout panels (below).

## Adaptive offers

Mark a survey answer **Adaptive** and give it 2 to 4 candidate offers. For each customer the server picks one by
Thompson sampling: every candidate has a Beta belief about the share of a year's MRR it keeps per showing (a cancel
keeps 0, 30% off for 3 months keeps 92.5%, a 2-month pause 83%), one draw each, highest draw shown. Offers that do well
are shown more, and the others keep a small share while the data is thin. The flow page shows each candidate's numbers
and its chance of being best.

## Save durability

A save is only worth something if the customer stays. For every accepted offer OpenRetain checks the customer at 30, 90
and 180 days after the save:

- **still active**: no cancellation within that many days;
- **cancelled during the offer**: cancelled before the discount, pause or longer trial ran out;
- **cancelled after the offer ended**: the offer ran out (or had no end, like a plan switch), then they left.

Only saves that are at least N days old count for the N-day figure. The Overview shows "still active after 90 days"
for the workspace, the Cancel flows list shows it per flow, and each flow page shows all three horizons per offer.

The adaptive sampler and the "MRR kept" column start from the assumption that a save keeps its MRR for the whole
**value horizon**: 12 months unless an admin sets 3 to 36 under **Safety › Value horizon** (a shorter one suits a
product whose customers stay a few months; a change applies to decisions from then on). Once 20 saves are 90 days old,
the survival observed for that kind of offer (discount, pause, plan switch, longer trial) replaces part of that
assumption: the expected share of the horizon a save stays (from the survival at 30, 90 and 180 days, with the 90→180
day rate carried on past six months) is blended with the full-horizon assumption, weighted by the number of saves
against a prior of 20. With 20 observed saves the result sits halfway between the two; with 200 it is mostly what you
observed. A discount whose saves tend to leave when it ends therefore earns less than its take rate suggests. The Save
durability panel says which of the two it is using: "Assumed, not yet observed" or "Observed".

**Projected and realized.** "MRR saved" and "MRR per save" are projections: the monthly run rate still billed after
the offer, if the customer stays. "Revenue from saves, realized" on the Overview is what Stripe actually collected from
saved customers after the save, less refunds, until they cancelled.

## How much traffic they need

Both methods only learn from customers who reach the cancel flow, so the numbers below are in **decisions**: visits
that ended in a save or a cancellation. In practice nine of ten cancel attempts decide; the rest close the window.

### A/B tests: decisions to tell two flows apart

Decisions per flow to detect a difference in save rate from a baseline of 30%, at 95% confidence and 80% power
(n = (1.96 + 0.84)² × (p₁(1 − p₁) + p₂(1 − p₂)) ÷ (p₁ − p₂)²):

| Difference to detect | Per flow | Both flows | At 20 cancel attempts a month | At 40 a month |
|:---|---:|---:|---:|---:|
| 30% → 50% (+20 points) | 91 | 182 | about 10 months | about 5 months |
| 30% → 45% (+15 points) | 160 | 320 | about 18 months | about 9 months |
| 30% → 40% (+10 points) | 353 | 706 | over 3 years | about 20 months |
| 30% → 35% (+5 points) | 1,372 | 2,744 | not practical | not practical |

With 20 to 40 cancel attempts a month, an A/B test can find a big difference (a flow that saves half again as many) in
a few months, and cannot find a small one. Test bold changes (a different first offer, a pause instead of a discount),
not wording, and let the test run until the page names a winner.

### Adaptive offers: showings to settle on the better offer

Adaptive offers do not wait for a verdict: they shift showings toward the better offer as they go, so a slow start
costs little. Their traffic is per survey answer: if "It is too expensive" is 40% of answers, 20 cancel attempts a month
give that answer about 7 decisions a month.

In a simulation with two candidates, one taken 35% of the time and one 25% (each keeping 92.5% of a year when taken),
the sampler had the better offer in front:

| Showings of that answer | Better offer ahead | Share of showings it got |
|:---|---:|---:|
| 50 | 64% of runs | 62% |
| 100 | 75% of runs | 67% |
| 200 | 86% of runs | 74% |
| 400 | 91% of runs | 79% |

So at about 7 decisions a month for one answer, the sampler leans toward the better of two offers after about a year
(100 showings) and settles more firmly over the next one to two; at 40 cancel attempts a month it is twice as fast, and a
wider gap between the offers is faster still. Fewer candidates learn faster: start with two per answer, and put adaptive offers on
the answers most customers pick. Durability adds its own wait: the observed stay is used once 20 saves of a kind of offer
are 90 days old.

## Realized revenue per save

"MRR saved" is what stays billed right after an offer. The Overview's **Revenue from saves, realized** panel shows what
actually came in: every invoice Stripe reports paid (`invoice.paid`) for a saved customer after the save, less what
was refunded (`charge.refunded`), until the customer cancelled. The discount's cost is already in it (the invoices were
paid at the discounted price), and so is later churn (nothing counts after the cancellation). A customer saved twice
splits their payments between the two saves. It counts saves from the first payment OpenRetain recorded, so the figure
starts after you add the two events to the webhook endpoint, and it grows as saved customers keep paying.

## Holdout groups

A/B tests and adaptive offers compare offers with each other. A holdout answers a different question: what do
OpenRetain's offers and emails add over doing nothing? Set a share on the **Safety** page (0 to 50%; 10% is a common
start):

- **Cancel attempts shown no offer.** Picked at random per cancel attempt. The customer answers the survey as usual and
  goes straight to the cancel confirmation. The **Cancel flows** page compares the share of attempts that did not end
  in a cancellation (saved, or left without cancelling) in each group.
- **Failed payments left to Stripe.** Picked at random per invoice. OpenRetain sends no recovery email, shows no
  payment banner and does not retry when a new card is added; Stripe's own retries continue. The **Failed payments**
  page compares the recovery rate in each group. A failure counts once it is settled or 30 days old, so a recent open
  one is not counted as lost.

Each panel shows both rates, the **lift** (the difference, in percentage points) and its **95% interval** (Newcombe's
interval for a difference of two proportions, which behaves well with small groups). The comparison starts with the
first item put in the holdout, so both groups cover the same weeks. Until the interval leaves zero, the panel says
there is not enough data to tell the groups apart. Next to the interval, a **Too few cases to call** warning stays up
while either group (in practice the holdout) has fewer cases than a test of the observed rates needs at 80% power, with
the number needed per group: an interval that leaves zero on a small holdout is a hint, not an answer.

How much data: with a 10% holdout and about 30% of the holdout not cancelling, an 80% chance of telling a 10-point
lift from zero takes roughly 1,900 cancel attempts in total (about 190 in the holdout); a 5-point lift takes about four
times as many. A larger holdout gets there sooner and costs more.

A holdout costs what OpenRetain would have saved or recovered for those customers, and the customers in it are real:
they are not shown a discount another customer would get. Keep it small, and turn it off once you have your answer.
**Incremental and attributed.** The Overview opens with the incremental result: the lift of each holdout comparison
with its 95% interval, all time. Everything below it is attributed: saves are every customer who took an offer and
recoveries every payment made after an OpenRetain email or card update, including customers who would have stayed or
paid anyway. Holdout cases are left out of the save rate, the recovery rate and the A/B and per-flow save rates (they
saw no offer and got no email, so they say nothing about what the flow did); they stay in the counts and in MRR lost,
because those customers really did cancel or pay.
