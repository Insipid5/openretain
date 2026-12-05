# A/B tests, adaptive offers and save durability

OpenRetain has two ways to find the offer that keeps the most revenue: **A/B tests** between whole flows, and
**adaptive offers** inside one flow. Both learn from your own cancel flows only. This page explains how each decides,
how long a save has to last before it counts as kept, and how much traffic each needs.

## A/B tests

Two active flows on the same segment are an A/B test: each customer gets one of them by the flows' weights. The Cancel
flows page compares their save rates (saved ÷ (saved + cancelled); abandoned visits are not decisions) with a
two-proportion z-test, and names a winner at about 95% confidence (|z| ≥ 1.96) once both flows have at least 20
decisions. Until then it says which flow is ahead and about how many more decisions it needs.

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

The adaptive sampler and the "MRR kept" column start from the assumption that a save keeps its MRR for 12 months. Once
20 saves are 90 days old, the survival observed for that kind of offer (discount, pause, plan switch, longer trial)
replaces part of that assumption: the expected share of the next 12 months a save stays (from the survival at 30, 90 and
180 days, with the 90→180 day rate carried on to a year) is blended with the 12-month assumption, weighted by the number
of saves against a prior of 20. With 20 observed saves the result sits halfway between the two; with 200 it is mostly
what you observed. A discount whose saves tend to leave when it ends therefore earns less than its take rate suggests.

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
