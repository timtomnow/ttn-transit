-- Nansit — Phase 10B: anonymous usage counters + admin totals (plan.md §5.4).
--
-- Run once, after 0001_accounts.sql, in the ttn-transit-production SQL editor
-- (Dashboard → SQL Editor → New query → paste → Run). Claude never runs this
-- against a remote project.
--
-- The rule: count things, never people.
--   usage_daily   hourly counters only. No raw event rows, no user/device/
--                 install ids, no stop ids, no IP addresses, no free text.
--   log_events    the only way in: validates every field against an
--                 allow-list and adds to a counter. Called by the realtime
--                 Worker (POST /ev), which drops the visitor's IP first.
--   admin_usage, admin_account_stats
--                 totals for the in-app /admin page (admins only). They never
--                 return an email, a user id or anyone's trips.
--
-- Also: the in-app admin no longer reads other people's rows. 0001 let an
-- admin (with two-factor) select every profile, consent-log row, trip and
-- settings row; those policies are dropped here. The owner can still see
-- everything from the Supabase dashboard, which bypasses these rules.

-- ───────── 1. Admin reads only totals, never rows ─────────

drop policy "admin reads profiles" on public.profiles;
drop policy "admin reads consent log" on public.email_consent_log;
drop policy "admin reads trips" on public.saved_trips;
drop policy "admin reads settings" on public.user_settings;
drop function public.is_admin_mfa();

-- True when the signed-in user is the admin (profiles.is_admin, set by hand).
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin);
$$;
revoke all on function public.is_admin() from public, anon, authenticated;

-- ───────── 2. Counters ─────────

-- day/hour are America/Vancouver local time, computed on the phone (which
-- pins BC's permanent UTC−7). route_id is '' for events without a route.
create table public.usage_daily (
  day          date     not null,
  hour         smallint not null check (hour between 0 and 23),
  event        text     not null,
  route_id     text     not null default '' check (route_id ~ '^[A-Za-z0-9._-]{0,32}$'),
  platform     text     not null check (platform in ('ios', 'android', 'desktop', 'other')),
  standalone   boolean  not null,
  app_version  text     not null check (app_version ~ '^\d{1,4}\.\d{1,4}\.\d{1,4}$'),
  -- Counted on a device where the admin has logged in: testing, not real use.
  is_admin     boolean  not null,
  count        integer  not null default 0 check (count >= 0),
  primary key (day, hour, event, route_id, platform, standalone, app_version, is_admin)
);

-- Nobody reads or writes the table directly; only the functions below.
alter table public.usage_daily enable row level security;
revoke all on public.usage_daily from public, anon, authenticated;

-- Adds a batch (≤ 20) of counter increments. Invalid entries are skipped, not
-- stored. Returns how many were counted. The allow-list matches
-- src/data/usageEvents.ts.
create function public.log_events(p_events jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ev        jsonb;
  v_event   text;
  v_route   text;
  v_day     date;
  v_n       integer;
  counted   integer := 0;
  -- "Today" in BC (permanent UTC−7), pinned rather than trusting tz data.
  today     date := ((now() at time zone 'UTC') - interval '7 hours')::date;
begin
  if p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 20 then
    raise exception 'Expected an array of at most 20 events' using errcode = '22023';
  end if;

  for ev in select value from jsonb_array_elements(p_events) loop
    continue when jsonb_typeof(ev) <> 'object';
    -- Nothing extra can ride along.
    continue when exists (
      select 1 from jsonb_object_keys(ev) k
      where k not in ('e', 'd', 'h', 'r', 'p', 's', 'v', 'a', 'n')
    );

    v_event := ev ->> 'e';
    continue when v_event is null or v_event not in (
      'first_open', 'active_day', 'active_week', 'active_month', 'app_open',
      'mode_guest', 'mode_account', 'trip_created', 'trip_edited', 'trip_deleted',
      'trip_viewed', 'trip_route_viewed', 'route_viewed', 'view_linear', 'view_map',
      'wizard_started', 'wizard_completed'
    );

    -- Route events must carry a route_id; every other event must not. A
    -- route_id (e.g. 5-NAN) always has a letter; stop ids are digits only,
    -- so a stop id can never be stored as a route.
    if v_event in ('trip_route_viewed', 'route_viewed') then
      v_route := ev ->> 'r';
      continue when jsonb_typeof(ev -> 'r') is distinct from 'string'
                 or v_route !~ '^[A-Za-z0-9._-]{1,32}$' or v_route !~ '[A-Za-z]';
    else
      continue when ev ? 'r';
      v_route := '';
    end if;

    continue when jsonb_typeof(ev -> 'd') is distinct from 'string'
               or (ev ->> 'd') !~ '^\d{4}-\d{2}-\d{2}$';
    begin
      v_day := (ev ->> 'd')::date;
    exception when others then
      continue;
    end;
    -- Queued offline for up to a week; never in the future.
    continue when v_day < today - 8 or v_day > today + 1;

    continue when jsonb_typeof(ev -> 'h') is distinct from 'number'
               or (ev ->> 'h') !~ '^\d{1,2}$' or (ev ->> 'h')::int > 23;
    continue when jsonb_typeof(ev -> 'p') is distinct from 'string'
               or (ev ->> 'p') not in ('ios', 'android', 'desktop', 'other');
    continue when jsonb_typeof(ev -> 's') is distinct from 'boolean'
               or jsonb_typeof(ev -> 'a') is distinct from 'boolean';
    continue when jsonb_typeof(ev -> 'v') is distinct from 'string'
               or (ev ->> 'v') !~ '^\d{1,4}\.\d{1,4}\.\d{1,4}$';
    continue when jsonb_typeof(ev -> 'n') is distinct from 'number'
               or (ev ->> 'n') !~ '^\d{1,2}$';
    v_n := (ev ->> 'n')::int;
    continue when v_n < 1 or v_n > 50;

    insert into public.usage_daily as u
      (day, hour, event, route_id, platform, standalone, app_version, is_admin, count)
    values
      (v_day, (ev ->> 'h')::smallint, v_event, v_route, ev ->> 'p', (ev ->> 's')::boolean,
       ev ->> 'v', (ev ->> 'a')::boolean, v_n)
    on conflict (day, hour, event, route_id, platform, standalone, app_version, is_admin)
    do update set count = u.count + excluded.count;
    counted := counted + 1;
  end loop;

  return counted;
end;
$$;

-- ───────── 3. Admin totals ─────────

-- Usage counters between two local days (inclusive; null = no limit), summed
-- per day (hours folded away), plus opens by hour of day. Admin-device counts
-- are left out unless p_include_admin.
create function public.admin_usage(p_from date, p_to date, p_include_admin boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;

  with picked as (
    select * from public.usage_daily u
    where (p_from is null or u.day >= p_from)
      and (p_to is null or u.day <= p_to)
      and (p_include_admin or not u.is_admin)
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'day', r.day, 'event', r.event, 'routeId', r.route_id, 'platform', r.platform,
               'standalone', r.standalone, 'appVersion', r.app_version, 'count', r.total)
             order by r.day)
      from (
        select day, event, route_id, platform, standalone, app_version, sum(count)::int as total
        from picked
        group by day, event, route_id, platform, standalone, app_version
      ) r
    ), '[]'::jsonb),
    'opensByHour', coalesce((
      select jsonb_agg(jsonb_build_object('hour', h.hour, 'count', h.total) order by h.hour)
      from (
        select hour, sum(count)::int as total from picked where event = 'app_open' group by hour
      ) h
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

-- Account totals only: how many accounts, new accounts per day, how many
-- opted in to email, terms versions, synced trips. Never an email or id.
-- Admin accounts are left out unless p_include_admin.
create function public.admin_account_stats(p_include_admin boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;

  with acc as (
    select p.id, p.email_opt_in, p.terms_version,
           ((p.created_at at time zone 'UTC') - interval '7 hours')::date as day
    from public.profiles p
    where p_include_admin or not p.is_admin
  ),
  trips as (
    select t.user_id from public.saved_trips t
    where t.deleted_at is null and t.user_id in (select id from acc)
  ),
  recent as (
    select t.user_id from public.saved_trips t
    where t.server_updated_at > now() - interval '30 days' and t.user_id in (select id from acc)
    union
    select s.user_id from public.user_settings s
    where s.server_updated_at > now() - interval '30 days' and s.user_id in (select id from acc)
  )
  select jsonb_build_object(
    'accounts',          (select count(*) from acc),
    'emailOptIn',        (select count(*) from acc where email_opt_in),
    'syncedLast30Days',  (select count(*) from recent),
    'savedTrips',        (select count(*) from trips),
    'accountsWithTrips', (select count(distinct user_id) from trips),
    'newByDay', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'count', d.n) order by d.day)
      from (select day, count(*)::int as n from acc group by day) d
    ), '[]'::jsonb),
    'termsVersions', coalesce((
      select jsonb_object_agg(v.terms_version, v.n)
      from (select terms_version, count(*)::int as n from acc group by terms_version) v
    ), '{}'::jsonb)
  ) into result;

  return result;
end;
$$;

-- ───────── 4. Who may call what ─────────

revoke all on function public.log_events(jsonb) from public;
revoke all on function public.admin_usage(date, date, boolean) from public, anon;
revoke all on function public.admin_account_stats(boolean) from public, anon;
grant execute on function public.log_events(jsonb) to anon, authenticated;
grant execute on function public.admin_usage(date, date, boolean) to authenticated;
grant execute on function public.admin_account_stats(boolean) to authenticated;
