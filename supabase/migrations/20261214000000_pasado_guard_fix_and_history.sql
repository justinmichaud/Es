-- Pasado sync, part 2. Run once in the Supabase SQL editor AFTER 20261213000000_pasado_sync.sql (see docs/supabase.md). Safe to re-run.
-- Never edit the first file: this one corrects and extends it.
--
-- 1. BUG FIX. The first migration used ONE trigger function for `attempts` and `settings` and tested `old.deleted` while the
--    trigger ran on `settings`, which has no such column. In PL/pgSQL that raises 42703 'record "old" has no field "deleted"'
--    on every UPDATE of a settings row: the second write of the selected challenge (e.g. signing in on a second device) failed with
--    HTTP 400 and the app showed "Sync problem". Each table now has its own guard function.
-- 2. NEVER LOSE SERVER DATA. Append-only history tables keep (a) the OLD row of every accepted UPDATE and (b) every write the guard
--    REJECTED (stale edit, edit of a tombstone), so nothing that ever reached the server is unrecoverable. The user can read their own
--    history; nobody can update or delete it through the API.
-- 3. CLOCK SKEW. A device with a clock far in the future would win every last-write-wins conflict forever; edit times are clamped to
--    server time + 5 minutes.

-- ---- history tables ----------------------------------------------------------------------------------------------------------------
create table if not exists public.attempts_history (
  id          bigint      generated always as identity primary key,
  user_id     uuid        not null references auth.users (id) on delete cascade,
  app         text        not null,
  item_id     int         not null,
  ts          bigint      not null,
  result      smallint,
  secs        int,
  deleted     boolean,
  updated_at  timestamptz,
  synced_at   timestamptz,
  op          text        not null,     -- 'overwritten' (old row of an accepted update) | 'rejected_stale' | 'rejected_tombstone' (the incoming write that lost)
  archived_at timestamptz not null default now()
);
create index if not exists attempts_history_key on public.attempts_history (user_id, app, item_id, ts);

create table if not exists public.settings_history (
  id          bigint      generated always as identity primary key,
  user_id     uuid        not null references auth.users (id) on delete cascade,
  app         text        not null,
  challenge   text,
  updated_at  timestamptz,
  synced_at   timestamptz,
  op          text        not null,
  archived_at timestamptz not null default now()
);
create index if not exists settings_history_key on public.settings_history (user_id, app);

-- ---- guards (security definer so they may write the history tables, which clients cannot) --------------------------------------------
create or replace function public.pasado_attempts_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.updated_at > now() + interval '5 minutes' then new.updated_at := now() + interval '5 minutes'; end if;   -- clock skew guard
  if tg_op = 'UPDATE' then
    if old.deleted or new.updated_at < old.updated_at then                                -- tombstones are final; last write wins
      if (new.result, new.secs, new.deleted) is distinct from (old.result, old.secs, old.deleted) then
        insert into public.attempts_history (user_id, app, item_id, ts, result, secs, deleted, updated_at, synced_at, op)
          values (new.user_id, new.app, new.item_id, new.ts, new.result, new.secs, new.deleted, new.updated_at, now(),
                  case when old.deleted then 'rejected_tombstone' else 'rejected_stale' end);
      end if;
      return null;                                                                        -- keep the row as it is
    end if;
    if (new.result, new.secs, new.deleted) is distinct from (old.result, old.secs, old.deleted) then
      insert into public.attempts_history (user_id, app, item_id, ts, result, secs, deleted, updated_at, synced_at, op)
        values (old.user_id, old.app, old.item_id, old.ts, old.result, old.secs, old.deleted, old.updated_at, old.synced_at, 'overwritten');
    end if;
  end if;
  new.synced_at := clock_timestamp();
  return new;
end $$;

create or replace function public.pasado_settings_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.updated_at > now() + interval '5 minutes' then new.updated_at := now() + interval '5 minutes'; end if;
  if tg_op = 'UPDATE' then
    if new.updated_at < old.updated_at then
      if new.challenge is distinct from old.challenge then
        insert into public.settings_history (user_id, app, challenge, updated_at, synced_at, op) values (new.user_id, new.app, new.challenge, new.updated_at, now(), 'rejected_stale');
      end if;
      return null;
    end if;
    if new.challenge is distinct from old.challenge then
      insert into public.settings_history (user_id, app, challenge, updated_at, synced_at, op) values (old.user_id, old.app, old.challenge, old.updated_at, old.synced_at, 'overwritten');
    end if;
  end if;
  new.synced_at := clock_timestamp();
  return new;
end $$;

revoke all on function public.pasado_attempts_guard(), public.pasado_settings_guard() from public, anon, authenticated;

drop trigger if exists attempts_guard on public.attempts;
create trigger attempts_guard before insert or update on public.attempts for each row execute function public.pasado_attempts_guard();
drop trigger if exists settings_guard on public.settings;
create trigger settings_guard before insert or update on public.settings for each row execute function public.pasado_settings_guard();
drop function if exists public.pasado_guard();                                            -- the buggy shared function

-- ---- privileges and RLS -------------------------------------------------------------------------------------------------------------
revoke delete, truncate on public.attempts, public.settings from anon, authenticated;     -- deletes are tombstones, still
alter table public.attempts_history enable row level security;
alter table public.settings_history enable row level security;
revoke all on public.attempts_history, public.settings_history from anon, authenticated;
grant select on public.attempts_history, public.settings_history to authenticated;        -- read-only for the owner; no insert/update/delete
drop policy if exists attempts_history_select on public.attempts_history;
drop policy if exists settings_history_select on public.settings_history;
create policy attempts_history_select on public.attempts_history for select to authenticated using (user_id = (select auth.uid()));
create policy settings_history_select on public.settings_history for select to authenticated using (user_id = (select auth.uid()));

notify pgrst, 'reload schema';
