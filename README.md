# Pasado – Spanish practice (iOS home-screen web app)

Static PWA, no build step. Flow: read the sentence (the verb's infinitive sits in the blank) → think of the answer →
tap "I know the answer" → options appear → select **all** correct options → Check. Misses return soon; answers are
scheduled with spaced repetition and stored on the device.

## Layout
- `index.html`, `src/` – the app. `types.js` (item types), `srs.js` (scheduling), `store.js` (persistence), `sync.js` (optional Supabase sync), `app.js` (UI).
- `supabase/schema.sql` – database schema with Row Level Security for the optional cloud sync (off unless configured, see `docs/supabase.md`).
- `data/` – **all content**, plain JSON. `challenges.json` is the manifest (id, title, type, file, allowed tense labels).
- `tools/validate.mjs` – data validation. `tests/` – unit, data, coverage and end-to-end tests.
- `docs/pedagogy.md` – what is in and out of scope for A2→B1 (sources in it are unverified).

## Add a challenge
1. Put items in `data/<name>.json` (shapes: see `tests/data.test.mjs` fixtures / existing files; ids must be unique across all files).
2. Add an entry to `data/challenges.json` (`type`: `cloze` or `vocab`; cloze challenges list their allowed `labels`).
3. `npm test`. Nothing else changes — the selector, progress sheet and offline cache read the manifest.
A new item *shape* needs one adapter in `src/types.js`.

## Test
`npm install && npx playwright install chromium && npm test` (unit + data + coverage + browser end-to-end).
`npm run validate` checks only the data.

## More docs
* `docs/data-format.md` – storage and backup format, migration, future-proofing
* `docs/scheduler.md` – review intervals and daily load for a 30-minute habit
* `docs/supabase.md` – optional cross-device sync: setup, privacy, conflict rules (tested against a fake Supabase only)
* `docs/pedagogy.md` – what to include at A2→B1
* Tests: `npm test` (unit, data, coverage, ids, end-to-end in a browser); data check: `node tools/validate.mjs`
