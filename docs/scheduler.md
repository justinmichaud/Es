# Review scheduling

Leitner boxes (`src/srs.js`). Correct: next box. Wrong or marked misspelled: back two boxes, due immediately, and shown again after about 4 other cards.

| box | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|---|
| wait | 10 min | 1 d | 3 d | 7 d | 16 d | 35 d | 77 d | 120 d |

"Mastered" = box 4 or higher.

## Sized for 30 minutes a day

At roughly 25 s per card, 30 minutes is about **72 cards**. Unlimited new items would bury a learner in reviews, so intake is throttled:

* `NEW_PER_DAY = 15` new items per day;
* no new items while 40 or more cards are already due;
* when the cap is hit the app says so, and "Learn new items anyway" overrides it.

`tools/simulate-srs.mjs` simulates the real scheduler (assumptions: recall = exp(−Δt/S), initial S 6 days, ×2.4 on a correct answer, ×0.4 on a miss, 25 s/card). Results: unlimited intake leaves ~1,200 due by day 75 with 6–13% recall; 7 new/day with a 72 backlog gives ~90% recall but leaves time unused; **15/day with a 40 backlog fills the 72-card session with ~84–86% recall and introduces the deck in about 170 days.**

## Caveats

* The intervals and the simulation's memory model come from research summaries (the research agent read only one source page in full), not from measuring this learner. The research suggested 7 new/day; 15 is my choice from the simulation, to use the full 30 minutes.
* Each attempt logs seconds taken and result, so real seconds-per-card and miss rate can be measured later; because schedules are derived from the log, retuning the constants re-schedules everything.
* Not built: leech handling (extra drilling for items missed 4+ times) and hysteresis on the new-item cap.
