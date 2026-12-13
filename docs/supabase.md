# Cloud sync with Supabase (optional)

Pasado works fully offline from `localStorage`. If you configure Supabase, your **progress** (the attempt log) is also kept in your own Supabase project, so it follows you across devices and survives iOS clearing the app's storage. Quiz content stays in the static `data/*.json` files. With no configuration the app behaves exactly as before: no network calls, no extra UI.

> **Honest status:** this was built and tested only against an in-memory **fake** of Supabase (unit tests and Playwright route interception; see `tests/helpers/fake-supabase.cjs`). It has never talked to a real Supabase project. The REST and Auth calls follow Supabase's documented PostgREST/GoTrue behaviour, but expect to debug small differences on first real use (see "If something fails").

## Setup (about 10 minutes)

1. **Create a project** at supabase.com (free tier is fine). Note the region and keep the database password somewhere safe (the app never needs it).
2. **Run the schema.** Dashboard, SQL Editor, New query, paste all of `supabase/migrations/20261213000000_pasado_sync.sql`, Run. It is safe to re-run. Check Table Editor: `attempts` and `settings` should both show "RLS enabled".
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

## What leaves the device

Only the attempt log and the selected challenge, tied to your account: per attempt `item_id` (a number), `ts` (when), `result` (0 wrong, 1 right, 2 right-but-misspelled), `secs` (seconds taken), plus `deleted` and edit/sync timestamps; and per app the challenge id. **No sentences, answers, or other content.** Your email and (hashed) password are held by Supabase Auth. Auth tokens are kept in `localStorage` under `<store key>.auth` and are not part of backups.

## How it works

* `localStorage` stays the working copy and the **outbox**: every new, edited or deleted attempt is queued in `data.sync.outbox` (inside the store document, so it is saved atomically with the change) and leaves the queue only after the server accepted it. The app never waits for the network; failures are silent and retried (15 s, doubling to 5 min), and it syncs on start, 2.5 s after each answer/edit, when the connection returns and when the app becomes visible.
* **Identity** of an attempt is `(user, app, item_id, ts)`; uploads are idempotent upserts on that key.
* **Conflict rule:** last write wins by `updated_at` (the device's edit time; an older write is ignored by a database trigger). **Deleting** sets `deleted = true` (a tombstone) and tombstones are final: nothing, including a later edit from a stale device, brings a deleted attempt back (attempt keys never recur). Marking/unmarking as misspelled is a normal edit.
* **Pull** asks for rows whose server-set `synced_at` is at or after the last cursor minus 60 s (merging is idempotent), merges them into the local log (only the result/seconds slots are overwritten, so unknown extra fields survive), and re-derives schedules from the merged log. The selected challenge is a single last-write-wins row per app.
* A store written by a newer app version is locked and is never synced.
* **Different account on a device:** signing in as another user uploads this device's progress to that account. Sign out keeps local data.

### Import backup and Reset with sync on

* **Import replaces local data and propagates:** every imported attempt is queued as a fresh edit, so it overrides the cloud copy of the same attempt and uploads. Cloud attempts that are *not* in the backup: after import the app asks. **OK** tombstones them (cloud = backup exactly; other devices follow). **Cancel** keeps them and they merge back into this device on the next sync (the next sync re-reads the whole cloud).
* **Reset all progress** asks the same question for the cloud copy. If you decline, or the cloud cannot be reached, it syncs back to the device.

## Row Level Security (why the public anon key is safe)

The anon key is in the page and is public by design. What protects data is RLS: both tables have it enabled, the `anon` role has no privileges, and `authenticated` users get select/insert/update policies that require `user_id = auth.uid()` (`user_id` defaults to `auth.uid()` and cannot be forged: a mismatched value fails the `with check`). There is no delete policy or grant; deletes are tombstones. **Never disable RLS** and never put the `service_role` key in the page.

## Rotating keys

Anon key: Project Settings, API, JWT settings, regenerate/rotate the JWT secret (this invalidates all keys and all signed-in sessions; users sign in again, local data is untouched and re-syncs). Then paste the new anon key in `index.html`/`fr/index.html` and deploy; the service worker cache version in `sw.js` should be bumped so devices pick up the new page. If only the key leaked, note that without RLS-passing credentials it grants no data access.

## Limits

* Free-tier projects **pause after about a week of inactivity**; while paused, sync fails silently and the app keeps working locally. Restore the project in the dashboard and the outbox uploads.
* A history of tens of thousands of attempts is fine (about 100 bytes a row; 1,000 per page, 500 per upload).
* Free tier: 500 MB database, plenty for this.
* iOS: the first app launch after a long idle may refresh an expired token; the refresh token lives in `localStorage`, which iOS can evict if the app is unused for weeks (you would just sign in again; progress is in the cloud).

## If something fails

The sync status in the progress sheet says "Offline", "Sync problem" or "Signed out". Sign-in errors ("Wrong email or password", "That password is too weak", "New accounts are turned off") appear under the form. A "Sync problem" with a working internet connection usually means the schema was not applied (404 on `/rest/v1/attempts`), RLS blocked a write (check you used the anon key and ran the whole file), or the project is paused. The browser dev tools Network tab shows the exact Supabase response.

## GitHub integration (optional)
`supabase/config.toml` and `supabase/migrations/` follow the layout the Supabase CLI and the Supabase GitHub integration expect. In the dashboard (Project Settings > Integrations > GitHub) connect this repo, set the Supabase directory to `supabase`, and the production branch to the repo's default branch; pushes then apply new migration files. The migration is idempotent, so running it by hand in the SQL editor first is fine. Never edit a migration that has been applied: add a new file.
