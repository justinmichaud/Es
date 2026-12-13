# Pasado – Spanish past-tense practice (iOS web app)

Static PWA, no build step. Flow: read sentence with a blank → think of the answer → tap
"I know the answer" → options appear → select **all** correct conjugation+tense options → Check.
Missed items come back after a few cards; stats are kept in localStorage.

- Run locally: `python3 -m http.server` and open on a phone (or Safari → Share → Add to Home Screen once hosted over HTTPS).
- Content: `data/sentences.verified.json` (243 reviewed A2/B1 items) → `python3 tools/build_data.py data/sentences.js data/sentences.verified.json`.
