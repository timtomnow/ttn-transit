# CLAUDE.md

Notes for future Claude (or human) sessions working on this project.

## What this is
**Nansit** (repo and base path `ttn-transit`) is a free, personal-use PWA for Nanaimo (Regional District of
Nanaimo) buses. It lets you explore routes with live bus positions, save trips
through a wizard (with "5 *or* 15" either/or routes), and see the next bus to your
stop in a map view or a linear view. It is a sibling of **ttn-chords** and
**ttn-list** and uses the same stack, conventions and deploy pipeline.

- **[plan.md](plan.md)** holds the product spec, the architecture, the phased
  build plan with a status table, and the open questions. **Read it first.**
  Work the phases in order.
- **[docs/data-sources.md](docs/data-sources.md)** is a GTFS primer and lists the
  live feed URLs, BC Transit's terms of use, and the quirks of the data. Read it
  before touching anything data-related.

## Session rules that matter
- **Claude makes no git commits and no pushes on this project**, and never
  deploys anything (no `wrangler deploy`, no Supabase migrations against a remote
  project). When a task or phase is done, end with a proposed **commit title** in
  imperative mood (≤ 72 chars) and a **commit description** (what changed and why,
  plus anything the user must do by hand) for the user to review and commit.
- **One phase at a time.** When a phase is done:
  1. Mark it ✅ in plan.md's status table and phase heading.
  2. Update this file's code map and conventions if they changed.
  3. Run `npm run check`.
  4. Give the proposed commit message.
- The plan.md §8 decisions are settled. If something new comes up that blocks
  the work, ask.
- **No new top-level dependencies** without adding them to plan.md §4 with a
  reason.

## Quick start (from Phase 0 onwards)
```bash
nvm use                # Node 24 (.nvmrc; CI reads the same file. Needs ≥ 24.22.3 + npm 11)
npm install
npm run gtfs:sample    # build public/data/ from sample-files/ (dev/build auto-run this if missing)
npm run gtfs:live      # build public/data/ from BC Transit's live feed
npm run places:import  # owner: refresh places/ from OpenStreetMap (review, then commit)
npm run places:build   # after editing places/curated.csv
npm run worker:dev     # realtime proxy on :8787 against live BC Transit feeds
npm run worker:mock    # same API serving sample-files/GTFS/*.pb (offline, deterministic)
npm run dev            # http://localhost:5175/ttn-transit/
npm run preview        # serve the production build on :5175 (test PWA install)
npm run check          # lint + typecheck + test + build
```

## Stack
- **Vite 8 + React 18 + TypeScript (strict)**, **Tailwind 3** (`darkMode: 'class'`,
  accent via CSS variables, mirroring ttn-chords), **react-router v7**
  (`basename = import.meta.env.BASE_URL`, `base: '/ttn-transit/'`).
- **Dexie** (IndexedDB) for all user data. Guest mode stores data only on the
  device.
- **vite-plugin-pwa** with `registerType: 'prompt'`, `PwaUpdater`, and a
  `404.html` SPA fallback. Copy these from ttn-chords.
- **MapLibre GL + OpenFreeMap** tiles (free, no key).
- **Cloudflare Worker** (`worker/`) is the realtime proxy. It decodes protobuf to
  JSON and caches at the edge for about 15 s.
- **Supabase** (Phase 10 only) handles auth and syncs saved trips and settings.
  It never stores schedule data.
- **GitHub Actions** builds the static GTFS data and deploys to Pages, on every
  push and nightly.

## Code map (✓ = exists; the rest is planned. Keep this up to date as phases land.)
```
scripts/gtfs/       ✓ build.ts (CLI: --from <dir|zip> | --live), ensure.ts (pre-dev/build:
                    sample data if missing), readFeed (dir/zip/URL), csv (BOM, >24h
                    times), buildDataset (pure: patterns/timings/services/shapes +
                    validation), writeDataset, buildDataset.test.ts (sample + synthetic)
worker/             ✓ realtime proxy: wrangler.toml (prod + `mock` env), src/handler.ts
                    (routes, CORS, cache, stale fallback, ?routes= filter), src/decode.ts
                    (protobuf → JSON), src/usage.ts (POST /ev: supabaseSink, RateLimiter),
                    src/ontime.ts (Phase 13 cron collector: vehicleObs, canceledTrips (+ alert-only),
                    unassignedTrips, collectOnce),
                    src/index.ts (CF entry + scheduled), src/mock.ts (fixtures entry),
                    test/ (decode + handler + usage + ontime, run in Node)
supabase/           ✓ migrations/0001_accounts.sql (Phase 10: profiles, consent log, saved_trips,
                    user_settings, sync_guard, RLS, account RPCs), 0002_usage.sql (10B: usage_daily,
                    log_events, admin_usage, admin_account_stats; drops admin row reads), 0003_ontime.sql
                    (13: watch list, sightings, results, token-gated collect/export/store, admin_ontime),
                    0004_ontime_unassigned.sql (no-bus trips, per-trip outcomes, coverage.unassigned)
scripts/places/     ✓ import.ts (owner CLI: Overpass → places/osm.json, then build), build.ts (osm.json +
                    curated.csv → places/places.json), osm.ts (Overpass queries, CATEGORIES, landmarks,
                    streets: sample/cluster), area.ts (service area, nearest street), merge.ts (curated rules),
                    places.test.ts (incl. "places.json is up to date")
places/             ✓ README.md (owner routine), osm.json (imported), curated.csv (hand-edited aliases/
                    fixes/hides/additions), places.json (built, shipped with the app)
scripts/ontime/     ✓ score.ts (nightly scorer CLI: ontime_days → export → scoreDay → store; --dry-run)
src/
  app/              ✓ App (routes), theme provider, RequireMode (→ /welcome until guest/login chosen),
                    auth.tsx (AuthProvider/useAuth: lazy Supabase, password + emailed code, sign-up
                    consent, sign out / delete with keep-or-remove), AccountSync (mode ↔ login,
                    "bring my trips in?", sync triggers, terms re-accept prompt), UsageCounter (app_open,
                    once-per-period counts, flush on hide/online, marks the admin's device)
  components/
    layout/         ✓ AppShell (+ scroll restoration for <main>), Sidebar (md+; the logo links Home, nav = the NAV list only), BottomNav (phone), nav (shared list),
                    ✓ Logo: the ONLY place the logo is drawn ("NANsit" wordmark as an outline path)
    PwaUpdater.tsx  ✓ "new version → Refresh" pill
    realtime/       ✓ LiveBadge (Live / Scheduled / No bus assigned / …), DataAge (offline → banner), AlertBanner, ArrivalRow, LiveBusNote (map
                    caption), FeedNotice (schedule data ending/ended; in AppShell)
    ui/             ✓ PageHeader, EmptyState, RouteChip (auto-contrast text), FavouriteButton (☆ toggle),
                    BackLink (history back, else fallback), UndoToast, Dialog (modal / phone sheet)
    admin/          ✓ charts (Tile, ChartCard, ColumnChart, BarList: hand-rolled, accent colour),
                    OnTimePanel (/admin?tab=ontime: watch list, on-time %, trip outcomes, stops, hours,
                    worst trips, most often missed trips)
  places/         ✓ TripHereButtons (Trip from here / to here), PlaceStopSearch (shared stops + places box; stopAsPlace), StopFinder (wizard step 1:
                    search + Near me), NearbyStopList (+ OriginBanner,
                    nearbyNote), NearbyMap, PlaceHits, NearMeButton + GeoMessage
  account/        ✓ AccountSection (Settings → Account: guest card or email, sync status, opt-in,
                    password, log out / delete dialogs)
    map/            ✓ index.tsx: the ONLY entry: lazy TransitMap (Suspense + error boundary);
                    TransitMap.tsx (MapLibre: theme basemaps, tween loop, taps, controls),
                    layers.ts (overlay sources/layers), icons.ts (canvas marker images),
                    types.ts (props), map.css (themes MapLibre's controls)
    linear/         ✓ LinearTripView (draws only; placement from lib/realtime/linear)
    wizard/         ✓ StepRoutes, StepStops, StepWhen, StepPreview, parts (StepBar (any steps), stop rows, folded
                    list), LocationField (From/To), SuggestionCard (a suggestion + either/or ticks)
    trip/           ✓ RideMap (a ride's path + A/B pins, no buses), TripSummary (routes per bus · when · from → to), NextBusCard (hero), DepartureSheet
                    (quick When edit), HomeNextBus (Home card), JourneySteps/JourneyLine (multi-bus:
                    each bus, walk, wait, arrival)
  data/             ✓ placeTypes.ts (place list format, encode/decodePoints, unpackPlaces), realtimeTypes.ts (Worker JSON, shared with worker/), usageEvents.ts (counter
                    allow-list + wire format + validation, shared with worker/), types.ts (static data format), loader.ts (memoised, hash
                    cache-busting; loadPlaces via ?url), hooks.ts (useRoutes/useStops/useRouteFile/useDataMeta/usePlaces)
  hooks/            ✓ useRealtime (visibility-aware polling, backoff, mock clock), useNow, useOnline,
                    useTripBoards (next bus + alerts for several trips, one load/poll; cardBus),
                    useGeolocation (one-shot, memory only), usePlaceSearch, useNearbyStops
  db/               ✓ schema.ts (Dexie `ttn-transit`, v4: savedTrips, settings (+ favouriteRouteIds,
                    prefsUpdatedAt, shareUsage), outbox, syncState, usageQueue, usageState), repo.ts (CRUD + live hooks, soft delete +
                    restore, favourites; every write queues the outbox; clear/release local account
                    data), sync.ts (SyncRemote interface, adoptLocalData, syncOnce pull→push, runSync +
                    useSyncStatus), usage.ts (counter queue merge/ack, usage state, useAdminDevice),
                    repo.test.ts (v1/v2/v3 → v4 migrations), sync.test.ts (fake server)
  lib/
    schedule/       ✓ pure engine over makeContext(routeFiles, services): departuresAt,
                    tripOptions(+Around), routeStopLists, stopsServedBy, alightOptions,
                    departureAnchor, feedWindowStatus. schedule.test.ts uses the sample feed
    realtime/       ✓ match (tripId → route/date/start fallback), predict (GTFS-RT
                    propagation), progress (shape projection), alerts, status,
                    merge (liveStopEvent/liveTripOption/locateVehicle; honest() labels, isUnassigned), client (fetch; 'all' or
                    'positions' = vehicles + alerts only), explore (busesByRoute,
                    alertCountsByRoute, nextByStop, routeCancellations, routeUnassigned, stopDay, busesOnRoutes, describeBusPosition,
                    boardableHeadsigns, shortHeadsign), trip (tripBoard, approachingVehicles,
                    tripAlerts, tripStopIds; multi-step journeys/nextJourney/legBoards), linear (linearLine, linearBuses, slotOf,
                    linearBeforeFor)
    format.ts       ✓ formatClock/Eta (day-aware)/Delay/Age (via lib/time), describeArrival (screen-reader
                    sentence for a bus time)
    help.ts         ✓ Help loader (build-time glob of src/content/help/*.md, frontmatter, headings)
    supabase/       ✓ client.ts (lazy loadSupabase, isSupabaseConfigured, session detection),
                    remote.ts (SyncRemote over saved_trips/user_settings, row mapping), account.ts
                    (profile, accept_terms, set_email_opt_in, delete_my_account), admin.ts
                    (admin_usage, admin_account_stats: totals only)
    usage/          ✓ events.ts (pure: BC-time periods/ISO week, makeUsageEvent, merge key,
                    periodEvents, detectPlatform, GPC/DNT), metrics.ts (dashboard buckets/series/
                    splits/headline); tests
    ontime/         ✓ score.ts (pure scorer: classify −180…+300 s, tripDelays, scoreDay + trip outcomes),
                    metrics.ts (dashboard sums/shares, tripOutcomes); tests
    analytics.ts    ✓ track/trackRoutes/noteAppOpen/noteActive/flushUsage (queue in Dexie, POST /ev,
                    off in dev, without a Worker URL, with the switch off, or under GPC/DNT); test
    legal.ts        ✓ TERMS_VERSION, EMAIL_OPT_IN wording+version, contact/repo/portfolio links
    trip/           ✓ draft (URL encode/decode incl. earlier buses leg1/leg2 and route@dir, checkDraft,
                    pruneStops, connectingRoutes, autoTripName, draftToTrip, addLeg/removeLeg/transferFrom),
                    directions (routeDirections, boardableDirections, applyDirections, toggleDirection),
                    stopList (boardSections, nearSections, alightItems, alightSections,
                    foldBetweenTimepoints), transfer (MAX_LEGS 3, 1 km walk,
                    2 min buffer, walkMinutes, nearbyStops, tripWalks); trip.test.ts, transfer.test.ts
    places/         ✓ normalize (tokens: Road→rd…), search (makePlaceIndex, searchPlaces), nearby (Origin,
                    stopsNear (1 km, else closest 3), nearestByDirection, routesAt); places.test.ts
    suggest/        ✓ suggest (buildNetwork, suggestTrips: RAPTOR over the timetable, 2 km ends, ≤3 buses,
                    cost ranking), location (LocSpec from/to URL form, legsTo/FromParam); suggest.test.ts
    search.ts       ✓ searchRoutes (number first, then name), searchStops (name words / sign number)
    geo/            ✓ polyline.ts (encode/decode, Douglas–Peucker, haversine), project.ts
                    (point → distance along shape, loop-aware via a hint; pointAtDistance, bearingDeg)
    map/            ✓ pure map logic: geojson (routeLines, routeStops, stopPoints, placePin, latLonPoints, stopPins + tripPins = lettered A/B, C/D, E/F pins, boundsOf,
                    routeColors), vehicles (vehicleMarkers snap-to-line, tweenPose, vehicleFeatures),
                    styles (OpenFreeMap positron/dark URLs, attribution strings); map.test.ts
    color.ts        ✓ WCAG contrast, readableTextColor for route chips
    time.ts         ✓ Intl-based tz maths: localParts, localToMs (DST gap/overlap),
                    serviceDayStartMs (GTFS noon−12h), gtfsTimeToMs, YMD helpers
    id.ts           ✓ newId()
    accent.ts       ✓ accent presets + applyAccent() (mirrored in index.html bootstrap)
  content/help/     ✓ 17 ttn-docs guides (Markdown + frontmatter: title, category, order, summary)
  pages/            ✓ Help (/help, /help/all, /help/section/:section, /help/:slug; lazy), Login (/login, ?tab=signup), Legal (Terms /terms, Privacy /privacy),
                    Welcome, Home, Settings (account, theme/accent/poll interval, Privacy: usage switch +
                    admin link, About: app card, Help link, Data & credits card = BC Transit attribution +
                    disclaimer, map credits, schedule-data coverage; there is no separate About page),
                    Admin (/admin: Usage = anonymous counts + account totals; On-time tab; admins only), Explore (favourites + all routes, search, live counts),
                    RouteDetail (/explore/route/:id), StopDetail (/explore/stop/:id), ExploreMap (/explore/map:
                    every route + live bus; Map options in the URL: ?buses=0 ?lines=0 ?hide=ids),
                    ExploreNear (/explore/near = near me, ?place=<id> / ?stop=<id>; search box on top),
                    ExploreMap search (?at=place:<id> | stop:<id> zooms + pins);
                    DevRealtime (/dev/realtime check page, not in nav);
                    DevMap (/dev/map?route=5-NAN check page, not in nav);
                    NewTrip (/trips/new chooser; old ?params → /trips/new/route), TripWizard (Trip by bus
                    route: /trips/new/route, /trips/:id/edit/route; draft in the URL), LocationTripWizard
                    (/trips/new/location and /trips/:id/edit: Where → When → Buses → Preview),
                    Trips (live cards, ⋯ reorder/edit/delete + undo), TripDetail (hero, then, alerts,
                    ride map ↔ linear view (defaultView), switcher, quick When edit)
  test/             ✓ sampleData.ts (sample feed in memory, local() helper),
                    sampleRealtime.ts (decoded sample .pb, SNAPSHOT_NOW)
  types.ts          ✓ all entity types: one source of truth
sample-files/       BC Transit snapshot from 2026-12-16, the fixture set for dev + tests
docs/               data-sources.md (GTFS primer, feed URLs, terms), supabase-setup.md (owner's
                    one-time project setup: SQL, auth settings, email templates, keys)
```

## Conventions
- **User data stores only stable ids: `route_id` and `stop_id`.** Never persist
  `trip_id`, `shape_id`, `service_id` or pattern ids, because they change
  whenever BC Transit regenerates the feed (several times a day).
- **All schedule and realtime maths lives in `src/lib/`** as pure, unit-tested
  functions. Components never parse GTFS or compute times.
- **BC permanent daylight time:** Vancouver is UTC−7 year-round from
  2026-11-01 on. Don't trust a runtime's tz data for that (older data says
  UTC−8). Always go through `src/lib/time.ts`, which pins it. In tests, build
  local times with `local('2026-12-16T08:00')` from `src/test/sampleData.ts`,
  never with a hard-coded UTC offset.
- **Time:** inside the code, schedule times are seconds since service-day
  midnight. They can exceed 86 400, because GTFS allows `24:05:00`. The timezone
  is always `America/Vancouver`, handled through `Intl` with no tz library.
  Convert to `Date` or display strings only at the view layer. Stored timestamps
  are unix-ms numbers.
- **Always label a time as Live or Scheduled.** Show the data's age. When the
  data is stale or offline, fall back to scheduled times visibly; never fail
  silently.
- **Realtime matching:** match on `tripId` first, then fall back to
  `routeId + startDate + startTime`. Anything left unmatched still shows on the
  map as "live bus, trip unknown".
- **Realtime matches must agree on the service day.** trip_ids repeat every
  day the trip runs; `match.ts` checks `startDate`.
- **Cancellations** come from canceled trip updates *and* per-trip
  "Canceled" alerts (`RealtimeIndex.canceledByAlert`). An alert has no date:
  bound it by its active period.
- **Overview screens poll `feeds: 'positions'`** (buses + alerts) unless they
  show arrival times. Screens that show times need `'all'`.
- **"Live" means tracked or genuinely predicted.** Always merge through
  `liveStopEvent`/`liveTripOption` (they take `now`). Never label a raw trip
  update as Live yourself. BC Transit sends zero-delay trip updates for
  trips with no bus (the timetable replayed), so an untracked trip is Live
  only with a predicted deviation ≥ 1 min.
- **Trip-less buses** (no trip and no route in the vehicle feed) show on
  every map with live buses as a grey **"*"** marker (`vehicleMarkers` label),
  only near the map's area (`triplessNear`), never counted as a route's
  buses, with `TriplessNote` under the map. The Worker's `?routes=` filter
  keeps them. Never guess their route.
- **No bus assigned** (`'unassigned'`): due (from `UNASSIGNED_LEAD_MS` = 3 min
  before start to its scheduled end), no tracked bus, not cancelled, and
  fresh vehicle data (`vehiclesFresh`). Only `honest()` in `merge.ts`
  decides it; stale/offline data gives Scheduled instead. The same rule feeds
  the route page's box (`routeUnassigned`).
- **Dev with live data:** run `npm run worker:mock` (or `worker:dev`) and start
  the app with `VITE_RT_BASE_URL=http://localhost:8787` (in `.env.local`).
  `/dev/realtime?stop=<id>` is the check page.
- **Maps.** Import `{ TransitMap }` from `@/components/map` only (never
  `./TransitMap`), so MapLibre stays out of the main bundle. Build what it
  draws with `src/lib/map` (`routeLines`, `routeStops`, `stopPins`,
  `vehicleMarkers`, `boundsOf`) and pass it as props: the component computes
  no transit logic. Buses only glide between *reported* positions; never
  extrapolate. Keep both attributions visible (the control is never compact).
  Third-party control styling goes in `components/map/map.css`.
- **Scrolling:** `<main>` in `AppShell` is the scroll container (not the
  window), and `AppShell` handles top-on-new-screen / restore-on-Back. A bar
  that sticks to the bottom (the wizards' Back / Next) uses plain `sticky
  bottom-0`: `<main>` already reserves 72 px + safe area for the phone's
  BottomNav (which is exactly 72 px tall), so adding the nav's height again
  floats the bar above it. Keep
  per-screen UI state that should survive Back (search, direction tab) in the
  URL's search params.
- **Wizard draft lives in the URL** (`lib/trip/draft.ts`), never in Dexie
  until Save. Saved trips keep only the routes that connect board → alight.
- **Directions in the wizard.** A later bus can limit a two-way route to one
  direction (`TripDraft.dirs`, URL `40-NAN@0`). This is wizard-only and is
  never saved: the stops fix the direction. Pass the selected route files
  through `applyDirections` before any stop list or check. Wherever the way
  a bus goes isn't obvious, stop lists are headed by route + direction
  (`BoardSection.twoWay`; loop routes show the route name, not a headsign).
- **Map framing chosen "once per visit"** must wait until the data belongs
  to the screen's own routes (loaders keep the previous screen's data while
  loading). If framed before buses were known, re-frame once when they
  appear. Frame buses where they're drawn (snapped), not their raw GPS.
- **Map and linear views show the same buses:** both come from
  `approachingVehicles(board)` (which includes later legs' `legBoards`).
  Don't filter one without the other.
- **Multi-step trips (Phase 12):** a trip has 1–3 legs. Anything that reads
  a trip must handle every leg (never just `legs[0]` unless it really means
  the first bus). Transfer rules live only in `lib/trip/transfer.ts`
  (1 km straight-line walk, `ceil(m/100)` min, +2 min). Always pass
  `walks: tripWalks(trip, stopById)` to `tripBoard`, or changes count as
  0 m.
- **Never call Dexie directly from a component.** Go through `src/db/repo.ts`.
  Reactive reads use `useLiveQuery`. Bump the Dexie version and add a migration
  on any change to the stored shape.
- **IDs** come from `crypto.randomUUID()` via `newId()`.
- **Help guides** live in `src/content/help/*.md` and follow the ttn-docs skill
  (template, exact UI labels, `/help/<slug>` cross-links). Section order comes
  from `order` (Getting started 10s, Explore 110s, Trips 210s, Account &
  privacy 310s). When a screen's labels change, update its guide;
  `help.test.ts` fails on a broken cross-link.
- **Accessibility:**
  - Text contrast: `text-ink-500` (light) / `dark:text-ink-400` for secondary
    text, never `text-ink-400` on light backgrounds.
  - A bus time shown as badges and numbers gets a `describeArrival`
    sentence in an `sr-only` span, with the visual parts `aria-hidden`.
  - Icon-only buttons need an `aria-label`. Focus rings come from
    `index.css`; don't remove outlines.
- **Offline:** screens that show bus times use `DataAge`, which becomes the
  "scheduled times only" banner when offline or the live feed is gone. Don't
  add a second offline message.
- **Tailwind classes only.** Use `style={{}}` only for genuinely dynamic values
  such as route colours and vehicle positions. **One responsive layout,
  mobile-first.**
- **Polling** happens only while the document is visible. Back off on errors.
- **Branding:** the user-facing name is **Nansit** everywhere (manifest,
  `<title>`, headers). Paths, package names, the Worker (`ttn-transit-rt`) and the
  Dexie DB stay `ttn-transit`. The logo comes only from `Logo.tsx`: the
  **"NANsit"** wordmark (capital NAN) as an outline path (Inter Black, OFL).
  The icons in `public/` (SVG + PNG sizes, apple-touch, favicons) match it; to
  change the logo, regenerate all of them together. There is no ttn-backup integration.
- **Attribution:** keep "Transit data provided by BC Transit" plus the map
  attributions visible (Settings → About "Data & credits" and the map corner). Never use BC Transit's
  name or logo as branding.
- **TypeScript projects:** `tsconfig.app.json` (app, no Node types; excludes
  tests and `src/test/`), `tsconfig.test.json` (tests + Node types; tests can
  import `scripts/`), `tsconfig.node.json` (configs + `scripts/`).
- **Tests** run against `sample-files/` (static) and `sample-files/GTFS/*.pb`
  (realtime). Don't hit the network in unit tests.
- **Privacy / data minimisation (plan.md §5.4).**
  - Collect as little as possible: accounts hold an email only.
  - Analytics are **allow-listed anonymous counters**, with no user, device or
    install IDs, no IPs, no location and no stop IDs.
  - Account data is: email, terms acceptance, the email opt-in (with a CASL
    consent log, unchecked by default), and the user's synced trips/settings.
    The owner sees these in the Supabase dashboard only. **The in-app admin
    gets totals only** (`admin_usage`, `admin_account_stats`): never add an
    admin function or policy that returns emails, user ids or trips.
  - **Passwords live only in Supabase Auth as bcrypt hashes.** Never store,
    log, copy or send a password or hash anywhere else.
  - Never add a field, event, log line or third-party SDK that could identify
    a person or device. Any new event or stored field needs a line in plan.md
    §5.4 with a reason.
- **Usage counters (Phase 10B).**
  - Count with `track()` / `trackRoutes()` from `lib/analytics.ts` only.
    Route events take a `route_id` (it must contain a letter, so a stop id
    can't pass). Never pass a stop id, trip id or anything typed.
  - A new event = add it to `src/data/usageEvents.ts` **and** the SQL
    allow-list (a new migration redefining `log_events`) **and** plan.md
    §5.4's event table **and** the Privacy page list. Deploy order: SQL,
    then the Worker, then the app.
  - Counting is off in `npm run dev`. To see it work, use a production build
    (`npm run build && npm run preview`) with `VITE_RT_BASE_URL` pointing at
    a Worker; `worker:mock` accepts and drops `/ev` unless `.dev.vars` sets
    `SUPABASE_URL`/`SUPABASE_ANON_KEY`.
  - The admin's devices send `a: true`; the dashboard leaves them out by
    default ("Include my testing").
- **Worker:** keep `handler.ts`/`decode.ts` free of Cloudflare-only APIs (they're
  tested in Node); Cloudflare specifics live in `index.ts`. The realtime JSON
  shape is `src/data/realtimeTypes.ts`. Bump `RT_SCHEMA_VERSION` on breaking
  changes. Claude never runs `worker:deploy` or `wrangler login`.
- **Dependencies & `npm audit`:**
  - **Never run `npm audit fix --force`.** It "fixes" glob by downgrading
    `gtfs-realtime-bindings` to 0.0.6 (2016).
  - Known, accepted (2026-12-16): moderate `glob`/`minimatch` advisories
    inside `workbox-build` (PWA build) and `protobufjs-cli` (a codegen CLI
    pulled in by gtfs-realtime-bindings and never executed). Added
    2026-12-17: moderate `postcss-selector-parser` inside
    `@tailwindcss/typography` (build-time CSS, our own stylesheet only). Both are
    build-time only, with our own fixed patterns, so they aren't exploitable
    here, and there's no upstream fix yet. Re-check when workbox or
    gtfs-realtime-bindings release.
  - Anything that ships to phones (`dependencies`) gets upgraded promptly.
  - vitest stays on 4.x while the local Node is 25 (vitest 5 doesn't support
    odd Node versions).
- **Accounts & sync (Phase 10).**
  - Supabase is **lazy**: never import `@supabase/supabase-js` statically.
    Go through `lib/supabase/client.ts` (`loadSupabase()`), via `useAuth()`.
    With no env vars the app is guest-only and must keep working.
  - Dexie stays the UI's source of truth. **All trip/settings writes go
    through `repo.ts`,** which queues the outbox in the same transaction.
    Writing `db.savedTrips` directly would skip sync. Version stamps use
    `bump()` (always increasing).
  - Synced prefs = accent, poll interval, favourites (`SYNCED_PREF_KEYS`,
    versioned by `prefsUpdatedAt`). Anything device-specific (mode, last
    opened trip, theme) must not bump it. A new synced setting needs a
    column in `user_settings` (new migration), `remote.ts`, `SyncedPrefs`
    and a §5.4 line.
  - "Newest edit wins" on both sides: the client compares `updatedAt`; the
    server's `sync_guard` trigger ignores older writes.
  - Schema changes = a **new** numbered file in `supabase/migrations/`
    (never edit one the owner has run). Test SQL locally with PGlite from
    the scratchpad (stub `auth.users`, `auth.uid()`, `auth.jwt()`, roles
    `anon`/`authenticated`), never against the real project.
  - Login uses **typed email codes**, not magic links (links open the
    browser, not the installed PWA). The email templates must contain
    `{{ .Token }}` (docs/supabase-setup.md).
  - Changing the Terms/Privacy in substance → bump `TERMS_VERSION`.
    Changing the opt-in wording → bump `EMAIL_OPT_IN.version`. Keep
    `/privacy` true to what's collected (including the usage counter list).
  - Sign-up consent travels as user metadata (`terms_version`,
    `email_opt_in`, `consent_wording`); the DB trigger writes the rows. The
    client never inserts `profiles` or `email_consent_log`.
- **Secrets:** only `VITE_*` public values go in the frontend env. The Worker's
  `SUPABASE_URL` / `SUPABASE_ANON_KEY` are public values set with `wrangler
  secret put` only to keep them out of git. **`ONTIME_TOKEN` is a real secret**
  (Worker secret + GitHub Actions secret); the database stores only its
  SHA-256. Never use the service-role key anywhere. Never commit `.env.local`
  or `.dev.vars`.
- **On-time tracking (Phase 13):** about buses only, never app users. The
  on-time window lives in `src/lib/ontime/score.ts` (and the Help/plan text);
  change it there only. Results are measured from minute-by-minute positions
  (±1 min): say so wherever they're shown, and never count a trip with no
  sightings as on time (coverage is shown separately). Writers use the token
  RPCs in 0003; admin reads use `admin_ontime*` (`is_admin`). The scorer runs
  in CI after `gtfs:live` and must never fail the deploy.
  Each trip's outcome is ran / cancelled / no bus assigned / unknown;
  "no bus assigned" only if no bus was seen on it all day and it wasn't
  cancelled (cancelled wins). New RPC arguments get defaults so an older
  Worker or scorer keeps working until redeployed.
- **Finding stops and trips (Phases 14–15).** Nansit finds stops near you or
  a place, and suggests buses from A to B when making a trip ("Trip by
  location"). Both run on the device only (plan.md §8 #20). Suggestion rules
  (2 km ends, 1 km changes, ≤ 3 buses, ranking) live only in
  `lib/suggest/suggest.ts`; the wizard saves an ordinary trip (stops +
  routes). Never put coordinates in a URL: an end is `me`, `stop:<id>` or
  `place:<id>`. New links into trip creation go to `/trips/new/location`
  (`TripHereButtons`) or `/trips/new/route`, not `/trips/new?…`.
  - The place list is `places/` in the repo, searched on the device. Never
    add a runtime geocoding/search service or send a query anywhere. Only
    the owner's `places:import` contacts Overpass.
  - Edit `places/curated.csv`, never `osm.json`/`places.json` by hand; run
    `places:build` (the check fails if `places.json` is stale).
  - The device location is asked for only on a tap (or opening
    `/explore/near`), kept in memory: never stored, never in the URL.
  - Nearby maths lives in `lib/places/nearby.ts` (1 km straight line, else
    the 3 closest; nearest stop per route + direction). Keep the OSM (ODbL)
    credit in Settings → Data & credits.
- **Browser checks with Playwright MCP:** first confirm the tabs it lists are a
  test browser, not the owner's own browser (2026-12-17: it was attached to the
  owner's real session and navigated their Supabase tab). If any unrelated tab
  shows up, stop and ask.

## Data refresh model
- The static feed covers a **rolling ~3-week window**. CI rebuilds `public/data/`
  from the live zip nightly and on every push. Locally, use `gtfs:sample` for a
  deterministic build or `gtfs:live` for fresh data.
- `public/data/` is git-ignored and generated. The service worker runtime-caches
  it rather than precaching it, so a nightly data change doesn't trigger an "app
  update" prompt.
- The app warns when "today" is within 3 days of `meta.feedEnd`.
