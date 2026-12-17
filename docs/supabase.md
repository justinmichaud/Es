# Cloud sync with Supabase (optional)

Pasado works fully offline from `localStorage`. If you configure Supabase, your **progress** (the attempt log) is also kept in your own Supabase project, so it follows you across devices and survives iOS clearing the app's storage. Quiz content stays in the static `data/*.json` files. With no configuration the app behaves exactly as before: no network calls, no extra UI.

> **Status:** the unit and Playwright tests use an in-memory **fake** of Supabase, which hid a real bug (see "Migration 2" below). The opt-in integration tests in `tests/integration/` run the real client and the real migrations against a **real PostgreSQL 16 and a real PostgREST 12.2** (not a real hosted Supabase project, which has its own GoTrue and Kong in front; those two are stand-ins there). See `tests/integration/README.md` to run them.

## Setup (about 10 minutes)

1. **Create a project** at supabase.com (free tier is fine). Note the region and keep the database password somewhere safe (the app never needs it).
2. **Run the schema (two files, in this order).** Dashboard, SQL Editor, New query, paste all of `supabase/migrations/20261213000000_pasado_sync.sql`, Run; then a new query with all of `supabase/migrations/20261214000000_pasado_guard_fix_and_history.sql`, Run. Both are safe to re-run. **If you already ran the first file, you must still run the second one by hand now** (the app cannot apply SQL itself). Check Table Editor: `attempts`, `settings`, `attempts_history` and `settings_history` should all show "RLS enabled".

   **Migration 2** fixes a real bug found by the integration tests: the first file used one trigger function for both tables and read `old.deleted` on `settings`, which has no such column, so every UPDATE of a settings row failed with HTTP 400 `42703 record "old" has no field "deleted"`. That happened the second time the selected challenge was written, e.g. when signing in on a second device that already had its own answers, and showed as "Sync problem". It also adds the append-only history tables and a clock-skew clamp (below). Until it is applied the app still syncs all answers (a failing settings step is only a warning in the status line), but the selected challenge does not sync.
3. **Configure email + password sign-in.** Authentication, Providers, Email: keep **Email** enabled. Turn **off** "Confirm email" (this is a single-user personal app), so creating the account logs you in at once. Set the minimum password length to **8** or more (Authentication, Sign In / Providers, Password settings; the app also asks for 8+). No email templates are needed any more (the old one-time-code flow and its `{{ .Token }}` template are gone). If you leave "Confirm email" on, it still works: *Create account* says "Check your email to confirm, then sign in.", you click the link in the email, then tap *Sign in*.
4. **URL settings.** Authentication, URL Configuration: set *Site URL* to where you host the app (e.g. `https://you.github.io/Es/`). With confirmation off no emails are sent at all, so there are no email rate limits to worry about.
5. **Copy the project URL and anon key.** Project Settings, API: *Project URL* (`https://xxxx.supabase.co`) and the **anon / public** key (never the `service_role` key).
6. **Put them in the page config.** In `index.html` (and `fr/index.html` for the French app):
   ```html
   <script>window.APP = { id: '', key: 'pasado.v1', supabase: { url: 'https://xxxx.supabase.co', anonKey: 'eyJ...' } };</script>
   ```
   Leave both empty to keep sync off. Commit and deploy. Both apps use the same project; rows carry an `app` column (the storage key) so they never mix.
7. **Create your account once.** Open the app, tap the due counter (progress sheet), Sync, enter your email and a password (8+ characters), tap *Create account*. On iOS accept the "Save Password" offer so iCloud Keychain fills it on your other devices; there, enter the same email and tap *Sign in* (Keychain suggests the password). Existing local progress uploads on the first sync.
8. **Close registration.** Back in the dashboard, Authentication, Sign In / Providers, turn **off** "Allow new users to sign up". Nobody else can then register (existing users can still sign in; Row Level Security below already isolates every user's rows regardless). To add a device or recover, you only ever *Sign in*; if you need another account later, switch signups back on temporarily.

Passwords are sent only to your Supabase project over HTTPS (`/auth/v1/token?grant_type=password`, `/auth/v1/signup`); the app never stores or logs them, only the session tokens. **Passkeys** (the owner's preference) are not implemented: they depend on a Supabase Auth API that could not be verified when this was written. They can be added later as another sign-in method next to the password; nothing else in the sync design would change.

## Nothing is ever lost (union merge)

Sync is a union: every attempt that exists on any device ends up on every device and on the server.

* **First sync on a device (or a different account) is insert-only.** It uploads the attempts the server does not have (`Prefer: resolution=ignore-duplicates`), never touching rows the server already has, then pulls everything. Only afterwards are *deliberate edits* (marking/unmarking, an import) that are newer than the server copy pushed. Both devices end with the union; the server holds exactly the union.
* **Tombstones are explicit.** A tombstone (`deleted = true`) is only ever sent for an attempt the learner deleted in the History page, or for the cloud rows the learner chose to erase after typing `ERASE` on Reset/Import. A sync never creates one, and a pull removes a local attempt only because of a server tombstone.
* **Reset and Import keep the cloud copy by default.** The extra question is a text prompt: leaving it empty, pressing Cancel or dismissing it all keep the cloud copy (it syncs back to the device). Only typing `ERASE` removes it. Sync itself never asks and never erases.
* **Interrupted syncs are safe.** The outbox is only emptied after the server accepted a batch; the pull cursor only moves after a complete read, and a failed page changes nothing locally. Kill the app or lose the connection at any point and the next sync finishes the job (tested against real PostgREST). Pull paging is by keyset `(synced_at, item_id, ts)`, so rows changing mid-pull cannot be skipped, and a server row cap smaller than the page size cannot end a pull early.
* **Server-side safety net (migration 2).** `attempts_history` and `settings_history` are append-only and filled by trigger: the old row of every accepted update, and every write the guard *rejected* (a stale device's older edit, an edit of a tombstoned attempt). The owner can read their own history (`select * from attempts_history order by archived_at desc`); the API gives no insert, update or delete on it, nor delete on `attempts`/`settings`. To restore a row, copy its values back with a newer `updated_at` in the SQL editor (or, for a tombstone, `update attempts set deleted = false ...`: a tombstone is final only for the API).
* **Stale device:** last write wins by edit time; an older edit pushed later is ignored and archived.
* **Clock skew:** edit times are clamped by the database to server time + 5 minutes, so a device whose clock is far in the future cannot win every conflict forever. (Edits made by a device whose clock is far in the *past* simply lose to newer edits, as they should.)

## When it syncs (automatic)

No tap is needed. The app syncs immediately after sign-in; on every start; whenever it returns to the foreground (`visibilitychange`, `pageshow`, `focus`) and when the connection returns (`online`), at most every 30 s (5 s when something is pending or failing); about 2.5 s after every answer, edit or delete; once more, with `keepalive` requests, when the page is hidden or closed and something is queued; and every 3 minutes while the app is open and visible (so a second device's answers appear by themselves). After any failure it retries by itself with backoff (15 s doubling to 5 min) and never gives up; it recovers as soon as the cause is gone. Nothing waits for the network: the UI is never blocked. The sync section shows `Synced 2 min ago` or the reason of the last problem; **Sync now** is only an optional manual button.

## What leaves the device

Only the attempt log and the selected challenge, tied to your account: per attempt `item_id` (a number), `ts` (when), `result` (0 wrong, 1 right, 2 right-but-misspelled), `secs` (seconds taken), plus `deleted` and edit/sync timestamps; and per app the challenge id. **No sentences, answers, or other content.** Your email and (hashed) password are held by Supabase Auth. Auth tokens are kept in `localStorage` under the single shared key `pasado.auth` (see "One session for both apps") and are not part of backups. The email is stored only inside that token record (so the sheet can say "Signed in as ..."; it is used for nothing else); the app does not remember it anywhere else, and the sign-in form is never prefilled by the app.

## How it works

* `localStorage` stays the working copy and the **outbox**: every new, edited or deleted attempt is queued in `data.sync.outbox` (inside the store document, so it is saved atomically with the change) and leaves the queue only after the server accepted it. The app never waits for the network; failures are silent and retried (15 s, doubling to 5 min), and it syncs on start, 2.5 s after each answer/edit, when the connection returns and when the app becomes visible.
* **Identity** of an attempt is `(user, app, item_id, ts)`; uploads are idempotent upserts on that key.
* **Conflict rule:** last write wins by `updated_at` (the device's edit time, clamped to server time + 5 min; an older write is ignored by a database trigger and kept in the history table). **Deleting** sets `deleted = true` (a tombstone) and tombstones are final: nothing, including a later edit from a stale device, brings a deleted attempt back (attempt keys never recur). Marking/unmarking as misspelled is a normal edit.
* **Pull** asks for rows whose server-set `synced_at` is at or after the last cursor minus 60 s (merging is idempotent), merges them into the local log (only the result/seconds slots are overwritten, so unknown extra fields survive), and re-derives schedules from the merged log. The selected challenge is a single last-write-wins row per app.
* A store written by a newer app version is locked and is never synced.
* **Different account on a device:** signing in as another user uploads this device's progress to that account. Sign out keeps local data.

### Import backup and Reset with sync on

* **Import replaces local data and propagates:** every imported attempt is queued as a fresh edit, so it overrides the cloud copy of the same attempt and uploads. Cloud attempts that are *not* in the backup: after import the app asks. **OK** tombstones them (cloud = backup exactly; other devices follow). **Cancel** keeps them and they merge back into this device on the next sync (the next sync re-reads the whole cloud).
* **Reset all progress** asks the same question for the cloud copy. If you decline, or the cloud cannot be reached, it syncs back to the device.

## Being signed out unexpectedly
Only the server can end a session without you tapping Sign out: it rejects the refresh token (HTTP 400/401/403 on `/auth/v1/token?grant_type=refresh_token`). The app now remembers when and why (step, HTTP status, Supabase error code; no tokens or emails) in `pasado.auth.lost`; the progress sheet says "Signed out by the server ... (refresh: HTTP 400 ...)" and **Copy debug info** has a `session ended by the server:` line. Known causes to check in the Supabase dashboard (Authentication, Sessions / Settings): a time-box or inactivity timeout (leave off), a refresh token that was used twice (rotation + reuse detection revokes the session; refreshes are now serialised across tabs and both apps with Web Locks), and a global sign-out from another device (Sign out now uses `?scope=local`, so it only ends this device).

## One session for both apps

The root (Spanish) and `fr/` apps are the same origin, so they share `localStorage`. The session (access + refresh token, user id, email for display) lives in ONE record, `pasado.auth`, independent of the per-app progress keys (`pasado.v1`, `pasado.fr.v1`) and the per-app outbox, which are unchanged. Sign in once in either app and the other is signed in; signing out in one signs out both (the progress stays on the device). An older per-app `<key>.auth` record is migrated automatically.

* The record in storage is the truth: every sync re-reads it, so a sign-in, sign-out or token rotation done by the other app is picked up. Before refreshing, the app re-reads the record and adopts a newer one rather than refreshing with a stale token; one refresh at a time per page. If the server rejects a refresh token that the other app has meanwhile rotated, that is not treated as a sign-out.
* "Log in only once": the refresh token is used automatically when the access token (1 h by default) expires, also after days offline. A **network error or 5xx/429 while refreshing never signs you out** (status "Offline"/"Sync problem", retried); only an explicit 400/401/403 rejection of the refresh token does. The app also asks the browser for persistent storage (`navigator.storage.persist()`), best effort. Remaining ways to be asked again: Supabase session limits (Authentication, Sessions: no time-box or inactivity timeout by default on the free plan; leave them off), rotating the JWT secret, or iOS evicting the home-screen app's storage.
* The sign-in form is static markup (`#signin` in `index.html` and `fr/index.html`), see `docs/login-autofill.md`.

## Row Level Security (why the public anon key is safe)

The anon key is in the page and is public by design. What protects data is RLS: both tables have it enabled, the `anon` role has no privileges, and `authenticated` users get select/insert/update policies that require `user_id = auth.uid()` (`user_id` defaults to `auth.uid()` and cannot be forged: a mismatched value fails the `with check`). There is no delete policy or grant; deletes are tombstones. **Never disable RLS** and never put the `service_role` key in the page.

## Rotating keys

Anon key: Project Settings, API, JWT settings, regenerate/rotate the JWT secret (this invalidates all keys and all signed-in sessions; users sign in again, local data is untouched and re-syncs). Then paste the new anon key in `index.html`/`fr/index.html` and deploy; the service worker cache version in `sw.js` should be bumped so devices pick up the new page. If only the key leaked, note that without RLS-passing credentials it grants no data access.

## Limits

* Free-tier projects **pause after about a week of inactivity**; while paused, sync fails silently and the app keeps working locally. Restore the project in the dashboard and the outbox uploads.
* A history of tens of thousands of attempts is fine (about 100 bytes a row; 1,000 per page, 500 per upload).
* Free tier: 500 MB database, plenty for this.
* iOS: the first app launch after a long idle may refresh an expired token; the refresh token lives in `localStorage` (shared by both apps), which iOS can evict if the app is unused for weeks (you would just sign in again; progress is in the cloud).

## If something fails

The sync status in the progress sheet names the step and the server's reason, e.g. `Sync problem: settings: HTTP 400 42703 record "old" has no field "deleted"` (steps: sign-in, sign-up, refresh, push, pull, settings). **Copy debug info** (same sheet) copies a short report to paste to whoever helps: app build, state, step, counts of local attempts and the outbox, and the last requests with HTTP status and server error code/message. It contains **no** tokens, passwords, emails, user ids or answers (ids, emails and token-like strings are masked even inside server messages).

The sync status in the progress sheet says "Offline", "Sync problem" or "Signed out". Sign-in errors ("Wrong email or password", "That password is too weak", "New accounts are turned off") appear under the form. A "Sync problem" with a working internet connection usually means the schema was not applied (404 on `/rest/v1/attempts`), RLS blocked a write (check you used the anon key and ran the whole file), or the project is paused. The browser dev tools Network tab shows the exact Supabase response.

## GitHub integration (optional)
`supabase/config.toml` and `supabase/migrations/` follow the layout the Supabase CLI and the Supabase GitHub integration expect. In the dashboard (Project Settings > Integrations > GitHub) connect this repo, set the Supabase directory to `supabase`, and the production branch to the repo's default branch; pushes then apply new migration files. The migration is idempotent, so running it by hand in the SQL editor first is fine. Never edit a migration that has been applied: add a new file (that is why the fix is a second file).
