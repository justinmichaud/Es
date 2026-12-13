# Pasado – Spanish past-tense practice (iOS web app)

Static PWA, no build step. Flow: read sentence with a blank → think of the answer → tap
"I know the answer" → options appear → select **all** correct conjugation+tense options → Check.
Missed items come back after a few cards; stats are kept in localStorage.

- Run locally: `python3 -m http.server` and open on a phone (or Safari → Share → Add to Home Screen once hosted over HTTPS).
- Content: `data/sentences.verified.json` (243 everyday A2/B1 items) and `data/books.verified.json` (147 items in the worlds of Dune and Cien años de soledad, with glossaries; harder vocabulary is intentional). Rebuild: `python3 tools/build_data.py data/sentences.js data/sentences.verified.json` and `python3 tools/build_data.py --var BOOK_SENTENCES --offset 1000 data/books.js data/books.verified.json`.

Irregular-form coverage: `python3 tools/targets.py` checks that every irregular indefinido (all persons for the fully irregular verbs, 3rd persons for stem/y-changers, yo spelling changes), imperfecto (ser/ir/ver, all persons) and irregular participle (perfecto + pluscuamperfecto, ≥2 persons each) appears as an answer. Extra items live in `data/irregular.verified.json`.
