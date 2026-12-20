# Nansit — Product Spec & Build Plan

> App name **Nansit**; repo / base path **`ttn-transit`** (see §8 #7).

A free, personal-use PWA for **Nanaimo (RDN) transit**: explore routes with live
bus positions, build saved trips with a short wizard, and glance at "when is my
next bus" in a map view or a simple linear view. Published on GitHub Pages,
installable on a phone, guest mode by default with optional login/sync.

> **How to use this plan:** work one phase at a time, top to bottom. Each phase
> lists its deliverables and a **Done when** checklist. When a phase is done,
> mark it ✅ here, update [CLAUDE.md](CLAUDE.md) if conventions/code map changed,
> and hand back a proposed commit title + description (Claude never commits).
> The decisions made so far are in **§8**. Open questions #11–15 (privacy,
> analytics, on-time) are at the end of §8 and only need answers before Phase 10B/13.

Status legend: ⬜ not started · 🟡 in progress · ✅ done

| # | Phase | Status |
|---|---|---|
| 0 | Scaffold & infrastructure | ✅ |
| 1 | GTFS static pipeline (build-time) | ✅ |
| 2 | Schedule engine (pure, tested) | ✅ |
| 3 | Realtime proxy — Cloudflare Worker | ✅ |
| 4 | Realtime client layer | ✅ |
| 5 | Map foundation | ✅ |
| 6 | Explore bus routes | ✅ |
| 7 | Create-trip wizard (single leg, either/or routes) | ✅ |
| 8 | Saved trips + trip detail (map view) | ✅ |
| 9 | Linear view | ✅ |
| 10 | Login + cloud sync (Supabase), minimal account data | ✅ |
| 10B | Anonymous usage analytics + admin dashboard | ✅ |
| 11 | PWA polish, offline, attribution, help | ✅ |
| 12 | Multi-step trips (transfers) | ✅ |
| 13 | On-time performance tracking | ✅ |
| 14 | Find stops near you or a place (on-device place search) | ✅ |
| 15 | Trip by location (on-device route suggestions) | ✅ |

---

## 1. Product pillars

1. **"When's my bus?" in one tap.** Opening a saved trip shows the next bus to
   *my* stop, live, before anything else.
2. **Honest data.** Always distinguish *live* (GPS/prediction) from *scheduled*
   times, show data age, and surface alerts/cancellations/detours that affect
   the user's routes and stops.
3. **Free forever.** GitHub Pages + Cloudflare Workers free tier + Supabase free
   tier. No paid map tiles, no API keys that cost money.
4. **Guest-first.** Fully usable with no account; everything lives on-device.
   Login only adds cross-device sync.
5. **Same family as ttn-chords / ttn-list.** Same stack, conventions, look and
   feel, deploy pipeline.
6. **Collect as little as possible.** See §5.4 for details.
   - **Accounts** hold an email address and nothing else: no name, phone, photo
     or location.
   - **Usage stats** are anonymous, aggregated counters. There are no user or
     device IDs, no IP addresses, no location and no stop-level data.
   - **The owner (admin)** logs in with two-factor authentication. They can
     see each account's email, consent status and saved trips, but never a
     password. The usage counters stay anonymous.
   - **Signing up** requires accepting basic Terms & Privacy. Marketing email
     is a separate, **unchecked-by-default opt-in**, recorded under Canada's
     anti-spam law (CASL).

## 2. User journey (target end state)

1. Visit `https://<user>.github.io/ttn-transit/` → "Add to Home Screen".
2. First launch → **Welcome**: `Continue as guest` (default) or `Log in`.
3. **Home** shows the next bus for your last trip, then a 2×2 grid of
   same-size actions (centred icon + title; a bottom ⓘ row expands a
   description; rearranged 2026-12-20): **Live bus map** (`/explore/map`),
   **Routes & stops** (`/explore`), **New trip** (chooser: **Trip by
   location** or **Trip by bus route**, Phase 15) and **My trips**
   (`/trips`).
   - **Explore bus routes and stops** → route list → route detail (map + stop list + live
     buses + alerts) → stop detail (upcoming arrivals across routes).
   - **Create trip** → wizard:
     1. *Routes* — pick one or more routes. Multiple routes in one step =
        **either/or** ("5 or 15, whichever comes first").
     2. *Stops* — pick **board** and **alight** stops (once for the whole
        either/or group). Timed stops shown first; in-between stops expandable.
     3. *When* — **Now** (always "next buses from when I open the app") or a
        **set time** (e.g. 8:15 am, Mon–Fri).
     4. *Preview & confirm* — name the trip, see sample upcoming departures,
        save → lands in **Saved trips** with the new trip open.
   - **Saved trips** → list → **Trip detail**:
     - Next bus to my stop (live ETA or scheduled, delay, which route of the
       either/or group), then the following N buses.
     - Alerts / cancellations / detours touching this trip's routes or stops.
     - Toggle **Map view** ↔ **Linear view** (stop-to-stop line with buses
       moving along it).
     - Quick switcher between saved trips; quick edit of departure time;
       "Edit in wizard"; delete.

## 3. Architecture

```
                 build time (GitHub Actions, nightly + on push)
BC Transit GTFS zip ──► scripts/gtfs/build.ts ──► public/data/*.json ──(vite build)──► GitHub Pages
                                                                          │
 Phone (PWA, React)  ◄──────────── static app + data JSON ────────────────┘
   │  Dexie (IndexedDB): saved trips, settings, guest data
   │
   ├── poll every 15–30 s while visible ──► Cloudflare Worker (ttn-transit-rt)
   │                                           │ fetch + decode protobuf → JSON
   │                                           │ edge-cache ~15 s, CORS
   │                                           └──► bct.tmix.se GTFS-Realtime .pb
   │
   ├── (Phase 10, logged-in only) ──► Supabase: auth + saved_trips/settings sync
   │
   └── (Phase 10B) anonymous counter pings ──► Worker POST /ev ──► Supabase RPC
                                                 (allow-list, rate-limit,   (increments a
                                                  IP never forwarded)        daily counter row)

 Admin (owner) ── login + 2FA ──► /admin dashboard ──► admin-only aggregate RPCs

 (Phase 13, future) Worker cron, every minute ──► watched routes' vehicle
   positions ──► raw arrival observations ──► nightly CI job joins them with
   the schedule ──► on-time aggregates ──► /admin
```

### Why this split
- **Static GTFS is processed at build time in CI, not in a Worker.** Parsing
  ~10 MB of `stop_times.txt` would blow the Workers free-tier CPU limit (10 ms
  per request). GitHub Actions is free for public repos and has minutes to
  spare. The feed covers ~3 weeks ahead, so a nightly rebuild leaves lots of
  runway if one night fails.
- **Realtime must go through a proxy** because the feeds send no CORS headers
  (verified 2026-12-16). The Worker also decodes protobuf → small JSON so the
  phone doesn't ship a protobuf library, and caches at the edge so many phones
  = one upstream request per ~15 s. Free tier: 100 k requests/day — personal use
  at 1 request/15 s while the app is open is far below that.
- **Supabase only holds user data** (saved trips, settings), anonymous usage
  counters, and (Phase 13) on-time observations. Schedules never go in the
  database: they're public, change daily, and are cheapest as static files on
  Pages.
- **Analytics go through the Worker, not straight to Supabase.** The Worker
  checks events against an allow-list, rate-limits them (in memory, never
  stored), and does not pass the client's IP address on. That keeps IPs out of
  Supabase's logs. Free-tier side effect: steady counter writes keep the
  Supabase project from pausing for inactivity.

## 4. Stack & key decisions

| Concern | Choice | Notes |
|---|---|---|
| App | **Vite 8 + React 18 + TypeScript (strict)** | ttn-chords stack, newer toolchain (2026-12-16 security upgrade) |
| Styling | **Tailwind CSS 3**, `darkMode: 'class'`, accent via CSS vars | Mirror ttn-chords tokens |
| Routing | **react-router-dom v7**, `basename = import.meta.env.BASE_URL` | `base: '/ttn-transit/'`; v6 had unpatched advisories |
| Local data | **Dexie** + `dexie-react-hooks` | Saved trips, settings, sync queue |
| PWA | **vite-plugin-pwa**, `registerType: 'prompt'` + `PwaUpdater` | Copy ttn-chords pattern; `404.html` SPA fallback |
| Icons | **lucide-react** | |
| Map | **MapLibre GL JS 6** (`maplibre-gl`, dependency) + **OpenFreeMap** vector tiles (no key, free) | §8 #4. Open-source WebGL vector map: smooth pinch/zoom on phones, GeoJSON layers for routes/stops/buses, built-in geolocate + attribution. Lazy-loaded (~304 KB gz chunk + 151 KB gz worker), never in the main bundle. Basemaps: `positron` (light) / `dark` |
| Place search | Own list in `places/` (OpenStreetMap via the owner's `places:import` + `curated.csv`), shipped as a hashed static asset and searched on the device. **No geocoding service, no new dependency.** | Phase 14; §8 #20 |
| Realtime proxy | **Cloudflare Worker** (`worker/`, wrangler) + `gtfs-realtime-bindings` | Cache API for 15 s edge caching |
| Static GTFS build | Node script (`tsx`) + `fflate` (unzip) + `papaparse` (CSV), all **devDependencies** | Runs in CI + locally against `sample-files/`; nothing ships to the phone |
| Auth/sync | **Supabase** (`@supabase/supabase-js` 2.120, dependency) — Phase 10 | Hosted login (bcrypt passwords, emailed codes, 2FA later) + Postgres with row-level security, free tier; building login ourselves on Cloudflare was the riskier option. Project `ttn-transit-production` (§8 #3). **Lazy-loaded** (~57 KB gz chunk) only when a session exists or the login screen opens, so guests never download it |
| Analytics | Own counters: Worker `POST /ev` → Supabase RPC `log_events` (batched upsert +n). **No third-party analytics SDK, no new dependency.** | Phase 10B; §5.4 |
| Admin charts | Hand-rolled Tailwind column + bar-list charts (`components/admin/charts.tsx`); add a chart lib only if this becomes painful | Phase 10B |
| Help | **react-markdown 10** + **remark-gfm 4** (dependencies), **@tailwindcss/typography** (devDependency) | Phase 11. Same in-app Help as plot-my-notes (the ttn-docs reference app): guides are Markdown in `src/content/help/`, rendered with `prose`. Lazy-loaded with the Help pages (~185 KB raw chunk), never in the main bundle |
| Tests | **Vitest 4** (unit, against `sample-files/`) + **fake-indexeddb** (Dexie repo tests in Node); Playwright MCP for manual UI checks | |
| Deploy | GitHub Actions → GitHub Pages (`schedule` nightly + push) | Worker deployed with `wrangler deploy` (manual by user) |

New top-level dependencies need a line in this table and a reason.

## 5. Data model

### 5.1 Generated static data (`public/data/`, git-ignored) ✅ built in Phase 1

Compact JSON, split so the phone downloads only what it needs. The exact types
are in `src/data/types.ts`, which is the source of truth.

```
data/
  meta.json            { schemaVersion, feedVersion, feedStart, feedEnd, builtAt, timezone,
                         agencyName, source, counts, files: {routes, stops, services: hash},
                         routeFiles: {routeId: hash} }
  routes.json          [{ id, short, long, color, textColor, sort }]
  stops.json           [{ id, code, name, lat, lon, wheelchair, routes: [routeId] }]
  services.json        { [serviceId]: ["20261216", ...] }   // calendar(.txt) + calendar_dates
  route/<routeId>.json {
    routeId,
    patterns: [{
      id, directionId, headsign, shapeId,
      stopIds: string[], distM: number[], timepoint: (0|1)[],   // parallel, per stop
      timings: [{ arr: number[], dep?: number[] }],             // s from first arrival
      trips: [[startSec, timingIndex, serviceId, tripId, blockId], ...]  // sorted
    }],
    shapes: { [shapeId]: { poly: encodedPolyline, lenM } }   // simplified to ~5 m
  }
```

- **Pattern** = a unique ordered stop list for a route + direction + headsign +
  shape. **Timing variant** = one distinct set of per-stop offsets. Running
  times change by time of day, and about a third of trips have dwell time, so
  `dep` is only present when it differs from `arr`.
- Each trip is one row: a start time plus a timing index.
- Sample feed: 3,368 trips → 65 patterns / 632 timings.
- **Actual size: 596 KB raw / 115 KB gzipped** for the whole system, down
  from ~12 MB of GTFS text.
- Missing (non-timepoint) times are interpolated by distance. `timepoint`
  defaults to 1 when a time is present.
- **Caching:**
  - `meta.json` is fetched `no-cache` and is network-first in the service
    worker.
  - Every other file is fetched as `file.json?v=<content hash>` and is
    cache-first.
  - Data is **not** precached, so a nightly data change doesn't trigger an app
    update prompt.
- `npm run gtfs:sample` builds from `sample-files/`. `npm run gtfs:live`
  downloads the live zip to `.cache/` and builds. `predev`/`prebuild` build
  from the sample only if `public/data/` is missing. CI runs `gtfs:live` and
  fails the deploy on any data error.

### 5.2 Realtime JSON (from the Worker, Phase 3)

```ts
GET /rt/all → {
  fetchedAt: number,                    // unix ms, upstream header timestamp
  vehicles: [{ id, tripId, routeId, startDate, startTime, lat, lon, bearing?,
               stopId?, status?, ts }],
  tripUpdates: [{ tripId, routeId, startDate, startTime, canceled: boolean,
                  stops: [{ stopId, seq?, arr?: number, dep?: number, delay?: number, skipped?: boolean }] }],
  alerts: [{ id, header, description, cause?, effect?, url?,
             activePeriods: [{start?, end?}],
             entities: [{ routeId?, stopId?, tripId? }] }]
}
```
Plus `/rt/vehicles`, `/rt/trip-updates`, `/rt/alerts` individually.

### 5.3 User data (Dexie now; mirrored to Supabase in Phase 10)

```ts
type StopChoice =
  | { kind: 'stop'; stopId: string }                     // any real stop
  | { kind: 'between'; fromStopId: string; toStopId: string }; // §8 #1 (reserved for later)

type TripLeg = {
  routeIds: string[];        // either/or group, e.g. ['5-NAN', '15-NAN']
  board: StopChoice;
  alight: StopChoice;
};

type Departure =
  | { kind: 'now' }
  | { kind: 'fixed'; time: 'HH:MM'; days: number[] /* 0=Sun..6 */; windowMin?: number };

type SavedTrip = {
  id: string;                // newId()
  name: string;
  legs: TripLeg[];           // 1–3 buses (Phase 12: transfers)
  departure: Departure;
  defaultView: 'map' | 'linear';
  sortOrder: number;
  createdAt: number; updatedAt: number; deletedAt?: number; // soft delete for sync
};

type AppSettings = { id: 'app'; mode: 'guest' | 'account'; theme; accent;
                     pollSeconds: 15 | 30 | 60; lastOpenedTripId?: string;
                     favouriteRouteIds: string[];           // favourites: Phase 6, DB v2
                     prefsUpdatedAt: number; ... };         // Phase 10, DB v3: version of the synced prefs
```

**Rule:** user data stores only stable identifiers — `route_id` and `stop_id`.
Never `trip_id`, `shape_id`, `service_id` or pattern ids (they change when the
feed regenerates). Direction is derived at query time from the board/alight
order on each route's patterns.

### 5.4 Privacy & usage analytics (Phase 10B)

**Account data (Supabase, Phase 10).** At the end of the day, the only personal
data we hold is an email address, *and only if someone creates an account*.
Alongside it we keep their terms acceptance, their email-consent choice, and
the trips and settings they chose to sync.

```sql
-- auth.users (managed by Supabase Auth): email + password hash. We never read
--   or copy the hash.
profiles (
  id uuid primary key references auth.users on delete cascade,
  is_admin boolean default false,
  terms_version text not null,          -- e.g. '2027-01-01'
  terms_accepted_at timestamptz not null,
  email_opt_in boolean not null default false,
  created_at timestamptz default now()
)
email_consent_log (                     -- CASL proof of consent; append-only
  id bigserial primary key,
  user_id uuid references auth.users on delete cascade,
  action text check (action in ('opt_in','opt_out')),
  wording_version text not null,        -- which checkbox text they saw
  source text not null,                 -- 'signup' | 'settings' | 'unsubscribe_link'
  at timestamptz default now()
)
```

- **Passwords** are handled entirely by Supabase Auth.
  - They are stored only as **salted bcrypt hashes** in `auth.users`, and are
    never in our tables, logs, analytics or Dexie.
  - The app never sends a password anywhere except Supabase's auth endpoint
    over HTTPS.
  - Minimum length is 8 characters.
  - "Email me a sign-in link" (magic link, no password at all) is offered as
    an alternative.
  - A database leak would expose bcrypt hashes, which can't be reversed into
    usable passwords at any practical cost.
- **Signup form:**
  - email, password
  - **required** checkbox "I agree to the Terms and Privacy Policy" (links)
  - **optional, unchecked** checkbox "Email me occasional updates about Nansit
    (unsubscribe any time)"
  - Saving writes `profiles` and, if the box was ticked, an `opt_in` row in
    `email_consent_log`.
- **Settings → Account:**
  - Toggle email updates. Each change appends to `email_consent_log` and
    updates `profiles.email_opt_in`.
  - Change password (Supabase).
  - **Delete my account**: removes the auth user and cascades to all of their
    rows.
- **RLS:**
  - Users can read and write their own rows only.
  - ~~The admin can read all users' rows (aal2-gated policies).~~ Phase 10
    shipped that; **Phase 10B removed it**: in the app the admin gets totals
    only (see "Admin access" below). The owner sees records in the Supabase
    dashboard.
  - The admin cannot write other users' data. Nobody can read password hashes.
- **Terms & Privacy pages** (`/terms`, `/privacy`) are versioned in code. Plain
  language: what's stored, why, who can see it (you and the app owner),
  deletion, the anonymous counters, and BC Transit's data disclaimer. Bumping
  `terms_version` asks existing users to re-accept on next login. (These are
  simple templates, not legal advice.)

**Stored on the device (Dexie), per feature:**
- `settings.favouriteRouteIds` (Phase 6): the routes you starred in Explore,
  as `route_id`s only, so they can be listed first. Route ids are public and
  shared by every rider, so they say nothing about where you live (unlike
  stops, which is why favourite stops aren't stored). In Phase 10 they sync
  with `user_settings` like other settings.
- `settings.prefsUpdatedAt` (Phase 10): a timestamp for when a synced
  preference last changed, so "newest edit wins" between devices. Not
  personal.
- `outbox` (Phase 10): which trips / settings changed and still need
  uploading (key + timestamp only). Never sent while in guest mode.
- `syncState` (Phase 10): the Supabase user id that the data on this device
  belongs to (to ask "bring my trips in?" on login), the last pull position
  and the last sync time. Stays on the device.
- The login session (Phase 10): supabase-js keeps its access/refresh tokens
  in localStorage (`ttn-transit-auth`) while logged in. Logging out removes
  it.

**Synced to the account (Supabase, Phase 10).** `saved_trips` (the
SavedTrip fields, route/stop ids only) and `user_settings` (accent, poll
interval, favourite route ids). Device-only and never uploaded: theme,
mode, last opened trip.

**Never collected, anywhere:**
- plaintext passwords (Supabase stores a bcrypt hash; we never touch it)
- names, phone numbers, photos or IP addresses
- GPS location (nearby-stops maths stays on the device; Phase 14's "Stops near
  me" keeps the position in memory only: not stored, not in the URL, not sent)
- place searches (Phase 14: the place list ships with the app and is searched
  on the device; the only outside lookup is the owner's `places:import`)
- device fingerprints
- user, device or install IDs in analytics
- stop IDs in analytics, because a regular boarding stop can point to someone's
  home

**Anonymous usage counters.** There are no raw event rows, only counters:

```sql
usage_daily (
  day date, hour smallint,          -- America/Vancouver local time
  event text,                       -- allow-listed name (below)
  route_id text null,               -- only for route-level events
  platform text,                    -- 'ios' | 'android' | 'desktop' | 'other'
  standalone boolean,               -- installed PWA vs browser tab
  app_version text,
  count integer,
  primary key (day, hour, event, route_id, platform, standalone, app_version)
)
```
As built (`0002_usage.sql`): `route_id` is `''` (not null) for events
without a route so it can sit in the primary key, and an `is_admin` column
marks counts from the admin's devices. `log_events(p_events jsonb)` takes a
batch of ≤ 20, validates every field (allow-listed name, route_id with a
letter so a stop id can't pass, day within the last week, platform enum,
version format, count 1–50, no extra keys), skips anything invalid and runs
`insert … on conflict do update set count = count + n`.

**Events**, and how user counts work without IDs. The device keeps "already
sent" flags locally, so each device counts once per period:

| Event | Sent when | Answers |
|---|---|---|
| `first_open` | once per device, ever | installs / new users over time |
| `active_day` / `active_week` / `active_month` | first open in that local day / ISO week / month | daily, weekly and monthly active users |
| `app_open` | each cold start or return from background (>30 min) | how often it's used (`app_open ÷ active_day`) |
| `mode_guest` / `mode_account` | with `active_day` | guest vs logged-in split |
| `trip_created` / `trip_edited` / `trip_deleted` | on save or delete | trips over time |
| `trip_viewed` | opening trip detail | how much trips are used |
| `trip_route_viewed` (+ `route_id`, one per route in the trip) | opening trip detail | which routes people rely on |
| `route_viewed` (+ `route_id`) | opening route detail | explore usage per route |
| `view_linear` / `view_map` | toggling the trip view | feature usage |
| `wizard_started` / `wizard_completed` | wizard funnel | where people drop off |

Logged-in account totals come straight from `auth.users` and `saved_trips`
counts (admin-only RPC). Guests' saved-trip totals are estimated as
`trip_created − trip_deleted`.

Known limits, which we accept for privacy: clearing site data or a new device
counts as a new user, and there's no per-user retention or cohort analysis.

**User control.**
- Settings toggle "Share anonymous usage counts". Default per §8 #11.
- Turned off automatically when the browser sends Global Privacy Control or Do
  Not Track.
- Never sent from `npm run dev`.
- Plain-language note on the Welcome screen and in Settings → Privacy (the
  About page was removed 2026-12-17; the full list is on the Privacy page).

**Admin access** (as built in 10B, §8 #13).
- `profiles.is_admin` is set by hand in SQL. There is no UI that grants it.
- The in-app admin sees **totals only**: the anonymous counters and account
  totals (how many accounts, opted in, synced trips, new accounts per day,
  terms versions). Never an email, a user id or anyone's trips. 10B dropped
  0001's "admin reads everyone's rows" policies; the owner uses the Supabase
  dashboard for individual records.
- Admin RPCs (`admin_usage`, `admin_account_stats`) are `security definer`
  and check `is_admin`. No second factor, because they return nothing
  personal.
- The `/admin` route shows "Admins only" to everyone else.

**Stored on the device for counting (Dexie v4, Phase 10B).**
- `settings.shareUsage`: the "Share anonymous usage counts" switch (on by
  default, device-only, never synced).
- `usageQueue`: counter increments waiting to send (event, local day/hour,
  route_id if any, platform, installed, app version, admin flag, count).
  Week-old entries are dropped.
- `usageState`: which periods were already counted (first open sent; last
  day / ISO week / month; last day the guest/account split was counted) and
  `adminDevice` (the admin logged in here; cleared in Settings). Never sent.
- `usage_daily.is_admin` (server): counts from the admin's devices, so
  testing can be left out of the dashboard.

### 5.5 On-time observations (Phase 13; as built in 0003_ontime.sql, see Phase 13)

```sql
ontime_watch (route_id text primary key, added_at timestamptz)   -- which routes to track
ontime_obs (                                                      -- raw, kept 60 days
  service_date date, route_id text, trip_start text,  -- 'HH:MM:SS' (trip_ids aren't stable)
  stop_id text, observed_at timestamptz, source text, -- 'vehicle' | 'tripupdate'
  primary key (service_date, route_id, trip_start, stop_id)
)
ontime_daily (                                                    -- aggregates, kept forever
  day date, route_id text, stop_id text null, hour smallint,
  n integer, on_time integer, early integer, late integer,
  avg_delay_s integer, p90_delay_s integer, canceled integer
)
```
Stop IDs are fine here. These are public bus stops and buses, not users.
0004 adds `ontime_unassigned` and `ontime_trip_outcome` ("no bus assigned"
and per-trip outcomes; Phase 13 addendum), also about buses only.

## 6. Phases

### Phase 0 — Scaffold & infrastructure ✅
- Vite + React + TS strict + Tailwind + router + Dexie + vite-plugin-pwa,
  mirroring ttn-chords (`vite.config.ts` with `base: '/ttn-transit/'`,
  `spaPagesFallback`, `PwaUpdater`, theme + accent, eslint, vitest, `npm run check`).
- Dev server port **5175** (ttn-chords uses 5174).
- App shell: `Welcome` (Guest active; Log in disabled "coming soon"), `Home`
  with the three actions + Settings, placeholder pages per route.
- `src/db/schema.ts` + `src/db/repo.ts` with `savedTrips` and `settings` tables.
- `.github/workflows/deploy.yml` (copy of ttn-chords, plus a `schedule:` cron,
  e.g. `0 10 * * *` = ~2–3 am Pacific, and a data-build step stubbed for Phase 1).
- Branding **Nansit** (§8 #7): manifest `name`/`short_name` "Nansit", `<title>`
  Nansit, a `Logo` component holding the logo space that renders a bold text
  wordmark "Nansit" for now, and placeholder SVG icons made from that wordmark.

**Done when:** `npm run check` passes; `npm run dev` shows Welcome → Home with
working nav; PWA installs from `npm run preview`.

### Phase 1 — GTFS static pipeline ✅
- `scripts/gtfs/build.ts`: input = zip URL, zip file, or unzipped folder
  (`--from sample-files/GTFS/<dir>`); output = `public/data/` per §5.1.
  Strip BOMs; parse `HH:MM:SS` incl. >24h to seconds; derive patterns; encode
  + simplify shapes; attach `routes[]` to each stop; hash per-route files.
- npm scripts: `gtfs:sample` (from `sample-files/`), `gtfs:live` (download
  live zip to `.cache/` then build). `predev`/`prebuild` ensure data exists.
- CI: download live zip → build → `npm run check` → deploy. If the download
  fails, fail the job (previous deployment stays live).
- `src/data/loader.ts`: typed fetch of `meta.json`, `routes.json`,
  `stops.json`, lazy `route/<id>.json` with in-memory + SW caching.
- Unit tests (against sample-files): row counts, BOM handling, 24h+ times,
  route 5 has a "to Westwood" short-turn pattern, every trip's stops resolve.

**Done when:** `npm run gtfs:sample` produces data; tests pass; a dev page lists
routes with colours from the generated data; total data size reported.

### Phase 2 — Schedule engine ✅
Pure functions in `src/lib/schedule/`, fully unit-tested, no React:
- **Service day** resolution in `America/Vancouver` (DST-safe; a 24:30 trip on
  service day D is 00:30 on D+1). Uses `Intl` — no timezone library.
- `departuresAt(stopId, { routeIds?, from: Date, limit })` → scheduled
  arrivals with route, pattern, headsign, tripId, `timepoint`.
- `tripOptions(leg, from, limit)` → for an either/or leg: every pattern on any
  listed route that visits board *before* alight; returns merged, time-sorted
  `{ routeId, tripId, boardTime, alightTime }`. Handles the `between` stop kind.
- `stopsForRoutes(routeIds)` → ordered stop lists per direction/pattern for the
  wizard, flagging timepoints and which routes serve each stop.
- Feed-window guard: warn if `now` is within 3 days of `feedEnd`.

**Done when:** tests cover 5-or-15 either/or, a late-night >24h trip, a DST
boundary date, and a stop served in both directions.

**As built:**
- **Context.** `src/lib/schedule/` works over a `ScheduleContext` (loaded route
  files + a service-day index) built with `makeContext()`. Callers load data.
  The engine never fetches.
- **Service days.** Service-day starts follow the GTFS "noon minus 12h" rule,
  so DST days are correct. Every query scans from *yesterday's* service day,
  so trips past midnight show up.
- **Loop routes.** 14 patterns start and end at the same stop. A stop can
  appear twice in a pattern, and board/alight picks the shortest valid ride.
  You can't board at a trip's last stop.
- **`tripOptions` / `tripOptionsAround`** return a `TripOption` per trip, with
  board/alight times, ride length, and the `tripId` / `serviceDay` /
  `startSec` that realtime matching needs. A `'between'` choice adds a
  boarding window.
- **Wizard helpers:**
  - `routeStopLists` merges patterns per direction (short-turn stops marked
    `partial`).
  - `stopsServedBy` gives route badges per stop.
  - `alightOptions` lists reachable stops, nearest first.
- **`departureAnchor`** handles fixed-time trips: the next matching weekday,
  with a 30-minute grace period today.
- **`feedWindowStatus`** reports the feed as ok / expiring (≤ 3 days left) /
  expired / not-started.
- **Timezone fix (2026-12-16).** BC moved to permanent PDT (UTC−7), which
  BC Transit's feed confirms. Older tz databases still say UTC−8 after
  2026-11-01, so `time.ts` pins Vancouver to UTC−7 from then. DST mechanics
  are now tested on America/Los_Angeles, and a test checks the offset
  against the realtime sample. CI moved to Node 24 (`.nvmrc`).

### Phase 3 — Realtime proxy (Cloudflare Worker) ✅
- `worker/` package: `wrangler.toml` (name `ttn-transit-rt`), `src/index.ts`.
- Routes `/rt/all`, `/rt/vehicles`, `/rt/trip-updates`, `/rt/alerts`,
  `/health`. Decode with `gtfs-realtime-bindings`, map to §5.2 JSON.
- Edge cache via Cache API, TTL 15 s (configurable var); on upstream error
  serve last good copy with `stale: true`.
- CORS: allow `https://<user>.github.io` + `http://localhost:5175` only
  (allow-list in a var). GET only.
- `MOCK=1` mode serves decoded `sample-files/GTFS/*.pb` for offline dev and
  deterministic tests (fixtures copied into `worker/fixtures/` at build).
- Unit tests for the protobuf → JSON mapping using the sample `.pb` files
  (expect the 30-NAN stop closure, 70-NAN detour, and a canceled trip).
- README section: how to `wrangler login` and `wrangler deploy` (user runs it).

**Done when:** `npm run worker:dev` serves JSON locally from live feeds and from
mocks; tests pass; documented deploy steps.

**As built:**
- **One package.** `worker/` is not a separate package: Wrangler,
  `gtfs-realtime-bindings` and `@cloudflare/workers-types` are root
  devDependencies. Scripts: `worker:dev` (live), `worker:mock` (fixtures),
  `worker:deploy` (run by the owner).
- **Code layout:**
  - `handler.ts` and `decode.ts` work in any runtime, so they're tested in
    Node.
  - `index.ts` is the Cloudflare entry (Cache API, 8 s upstream timeout).
  - `mock.ts` bundles `sample-files/GTFS/*.pb` through a wrangler `Data` rule
    (a separate entry, so the production bundle carries no fixtures).
- **Decoder speed.** The official decoder takes ~1 ms for the 158 KB
  trip-updates feed in Node, comfortably inside the free tier's 10 ms CPU.
  The decoder only emits optional fields the feed actually set: protobufjs
  otherwise reports proto2 defaults, e.g. `directionId: 0` or `bearing: 0`.
- **Payload.** Full `/rt/all` is ~280 KB raw / **36 KB gzipped**.
  `?routes=5-NAN,15-NAN` trims it to **~3.5 KB**, and the app should always
  pass the routes it shows. Alerts that name no route (stop/trip/system-wide)
  are always included.
- **Caching:**
  - Fresh copy at the edge for 15 s.
  - Last good copy kept 10 min and served with `stale: true` if upstream
    fails.
  - Browser `max-age` is half the edge TTL.
  - Mock and live use separate cache keys.
- **CORS.** Allow-list in `wrangler.toml` (`https://timtomnow.github.io` +
  localhost:5175). Requests from other browser origins get 403.
- **Verified locally in workerd.** Live: 36 buses, feed age 8–14 s, first
  upstream fetch ~1.4 s, cached ~7 ms. Mock: 41 buses / 111 trip updates /
  28 alerts.
- **Data notes for Phase 4.** Some alerts have an empty `header`, so fall back
  to the description. Mock timestamps are from Wed 2026-12-16 ~09:00 PST, so
  use a fixed clock with mock data.

### Phase 4 — Realtime client layer ✅
- `src/lib/realtime/client.ts` + `useRealtime()` hook: polls `/rt/all` every
  `pollSeconds` **only while the document is visible**; backs off on errors;
  exposes `{ data, ageSec, status: 'live' | 'stale' | 'offline' }`.
- **Merge** realtime into scheduled results: match by `tripId`; fallback match
  by `routeId + startTime + startDate`; apply per-stop delay propagation
  (last known delay carries forward); mark cancellations and skipped stops.
- **Vehicle progress:** project a vehicle's lat/lon onto its pattern shape →
  distance along route → "between stop A and B, x % of the way" (used by both
  map and linear views).
- **Alert relevance:** `alertsFor({ routeIds, stopIds, tripIds })`, active-period
  filtering.
- UI atoms: `LiveBadge` (live vs scheduled), `DataAge`, `AlertBanner`,
  `ArrivalRow` ("3 min · Live · +2 late").

**Done when:** a dev page shows next arrivals at a chosen stop with live
deltas from the mock worker; tests cover merge + projection + alert filtering.

**As built:**
- **`src/lib/realtime/`** is pure apart from `client.ts`:
  - `match` finds a trip by tripId, falling back to route + service day +
    start time.
  - `predict` follows GTFS-RT rules: an exact stop update wins; otherwise the
    delay carries forward, stopped by NO_DATA; skipped / canceled are
    respected; stops behind the bus are "passed".
  - `progress` projects the GPS position onto the shape, constrained by the
    feed's stop sequence; STOPPED_AT trumps GPS.
  - `alerts`: a route+stop alert matches on the route when the query isn't
    scoped to stops; alerts with no text are dropped; empty headers fall back
    to the description.
  - `status`: live ≤ 90 s, stale ≤ 10 min or Worker-stale, offline beyond.
  - `merge` produces `LiveStopEvent` / `LiveTripOption`, plus
    `locateVehicle`.
- **Honest "Live" labels.** A trip that hasn't started, with no tracked bus,
  shows as Scheduled unless the feed predicts ≥ 1 min deviation. (BC Transit
  sends restated-timetable predictions for future trips.)
- **`useRealtime(routeIds)`:**
  - polls `/rt/all?routes=…` at the Settings interval, only while visible
  - refreshes on return to the app
  - exponential backoff up to 2 min
  - only exposes `index` when live or stale
  - `clockOffsetMs` shifts "now" to the snapshot time in mock mode
- **Data hooks.** `useSchedule(routeIds)` builds a ScheduleContext. Pattern
  gained an optional `stopSeq` (only when stop_sequence isn't 1..n; it always
  is today).
- **UI atoms:** `LiveBadge`, `DataAge`, `AlertBanner`, `ArrivalRow`.
  `lib/format.ts` goes through `lib/time`, never Intl's own Vancouver zone.
- **`/dev/realtime?stop=<id>`** is the check page (not in nav). Verified with
  the mock worker:
  - Woodgrove shows a tracked route 1 bus Live and later trips Scheduled.
  - Hospital Commons (#109983) shows the STOP CLOSURE alert, and route 30
    buses as "Not stopping" (the feed marks the stop skipped).
  - It polls every 15 s with the route filter.

### Phase 5 — Map foundation ✅
- `components/map/TransitMap.tsx` (MapLibre + OpenFreeMap style), centred on
  Nanaimo, light/dark styles following the theme.
- Layers: route shapes (route colour), stops (timepoints larger), vehicles
  (route-coloured marker with bearing arrow, animate between polls), selected
  stops (board/alight pins), "you are here" (optional geolocation).
- Lazy-load the map bundle (`React.lazy`) so Home stays fast.
- Attribution: OpenStreetMap / OpenFreeMap + "Transit data: BC Transit".

**Done when:** a dev page shows route 5 shape, its stops and live/mock vehicles
on a smooth mobile map in both themes.

**As built:**
- **`maplibre-gl` 6.21.0.** MapLibre 6 ships its web worker as a separate
  `.mjs` file. `TransitMap` passes its Vite `?url` to `setWorkerUrl()`, and the
  PWA precache now includes `*.mjs` so the map chunk and worker are cached
  together.
- **Lazy loading.** Always import `{ TransitMap }` from `components/map`
  (`React.lazy` + Suspense placeholder + an error boundary saying "Map
  unavailable"). Bundle impact:
  - main JS 322 → 330 KB (106 → 109 KB gz), from the dev page and pure helpers
  - map chunk 1.1 MB / **304 KB gz** + worker 524 KB / **151 KB gz** + CSS
    10 KB gz, fetched only when a map is shown
  - precache 349 KB → 2.0 MB: the service worker fetches the map code in the
    background after the first visit, so maps open offline-ready
- **Basemaps.** OpenFreeMap has liberty, bright, positron, dark and fiord.
  **Positron** (light) and **Dark** are muted greyscale, so route colours stand
  out. A theme change reloads the basemap and re-adds our layers.
- **Pure logic in `src/lib/map/`**, tested against the sample feed:
  - `routeLines` (each shape once, route colour)
  - `routeStops` (a stop is a timepoint if any pattern times it)
  - `stopPins`, `boundsOf`/`boundsKey`
  - `vehicleMarkers`: a bus matched to its trip and within 40 m of its line is
    drawn *on* the line, pointing along it. Only 23 of 41 sample buses send a
    heading. Buses further off (detours) use raw GPS + the feed's heading.
    Unmatched buses still show ("trip unknown").
  - `tweenPose`: buses glide ~1.5 s from the last drawn position to the new
    report, following the road when both are on the same line (≤ 1.5 km),
    else a straight line. **No extrapolation**: a bus is never drawn where it
    hasn't been reported. Reduced motion → jump.
  - `geo/project.ts` gained `pointAtDistance` + `bearingDeg`.
- **Layers** (`components/map/layers.ts`): route casing + line, in-between
  stops (zoom ≥ 13), timepoints (always, larger, labelled at zoom ≥ 13.5),
  board/alight pins, vehicles. Marker images are drawn on a canvas on demand
  (`setMissingStyleImageResolver`), one per route colour. Delayed (stale) data
  fades the buses.
- **Interaction.** Flat, north-up map (rotation/pitch off). Taps use a 14 px
  slop box and prefer buses > pins > stops. "You are here" is MapLibre's
  `GeolocateControl` (browser location, never sent anywhere), opt-in per map
  via `showLocate`.
- **Attribution** is always expanded (never the collapsed ⓘ): the tile
  source's OpenFreeMap / OpenMapTiles / OpenStreetMap credit + "Transit data:
  BC Transit". The About page lists the map credit too.
- **`/dev/map?route=5-NAN`** (comma-separate for more routes) is the check
  page: route chips, theme buttons, tap stops for board → alight pins, tap a
  bus for its details. Verified at 390×844:
  - light + dark with the mock worker
  - with the live worker: 29 buses, each gliding through ~14 frames per poll
- **Known, not ours:** OpenFreeMap's styles log a few console warnings
  (highway-shield filters, a missing `wood-pattern` in Dark). Offline the
  basemap tiles don't load (Phase 11). With many routes at once, buses
  overlap at region zoom. The real screens show one or two routes.

### Phase 6 — Explore bus routes ✅
- **Route list:** coloured route chips, long name, alert count, "N buses live".
  Search by number/name.
- **Route detail:** direction/headsign toggle; map (shape, stops, vehicles);
  scrollable stop list (timepoints emphasised) with next arrival per stop;
  alerts + cancellations for the route; "Create trip on this route" shortcut.
- **Stop detail:** next arrivals across all routes, alerts for the stop, mini
  map, "Create trip from this stop".

- **Added:** favourite routes. A one-tap ☆ on each route row (and on route
  detail) adds it to a **Favourites** section at the top of Explore, above
  **All routes**.

**Done when:** you can browse all 22 routes, see live buses moving, open a
stop and see live arrivals, and see the 30-NAN stop-closure alert (mock).

**As built:**
- **Screens:** `/explore` (list), `/explore/route/:routeId?dir=0|1`,
  `/explore/stop/:stopId`.
- **Favourites.** Stored as `settings.favouriteRouteIds` (Dexie **v2**, with a
  migration that adds `[]` to existing rows; tested from a real v1 database).
  Favourites are listed by route number. `toggleFavouriteRoute` and
  `useFavouriteRouteIds` live in `db/repo`. A line was added to §5.4.
- **Route list:**
  - **Search** matches the route number first ("15" → 15, 15A), then name
    words, and also finds stops by name or sign number. Searching for stops
    wasn't in the plan, but otherwise stop pages could only be reached
    through a route.
  - The query lives in `?q=`, so Back restores it.
  - **Live data:** the list polls `useRealtime([], { feeds: 'positions' })`,
    which calls `/rt/vehicles` + `/rt/alerts` and skips the arrival
    predictions: ~3.4 KB gzipped per poll instead of ~33 KB (live,
    2026-12-16). No Worker change was needed.
  - **Counts:** "N buses live" shows only when live data is usable, so the
    list never claims "0 buses" while offline.
  - **Alert counts** include route-wide, route-at-stop and system-wide
    alerts. They don't include per-trip cancellations: those alerts name only
    a trip id, and the list doesn't load every route's timetable.
- **Cancellations announced only by alert.** BC Transit often cancels a trip
  with a per-trip "Canceled" alert and no canceled trip update (sample: 10
  alerts, 2 trip updates). `indexRealtime` now collects these
  (`canceledByAlert`), and `liveStopEvent` / `liveTripOption` mark those trips
  Canceled everywhere (they used to show as normal Scheduled buses).
- **Route detail:**
  - A direction tab per `routeStopLists` direction, labelled with its main
    headsign.
  - The map (cooperative gestures, so the page still scrolls with one finger;
    tap a stop → stop page; tap a bus → where it is).
  - **Live-bus caption** under both maps (`LiveBusNote`), e.g. "3 live buses
    on route 1", "No route 20 buses are being tracked right now", "Live bus
    positions unavailable", plus "N on their way here" on stop maps. An empty
    map is never ambiguous.
  - "Create trip on route N" → `/trips/new?route=…` (read by Phase 7).
  - **Alerts** (`alertsFor`).
  - **Cancelled trips** (`routeCancellations`): from canceled trip updates
    and cancellation alerts. Alert ones are bounded by the alert's active
    period, because alerts carry no date, so a morning cancellation isn't
    carried over to tomorrow.
  - **Stop list:** a route-coloured line with bigger dots and bold names for
    timepoints. Each stop shows its next bus (`nextByStop`, which includes
    the last stop's arrival), with a Live/Scheduled badge.
- **Stop detail** (revised after review):
  - A **route legend** at the top: each route's chip, name and the directions
    you can board here ("Ends here" for drop-off only). Rows then show just the
    chip; a direction appears on a row only when a route leaves here in more
    than one direction.
  - **Day tabs** (Today / Tomorrow / weekday, `?day=`), by calendar date
    (`stopDay`). Today: live, upcoming, first 15 + "Show all". Later days: a
    plain scheduled timetable. When today is over, it points to tomorrow's
    first bus.
  - Alerts for its routes and the stop, without per-trip cancellation
    notices, since those rows already read Canceled.
  - A mini map: its routes, an accent "this stop" pin (`PinKind 'stop'`), and
    every live bus on its routes. It opens framed on the stop's ~600 m box
    (`boundsAround`) extended to include those buses (`extendBounds`). The
    view is chosen once per visit, so it doesn't jump while you pan.
  - "Create trip from this stop" → `/trips/new?board=…`.
- **Bug fixed: same trip, other days.** A trip_id is the same every day the
  trip runs, and realtime matching ignored the date. So today's prediction
  was copied onto tomorrow's and later runs ("Live · 1439 min early", three
  rows at one time). Every match, including the route + start time fallback,
  now requires the same service day. Alert cancellations are now kept with
  the alert's active periods (`canceledByAlertAt`), so they apply only to
  that day's run. Regression tests cover stop 109762.
- **Why busy stops often show Scheduled.** At the sample time, every
  Scheduled bus at a multi-route stop was a trip that hadn't started yet:
  untracked, and with no real deviation (Phase 4's honest-label rule). For
  417 of 630 of them, the bus is tracked right now finishing its previous
  trip (same `block_id`). **Decided (2026-12-16): these stay Scheduled.**
  A bus tracked on its previous trip doesn't make the next trip Live.
- **Day-aware times.** `formatEta` now says "Tomorrow 6:05 am" or "Sat 7:00
  am" beyond today (the schedule scan looks up to 7 days ahead).
- **Scroll.** `<main>` is the scroller, so `AppShell` restores positions
  itself: a new screen starts at the top, and Back returns to where you were
  (it retries while the screen loads).
- **Verified at 390×844 with the mock worker:**
  - list counts, route 9's alert, favourites add/remove/persist, scroll restore
  - route 20's cancellations
  - route 30's STOP CLOSURE, and its stop (#109983) showing route 30 "Not
    stopping"
  - search, and dark mode

### Phase 7 — Create-trip wizard ✅
Single leg, either/or routes. Route: `/trips/new` and `/trips/:id/edit`.
1. **Routes** — multi-select route chips; helper text "Pick more than one if any
   of them works for you". (Multi-*step* journeys are disabled with a "coming
   later" note — Phase 12.)
2. **Stops** — list (and small map) of stops served by the selected routes per
   §8 #2 (union, badged by route); timepoints shown first with intermediate stops expandable between them;
   tap board then alight; direction inferred and invalid alight stops disabled;
   any real stop selectable (§8 #1).
3. **When** — `Now` or `Set time` (time picker + weekday chips, default Mon–Fri).
4. **Preview** — auto-name ("5/15 · Country Club → VIU"), editable; summary +
   next 3 departures; `Save` → `/trips/:id`.
- Draft state kept in the URL/session so a refresh doesn't lose progress.

**Done when:** you can create, edit and re-save "5 or 15" trips; invalid
combinations (alight before board, no shared pattern) are impossible to save.

**As built:**
- **Pages:** `pages/TripWizard.tsx` (new + edit), with steps in
  `components/wizard/` (`StepRoutes`, `StepStops`, `StepWhen`, `StepPreview`,
  plus `parts`: step bar, stop rows, folded lists).
- **Draft in the URL:** `?step=&routes=&board=&alight=&when=&time=&days=&name=`
  (`lib/trip/draft.ts`).
  - A refresh keeps everything.
  - Each step is a history entry; edits within a step replace it.
  - The wizard's Back goes to the previous step.
  - The step bar jumps to any step whose earlier steps are complete.
- **Shortcuts from Phase 6:** "Create trip on this route" opens
  `?routes=<id>&step=stops`. "Create trip from this stop" opens
  `?board=<id>`, lists that stop's routes first, then goes straight to "Where
  do you get off?".
- **Routes:** checkbox rows (the stop's routes / Favourites / All), with a
  "transfers coming later" note.
- **Stops:**
  - Get on: one section per selected route + direction, badged with every
    selected route at each stop (`boardSections`). A route's last stop is
    left out (you can't board there).
  - Get off: only stops reachable from the get-on stop, nearest first, with
    ride time and the routes that make the ride (`alightItems`). Wrong-way or
    unreachable stops can't be picked.
  - Timed stops are shown; untimed ones fold into "N more stops"
    (`foldBetweenTimepoints`).
  - There's also search and a tappable map (`TransitMap`, which in the
    get-off phase shows only reachable stops).
- **Invalid trips can't be saved** (`checkDraft`, tested): missing
  route/stops/time/days, same stop twice, or no selected route going from
  board to alight. **Selected routes that don't connect the stops are
  dropped on save**, with a note ("Route 15 doesn't go between these stops").
  Changing routes keeps the chosen stops only while they still work
  (`pruneStops`).
- **When:** Now / At a set time (native time picker; day chips Mon–Sun with
  Weekdays / Weekends / Every day shortcuts; default Mon–Fri 08:00).
- **Preview:**
  - An editable name. Blank uses the automatic name (`autoTripName`, e.g.
    "5/15 · Sarum Rise Way → Black Diamond Dr"; `shortStopName` drops "Bay X
    at … Exch" and keeps the cross street of "Road at Cross St").
  - When editing, a name equal to the automatic one stays automatic, so it
    follows route/stop changes. A typed name is kept.
  - A summary, plus the next 3 scheduled buses from now or from the set time
    (`tripOptions` + `departureAnchor`).
- **Saving:** `createSavedTrip` / `updateSavedTrip` store only route_id /
  stop_id, then go to `/trips/:id`.
- **Interim screens until Phase 8:** `/trips` lists trips (name + summary)
  and `/trips/:id` shows the summary with Edit (`components/trip/TripSummary`).
- **Small fixes:** `.btn-primary` no longer looks enabled while hovered when
  disabled. `formatHhmm` / `formatDay` were added to `lib/format`.
- **Verified at 390×844:** created a 5-or-15 trip (refresh mid-wizard kept
  it), saved, edited (dropped route 15, switched to Now), re-saved, renamed;
  tested both shortcuts.

### Phase 8 — Saved trips + trip detail (map view) ✅
- **List** (`/trips`): cards with name, routes, next departure (live if
  available), alert dot; reorder; swipe/overflow → Edit / Delete (with undo).
- **Detail** (`/trips/:id`):
  - Hero: next bus to my stop — route chip, ETA countdown, live/scheduled,
    delay, and arrival at alight stop.
  - "Then": next 4–6 options across the either/or routes.
  - Alerts/cancellations relevant to this trip (routes ∩ stops ∩ trips).
  - Map view: relevant shape segment(s), board/alight pins, live buses on the
    trip's routes approaching the board stop.
  - Trip switcher (horizontal chips / dropdown); departure quick-edit (time
    sheet or toggle back to Now) without entering the wizard; "Edit trip";
    delete.
  - Remembers last opened trip; Home shows a "Next bus" card for it.

**Done when:** all trip-detail interactions from §2 work against mock realtime
and against the live worker.

**As built:**
- **Trip board** (`lib/realtime/trip.ts`, tested):
  - `tripBoard` gives the next bus to catch (never a cancelled one, or one
    skipping my stop), the upcoming options (cancelled ones stay, marked) and,
    for set-time trips, the one bus before the time (§8 #5).
  - For "Now" trips the board runs from now; for set-time trips, from the next
    matching weekday at that time (`departureAnchor`). Live predictions apply
    only when that day is today; otherwise it's the timetable, labelled so.
  - `approachingVehicles`: tracked buses on their way to my stop.
  - `tripAlerts`: route-wide alerts plus route-at-stop alerts for my stops,
    without per-trip cancellation notices (those rows already say Canceled).
- **Detail page** (`/trips/:id`):
  - A trip switcher (chips) and a "When" chip that opens `DepartureSheet`,
    which reuses the wizard's When step and saves in place.
  - The hero (`NextBusCard`): countdown, Live/Scheduled, delay, when it gets
    to the get-off stop, and "Bus near X".
  - **Then:** the next 5, plus "Before your time" for set-time trips.
  - Alerts, then Edit / Delete. Delete goes to the list with an Undo toast.
  - Opening a trip records `settings.lastOpenedTripId`.
- **Map:**
  - My stretch of each route drawn bold (`legSegments`, using
    `geo/project.sliceShape`), and the whole routes faded underneath
    (`muted()`; the line layer gained a `muted` property, sort key and
    opacity).
  - Board/alight pins and only the approaching buses, with a caption ("1
    tracked bus on the way to Holland Rd").
  - It frames my stretch plus those buses (as drawn, snapped to the line),
    chosen once per visit. If that happened before any bus was known, it
    re-frames once when buses appear.
- **List** (`/trips`):
  - One card per trip: summary, next bus (live when available) and an amber
    alert dot. `useTripBoards` makes one schedule load and one live poll for
    all trips together.
  - A ⋯ menu offers Move up / Move down (`moveSavedTrip`, tested) / Edit /
    Delete (Undo toast). A menu was chosen over swipe gestures: it works the
    same with a mouse, touch and screen readers.
- **Home:** a "Next bus" card for the last opened trip (else the first trip).
- **Fixes found while testing:**
  - The map framing was decided too early while the schedule was still
    loading (empty segments), and so was the stop page's while moving
    between stops. Both now wait for data about the right routes.
  - `useNow` applied a changed clock offset one render late, so mock data
    looked "offline" for a render. The offset is now added at render time.
- **Verified at 390×844:**
  - Mock (09:20): hero tracked 9:37 bus Live in 17 min; set-time trip on
    weekends → "Sat around 9:30 am · timetable"; When sheet both ways;
    reorder; delete + undo; Home card.
  - Live worker (2:48 pm): next trips Scheduled because they hadn't started.
    I checked the feed: its only route 5 bus had already passed both stops.

### Phase 9 — Linear view ✅
- Vertical (phone) line from a few stops *before* the board stop through to
  the alight stop; timed stops labelled, intermediate stops as ticks.
- Buses rendered at their projected position (Phase 4) and animated; colour by
  route; label with ETA to my stop. Cancelled/skipped indicated.
- Toggle persists per trip (`defaultView`).

**Done when:** toggling map ↔ linear on a trip shows the same buses consistently.

**As built:**
- **Map | Line switch** on the trip page, saved per trip as `defaultView`.
- **The line** (`lib/realtime/linear.ts`, tested):
  - `linearLine` takes stops from the most frequent pattern that makes the
    trip (stable while you look), from N stops before my stop to the get-off
    stop. Stops are evenly spaced.
  - Timed stops and my two stops get labelled rows; the others are ticks.
  - The part before my stop is faded; my ride is bold in route colour.
- **Buses:**
  - `linearBuses` places exactly the map's set (`approachingVehicles`; tested
    as identical), each by its distance to my stop **along its own
    pattern**. Either/or buses approaching along different streets land at
    the same height for the same distance.
  - Each bus is a route-coloured disc with its ETA to my stop. It glides
    (CSS `top` transition, off with reduced motion) and is faded when live
    data is delayed.
  - A bus further back than the line is listed above it ("↑ 8.0 km away ·
    17 min to your stop").
- **How far back the line reaches:** `linearBeforeFor` stretches it (8 → up
  to 30 stops) to include the nearest approaching bus. It's chosen once per
  visit (re-chosen once if no bus was known yet), so the bus moves down a
  steady line. With a fixed 8 stops the bus was usually off the line.
- **Cancelled / skipped:** upcoming cancelled trips are listed above the line
  (struck through). "Not stopping" is shown on my get-on stop when the
  soonest bus skips it, and on my get-off stop when the next bus does.
- **Verified at 390×844 (mock):** the route 5 trip's tracked bus sits just
  past "2nd St at Howard Ave" on the line (matching the hero's "Bus near 2nd
  St at Howard Ave"), 17 min. Map and Line both show 1 bus. The choice
  persists across reload. Dark mode checked, and the 5/15 trip too.

### Phase 10 — Login + cloud sync (Supabase), minimal account data ✅
- Supabase project (choose per §8 #3), migrations in `supabase/migrations/`:
  - `profiles` and `email_consent_log` (exact shape in §5.4).
  - `saved_trips`: jsonb `legs` and `departure`, plus `updated_at` and
    `deleted_at`.
  - `user_settings`.
  - RLS: owner read/write, plus admin read-only (needs `is_admin` + MFA).
- **Auth:** Supabase email + password (bcrypt, managed by Supabase), with a
  magic-link alternative. No name or profile fields are collected. Social login
  stays off unless asked for later, because it shares more data. Copy the
  ttn-chords `AuthProvider` / `SupabaseConfigGate` patterns.
- **Signup:**
  - required Terms/Privacy checkbox
  - separate **unchecked** email-updates opt-in
  - both are recorded (`terms_version`, `terms_accepted_at`, consent log row
    with the wording version)
- `/terms` and `/privacy` pages, versioned. Re-accept prompt when
  `terms_version` changes.
- **Settings → Account:**
  - email-updates toggle (logged to `email_consent_log`)
  - change password
  - **Delete my account**: an RPC that removes the auth user and cascades to
    all of their rows, behind a confirm step.
- Sync: Dexie stays the source of truth for the UI; a sync worker pushes dirty
  rows and pulls remote changes (last-write-wins on `updatedAt`); soft deletes.
- Guest → account: on first login offer "Bring my guest trips into my account".
- Log out keeps or clears local data (ask).
- CI secrets `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

**Done when:**
- Trips created on one device appear on another after login.
- Guest mode still works with Supabase unset.
- You can't sign up without accepting the terms.
- The email opt-in starts unchecked, and every change shows up in
  `email_consent_log`.
- No password or hash appears in any table we own.
- Deleting an account leaves no rows behind.

**As built:**
- **Project.** `ttn-transit-production`, in the slot freed by deleting
  ttn-chords-dev (§8 #3). Cloudflare D1 was considered and rejected: the
  database part is easy, but we'd have had to build password storage, login
  emails, sessions and 2FA ourselves. Owner setup steps are in
  [docs/supabase-setup.md](docs/supabase-setup.md).
- **Database** (`supabase/migrations/0001_accounts.sql`):
  - `profiles` and `email_consent_log` exactly as in §5.4.
  - `saved_trips` (primary key `user_id + id`) and `user_settings`, holding
    device unix-ms `updated_at` plus a server `server_updated_at` used for
    "changed since".
  - A `sync_guard` trigger ignores any write older than the stored row
    (newest edit wins on the server too).
  - The sign-up trigger refuses an account without `terms_version` and
    writes the consent row from the sign-up metadata.
  - `set_email_opt_in`, `accept_terms` and `delete_my_account` functions.
  - RLS: own rows only. Profiles and the consent log can't be written
    directly, so nobody can make themselves admin. The admin reads
    everything only with `is_admin` and `aal2`. Anon gets nothing. Trips have
    no hard delete.
  - **Verified** in PGlite (in-memory Postgres, run from the scratchpad with
    a stub `auth` schema; not a project dependency): 25 checks covering every
    rule above, including deletion leaving no rows and no password/hash
    columns.
- **Login** (`app/auth.tsx`, `pages/Login.tsx`):
  - Email + password, or an **emailed one-time code typed into the app**
    instead of a magic link. A link opens the browser, not the installed
    PWA. This also replaces "forgot password": log in with a code, then set
    a new password in Settings.
  - Sign-up has the required Terms checkbox and the unchecked email opt-in
    (wording versioned in `lib/legal.ts`).
  - With no Supabase env vars, "Log in" is hidden and the app is guest-only.
- **Sync** (`db/sync.ts`; Dexie **v3** adds `outbox`, `syncState` and
  `settings.prefsUpdatedAt`):
  - The phone stays the source of truth. Every repo write queues an outbox
    entry in the same transaction.
  - A sync pulls trips changed since a server cursor (with a 5 s overlap)
    and the settings row, applying a remote row only if it's newer. It then
    pushes the outbox.
  - A queue entry is removed only if the row didn't change again during the
    upload. Version stamps always increase, even for two edits in the same
    millisecond.
  - Synced preferences are accent, poll interval and favourites. Mode, last
    opened trip and theme stay on the device, so opening a trip never
    overwrites another device's favourites.
  - Runs on start, on return to the app, when back online, every 5 min while
    visible, and 1.5 s after a change. Settings shows the status ("Synced
    just now", "N changes waiting", offline) with Sync now.
  - Tested with an in-memory fake server that follows the same rules.
- **Guest → account** (`app/AccountSync.tsx`): on the first login on a
  device that has trips or favourites, it asks "Bring them in" (upload, and
  merge favourites with the account's) or "remove them from this device".
  With nothing to bring, it links silently and pulls the account.
- **Log out** asks each time: keep the trips here as guest data, or remove
  them. It tries a final upload first (5 s limit) and logs out only this
  device. If a session ends by itself, the trips stay as guest data.
- **Settings → Account:**
  - email, sync status, the email-updates toggle (logged), change/set
    password, Terms/Privacy links, Log out
  - Delete my account (type DELETE, plus the same keep/remove choice)
- **Settings → About**, a card like ttn-list's: blurb, GitHub repo, "my other
  apps" portfolio link, contact email (the address the portfolio already
  publishes), © line, and a link to the attribution page.
- **`/terms` and `/privacy`:** plain language, versioned by `TERMS_VERSION`.
  A signed-in user on an older version gets an "I agree / Log out" prompt
  (hidden while reading those pages). Privacy says plainly that there are no
  usage stats yet; Phase 10B must update it.
- **Verified in the browser at 390×844**, against a fake Supabase served by
  Playwright (no real project yet):
  - the v2 → v3 upgrade with existing trips
  - guests don't download supabase-js
  - sign-up can't proceed without the terms box; network errors are shown
  - password login → bring-in prompt → uploads
  - a trip from "another phone" arrives
  - a delete and a favourite upload, without the last opened trip
  - the opt-in call carries its wording version
  - log out with remove, then with keep
  - logging back in restores the account silently
  - code entry screen, Terms page
  - **Still to do once the project exists:** a real sign-up and a two-device
    check (docs/supabase-setup.md step 5).

### Phase 10B — Anonymous usage analytics + admin dashboard ✅
Design in §5.4. The rule: count things, never people.
- **Migration:**
  - `usage_daily`.
  - `log_event` RPC: callable by anon; validates the event name against the
    allow-list, the `route_id` format and the platform enum.
  - Admin RPCs (`admin_usage_summary(from, to, grain)`, `admin_account_stats()`),
    each checking `is_admin` and `aal2`.
  - Retention: aggregates are kept forever. There are no raw rows to purge.
- **Worker:** `POST /ev`.
  - Same allow-list check.
  - Batch up to 20 events.
  - Per-IP rate limit held in memory only.
  - Forwards to `log_event` with the anon key and drops the client IP.
- **Client:** `src/lib/analytics.ts`.
  - `track(event, { routeId? })` queues events in Dexie and flushes in
    batches; it works offline.
  - Once-per-period flags for `first_open` and `active_*`.
  - Respects the opt-out toggle, GPC/DNT, and dev mode.
  - Unit tests check that no identifiers or stop IDs can be sent.
- **Admin:**
  - Enrol TOTP MFA in Settings → Security (admins only).
  - **Users** tab: each account's email, created date, terms version, email
    opt-in status with its consent history, and their saved trips (read-only).
    Plus an export of opted-in emails, for future mailings only.
  - `/admin` dashboard covering:
    - installs, DAU/WAU/MAU, opens per active day
    - guest vs account split
    - trips created/deleted over time
    - top routes viewed or in trips
    - wizard funnel
    - installed vs browser
    - app versions in use
  - Date range picker (7/30/90 days, all), day/week/month grain, simple SVG
    charts.
- **Disclosure:** a short privacy note on the Welcome screen ("Anonymous usage
  counts help improve Nansit. No personal info. Turn off in Settings.") and a
  Privacy section on the About page listing exactly what's counted.

**Done when:**
- A guest session produces counter increments in `usage_daily`.
- With the opt-out or GPC on, nothing is sent.
- A non-admin, or an admin without MFA, gets nothing from admin RPCs.
- The dashboard renders all the metrics above from real data.

**As built (2026-12-17).** Decisions at the start of the phase (§8 #11–13):
counting is on by default with an off switch; routes are counted, stops
never; the admin's own use is marked so the dashboard can leave it out; and
the in-app admin sees totals only (so no Users tab, no email export, no
TOTP enrolment).
- **`supabase/migrations/0002_usage.sql`** (owner runs it after 0001):
  - drops 0001's four "admin reads …" policies and `is_admin_mfa()`; adds a
    private `is_admin()`;
  - `usage_daily` (RLS on, no grants: only the functions touch it), with
    `route_id ''` for route-less events and an `is_admin` column;
  - `log_events(jsonb)` (anon + authenticated): ≤ 20 per call, every field
    validated, invalid entries skipped, returns how many were counted;
  - `admin_usage(from, to, include_admin)` → `{ rows (summed per day),
    opensByHour }` as one jsonb (dodges PostgREST's 1000-row cap);
    `admin_account_stats(include_admin)` → totals only. Both refuse
    non-admins (42501). Day maths pins BC's UTC−7, not Postgres tz data.
  - Checked in PGlite (39 checks): field validation, stop ids refused, anon
    can't read the table or call admin functions, non-admins refused, admin
    no longer reads others' rows, admin-device counts excluded unless asked,
    no emails or uuids in any admin result.
- **Shared allow-list:** `src/data/usageEvents.ts` (events, route events,
  platforms, wire format with short keys, `validateUsageEvent/Batch`), used
  by the app and the Worker; the SQL repeats it.
- **Worker:** `POST /ev` in `handler.ts` (needs an allowed `Origin`; 8 KB
  cap; 400 for a bad batch; 429 from an in-memory per-IP `RateLimiter`, 30
  a minute per isolate; 502 if Supabase fails so the app retries; 204
  otherwise). `usage.ts` holds `supabaseSink` (calls `rpc/log_events` with
  the public key; `Authorization` only for legacy JWT keys) and the limiter.
  `SUPABASE_URL` / `SUPABASE_ANON_KEY` come from `wrangler secret put`; unset
  = events accepted and dropped (the mock env). CORS now allows POST.
- **Client:**
  - Dexie v4: `usageQueue`, `usageState`, `settings.shareUsage`.
  - `lib/usage/events.ts` (pure): BC-time day/hour/ISO week/month,
    `makeUsageEvent` (validated, so a stop id or unknown name never queues),
    merge keys, `periodEvents`, coarse `detectPlatform`, GPC/DNT, staleness.
  - `lib/analytics.ts`: `track`, `trackRoutes`, `noteAppOpen`,
    `noteActive`, `flushUsage` (batches of 20, `text/plain` so no
    preflight, `keepalive`, no credentials or referrer; keeps the queue on
    network/5xx/429 errors, drops 4xx). Off in dev builds, without a Worker
    URL, with the switch off (which also clears the queue), or with GPC/DNT.
  - `app/UsageCounter.tsx`: cold start + return after 30 min = `app_open`;
    once-per-period events; flush on hide/online; marks the device as the
    admin's when the admin's profile loads.
  - Events wired in TripWizard (started, completed, created, edited),
    Trips/TripDetail (deleted), TripDetail (viewed + one
    `trip_route_viewed` per route, map/line toggles), RouteDetail
    (`route_viewed`). Undoing a delete doesn't un-count it.
- **Admin:** `/admin` (linked from Settings → Privacy for admins only).
  Range 7/30/90/all, day/week/month, "Include my testing". Tiles (installs,
  average daily users, opens per user-day, trips created/deleted), column
  charts (active devices per period, installs, opens, trips created, opens
  by hour, new accounts), bar lists (top routes viewed / in trips, wizard
  funnel, guest vs account, installed vs browser, platforms, map vs line,
  app versions, terms versions). Maths in `lib/usage/metrics.ts` (tested).
- **Disclosure:** Welcome note, About → Privacy card, Privacy page section
  listing exactly what's counted, Settings → Privacy switch (greyed out with
  a reason under GPC/DNT; "Unmark this device" for the admin's device).
  The Privacy page no longer claims a two-factor admin view. `TERMS_VERSION`
  → 2026-12-17, so signed-in users re-accept once.
- **Not verified in a browser** (the browser tool was attached to the
  owner's own browser, so the check was stopped). The owner checks it end
  to end after running 0002 and redeploying the Worker
  (docs/supabase-setup.md §7).

### Phase 11 — PWA polish, offline, attribution, help ✅
- PNG icon sizes made from the bold "Nansit" wordmark (or a real logo if one
  exists by then), splash colours.
- Offline: app + last-fetched static data work offline; trip detail shows
  scheduled times with an "offline — scheduled only" banner.
- About screen: "Transit data provided by BC Transit" + terms link +
  disclaimer; not affiliated with BC Transit; map attributions; Privacy section
  (from Phase 10B).
- In-app Help (ttn-docs skill), feed-expiry warning, empty states, a11y pass
  (contrast, focus, screen-reader labels for ETAs), reduced-motion support.
- No ttn-backup integration (§8 #8).

**As built (2026-12-17).**
- **Logo and icons:** the wordmark now reads **NANsit** (the owner's choice;
  the app's name stays "Nansit" in text, the manifest and titles). Drawn as
  outlines from Inter Black (SIL OFL), so it's identical on every device:
  `Logo.tsx` (one `<path>`, `currentColor`), `public/icon.svg`,
  `icon-maskable.svg` (safe zone), `favicon.svg` ("N"), and PNGs made once
  with a throwaway script (no project dependency): `icon-192.png`,
  `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180,
  full bleed), `favicon-32.png`. Manifest lists the PNGs + SVG; splash is
  `background_color` #fafafa + teal `theme_color`.
- **Offline:** `hooks/useOnline`. `DataAge` turns into an amber banner
  ("You're offline" / "Live data unavailable": scheduled times only) on
  trip, route, stop and Explore. Maps show "Offline: the street map may be
  missing" over the map (tiles aren't stored for offline: too big, and the
  line view needs none). Explore's load error is now plain language with
  **Try again**.
- **Feed expiry:** `FeedNotice` in `AppShell` (every screen) when the
  schedule data ends within 3 days or has ended (`feedWindowStatus`).
- **About:** attribution, disclaimer and the Privacy card were already in
  place (Phases 5, 10B); checked.
- **Help:** ttn-docs setup copied from plot-my-notes: `lib/help.ts` (loader,
  build-time glob), `pages/Help.tsx` (`/help`, `/help/all`,
  `/help/section/:section`, `/help/:slug`; lazy routes, reachable before
  choosing guest/login). Guide links go through the router (base path, no
  reload). 13 guides in `src/content/help/` (Getting started, Explore,
  Trips, Account & privacy; `order` 10/110/210/310 sets section order).
  Linked from the sidebar, Settings → About and Home. `help.test.ts` checks
  frontmatter, section order and that every cross-link exists.
- **Accessibility:**
  - Keyboard focus ring (accent outline, `:focus-visible`) on links,
    buttons, tabs and checkboxes.
  - Low-contrast text raised (ink-400 → ink-500 on light, ink-500 → ink-400
    on dark).
  - Screen readers hear one sentence per bus time
    (`describeArrival` in `lib/format.ts`, tested), e.g. "Route 15 to
    Woodgrove: live, arrives in 4 minutes, at 9:24 am, 2 minutes late.",
    in `ArrivalRow` and `NextBusCard`.
  - Global `prefers-reduced-motion` (animations/transitions off; Help's
    smooth scroll too); icon-only buttons all have labels.
- **Checked in a browser** (isolated tab, test build against `worker:mock`):
  welcome logo, Help index/guide/links, light + dark, route page online and
  offline, focus ring. Found and fixed: the offline-note wrapper had
  collapsed the map to zero height (maplibre-gl.css sets the container to
  `position: relative`).

### Phase 12 — Multi-step trips ✅
- Wizard: "Add another step" → leg 2 starts at (or near) leg 1's alight stop.
- Engine: connect legs with a minimum transfer time; show feasible
  combinations; live-aware ("your 15 is 4 min late — you'll still make the 40").
- Linear view shows legs end-to-end with a transfer marker.

**Decisions (owner, 2026-12-17):** up to **3 buses** per trip; the next bus
is caught at the same stop or any stop within **1 km** (straight line);
a change needs a fixed **2 min** plus walking at **1 min per 100 m, rounded
up** (1–100 m = 1, 101–200 m = 2 …; same stop = 0); show the walk and the
wait at the next stop explicitly.

**As built (2026-12-17).**
- **No stored-shape change.** `SavedTrip.legs` was already an array, so no
  Dexie bump and no Supabase migration (`legs` is jsonb, 8 KB cap). The
  transfer rules are constants, not stored.
- **`lib/trip/transfer.ts`** (pure, tested): `MAX_LEGS`, `MAX_WALK_M`,
  `TRANSFER_BUFFER_MIN`, `walkMinutes`, `walkBetween`, `nearbyStops`,
  `tripWalks`, `formatDistance`.
- **Engine** (`lib/realtime/trip.ts`): `tripBoard(…, { walks })` keeps leg 1
  exactly as before and, for 2+ legs, adds `journeys` (each catchable first
  bus chained to the earliest bus on the next leg leaving ≥ arrival + walk +
  2 min, using live predictions on every leg), `nextJourney`, and
  `legBoards` (a board per later leg, centred on the next journey, so the
  map and line view show the connecting buses). When several first buses
  make the same connections, only the latest is kept (same arrival, less
  waiting). `approachingVehicles`, `tripAlerts` and `tripStopIds` cover
  every leg. Tests use a real transfer found in the sample feed.
- **Wizard:** `TripDraft.prev` holds earlier buses (URL `leg1`/`leg2` =
  `routes:board:alight`). **Add another bus** after the stops; the next
  bus's routes list "Within 1 km of …" first; its stops list only stops
  within 1 km, nearest first, each with "250 m · 3 min walk" or "Same stop ·
  no walk"; **Remove this bus**; Back from a later bus's first step returns
  to the previous bus. `checkDraft` refuses a change over 1 km. Auto names
  read `1 › 25 · Woodgrove → Gabriola Ferry Terminal`. The preview shows the
  next journeys (scheduled).
- **Trip screen:** route chips per bus (`›` between); the hero is the first
  bus of the next journey, followed by `JourneySteps` (each bus with times,
  "Walk … (… min) to …" or "Change at the same stop", "Wait … min" with a
  **Tight** badge at ≤ 3 min, and the arrival). **Then** lists later
  journeys. The map draws every leg and pins the first change; the line view
  adds a "Change to bus 2 · Walk/Same stop · Wait" marker and a line per
  later bus.
- **Trips list / Home:** the card leads with the journey's first bus and
  "Arrive 10:55 am · 1 change". `TripSummary` shows every bus and first stop
  → last stop.
- **Help:** new guide "Create a trip with a transfer"; "Create a trip" links
  to it.
- **Limits:** editing an earlier bus means removing the later ones first
  (Remove this bus). Fixed-time trips chain from the buses after the set
  time only (not the "earlier" one). Walking distance is straight-line.
- **Checked in a browser** (isolated tab, `worker:mock`): built 1 → 25
  through the wizard, saved, trip screen (live first bus, change, wait,
  arrival), line view, map, trips list. Fixed there: Back/Cancel label on a
  later bus, and preferring the later first bus for the same connection.
- **Directions (follow-up, 2026-12-17).** With 5 → 40 the 40 seemed to go
  one way only: the later bus's stop list was flat (two "Wakesiah Ave at
  Queen St" stops, one per direction, unlabelled), and the get-off list
  from Bay B at VIU Exch (served both ways) mixed both directions.
  - **Which route next?** now lists a two-way route once per direction you
    can catch within 1 km ("To Downtown" / "To Woodgrove"; both = either
    way). One-way and loop routes stay one row.
  - The choice is wizard-only (`TripDraft.dirs`, URL `routes=40-NAN@0`):
    the saved trip still holds only route and stop ids, since get-on →
    get-off already fixes the direction. No Dexie or Supabase change.
  - **Stops step, every bus:** the near-stops list is grouped by route and
    direction (`nearSections`). "Where do you get off?" splits by direction
    when the get-on stop is served both ways (`alightSections`). Search
    results name the direction.
  - Logic in `lib/trip/directions.ts` + `stopList.ts`, tested against the
    sample 40.
  - Editing a saved trip opens with both directions ticked; its stops still
    pin the direction.

### Phase 13 — On-time performance tracking ✅
Goal: on "watched" test routes, measure how often buses actually reach the
timed stops on schedule, and show the results in `/admin`. Data model in §5.5.

- **Watch list.** The admin picks routes in `/admin` (`ontime_watch`). Default
  seed: the routes in the admin's own saved trips. Only timepoint stops are
  tracked, to keep volume small.
- **Collector.** A scheduled job runs every minute (host per §8 #15).
  - It fetches vehicle positions and keeps only watched routes.
  - It detects when a vehicle is at, or has just passed, a timepoint:
    `current_status = STOPPED_AT`, or `current_stop_sequence` moving past it.
  - It upserts one `ontime_obs` row per (service date, route, trip start time,
    stop). The trip-update delay is stored as a cross-check (`source`).
  - Cancellations from trip updates are recorded too.
  - Accuracy is about ±1 minute, set by the poll interval. Dashboards say so.
- **Scorer.** A nightly GitHub Action that already has the static GTFS.
  - It joins the day's observations with scheduled times.
  - It writes `ontime_daily` (on-time / early / late / canceled counts, average
    and p90 delay by route, stop and hour).
  - It purges raw observations older than 60 days.
  - On-time window per §8 #14.
- **Admin dashboard.** On-time % by route over time, by timepoint, and by hour
  of day; worst trips; and a "trips observed vs scheduled" coverage figure, so
  missing GPS isn't counted as on-time.
- **Later, optional:** feed the aggregates back into the app as hints like
  "the 8:15 is usually ~3 min late" on trip detail (see parking lot).
- **Free-tier check before starting:** estimate rows per day per watched route
  (≈ trips × timepoints). Watching all 22 routes ≈ 20 k rows per day, so it
  needs the 60-day purge. Workers free cron + 10 ms CPU for the small vehicle
  feed should fit; measure it first.

**Done when:** a week of observations for the watched routes produces on-time
stats in `/admin` that match a manual spot-check against the live map.

**Decisions (owner, 2026-12-17):** on time = **3 min early to 5 min late**
(§8 #14); collector = **Cloudflare Worker cron** (§8 #15).

**As built (2026-12-17).**
- **`supabase/migrations/0003_ontime.sql`** (owner runs it after 0002):
  `ontime_watch`, `ontime_obs` (one row per trip × stop sequence with
  first/last seen and "ever stopped"; a route is ~1,500 rows a day, not one
  per minute), `ontime_canceled`, `ontime_daily` (day × route × timed stop ×
  hour), `ontime_trip_daily` (for worst trips), `ontime_coverage` (scheduled
  / seen / cancelled per route and day). RLS on, no table grants.
  - Writers prove themselves with a shared **token** (`ontime_secret` holds
    its SHA-256): `ontime_collect` (Worker; keeps only watched routes,
    merges repeats, ≤ 300 per call), `ontime_days` / `ontime_export` /
    `ontime_store` (scorer; `store` replaces a day and purges sightings
    older than 60 days). No service-role key anywhere.
  - Admin: `admin_ontime_watch` (list / add / remove) and `admin_ontime`
    (by route-day, timed stop, hour, worst 15 trips, coverage), `is_admin`
    only.
  - PGlite: 23 checks (token refused/accepted, watch filter, merging, no
    direct reads, admin-only, replace + purge).
  - Deviation from §5.5: no `p90_delay_s` (a p90 can't be summed across
    days); `sum_delay_s` + `max_delay_s` instead, so averages and worst
    cases stay exact for any range.
- **Collector** (`worker/src/ontime.ts`, cron `* * * * *` in
  wrangler.toml, mock env has none): decodes vehicle positions (~0.1 ms),
  sends a sighting per bus with a trip (date, route, direction, start time,
  stop sequence, stop, timestamp, stopped?) and, every 5 minutes, decodes
  trip updates (~2.5 ms) for cancellations, after the sightings are sent.
  Does nothing without `ONTIME_TOKEN`. Tests use the sample `.pb` files.
- **Scorer** (`src/lib/ontime/score.ts`, pure + tested;
  `scripts/ontime/score.ts`, `npm run ontime:score [-- --dry-run]`): finds
  the scheduled trip by route + direction + start time (calendar first,
  else any pattern, for past days), takes the departure from each timed
  stop as the middle of the gap between the last sighting at/before it and
  the first one after it (arrival at the final stop from STOPPED_AT),
  classifies early < −180 s ≤ on time ≤ 300 s < late, drops |delay| > 1 h
  as bad matches. Scores unscored past days plus the last two again. Runs
  in the nightly workflow (not on push), `continue-on-error`, skips without
  the `ONTIME_TOKEN` secret. `tsconfig.node.json` gained the `@/` path for
  it.
- **Admin → On-time** (`components/admin/OnTimePanel.tsx`,
  `lib/ontime/metrics.ts`): watched-route chips + "Watch my trips'
  routes", 7/30/90/all + route filter, tiles (on time / late / early /
  average delay), coverage (seen ÷ scheduled, cancelled), on-time % by day
  and by hour, by route and by timed stop (worst first), least reliable
  trips. Admin page gained Usage / On-time tabs (`?tab=ontime`).
- **Checked in a browser** (isolated tab, fake Supabase answering the admin
  calls): tabs, watch toggles, every chart and list.
- **Not verified live:** the Worker cron and the nightly scorer against the
  real project. The owner sets the token (docs/supabase-setup.md §8); the
  "Done when" check (a week of sightings vs a manual spot-check) follows.

**Addendum (2026-12-20): trip-less buses ("\*").** The vehicle feed carries
3–7 of ~23 buses with a position but **no trip and no route** (10-minute
watch, 12:41–12:51 on a Sunday). Seen: buses waiting at a terminal and
signing on to their trip only at departure (e.g. a bus sat at VIU 40 m from a
12:51 route 6 start, which the app showed as "No bus assigned" until the bus
signed on); buses moving at highway speed between trips; and the owner saw an
"unassigned" route's bus physically go by. Trip updates never name a bus and
have zero uncertainty, so nothing in the feed ties a trip-less bus to a trip.
No public BC Transit documentation says what a trip-less bus means. Decision:
show them on every map with live buses as a grey **\*** marker (route,
stop, trip, all-buses and Stops near maps; only those near the map's area),
never counted as a route's buses, with a one-line note; the rider can make
their own guess. The Worker's `?routes=` filter keeps them
(`filterByRoutes`). Rules: `isTripless`, `splitTripless`, `triplessNear`
in `lib/realtime/explore.ts`. "No bus assigned" already clears on the next
update once a bus reports on the trip (tested, including a bus signing on
under a newer trip id); it can't clear for a bus that never signs on.

**Addendum (2026-12-19): "No bus assigned".** Seen live on route 5: a trip
that had started had a trip update (delay 0 at every stop, passed stops
dropped as the clock moved) but no bus in the vehicle feed and no
cancellation. The app called it Live. BC Transit's server replays the
timetable for trips with no bus, so the feed can't tell "cancelled without
notice" from "bus not signed in / GPS off". Owner's decisions:
- **In the app**, "Live" needs a tracked bus or a real predicted deviation
  (≥ 1 min, any time; before, this rule only applied before the trip
  started). A trip due now (from **3 min before its start** to its scheduled
  end) with no tracked bus, not cancelled, and fresh vehicle data (≤ 90 s,
  not Worker-stale) is **No bus assigned** (`PredictionKind 'unassigned'`,
  amber badge, timetable time). It clears for every stop as soon as a bus
  reports on the trip. The route page lists such trips in a **No bus
  assigned** box (`routeUnassigned`). Stale or offline data → plain
  Scheduled (we can't say a bus is missing). Rule: `honest()` in
  `lib/realtime/merge.ts`, `UNASSIGNED_LEAD_MS`.
- **In on-time tracking** it is its own category. Every 5 minutes the
  collector also reads alerts and reports trips that have started, aren't
  over and have no bus (`unassignedTrips`), and now also counts trips
  cancelled only by a per-trip alert (they used to be missed). The scorer
  gives each trip of a watched route an outcome: **ran** (measured),
  **cancelled**, **no bus assigned** (seen with no bus, never had one that
  day, not cancelled) or **unknown** (none of these, e.g. the collector was
  down). `supabase/migrations/0004_ontime_unassigned.sql`:
  `ontime_unassigned` (raw, 60 days), `ontime_trip_outcome` (per day and
  trip, forever, for reports over a route or routes), `ontime_coverage
  .unassigned`; `ontime_collect`/`ontime_store` take new defaulted
  arguments (the old Worker/scorer keep working), `admin_ontime` adds
  `missedTrips`. PGlite-checked. Admin → On-time shows **What happened to
  scheduled trips** (tiles + per-route table) and **Most often missed
  trips**. Deploy order: SQL, then Worker, then push.

### Phase 14 — Find stops near you or a place ✅
Decided 2026-12-20 (§8 #20 narrowed). Two ways to find a stop without knowing
its name: **Stops near me** (browser geolocation) and **place search** over a
curated list of landmarks and streets. Both run on the device.

**As built:**
- **Place list = files in the repo** (`places/`, see its README):
  - `npm run places:import` (owner only): Overpass query for named landmarks
    (`CATEGORIES` in `scripts/places/osm.ts`) and named streets in the
    stops' bounding box; node+area duplicates merged; streets joined by name
    and split where pieces are > 600 m apart (`ar` = nearest town or
    neighbourhood); points every ~150 m; kept only within 1.5 km of a served
    stop; places without an address get the nearest street ("Near …").
    Writes `places/osm.json` (one entry per line). Retries busy servers.
  - `places/curated.csv`: the owner's aliases (VIU, NRGH, BC Ferries…), fixes,
    hidden duplicates and hand-added places. Match by id or unique name; a
    row that matches nothing (or several) stops the build with its line.
  - `npm run places:build` merges both into `places/places.json` (compact:
    street points delta-coded in 1e-5°). First import: 1,738 places + 2,849
    streets, 453 KB raw / **130 KB gzipped**. `places.test.ts` fails the check
    if it's stale.
  - The app imports it with `?url` (hashed asset, lazy: fetched the first
    time someone types 2+ characters or opens a "near" screen;
    service-worker CacheFirst). Search: `lib/places/search.ts` (normalised
    tokens, Road↔Rd etc., ranking exact → prefix → word starts → category;
    "123 Bowen Rd" finds the street).
- **Nearby maths** (`lib/places/nearby.ts`): straight-line distance from the
  origin (your point, a place, or the nearest point of a street); within
  1 km (`NEAR_RADIUS_M` = `MAX_WALK_M`), else the 3 closest. "Near me" lists
  keep **the nearest boardable stop per route + direction** (≤ 2 per two-way
  route, 1 per loop) via `nearSections`.
- **Where it shows:**
  - Explore: **Stops near me** button and **Stops near a place or street**
    in search results → `/explore/near` (asks for the location on arrival)
    or `/explore/near?place=<id>`: map + list linking to stop pages.
  - Wizard step 1 (first bus): **Start from a stop near you or a place** →
    `StopFinder` (search places/stops or **Near me**) → picking a stop sets
    `?board=` (the existing "Create trip from this stop" flow).
  - **Where do you get on?** (first bus): **Near me** and place search show the
    3 closest stops per selected route + direction, with distances.
  - **Where do you get off?**: place search lists the reachable stops near it,
    closest first.
- **Privacy:** the location is asked for only on a tap (or on opening
  "Stops near me"), kept in React state, never stored, never in the URL.
  No new usage events. Privacy page and Settings → Data & credits (ODbL
  credit) updated; not a substantive Terms change, so `TERMS_VERSION` stays.
- **Search on the near and map screens** (added 2026-12-20): a shared
  `PlaceStopSearch` box (stops + places/streets; also used by the wizard's
  `StopFinder`). On `/explore/near` it's always at the top (location on or
  off) and moves the centre: `?place=<id>` or `?stop=<id>` (stops near a
  stop); **Near me** returns to your location. On `/explore/map` it zooms to
  the pick and pins it (`?at=place:<id>` / `?at=stop:<id>`, **Clear** = whole
  network).
- Help: new guide **Find stops near you or a place**; Create a trip updated.
- No new dependencies (Overpass is plain `fetch`, owner tooling only).

### Phase 15 — Trip by location (on-device route suggestions) ✅
Decided 2026-12-20 (§8 #20 revised again). "New trip" now offers two ways:
**Trip by location** ("I know where I'm going, not which bus") and **Trip by
bus route** (the Phase 7/12 wizard, unchanged).

**As built:**
- **Routes:** `/trips/new` = chooser (`NewTrip`); old links with wizard
  params redirect to `/trips/new/route?…` (`TripWizard`, title "Trip by bus
  route"); `/trips/new/location` = `LocationTripWizard`. Editing a trip still
  uses the route wizard.
- **Steps:** Where (From / To: a stop, a place or street, or "Me"; **Swap**)
  → When (Now or a set time + days, the same `StepWhen`) → Buses
  (suggestions) → Preview (the same `StepPreview`) → save as an ordinary
  trip. URL: `from`/`to` = `me` | `stop:<id>` | `place:<id>` (never
  coordinates), `when/time/days`, `trip=<routes:board:alight|…>`, `name`,
  `via`. Changing the ends or the time clears the chosen buses.
- **Suggestions** (`lib/suggest/suggest.ts`, pure, tested):
  - Stops within **2 km** (straight line) of each end can start/end the trip;
    walking 1 min per 100 m; changes as in Phase 12 (same stop or ≤ 1 km walk,
    +2 min); up to 3 buses.
  - **Real departures** from the chosen time ("Now" = when you reach the step;
    a set time = its next matching day, `departureAnchor`): a round-based
    timetable search (RAPTOR) run at +0/15/30/45/60 min and again with each
    of the best journey's routes left out, plus every direct route found
    exhaustively. Horizon 4 h.
  - Journeys on the same stops merge their routes ("20 or 20A"); the chosen
    suggestion lists every route that makes each ride (`connectingRoutes`)
    to tick together.
  - Ranking cost = the trip from setting off to arriving (waiting at home
    for a later bus is free: it's a saved, reused trip) + walking minutes
    again + 5 min per change + 0.1 × minutes leaving after the chosen time.
    Each route + direction keeps its cheapest stops (not its earliest
    arrival), so nearby stops win. Dropped: more buses without a lower cost;
    the same route set from other stops; anything costing > best + 15 min;
    anything walking further than the straight line from A to B (trips on
    the `via` route are always kept). At most 6. A "only N min walk" note
    shows when A–B ≤ 2 km. Cards are timed from the first bus ("8:35 → 8:49
    · 14 min from the bus"); the walk to it shows separately with "leave
    by". (Revised 2026-12-20 after Carnduff Pl → NDSS suggested a far 15A
    stop and route 40 instead of route 5 / 15A from nearby stops.)
  - ~15–60 ms per search on the sample feed (all route files loaded).
- **Which buses? (revised 2026-12-20):** tick one or **several**
  suggestions; each is saved as its own trip ("Save 2 trips"), e.g. the 5
  and the 15A from different stops. A ticked card shows its ride on a map
  (`legSegments` + `tripPins`), the either/or route ticks, and **Change
  stops**: get on (first bus) / off (last bus) at another stop along the same
  routes and direction, nearest to your start/end first
  (`lib/suggest/edit.ts`: `boardChoices`, `alightChoices`, `refitLeg`). URL:
  `sel=<key~routes:board:alight|…~name;…>` (`pickedTo/FromParam`). The
  preview shows each trip with its own name.
- **Editing** (added 2026-12-20): `/trips/:id/edit` opens Trip by location
  (`/trips/:id/edit/route` = the route wizard; each links to the other).
  Nothing new is stored: From / To become the trip's first and last stops,
  When comes from the trip, and the trip as it is is ticked ("Your trip
  now", timed by `timeLegs` like a suggestion). One tick at a time; **Save
  changes** updates the trip. A name that isn't the automatic one is kept.
  (Considered and rejected: storing each trip's start/end place: a saved
  street says where someone lives more precisely than a stop, and it would
  sync; it would also need a schema bump.) Trip names use the stops you
  actually board/leave from unless the end is a place.
- **Saved trips list** (added 2026-12-20): each card has a folded **Show
  route map** (`RideMap`: the path, A/B pins, no live buses).
- **Where step map** (added 2026-12-20): under From / To, a map with an
  **A** pin (start) and **B** pin (end) at each choice (a street: its middle
  point), nothing joining them (`EndsMap`, `endPins`).
- **Saving:** stops and routes only (no schema change); the automatic name
  uses the places ("40 · VIU → Woodgrove Centre"; "me" → the stop's short
  name).
- **Shortcuts:** Stop page and Stops near … → **Trip from here** / **Trip to
  here** (`TripHereButtons`); Route page → **New trip on route N** (Trip by
  location with `via`, those trips first) + "pick its stops yourself" (route
  wizard).
- Help: new **Create a trip by location**; **Create a trip** renamed **Create
  a trip by bus route**; stop/near/transfer guides updated.
- No new dependencies, no new usage events (the location wizard reuses
  `wizard_started` / `wizard_completed` / `trip_created`).

### Parking lot (not scheduled)
- Push notifications ("bus is 5 min away" / "your trip has an alert") — needs a
  Worker cron + Web Push (VAPID); iOS supports it for installed PWAs.
- Favourite stops.
- Street addresses (house numbers) in the place list, if landmarks + streets
  aren't enough (Phase 14 sized it: ~50k addresses ≈ 250–700 KB gzipped).
- Plain JSON export/import of saved trips in Settings (instead of ttn-backup).
- Reverse-trip shortcut ("make the trip home").
- Home-screen widgets / shortcuts (manifest `shortcuts` to a saved trip).
- Arrive-by mode for fixed-time trips.
- **Email communications** (only to `email_opt_in = true` accounts):
  - send through a transactional email provider's free tier
  - each email identifies the sender, has a working one-click
    **unsubscribe** link, and includes a contact address (CASL)
  - unsubscribes are honoured right away (CASL's limit is 10 business days)
  - an unsubscribe writes `opt_out` with `source = 'unsubscribe_link'` to
    `email_consent_log`
  - auth emails (sign-in links, password resets) are transactional and don't
    need consent
- Reliability hints on trip detail ("the 8:15 is usually 3 min late"), built on
  Phase 13 aggregates.
- **Sign-up confirmed on another device** (noted 2026-12-17). After a password
  sign-up, the "Check your email" screen waits only for the typed code. If the
  person taps the email's link instead (or opens it on another device), the
  code is used up and the first device stays stuck; today they have to tap
  "Use a different email" and log in with their password. Ideas:
  - while that screen is open, retry `signInWithPassword` quietly each time
    the app becomes visible again (password kept in memory only, as now),
    ignoring "Email not confirmed";
  - an "Already confirmed with the link? Log in" button that returns to the
    login form with the email filled in (also covers code-only sign-ups).

## 7. Conventions (full list in CLAUDE.md)
- Store only `route_id` / `stop_id` in user data; never trip/shape/service ids.
- All schedule maths in `src/lib/schedule/` (pure, tested). Components never
  parse GTFS or compute times themselves.
- Always label times as **Live** or **Scheduled** (or **No bus assigned**
  when a due trip has no tracked bus; Phase 13 addendum).
- Times are seconds-since-service-day-midnight internally; `Date` only at the
  view layer; timezone is always `America/Vancouver`.
- **Data minimisation:** never add a field, event or log line that identifies a
  person or device. Analytics are allow-listed counters only (§5.4). Any new
  event or stored field needs a line in §5.4 and a reason.

## 8. Decisions (open questions resolved 2026-12-16)

All defaults accepted except **#7 (name)** and **#8 (ttn-backup)**.

1. **"Between two marked stops."** The wizard lists the timed stops
   (timepoints) first. The in-between stops can be expanded, and any real stop,
   timed or not, can be picked. GTFS has an estimated time for every stop. The
   `StopChoice.kind = 'between'` variant stays in the data model so a "somewhere
   between timed stop X and Y" option can be added later without a migration.
2. **Either/or stop list.** It shows the **union** of stops on the selected
   routes, each badged with the routes that serve it ("5 · 15", "5 only"). A trip
   matches whichever routes serve both the board and alight stops in that order.
3. **Supabase.** Login is deferred to Phase 10. Free projects pause after
   about a week of inactivity, which is acceptable for sync. **Decided at the
   start of Phase 10:** a dedicated project, `ttn-transit-production`, using
   the slot freed by retiring ttn-chords-dev. The two free projects are
   ttn-chords-production and ttn-transit-production. Sharing ttn-chords'
   project was rejected (shared logins and table clashes), and so was
   Cloudflare D1 (we'd build login ourselves).
4. **Map.** **MapLibre GL + OpenFreeMap** vector tiles (free, no key).
5. **Fixed-time trips.** The detail view shows the buses around the set time:
   one before and three after. If today's time has already passed, or today
   isn't a selected weekday, it shows the next matching day. Arrive-by stays in
   the parking lot.
6. **sample-files** are committed to git (GTFS folder, `.pb` files,
   shapefiles, KML) as test fixtures.
7. **Name & branding: "Nansit"** ✏️ *(changed from the default)*
   - App name, manifest `name` and `short_name`, `<title>`, headers and the About
     screen all use **Nansit**.
   - The repo and base path stay **`ttn-transit`**: `base: '/ttn-transit/'`,
     URL `https://<user>.github.io/ttn-transit/`. The Worker stays
     `ttn-transit-rt`, and the Dexie database is named `ttn-transit`.
   - **Logo:** a `Logo` component (`src/components/layout/Logo.tsx`) holds a
     space for a real logo. For now it renders a **bold text wordmark
     "Nansit"**. The PWA icons in `public/` are generated from that bold-text
     wordmark (SVG, with PNG sizes in Phase 11). Swapping in a real logo later
     should only mean replacing those assets and the `Logo` component's contents.
   - Same theme and accent system as ttn-chords.
   - Never uses BC Transit's name or logo as branding.
8. **ttn-backup integration: not included** ✏️ *(changed from the default)*.
   There is no `window.TTNBackupAdapter` and no `/ttn-backup/client.js`. Signed-in
   users get their backup and portability from Supabase sync. A plain JSON
   export/import in Settings can be added later if wanted (parking lot).
9. **Cloudflare.** The user deploys the Worker with `wrangler login` /
   `wrangler deploy` in Phase 3.
10. **Poll interval.** 15 s while a trip or route view is open, paused in the
    background. The user can change it in Settings (15/30/60 s).

### New open questions — privacy, analytics, on-time (added 2026-12-16)
Defaults in **bold**. These don't block Phases 1–10. Answer before 10B / 13.

11. ✅ *Decided 2026-12-17: on by default, with an opt-out.* **Analytics default.** **On by default, with an opt-out toggle and a clear
    note on Welcome/About.** The counters can't identify anyone, and GPC/DNT is
    honoured. Or would you prefer opt-in (more private, but far fewer numbers)?
12. ✅ *Decided 2026-12-17: routes yes, stops never; the admin's own use is
    marked as testing and left out of the dashboard by default.* **Route-level counts.** Is it OK to count *which routes* are viewed or saved
    in trips? **Default: yes for routes, never for stops.**
13. ✅ *Decided 2026-12-17: the in-app admin shows totals only (no emails,
    no trips; the owner uses the Supabase dashboard for records), so no
    second factor for now.* **Admin login security.** **Default: magic link + required TOTP
    two-factor (an authenticator app) for anything under `/admin`.**
14. ✅ *Decided 2026-12-17: 3 min early to 5 min late at timepoints.*
    **What counts as "on time"?** ~~Default: 1 min early to 5 min late at
    timepoints.~~ This is a common transit-industry window. "Early" is tracked
    separately because an early bus is a missed bus.
15. ✅ *Decided 2026-12-17: Cloudflare Worker cron (the default).*
    **On-time collector host.** **Default: Cloudflare Worker cron (every
    minute, vehicle positions only).** If it exceeds the free 10 ms CPU limit,
    the fallback is a Supabase Edge Function on `pg_cron`.

### Decisions added 2026-12-16 (accounts & email)
16. ~~**Admin may see each account's trips** (email → trips), read-only and
    behind MFA.~~ *Changed 2026-12-17 (Phase 10B): the in-app admin sees
    totals only; individual records only via the Supabase dashboard.* Usage
    counters stay anonymous.
17. **Account data = email, Terms acceptance, email opt-in status (+ consent
    log), and the user's synced trips/settings.** Nothing else.
18. **Email consent is CASL-style express opt-in.** The box is unchecked by
    default and separate from the Terms checkbox. Consent is logged with its
    wording version and timestamp. The unsubscribe flow is a future
    parking-lot item.
19. **Passwords:** Supabase Auth only (bcrypt hashes in `auth.users`), never
    stored or logged by us. A magic link is offered as a no-password
    alternative.
20. **Scope: a tracker, not a journey planner** (decided 2026-12-17,
    narrowed 2026-12-20). Nansit is for riders who already know their route
    (often from a Google Maps search) and want to track that bus clearly and
    quickly on set schedules. No live geocoding or routing service.
    **Allowed since 2026-12-20:** finding *stops* near you or near a
    place/street (Phase 14), and **suggesting buses from A to B when making
    a trip** (Phase 15, "Trip by location"). Both run on the device over the
    shipped timetable and place list: no search, location or query leaves
    the phone and no third-party service is involved at runtime. Nansit is
    still a tracker first: suggestions exist to set up a saved trip, not as a
    general journey planner.
