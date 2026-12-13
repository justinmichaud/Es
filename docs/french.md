# Français · Paris (A1) – scope and choices

A second app (`/fr/`) built on the same engine as the Spanish app. Learner profile: native English speaker with good Spanish (B1), arriving in Paris. UI and explanations are in English; notes lean on Spanish (cognates and false friends). Level: **A1**, with a few A2 survival phrases where a tourist needs them.

## Focus (decided with the app owner)
1. **Ordering food and coffee**: café, boulangerie, restaurant, "je voudrais", quantities, the bill, paying, allergies, polite phrases.
2. **Signs and notices**: entrée / sortie, poussez / tirez, ouvert / fermé, complet, gratuit, interdit, défense de, horaires, "prochain départ", quai, billets, soldes…
3. **General high-frequency French** (a ~300-word core in three lists).
Paris is only the background. Marathon vocabulary was dropped except a handful of words (course, marathon, courir, dossard, médaille…) in "Common words 3".

## Content (`fr/data/`)
| Challenge | Type | Items |
|---|---|---|
| Café & restaurant | vocab | 71 |
| Café & restaurant in context | wordcloze | 39 |
| Signs & notices | vocab | 47 |
| Signs in context | wordcloze | 26 |
| Présent | cloze | 150 |
| Passé composé | cloze | 113 |
| Imparfait (easy) | cloze | 64 |
| Present · past · future | cloze | 82 |
| Common words 1 / 2 / 3 | vocab | 100 / 95 / 80 |
| Common words in context | wordcloze | 53 |

Ids start at 20001 (`tests/ids-fr.test.mjs` freezes them: ids are never removed, saved progress depends on them).

## Design choices
* **Cloze** items keep the infinitive in the blank. The answer is the full form: "suis allée", "avons mangé", "me lève". **Negated** answers contain the whole chunk ("n'ai pas pris", "ne mange pas") so the elision (n'/ne, j'/je) cannot give the answer away.
* **Agreement** is decided by the sentence (a name such as Sofia / Marc, "Tom et moi", "Léa et Anna"), never by guessing. "accord incorrect" is a distractor label.
* **Labels**: présent, passé composé, imparfait, futur proche, participe incorrect, mauvais auxiliaire, mauvaise personne, accord incorrect, mauvais verbe.
* In "Passé composé" the lure for state verbs (être, avoir, pouvoir, vouloir) is another person instead of the imparfait, because the imparfait is also natural there.
* In "Present · past · future" the *présent* is not offered as a lure for futur proche, because French uses the present for tomorrow too.
* Distractors in the verb sets are generated from verb tables, so forms are consistent; sentences, translations and notes are hand-written.
* Vocab and wordcloze use the field `term` (Spanish data: `es`). The adapters and validator accept both.

## Honest caveats
* The "most frequent words" come from the author's knowledge, **not** checked against a frequency corpus (e.g. Lexique, Wiktionary lists). Some items are travel words rather than strictly top-300 words.
* Everything was written by one AI assistant; no native speaker has reviewed it. The review pass was a self-review plus mechanical checks (validator, duplicate sentences, elision/past-marker checks, option counts), not an independent second reviewer. A native check is recommended before relying on it.
* A1 limits: only the common regular and a few irregular verbs are covered. Some sentences go slightly beyond strict A1 (e.g. "complet", "pourboire", "le plat du jour") because they are things you meet in a café.
* The Spanish notes ("false friend", "≈") are the author's judgement and have not been checked against a dictionary. Phrases such as "service is usually included in France" are general knowledge and may change.
* A few cloze items remain arguable for native speakers (e.g. imparfait vs passé composé with a duration word); the explanation always states the A1 rule used.
