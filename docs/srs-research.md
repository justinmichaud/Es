# SRS retune research (Spanish A2-B1 app)

**Sources actually opened (WebFetch succeeded):** only https://github.com/open-spaced-repetition/awesome-fsrs/wiki/ABC-of-FSRS (reasonable desired retention 70-97%; FSRS claimed 20-30% fewer reviews than SM-2 for equal retention, "grain of salt"; higher retention = more reviews). Every other WebFetch (docs.ankiweb.net, PubMed, gwern.net) failed: host not in the session's network allowlist.
**Read only as WebSearch result summaries (not the papers themselves):** Cepeda 2006 (pubmed 16719566), Cepeda 2008 (pubmed 19076480), Karpicke & Roediger 2007 (gwern/wustl listings), Bahrick 1993 (digitalcommons.fiu.edu/psychology_fac/50), Kang 2016 (abstract only), Anki deck-options manual (via search excerpts of docs.ankiweb.net), SM-2 (Mnemosyne list, code mirrors), Anki FSRS FAQ and forum, Pan & Lovelett 2019 / Pan 2024, Brunmair & Richter 2019, Kim & Webb 2022 (titles/abstracts via search). Anything labelled [memory] or [judgment] is not sourced.

## Findings

1. **Gap vs retention interval.** Cepeda 2006 (317 experiments): the best inter-study gap grows with the retention interval. Cepeda 2008 (1,350+ people, gaps to 3.5 months, tests to 1 year): the optimal gap is ~20-40% of a 1-week retention interval but ~5-10% of a 1-year one. Too-short gaps cost more than too-long ones, so err long. Ladder implication: for retention of weeks to months, first gap ~1 d and later gaps ~10-20% of the target horizon are in the ridge.
2. **Expanding vs equal.** Karpicke & Roediger 2007: expanding helped at 10 min, equal spacing won at 2 days; the key is delaying the first retrieval so it is effortful. Later work (Karpicke & Roediger 2010, texts) found spacing pattern mattered little. So a modest expansion is fine; the first gap matters most, and exact ratios are not critical.
3. **Long-term.** Bahrick 1993: foreign vocabulary relearned at 14/28/56-day gaps slowed training slightly but gave substantially better retention years later. Longer gaps beat shorter even at a cost of more initial errors.
4. **Kang 2016:** spaced review improves retention and transfer cheaply (abstract only; no parameters).
5. **Anki/SM-2/FSRS.** Anki defaults (search excerpts of the manual): learning steps 1 m, 10 m; graduating interval 1 d; relearning step 10 m; leech threshold 8 lapses, action suspend. SM-2: intervals 1 d, 6 d, then x EF (start 2.5, floor 1.3); quality <3 restarts the sequence. FSRS default parameters give about 2-4 d after Good on a new card (forum reply, not a doc); target retention 0.9 is Anki's default [memory]; lapses cut stability and raise difficulty rather than fully resetting (Anki FAQ excerpt). Anki's lapse "new interval" default of 0% (reset) [memory].
6. **Grammar.** Interleaving beat blocking for L2 grammar: Pan & Lovelett 2019 (Spanish preterite/imperfect), Pan 2024 (Romance tenses, similar and dissimilar), Nakata & Suzuki 2019, Suzuki 2022. Brunmair & Richter 2019: benefit is largest when categories are similar, i.e. confusable contrasts. Kim & Webb 2022: spacing helps L2, but little work compares spaced grammar specifically.

## Workload arithmetic

Steady state: **daily load = r x N(A) x (1+L) + r**, where r = new cards/day, N(A) = scheduled reviews a card has had by age A (A ~ 1400/r days to finish introducing the deck), L = lapse overhead (extra relearn reviews per scheduled review).
Ladder 10 min, 1, 3, 7, 16, 35, then x2.2 gives reviews at ages 0.007, 1, 4, 11, 27, 62, 139, 308 d: N=7 by day ~200 (r~7). Lapse rate 10-20%, each lapse costing ~2 extra presentations (drop 2 boxes plus in-session return) gives L~0.25-0.4 (use 0.3).
Budget: 30 min / 25 s = 72 cards (mixed with 12 s vocab cards ~90). Solve r = B / (N(1+L) + 1) = 72 / (7x1.3+1) = **7/day** (vocab-heavy mix up to ~9).
Check current scheduler: 25% new of ~75 cards = ~19 new/day; load at saturation ~19 x 9 = 170/day, 2.4x the budget. Backlog builds by weeks 3-6 (N(40)=5: 19x5x1.3 = ~125/day).
At 7/day the deck is introduced in ~200 days; peak load ~72, then declines.

## Recommended parameters

| Parameter | Value | Justification | Confidence |
|---|---|---|---|
| Ladder (days) | in-session ~10 min step, then 1, 3, 7, 16, 35 | Matches Cepeda ridgeline (first gap ~1 d, later gaps ~10-20% of months-long horizon); FSRS/SM-2 first intervals of 1-4 d agree. Current ladder is fine; the problem is intake. | Medium-high |
| Growth after last step | x2.2, cap 120 d | SM-2 x2.5 is more aggressive; 2.2 is slightly conservative for a 70-90% retention target; cap is [judgment]. | Low-medium |
| New cards/day | 7 (range 6-9), hard cap 10 | Formula above; fits 30 min at ~25 s with 10-20% lapses. | Medium (depends on measured seconds/card) |
| Backlog rule | Stop new when due >= 72 (daily budget); resume when due <= 54 (75%). If due > 1.5x budget, serve most-overdue first and put no new cards | Reviews, not new cards, produce retention. Anki-style limits are the analogy [memory]. Thresholds are [judgment]. | Medium on the rule, low on numbers |
| Lapse rule | Drop 2 boxes (min box 1 d), return after 3-5 cards, second miss in session returns again after ~10 min | Cepeda: too-short gaps hurt, but a full reset (SM-2/Anki) wastes progress; FSRS reduces rather than zeroes stability. Partial drop is a compromise. | Medium |
| Leech rule | 4 lapses across >=2 separate days (Anki: 8, suspend). Action: flag, show mnemonic/explanation, pause 7 d, re-add as a new simpler card, then cap its box at 3 | Anki's 8 is long for a 70-card/day budget; 4 is [judgment]. Leeches cost review time disproportionally. | Low |

## Same-session relearning
No source I opened tests this directly. Anki's 10 min relearning step and Karpicke's delayed first retrieval imply: return after 3-5 cards (a few minutes) rather than strictly "within 4"; a second failure goes to the 10 min mark. Same-day repeats give short-term not long-term benefit [Karpicke & Roediger 2007, via summary], so they should not count as a box promotion. Confidence: low-medium.

## Cloze grammar vs vocabulary
Interleave confusable grammatical contrasts (preterite/imperfect, ser/estar, subjunctive/indicative) in the same session rather than blocking by topic (Pan & Lovelett; Brunmair & Richter). Vocabulary meaning cards are cheaper (~12 s) and can have a slightly higher daily share without budget risk.

## Open questions
- Whether the optimal gap for sentence cloze (production of a form) matches word-pair recall data; most studies use word pairs or facts.
- Exact gaps for A2-B1 horizons: Cepeda's 5-10% ratios are for 1-year tests and no study here is matched to this learner's horizon.
- Measure real seconds/card and lapse rate, then re-run r = B / (N(1+L)+1).
- Leech and backlog thresholds are unvalidated judgments;
