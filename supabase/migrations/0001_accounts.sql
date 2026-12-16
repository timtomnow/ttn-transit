-- Nansit — Phase 10: accounts + cloud sync (plan.md §5.4, Phase 10).
--
-- Run once in the ttn-transit-production project's SQL editor (Dashboard → SQL
-- Editor → New query → paste → Run). Claude never runs this against a remote
-- project. Written for a fresh project; it isn't meant to be re-run.
--
-- What it holds, and nothing more:
--   profiles           terms acceptance + email opt-in (the email itself stays
--                      in auth.users, managed by Supabase Auth)
--   email_consent_log  CASL proof of consent, append-only
--   saved_trips        the user's synced trips (route_id / stop_id only)
--   user_settings      the user's synced preferences
-- Passwords live only in auth.users as bcrypt hashes. Nothing here reads,
-- copies or logs them.
--
-- Access rules (row-level security):
--   * A signed-in user reads/writes only their own rows.
--   * profiles and the consent log change only through the functions below,
--     so nobody can make themselves admin or rewrite their consent history.
--   * The admin (profiles.is_admin, set by hand in SQL) can READ everyone's
--     rows, and only from a two-factor (aal2) session. The admin can't write
--     other users' data.
--   * The anon role (not signed in) gets nothing.

-- ───────── Tables ─────────

create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  is_admin          boolean not null default false,
  terms_version     text not null check (terms_version ~ '^\d{4}-\d{2}-\d{2}$'),
  terms_accepted_at timestamptz not null,
  email_opt_in      boolean not null default false,
  created_at        timestamptz not null default now()
);

create table public.email_consent_log (
  id              bigserial primary key,
  user_id         uuid not null references auth.users (id) on delete cascade,
  action          text not null check (action in ('opt_in', 'opt_out')),
  wording_version text not null check (char_length(wording_version) <= 40),
  source          text not null check (source in ('signup', 'settings', 'unsubscribe_link')),
  at              timestamptz not null default now()
);
create index email_consent_log_user_idx on public.email_consent_log (user_id, at);

-- Times the app sets (created_at / updated_at / deleted_at) are unix ms from
-- the device, as in Dexie: "newest edit wins" compares them. server_updated_at
-- is the server's own clock, used only to find "what changed since my last
-- pull".
create table public.saved_trips (
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id                uuid not null,
  name              text not null check (char_length(name) <= 200),
  legs              jsonb not null check (jsonb_typeof(legs) = 'array' and pg_column_size(legs) <= 8000),
  departure         jsonb not null check (jsonb_typeof(departure) = 'object' and pg_column_size(departure) <= 1000),
  default_view      text not null check (default_view in ('map', 'linear')),
  sort_order        double precision not null,
  created_at        bigint not null,
  updated_at        bigint not null,
  deleted_at        bigint,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index saved_trips_pull_idx on public.saved_trips (user_id, server_updated_at);

create table public.user_settings (
  user_id             uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  accent_color        text not null check (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  poll_seconds        smallint not null check (poll_seconds in (15, 30, 60)),
  favourite_route_ids text[] not null default '{}' check (cardinality(favourite_route_ids) <= 100),
  updated_at          bigint not null,
  server_updated_at   timestamptz not null default clock_timestamp()
);

-- ───────── "Newest edit wins" + server timestamps ─────────
-- An upsert carrying an older updated_at than the stored row is ignored
-- (returning NULL from a BEFORE UPDATE trigger skips the row), so a slow or
-- offline device can't overwrite a newer edit. Every accepted write stamps
-- server_updated_at, which is what other devices pull by.

create function public.sync_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.updated_at < old.updated_at then
      return null;
    end if;
    -- A row never moves to another user.
    new.user_id := old.user_id;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger saved_trips_sync_guard
  before insert or update on public.saved_trips
  for each row execute function public.sync_guard();

create trigger user_settings_sync_guard
  before insert or update on public.user_settings
  for each row execute function public.sync_guard();

-- ───────── Helpers ─────────

-- True for an admin in a two-factor session. SECURITY DEFINER so policies on
-- profiles can call it without recursing into profiles' own policies.
create function public.is_admin_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((auth.jwt() ->> 'aal') = 'aal2', false)
     and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin);
$$;

-- ───────── Sign-up: profile + consent from the sign-up form ─────────
-- The app passes, in the sign-up's user metadata:
--   terms_version   the Terms/Privacy version the person accepted (required)
--   email_opt_in    true only if they ticked the (unchecked by default) box
--   consent_wording which version of that checkbox's text they saw
-- No terms_version → the sign-up is refused, so an account can't exist
-- without accepting the terms.

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_terms   text := new.raw_user_meta_data ->> 'terms_version';
  v_opt_in  boolean := coalesce((new.raw_user_meta_data ->> 'email_opt_in')::boolean, false);
  v_wording text := left(coalesce(new.raw_user_meta_data ->> 'consent_wording', 'unknown'), 40);
begin
  if v_terms is null or v_terms !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Terms must be accepted to create an account';
  end if;
  insert into public.profiles (id, terms_version, terms_accepted_at, email_opt_in)
  values (new.id, v_terms, now(), v_opt_in);
  if v_opt_in then
    insert into public.email_consent_log (user_id, action, wording_version, source)
    values (new.id, 'opt_in', v_wording, 'signup');
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────── Account functions the app calls ─────────

-- Turn email updates on/off from Settings. Updates the profile and appends to
-- the consent log in one step; a no-op when nothing changes.
create function public.set_email_opt_in(p_opt_in boolean, p_wording_version text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;
  update public.profiles set email_opt_in = p_opt_in
   where id = v_uid and email_opt_in is distinct from p_opt_in;
  if found then
    insert into public.email_consent_log (user_id, action, wording_version, source)
    values (v_uid, case when p_opt_in then 'opt_in' else 'opt_out' end,
            left(coalesce(p_wording_version, 'unknown'), 40), 'settings');
  end if;
end;
$$;

-- Re-accept updated Terms/Privacy.
create function public.accept_terms(p_version text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_version is null or p_version !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Bad terms version';
  end if;
  update public.profiles
     set terms_version = p_version, terms_accepted_at = now()
   where id = auth.uid();
end;
$$;

-- Delete my account: removes the auth user; every table above cascades, so no
-- rows are left behind.
create function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

-- Functions are executable by everyone by default; narrow that.
revoke all on function public.is_admin_mfa() from public, anon;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.sync_guard() from public, anon, authenticated;
revoke all on function public.set_email_opt_in(boolean, text) from public, anon;
revoke all on function public.accept_terms(text) from public, anon;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.is_admin_mfa() to authenticated;
grant execute on function public.set_email_opt_in(boolean, text) to authenticated;
grant execute on function public.accept_terms(text) to authenticated;
grant execute on function public.delete_my_account() to authenticated;

-- ───────── Row-level security ─────────

alter table public.profiles          enable row level security;
alter table public.email_consent_log enable row level security;
alter table public.saved_trips       enable row level security;
alter table public.user_settings     enable row level security;

-- Not signed in: no access at all. Signed in: only what the policies allow.
revoke all on public.profiles, public.email_consent_log, public.saved_trips, public.user_settings from anon;
revoke all on public.profiles, public.email_consent_log from authenticated;
grant select on public.profiles, public.email_consent_log to authenticated;
revoke all on public.saved_trips, public.user_settings from authenticated;
grant select, insert, update on public.saved_trips, public.user_settings to authenticated;
revoke all on sequence public.email_consent_log_id_seq from anon, authenticated;

-- profiles + consent log: read your own; admin (2FA) reads all. No direct
-- writes: changes go through the functions above.
create policy "own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "admin reads profiles" on public.profiles
  for select to authenticated using ((select public.is_admin_mfa()));

create policy "own consent log" on public.email_consent_log
  for select to authenticated using (user_id = (select auth.uid()));
create policy "admin reads consent log" on public.email_consent_log
  for select to authenticated using ((select public.is_admin_mfa()));

-- Trips + settings: read and write your own; admin (2FA) reads all. Deleting a
-- trip is a soft delete (deleted_at), so there's no DELETE grant; rows go away
-- with the account.
create policy "own trips read" on public.saved_trips
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own trips insert" on public.saved_trips
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own trips update" on public.saved_trips
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "admin reads trips" on public.saved_trips
  for select to authenticated using ((select public.is_admin_mfa()));

create policy "own settings read" on public.user_settings
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own settings insert" on public.user_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own settings update" on public.user_settings
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "admin reads settings" on public.user_settings
  for select to authenticated using ((select public.is_admin_mfa()));
