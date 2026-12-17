-- Nansit — Phase 13: on-time performance tracking (plan.md §5.5, Phase 13).
--
-- Run once, after 0001 and 0002, in the ttn-transit-production SQL editor.
-- Claude never runs this against a remote project.
--
-- About buses, never people: no user ids, no IPs, nothing from the app.
--   ontime_watch      the routes being tracked (admin picks them in /admin)
--   ontime_obs        raw sightings, kept 60 days: for each trip and stop
--                     sequence, the first and last time a bus was seen
--                     heading to (or stopped at) that stop
--   ontime_canceled   trips the feed reported cancelled (watched routes)
--   ontime_daily      results per day, route, timed stop and hour (forever)
--   ontime_trip_daily results per day and trip (forever, for "worst trips")
--   ontime_coverage   trips scheduled / seen / cancelled per day and route
--
-- Writers: the realtime Worker's cron (every minute) and the nightly scorer
-- (GitHub Actions). Both call the functions below with a shared token whose
-- SHA-256 is stored in ontime_secret. Set it once (docs/supabase-setup.md §8):
--   insert into public.ontime_secret (id, token_sha256)
--   values (1, sha256(convert_to('<your token>', 'UTF8')));
-- Readers: the admin only, through admin_ontime / admin_ontime_watch.
--
-- On time = 3 min early to 5 min late (plan.md §8 #14, decided 2026-12-17).

-- ───────── Tables ─────────

create table public.ontime_secret (
  id            smallint primary key check (id = 1),
  token_sha256  bytea not null
);

create table public.ontime_watch (
  route_id  text primary key check (route_id ~ '^[A-Za-z0-9._-]{1,32}$'),
  added_at  timestamptz not null default now()
);

create table public.ontime_obs (
  service_date  date     not null,
  route_id      text     not null,
  direction_id  smallint not null check (direction_id in (0, 1)),
  trip_start    integer  not null check (trip_start between 0 and 172800), -- seconds since service-day midnight
  stop_seq      integer  not null check (stop_seq between 0 and 10000),
  stop_id       text     not null,
  first_seen    timestamptz not null,
  last_seen     timestamptz not null,
  stopped       boolean  not null default false, -- ever reported STOPPED_AT this stop
  primary key (service_date, route_id, direction_id, trip_start, stop_seq)
);

create table public.ontime_canceled (
  service_date  date     not null,
  route_id      text     not null,
  direction_id  smallint not null,
  trip_start    integer  not null,
  seen_at       timestamptz not null default now(),
  primary key (service_date, route_id, direction_id, trip_start)
);

create table public.ontime_daily (
  day          date     not null,
  route_id     text     not null,
  stop_id      text     not null,
  hour         smallint not null check (hour between 0 and 23),
  n            integer  not null,
  early        integer  not null,
  on_time      integer  not null,
  late         integer  not null,
  sum_delay_s  bigint   not null,
  max_delay_s  integer  not null,
  primary key (day, route_id, stop_id, hour)
);

create table public.ontime_trip_daily (
  day           date     not null,
  route_id      text     not null,
  direction_id  smallint not null,
  trip_start    integer  not null,
  headsign      text     not null default '',
  n             integer  not null,
  early         integer  not null,
  on_time       integer  not null,
  late          integer  not null,
  sum_delay_s   bigint   not null,
  max_delay_s   integer  not null,
  primary key (day, route_id, direction_id, trip_start)
);

create table public.ontime_coverage (
  day        date     not null,
  route_id   text     not null,
  scheduled  integer,          -- null when the schedule data didn't cover that day
  observed   integer  not null,
  canceled   integer  not null,
  primary key (day, route_id)
);

create index ontime_obs_day on public.ontime_obs (service_date);

-- Nobody reads or writes these directly; only the functions below.
alter table public.ontime_secret     enable row level security;
alter table public.ontime_watch      enable row level security;
alter table public.ontime_obs        enable row level security;
alter table public.ontime_canceled   enable row level security;
alter table public.ontime_daily      enable row level security;
alter table public.ontime_trip_daily enable row level security;
alter table public.ontime_coverage   enable row level security;
revoke all on public.ontime_secret, public.ontime_watch, public.ontime_obs, public.ontime_canceled,
  public.ontime_daily, public.ontime_trip_daily, public.ontime_coverage from public, anon, authenticated;

-- ───────── Token check ─────────

create function public.ontime_token_ok(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_token, '') <> ''
     and exists (select 1 from public.ontime_secret s
                 where s.id = 1 and s.token_sha256 = sha256(convert_to(p_token, 'UTF8')));
$$;
revoke all on function public.ontime_token_ok(text) from public, anon, authenticated;

-- ───────── Collector (Worker cron, every minute) ─────────

-- p_obs: [{d:'YYYY-MM-DD', r, dir, s (trip start sec), q (stop seq), st (stop id),
--          t (ms), x (stopped)}], ≤ 300 per call. Only watched routes are kept.
-- p_canceled: [{d, r, dir, s}]. Returns how many sightings were kept.
create function public.ontime_collect(p_token text, p_obs jsonb, p_canceled jsonb default '[]'::jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  kept integer;
begin
  if not public.ontime_token_ok(p_token) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_obs) <> 'array' or jsonb_array_length(p_obs) > 300
     or jsonb_typeof(p_canceled) <> 'array' or jsonb_array_length(p_canceled) > 300 then
    raise exception 'Bad batch' using errcode = '22023';
  end if;

  with rows as (
    select (e ->> 'd')::date as service_date, e ->> 'r' as route_id, (e ->> 'dir')::smallint as direction_id,
           (e ->> 's')::int as trip_start, (e ->> 'q')::int as stop_seq, e ->> 'st' as stop_id,
           to_timestamp((e ->> 't')::bigint / 1000.0) as seen, coalesce((e ->> 'x')::boolean, false) as stopped
    from jsonb_array_elements(p_obs) e
    where e ->> 'd' ~ '^\d{4}-\d{2}-\d{2}$' and e ->> 'r' is not null and e ->> 'st' is not null
      and (e ->> 'dir') in ('0', '1') and (e ->> 's') ~ '^\d{1,6}$' and (e ->> 'q') ~ '^\d{1,5}$'
      and (e ->> 't') ~ '^\d{12,14}$'
      and e ->> 'r' in (select w.route_id from public.ontime_watch w)
  ),
  -- One row per key (a batch can hold the same bus and stop twice).
  merged as (
    select service_date, route_id, direction_id, trip_start, stop_seq, max(stop_id) as stop_id,
           min(seen) as first_seen, max(seen) as last_seen, bool_or(stopped) as stopped
    from rows
    group by service_date, route_id, direction_id, trip_start, stop_seq
  ),
  ins as (
    insert into public.ontime_obs as o
      (service_date, route_id, direction_id, trip_start, stop_seq, stop_id, first_seen, last_seen, stopped)
    select service_date, route_id, direction_id, trip_start, stop_seq, stop_id, first_seen, last_seen, stopped from merged
    on conflict (service_date, route_id, direction_id, trip_start, stop_seq) do update
      set first_seen = least(o.first_seen, excluded.first_seen),
          last_seen  = greatest(o.last_seen, excluded.last_seen),
          stopped    = o.stopped or excluded.stopped
    returning 1
  )
  select count(*) into kept from ins;

  insert into public.ontime_canceled (service_date, route_id, direction_id, trip_start)
  select (e ->> 'd')::date, e ->> 'r', (e ->> 'dir')::smallint, (e ->> 's')::int
  from jsonb_array_elements(p_canceled) e
  where e ->> 'r' is not null and e ->> 'd' ~ '^\d{4}-\d{2}-\d{2}$' and (e ->> 'dir') in ('0', '1') and (e ->> 's') ~ '^\d{1,6}$'
    and e ->> 'r' in (select w.route_id from public.ontime_watch w)
  on conflict do nothing;

  return kept;
end;
$$;

-- ───────── Scorer (nightly GitHub Action) ─────────

-- Days with sightings in the last 8 days, and whether each was scored already.
create function public.ontime_days(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.ontime_token_ok(p_token) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('day', d.service_date,
             'scored', exists (select 1 from public.ontime_coverage c where c.day = d.service_date)) order by d.service_date)
    from (select distinct service_date from public.ontime_obs
          where service_date >= current_date - 8) d
  ), '[]'::jsonb);
end;
$$;

-- One day's sightings and cancellations, for scoring.
create function public.ontime_export(p_token text, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.ontime_token_ok(p_token) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'obs', coalesce((select jsonb_agg(jsonb_build_object(
              'r', o.route_id, 'dir', o.direction_id, 's', o.trip_start, 'q', o.stop_seq, 'st', o.stop_id,
              'first', (extract(epoch from o.first_seen) * 1000)::bigint,
              'last', (extract(epoch from o.last_seen) * 1000)::bigint, 'x', o.stopped))
            from public.ontime_obs o where o.service_date = p_day), '[]'::jsonb),
    'canceled', coalesce((select jsonb_agg(jsonb_build_object('r', c.route_id, 'dir', c.direction_id, 's', c.trip_start))
            from public.ontime_canceled c where c.service_date = p_day), '[]'::jsonb),
    'watched', coalesce((select jsonb_agg(w.route_id) from public.ontime_watch w), '[]'::jsonb)
  );
end;
$$;

-- Replace one day's results, then purge sightings older than 60 days.
create function public.ontime_store(p_token text, p_day date, p_daily jsonb, p_trips jsonb, p_coverage jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.ontime_token_ok(p_token) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  delete from public.ontime_daily where day = p_day;
  delete from public.ontime_trip_daily where day = p_day;
  delete from public.ontime_coverage where day = p_day;

  insert into public.ontime_daily (day, route_id, stop_id, hour, n, early, on_time, late, sum_delay_s, max_delay_s)
  select p_day, e ->> 'r', e ->> 'st', (e ->> 'h')::smallint, (e ->> 'n')::int, (e ->> 'early')::int,
         (e ->> 'onTime')::int, (e ->> 'late')::int, (e ->> 'sum')::bigint, (e ->> 'max')::int
  from jsonb_array_elements(p_daily) e;

  insert into public.ontime_trip_daily
    (day, route_id, direction_id, trip_start, headsign, n, early, on_time, late, sum_delay_s, max_delay_s)
  select p_day, e ->> 'r', (e ->> 'dir')::smallint, (e ->> 's')::int, left(coalesce(e ->> 'hs', ''), 120),
         (e ->> 'n')::int, (e ->> 'early')::int, (e ->> 'onTime')::int, (e ->> 'late')::int,
         (e ->> 'sum')::bigint, (e ->> 'max')::int
  from jsonb_array_elements(p_trips) e;

  insert into public.ontime_coverage (day, route_id, scheduled, observed, canceled)
  select p_day, e ->> 'r', (e ->> 'scheduled')::int, (e ->> 'observed')::int, (e ->> 'canceled')::int
  from jsonb_array_elements(p_coverage) e;

  delete from public.ontime_obs where service_date < current_date - 60;
  delete from public.ontime_canceled where service_date < current_date - 60;
end;
$$;

-- ───────── Admin ─────────

-- The watch list, or change it: p_route_id + p_on adds/removes one route.
create function public.admin_ontime_watch(p_route_id text default null, p_on boolean default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if p_route_id is not null and p_on is not null then
    if p_on then
      insert into public.ontime_watch (route_id) values (p_route_id) on conflict do nothing;
    else
      delete from public.ontime_watch where route_id = p_route_id;
    end if;
  end if;
  return coalesce((select jsonb_agg(route_id order by route_id) from public.ontime_watch), '[]'::jsonb);
end;
$$;

-- Results between two days (inclusive), optionally for one route.
create function public.admin_ontime(p_from date, p_to date, p_route_id text default null)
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

  with d as (
    select * from public.ontime_daily
    where (p_from is null or day >= p_from) and (p_to is null or day <= p_to)
      and (p_route_id is null or route_id = p_route_id)
  ),
  t as (
    select * from public.ontime_trip_daily
    where (p_from is null or day >= p_from) and (p_to is null or day <= p_to)
      and (p_route_id is null or route_id = p_route_id)
  ),
  c as (
    select * from public.ontime_coverage
    where (p_from is null or day >= p_from) and (p_to is null or day <= p_to)
      and (p_route_id is null or route_id = p_route_id)
  )
  select jsonb_build_object(
    'byRouteDay', coalesce((select jsonb_agg(x order by x.day) from (
        select day, route_id as "routeId", sum(n)::int as n, sum(early)::int as early, sum(on_time)::int as "onTime",
               sum(late)::int as late, sum(sum_delay_s)::bigint as "sumDelay"
        from d group by day, route_id) x), '[]'::jsonb),
    'byStop', coalesce((select jsonb_agg(x) from (
        select route_id as "routeId", stop_id as "stopId", sum(n)::int as n, sum(early)::int as early,
               sum(on_time)::int as "onTime", sum(late)::int as late, sum(sum_delay_s)::bigint as "sumDelay"
        from d group by route_id, stop_id) x), '[]'::jsonb),
    'byHour', coalesce((select jsonb_agg(x order by x.hour) from (
        select hour, sum(n)::int as n, sum(early)::int as early, sum(on_time)::int as "onTime",
               sum(late)::int as late, sum(sum_delay_s)::bigint as "sumDelay"
        from d group by hour) x), '[]'::jsonb),
    'worstTrips', coalesce((select jsonb_agg(x) from (
        select route_id as "routeId", direction_id as "directionId", trip_start as "tripStart",
               max(headsign) as headsign, count(*)::int as days, sum(n)::int as n, sum(late)::int as late,
               sum(early)::int as early, round(sum(sum_delay_s)::numeric / nullif(sum(n), 0))::int as "avgDelay",
               max(max_delay_s)::int as "maxDelay"
        from t group by route_id, direction_id, trip_start
        having sum(n) > 0
        order by (sum(late) + sum(early))::numeric / sum(n) desc, sum(sum_delay_s)::numeric / sum(n) desc
        limit 15) x), '[]'::jsonb),
    'coverage', coalesce((select jsonb_agg(x order by x.day) from (
        select day, route_id as "routeId", scheduled, observed, canceled from c) x), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

-- ───────── Who may call what ─────────

revoke all on function public.ontime_collect(text, jsonb, jsonb) from public;
revoke all on function public.ontime_days(text) from public;
revoke all on function public.ontime_export(text, date) from public;
revoke all on function public.ontime_store(text, date, jsonb, jsonb, jsonb) from public;
revoke all on function public.admin_ontime_watch(text, boolean) from public, anon;
revoke all on function public.admin_ontime(date, date, text) from public, anon;
-- The Worker and the scorer call as anon; the token is what lets them in.
grant execute on function public.ontime_collect(text, jsonb, jsonb) to anon;
grant execute on function public.ontime_days(text) to anon;
grant execute on function public.ontime_export(text, date) to anon;
grant execute on function public.ontime_store(text, date, jsonb, jsonb, jsonb) to anon;
grant execute on function public.admin_ontime_watch(text, boolean) to authenticated;
grant execute on function public.admin_ontime(date, date, text) to authenticated;
