# Nansit

A free, installable web app (PWA) for **Nanaimo, BC** buses (Regional District
of Nanaimo Transit System):

- **Explore bus routes.** See every route on a map, watch the buses move live,
  see when each bus reaches each stop, and read the alerts, detours and
  cancellations.
- **Create trips.** A short wizard: pick your route(s) (for example "the 5 *or*
  the 15, whichever comes first"), your boarding and getting-off stops, and
  either "now" or a set departure time.
- **Saved trips.** Open a trip to see the next bus to your stop, the ones after
  it, and their live arrival estimates. View them on a map or on a simple
  stop-to-stop line.
- **Guest or login.** As a guest, your trips are stored only on your device.
  Logging in (optional) syncs them across your devices.

Personal project. **Not affiliated with or endorsed by BC Transit.**

## Status
Planning stage. (Repo and URL path: `ttn-transit`.) See **[plan.md](plan.md)** for the spec and the phased build
plan.

## How it works
| Piece | Where | Cost |
|---|---|---|
| App (React PWA) | GitHub Pages | Free |
| Schedules (GTFS static) | Turned into JSON by GitHub Actions nightly, served from Pages | Free |
| Live data (GTFS-Realtime) | Cloudflare Worker proxy (adds CORS, decodes protobuf, caches about 15 s) | Free tier |
| Login + sync (optional) | Supabase | Free tier |

## Develop
```bash
nvm use
npm install
npm run gtfs:sample   # build schedule data from sample-files/
npm run worker:dev    # local realtime proxy (in a second terminal)
npm run dev           # http://localhost:5175/ttn-transit/
npm run check         # lint + typecheck + test + build
```
Copy `.env.example` to `.env.local` first.

## Deploy
- **App:** pushing to `main` deploys to GitHub Pages through GitHub Actions. A
  nightly scheduled run refreshes the schedule data. Set Settings → Pages →
  Source to **GitHub Actions**.
- **Realtime Worker:** run `cd worker && npx wrangler login && npx wrangler deploy`,
  then put the Worker URL in the `VITE_RT_BASE_URL` repo variable.
- **Supabase (Phase 10):** set the repo secrets `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY`.

## Data & attribution
Transit data provided by **BC Transit** under the
[BC Transit Open Data Terms of Use](https://www.bctransit.com/open-data/terms-of-use/).
The data is provided "as is" and may not reflect real-time conditions. Map data
© OpenStreetMap contributors. See [docs/data-sources.md](docs/data-sources.md)
for the feed URLs and a GTFS primer.

## Docs
- [plan.md](plan.md): product spec, architecture, phased plan, open questions
- [CLAUDE.md](CLAUDE.md): conventions and code map for contributors (and Claude)
- [docs/data-sources.md](docs/data-sources.md): GTFS primer, feeds, terms

## License
See [LICENSE](LICENSE).
