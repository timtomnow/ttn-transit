-- Nansit — on-time tracking: "no bus assigned" trips, and every trip's outcome.
--
-- Run once, after 0003, in the ttn-transit-production SQL editor, BEFORE
-- deploying the Worker and the scorer that use it. Claude never runs this
-- against a remote project.
--
-- Why: BC Transit's feed keeps a trip "running" on the timetable even when no
-- bus is on it (zero-delay trip updates, no vehicle). Riders can't tell if it
-- was cancelled without notice or its bus isn't signed in, so it gets its own
-- category next to "ran" and "cancelled".
--
-- About buses, never people: no user ids, no IPs, nothing from the app.
--   ontime_unassigned  raw, kept 60 days: trips seen started with no bus
--                      (first and last time), from the Worker every 5 min
--   ontime_trip_outcome forever: per day, the trips that were cancelled or
--                      never had a bus (the scorer decides; "ran" trips are
--                      in ontime_trip_daily)
--   ontime_coverage    + unassigned: trips scheduled / seen / cancelled /
--                      no bus assigned per day and route
--
-- Compatible with the previous Worker and scorer: the new arguments have
-- defaults, so their calls keep working until they're redeployed.

-- ───────── Tables ─────────

create table public.ontime_unassigned (
  service_date  date     not null,
  route_id      text     not null,
  direction_id  smallint not null check (direction_id in (0, 1)),
  trip_start    integer  not null check (trip_start between 0 and 172800),
  first_seen    timestamptz not null,
  last_seen     timestamptz not null,
  primary key (service_date, route_id, direction_id, trip_start)
);
create index ontime_unassigned_day on public.ontime_unassigned (service_date);

create table public.ontime_trip_outcome (
  day           date     not null,
  route_id      text     not null,
  direction_id  smallint not null check (direction_id in (0, 1)),
  trip_start    integer  not null,
  headsign      text     not null default '',
  outcome       text     not null check (outcome in ('canceled', 'unassigned')),
  primary key (day, route_id, direction_id, trip_start)
);

alter table public.ontime_coverage add column unassigned integer not null default 0;

alter table public.ontime_unassigned   enable row level security;
alter table public.ontime_trip_outcome enable row level security;
revoke all on public.ontime_unassigned, public.ontime_trip_outcome from public, anon, authenticated;

-- ───────── Collector (Worker cron) ─────────

-- Same as 0003, plus p_unassigned: [{d, r, dir, s, t (ms)}], ≤ 300 per call.
drop function public.ontime_collect(text, jsonb, jsonb);
create function public.ontime_collect(
  p_token text,
  p_obs jsonb,
  p_canceled jsonb default '[]'::jsonb,
  p_unassigned jsonb default '[]'::jsonb
)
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
     or jsonb_typeof(p_canceled) <> 'array' or jsonb_array_length(p_canceled) > 300
     or jsonb_typeof(p_unassigned) <> 'array' or jsonb_array_length(p_unassigned) > 300 then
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

  insert into public.ontime_unassigned as u (service_date, route_id, direction_id, trip_start, first_seen, last_seen)
  select service_date, route_id, direction_id, trip_start, min(seen), max(seen)
  from (
    select (e ->> 'd')::date as service_date, e ->> 'r' as route_id, (e ->> 'dir')::smallint as direction_id,
           (e ->> 's')::int as trip_start, to_timestamp((e ->> 't')::bigint / 1000.0) as seen
    from jsonb_array_elements(p_unassigned) e
    where e ->> 'd' ~ '^\d{4}-\d{2}-\d{2}$' and e ->> 'r' is not null and (e ->> 'dir') in ('0', '1')
      and (e ->> 's') ~ '^\d{1,6}$' and (e ->> 't') ~ '^\d{12,14}$'
      and e ->> 'r' in (select w.route_id from public.ontime_watch w)
  ) x
  group by service_date, route_id, direction_id, trip_start
  on conflict (service_date, route_id, direction_id, trip_start) do update
    set first_seen = least(u.first_seen, excluded.first_seen),
        last_seen  = greatest(u.last_seen, excluded.last_seen);

  return kept;
end;
$$;

-- ───────── Scorer (nightly GitHub Action) ─────────

-- Days with sightings or unassigned trips in the last 8 days.
create or replace function public.ontime_days(p_token text)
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
    from (select service_date from public.ontime_obs where service_date >= current_date - 8
          union
          select service_date from public.ontime_unassigned where service_date >= current_date - 8) d
  ), '[]'::jsonb);
end;
$$;

-- Same as 0003, plus 'unassigned': [{r, dir, s, first, last}].
create or replace function public.ontime_export(p_token text, p_day date)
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
    'unassigned', coalesce((select jsonb_agg(jsonb_build_object(
              'r', u.route_id, 'dir', u.direction_id, 's', u.trip_start,
              'first', (extract(epoch from u.first_seen) * 1000)::bigint,
              'last', (extract(epoch from u.last_seen) * 1000)::bigint))
            from public.ontime_unassigned u where u.service_date = p_day), '[]'::jsonb),
    'watched', coalesce((select jsonb_agg(w.route_id) from public.ontime_watch w), '[]'::jsonb)
  );
end;
$$;

-- Same as 0003, plus p_outcomes: [{r, dir, s, hs, o: 'canceled' | 'unassigned'}]
-- and coverage rows' 'unassigned' count.
drop function public.ontime_store(text, date, jsonb, jsonb, jsonb);
create function public.ontime_store(
  p_token text,
  p_day date,
  p_daily jsonb,
  p_trips jsonb,
  p_coverage jsonb,
  p_outcomes jsonb default '[]'::jsonb
)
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
  delete from public.ontime_trip_outcome where day = p_day;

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

  insert into public.ontime_coverage (day, route_id, scheduled, observed, canceled, unassigned)
  select p_day, e ->> 'r', (e ->> 'scheduled')::int, (e ->> 'observed')::int, (e ->> 'canceled')::int,
         coalesce((e ->> 'unassigned')::int, 0)
  from jsonb_array_elements(p_coverage) e;

  insert into public.ontime_trip_outcome (day, route_id, direction_id, trip_start, headsign, outcome)
  select p_day, e ->> 'r', (e ->> 'dir')::smallint, (e ->> 's')::int, left(coalesce(e ->> 'hs', ''), 120), e ->> 'o'
  from jsonb_array_elements(p_outcomes) e
  where e ->> 'o' in ('canceled', 'unassigned') and (e ->> 'dir') in ('0', '1')
  on conflict do nothing;

  delete from public.ontime_obs where service_date < current_date - 60;
  delete from public.ontime_canceled where service_date < current_date - 60;
  delete from public.ontime_unassigned where service_date < current_date - 60;
end;
$$;

-- ───────── Admin ─────────

-- Same as 0003, plus coverage.unassigned and 'missedTrips': the trips most
-- often cancelled or without a bus across the range.
create or replace function public.admin_ontime(p_from date, p_to date, p_route_id text default null)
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
  ),
  o as (
    select * from public.ontime_trip_outcome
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
    'missedTrips', coalesce((select jsonb_agg(x) from (
        select route_id as "routeId", direction_id as "directionId", trip_start as "tripStart",
               max(headsign) as headsign,
               count(*) filter (where outcome = 'canceled')::int as canceled,
               count(*) filter (where outcome = 'unassigned')::int as unassigned
        from o group by route_id, direction_id, trip_start
        order by count(*) desc, route_id, trip_start
        limit 15) x), '[]'::jsonb),
    'coverage', coalesce((select jsonb_agg(x order by x.day) from (
        select day, route_id as "routeId", scheduled, observed, canceled, unassigned from c) x), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

-- ───────── Who may call what ─────────

revoke all on function public.ontime_collect(text, jsonb, jsonb, jsonb) from public;
revoke all on function public.ontime_store(text, date, jsonb, jsonb, jsonb, jsonb) from public;
grant execute on function public.ontime_collect(text, jsonb, jsonb, jsonb) to anon;
grant execute on function public.ontime_store(text, date, jsonb, jsonb, jsonb, jsonb) to anon;
-- ontime_days, ontime_export and admin_ontime keep their 0003 grants (same signatures).
