# Integration tests: real PostgreSQL + real PostgREST (opt-in)

`npm test` stays dependency-free: these tests are skipped unless `PASADO_PG=1` is set **and** the binaries exist.

They start a throw-away PostgreSQL cluster, create minimal Supabase stand-ins (`supabase-stub.sql`: roles `anon`/`authenticated`/`authenticator`,
`auth.users`, `auth.uid()`, default grants), apply every file in `supabase/migrations/` **unchanged**, start PostgREST with a local JWT secret, and put a
small gateway in front of it (`stack.mjs`: `/auth/v1` mints JWTs like GoTrue, `/rest/v1` proxies to PostgREST like Supabase's edge). The real `src/sync.js`
then runs against it with the global `fetch`.

```sh
# PostgreSQL (initdb, pg_ctl, psql) and the PostgREST static binary
apt-get install -y postgresql
curl -L -o postgrest.tar.xz https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz
mkdir -p /opt/postgrest && tar -xf postgrest.tar.xz -C /opt/postgrest
PASADO_PG=1 PASADO_POSTGREST=/opt/postgrest/postgrest node --test tests/integration/sync.integration.test.mjs
```

Optional: `PASADO_PG_BIN=/usr/lib/postgresql/16/bin` (default: newest under `/usr/lib/postgresql`). When run as root the cluster is created under `/var/tmp`
and run as the `postgres` user. Everything is removed afterwards.

What it covers: the settings-upsert 400 (`42703`) reproduced with only the first migration, the fix, two devices with different answers, insert-only first
sync, stale devices and history, tombstones, clock skew, 2600-row histories (batches, paging, `synced_at` ties), dropped connections mid-push and mid-pull,
rows changing while paging, RLS/grants (history read-only, no DELETE), Reset/Import erase only when explicit.
It does not cover a hosted Supabase project (real GoTrue, Kong, Supabase's own role/privilege setup beyond the stand-in).
