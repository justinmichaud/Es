# Pasado – Spanish practice (iOS home-screen web app)

Static PWA, no build step. Flow: read the sentence (the verb's infinitive sits in the blank) → think of the answer →
tap "I know the answer" → options appear → select **all** correct options → Check. Misses return soon; answers are
scheduled with spaced repetition and stored on the device.

## Apps
One repo, one engine (`src/`, `sw.js`), several apps. Each app is a folder with its own `index.html` (which sets `window.APP = { id, key }`), `manifest.webmanifest`, icons and `data/`:

| App | URL | Data | Storage key | Service worker |
|---|---|---|---|---|
| Español · Pasado | `/` | `data/` | `pasado.v1` | `sw.js` (scope `/`) |
| Français · Paris (A1) | `/fr/` | `fr/data/` | `pasado.fr.v1` | `sw.js?app=fr` (scope `/fr/`), cache `pasado-fr-*` |

The header menu (☰) links the apps. Ids are only unique inside one app's data folder; the French app uses 20001 and up so the two never look alike.

### Add a third app
1. Copy `fr/` to `<id>/` (index.html, manifest.webmanifest, icons/, data/).
2. In its `index.html` set `window.APP = { id: '<id>', key: 'pasado.<id>.v1' }` and add a link to the new app in every app's `<nav id="menu">`.
3. Fill `<id>/data/challenges.json` + item files (see below). Items use the same types; vocab / wordcloze take the target word as `term` (the Spanish data calls it `es`, both are accepted).
4. Add the folder to `tools/validate.mjs` (the `['data', 'fr/data']` list), and add data/ids/e2e tests like `tests/*-fr.test.*` (fixtures in `tests/fixtures/`).
5. The service worker needs no change: it is registered as `sw.js?app=<id>` and caches that app's manifest and data files.

## Layout
- `index.html`, `src/` – the app. `types.js` (item types), `srs.js` (scheduling), `store.js` (persistence), `sync.js` (optional Supabase sync), `app.js` (UI).
- `supabase/migrations/` – database schema with Row Level Security for the optional cloud sync (off unless configured, see `docs/supabase.md`). Two files, run in order; `20261214000000_pasado_guard_fix_and_history.sql` fixes the settings-update bug and adds the append-only history tables.
- `tests/integration/` – opt-in tests of the real sync client against a real PostgreSQL and PostgREST (`PASADO_PG=1`, see its README; skipped by `npm test`).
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
`npm run validate` checks only the data (`data/` and `fr/data/`).

## More docs
* `docs/french.md` – the A1 French app: scope, choices, level, honest caveats
* `docs/data-format.md` – storage and backup format, migration, future-proofing
* `docs/scheduler.md` – review intervals and daily load for a 30-minute habit
* `docs/login-autofill.md` – password-manager (Bitwarden / iCloud Keychain) autofill on the sign-in form: research and what is unverified
* `docs/supabase.md` – optional cross-device sync (Supabase email + password sign-in): setup, privacy, conflict rules, union merge, automatic sync (unit/e2e tests use a fake Supabase; `tests/integration/` uses real Postgres + PostgREST)
* `docs/pedagogy.md` – what to include at A2→B1
* Tests: `npm test` (unit, data, coverage, ids, end-to-end in a browser); data check: `node tools/validate.mjs`
