# Data sources & GTFS primer

Everything this app knows about buses comes from **BC Transit open data**
(<https://www.bctransit.com/open-data/>), row **"Nanaimo"** (BC Transit's
internal operator id for the Regional District of Nanaimo system is **41**).

## What is GTFS?

**GTFS (General Transit Feed Specification)** is the worldwide standard format
for transit schedules — the same data Google Maps and Transit app use. It comes
in two flavours:

| Flavour | Format | What it holds | How often it changes |
|---|---|---|---|
| **GTFS Static** ("schedule") | A `.zip` of CSV files (`.txt`) | Routes, stops, every scheduled trip and its stop times, route shapes, which days each trip runs | BC Transit regenerates it several times a day; each file covers a **rolling ~3-week window** |
| **GTFS-Realtime** | Binary **Protocol Buffers** (`.pb`) | Live vehicle positions, live delays/cancellations, service alerts | Every ~15–30 s |

Spec references: <https://gtfs.org/schedule/reference/> and
<https://gtfs.org/realtime/reference/>.

## Live URLs (Nanaimo, operatorIds=41)

| Data | URL | Browser-fetchable? |
|---|---|---|
| GTFS Static zip | `https://bct.tmix.se/Tmix.Cap.TdExport.WebApi/gtfs/?operatorIds=41` | No CORS — fetched at **build time** in CI |
| RT Vehicle positions | `https://bct.tmix.se/gtfs-realtime/vehicleupdates.pb?operatorIds=41` | **No CORS** → via Cloudflare Worker |
| RT Trip updates | `https://bct.tmix.se/gtfs-realtime/tripupdates.pb?operatorIds=41` | **No CORS** → via Cloudflare Worker |
| RT Service alerts | `https://bct.tmix.se/gtfs-realtime/alerts.pb?operatorIds=41` | **No CORS** → via Cloudflare Worker |
| Bus stops CSV/KML/Shapefile | `https://itpiimdatalakestorage.blob.core.windows.net/open-data/Stops/{CSV,KML,Shapefiles}/Regional_District_of_Nanaimo_Transit_System_stops.{csv,kml,zip}` | Not used at runtime (redundant with GTFS `stops.txt`) |
| Routes Shapefile | `https://itpiimdatalakestorage.blob.core.windows.net/open-data/Routes/Shapefiles/Regional_District_of_Nanaimo_Transit_System_routes.zip` | Not used at runtime (redundant with GTFS `shapes.txt`) |

Verified 2026-12-16: the `.pb` endpoints return `200` with **no
`Access-Control-Allow-Origin` header**, so a browser on GitHub Pages cannot read
them directly. No API key is required. No documented rate limit.

## Terms of use (summary — <https://www.bctransit.com/open-data/terms-of-use/>)

- Limited, revocable, non-exclusive licence to use/reproduce/redistribute.
- **Must attribute BC Transit as the data source.**
- **Must not use BC Transit's name/logo/trade-marks** in a way that suggests the
  app is official (no BC Transit logo, no "BC Transit" in the app name).
- Data is "as is"; no warranty. Show a disclaimer in Settings → About
  ("Data & credits").

## What's in the static feed (from `sample-files/GTFS/…_gtfs_20261216_153354/`)

| File | Rows | Notes |
|---|---|---|
| `agency.txt` | 1 | Timezone **America/Vancouver** |
| `routes.txt` | 22 | `route_id` like `5-NAN`, `route_short_name` `5`, has `route_color`/`route_text_color` |
| `stops.txt` | 842 | `stop_id` == `stop_code` (the number printed on the bus-stop sign) |
| `trips.txt` | 3 368 | `direction_id` 0/1, `trip_headsign`, `shape_id`, `service_id`, `block_id` |
| `stop_times.txt` | 131 466 (~10 MB) | **`timepoint=1` on ~16 %** of rows — these are the *timed* stops printed on paper schedules; others are interpolated estimates |
| `shapes.txt` | 14 695 | Polyline points per `shape_id` with `shape_dist_traveled` (metres) |
| `calendar_dates.txt` | 35 | **No `calendar.txt`** — service is defined purely as explicit dates |
| `feed_info.txt` | 1 | Window `feed_start_date`–`feed_end_date` (e.g. 2026-12-14 → 2027-01-02) |

Gotchas:
- Files start with a **UTF-8 BOM** — strip it before parsing headers.
- **BC is on permanent Pacific Daylight Time (UTC−7)** since 2026-03-08. It
  did not fall back on 2026-11-01. The realtime feed confirms UTC−7 in
  December 2026. tz databases older than 2026e (e.g. Node 25.9 ships 2026a,
  and phones may lag) still switch Vancouver to UTC−8, so `src/lib/time.ts`
  pins Vancouver to a fixed UTC−7 from that date (`BC_PERMANENT_PDT_FROM`).
- Times can exceed `24:00:00` (e.g. `24:05:00` = 12:05 am the next calendar day,
  still on the previous *service day*).
- `trip_id`s are long composite strings (`4028051:14946076:16709808`) and are
  **not stable across feed regenerations** — never persist them in user data.
  Persist `route_id`/`route_short_name` and `stop_id` only.
- Variant routes exist: `15`/`15A`, `20`/`20A`, and `20`/`92` share the
  long name "Hammond Bay".
- Some routes have multiple headsigns per direction (e.g. route 5 dir 1:
  "Fairview - to Downtown" ×102 and "Fairview - to Westwood" ×6) → group by
  **stop pattern**, not just direction.
- The Bus Stops CSV has 863 rows vs 842 in GTFS (includes stops with no
  current service). GTFS wins.

## What's in the realtime feeds (from `sample-files/GTFS/*.pb`)

- **vehicleupdates.pb** — per vehicle: `trip_id`, `start_time`, `start_date`,
  `route_id`, current/next `stop_id`, vehicle id, lat/lon, bearing, timestamp.
- **tripupdates.pb** — per trip: `trip_id`, `route_id`, `stop_time_update[]`
  with per-stop arrival/departure delay or absolute time;
  `schedule_relationship = CANCELED` for cancellations.
- **Trip-less vehicles (checked 2026-12-20):** a few vehicles at any time
  (3–7 of ~23) have a position, speed, odometer and vehicle id but **no trip
  descriptor at all** (no trip_id, no route_id). Some are between trips or
  driving to the start of one at highway speed; some sit at a terminal and
  sign on to their trip only at departure; some apparently run in service
  without signing on. The app draws them as "*" (see plan.md Phase 13
  addendum). Trip updates carry no `vehicle` field and no timestamp, and
  every predicted time has `uncertainty: 0`, so nothing links a trip-less
  bus to a trip.
- **alerts.pb** — e.g. "STOP CLOSURE" (Hospital Commons, route 30),
  "DETOUR" (route 70), "Bus Stop Closed" (stop 110300 on routes 9/20A/31/40),
  and per-trip "Canceled" alerts. `informed_entity` targets a route, a stop,
  a route+stop pair, or a specific trip.

## Local sample data

`sample-files/` holds a snapshot downloaded 2026-12-16 and is the fixture set
for development and unit tests:

```
sample-files/
  GTFS/<hash>_gtfs_20261216_153354/*.txt   static GTFS (unzipped)
  GTFS/{alerts,tripupdates,vehicleupdates}.pb   one realtime snapshot each
  Bus Stops/…                                  CSV / KML / Shapefile (reference only)
  Routes/routes.{shp,dbf,…}                    Shapefile (reference only)
```

Note: the realtime snapshot's `trip_id`s match this static snapshot. Mixing a
fresh realtime feed with an old static feed **will** produce unmatched trips;
the app must degrade gracefully (fall back to route + stop matching).
