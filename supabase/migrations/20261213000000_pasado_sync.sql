-- Pasado sync schema. Run once in the Supabase SQL editor (see docs/supabase.md).
-- Data model: one row per attempt, keyed by (user, app, item, timestamp), plus one settings row per (user, app).
-- `app` is the app's storage key ('pasado.v1', 'pasado.fr.v1'), so the Spanish and French apps never mix.
--
-- Conflict rule (also enforced here, so every client gets it for free):
--   * writes are idempotent upserts on the primary key;
--   * last write wins by updated_at (the client's edit time): an older write is silently ignored;
--   * deleted = true is a tombstone and is FINAL: nothing can bring a deleted attempt back (attempt keys never recur);
--   * synced_at is set by the server on every accepted write and is the cursor clients pull by.

create table if not exists public.attempts (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  app        text        not null check (char_length(app) between 1 and 64),
  item_id    int         not null,
  ts         bigint      not null,
  result     smallint    not null check (result in (0, 1, 2)),   -- 1 right, 0 wrong, 2 right-but-misspelled
  secs       int         not null default 0 check (secs between 0 and 86400),
  deleted    boolean     not null default false,
  updated_at timestamptz not null default now(),
  synced_at  timestamptz not null default now(),
  primary key (user_id, app, item_id, ts)
);
create index if not exists attempts_pull on public.attempts (user_id, app, synced_at);

create table if not exists public.settings (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  app        text        not null check (char_length(app) between 1 and 64),
  challenge  text        check (char_length(challenge) <= 64),
  updated_at timestamptz not null default now(),
  synced_at  timestamptz not null default now(),
  primary key (user_id, app)
);

create or replace function public.pasado_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if tg_table_name = 'attempts' and old.deleted then return null; end if;   -- tombstones are final
    if new.updated_at < old.updated_at then return null; end if;              -- last write wins
  end if;
  new.synced_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists attempts_guard on public.attempts;
create trigger attempts_guard before insert or update on public.attempts for each row execute function public.pasado_guard();
drop trigger if exists settings_guard on public.settings;
create trigger settings_guard before insert or update on public.settings for each row execute function public.pasado_guard();

-- Row Level Security: REQUIRED. The anon key ships in the page, so these policies are the only thing keeping users apart.
alter table public.attempts enable row level security;
alter table public.settings enable row level security;

revoke all on public.attempts, public.settings from anon;
grant select, insert, update on public.attempts, public.settings to authenticated;   -- no delete: deletes are tombstones

drop policy if exists attempts_select on public.attempts;
drop policy if exists attempts_insert on public.attempts;
drop policy if exists attempts_update on public.attempts;
create policy attempts_select on public.attempts for select to authenticated using (user_id = (select auth.uid()));
create policy attempts_insert on public.attempts for insert to authenticated with check (user_id = (select auth.uid()));
create policy attempts_update on public.attempts for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists settings_select on public.settings;
drop policy if exists settings_insert on public.settings;
drop policy if exists settings_update on public.settings;
create policy settings_select on public.settings for select to authenticated using (user_id = (select auth.uid()));
create policy settings_insert on public.settings for insert to authenticated with check (user_id = (select auth.uid()));
create policy settings_update on public.settings for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
