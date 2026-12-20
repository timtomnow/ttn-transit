# Place list (Phase 14)

The places and streets people can search ("VIU", "Woodgrove Centre",
"Bowen Road") to find the bus stops near them. The app downloads
`places.json` with itself and searches it **on the phone**: nothing typed is
ever sent anywhere. Only the owner's import routine talks to an outside
service.

| File | What it is | Edit? |
|---|---|---|
| `osm.json` | Landmarks and streets from OpenStreetMap near the bus service area, one per line | No: written by `npm run places:import` |
| `curated.csv` | Your aliases, fixes, additions and hidden entries | **Yes** |
| `places.json` | What the app ships: `osm.json` + `curated.csv` merged and packed | No: written by `npm run places:build` |

## Refresh from OpenStreetMap (every few months)

```bash
npm run gtfs:live        # so the service area matches today's stops
npm run places:import    # downloads via Overpass (~1–2 min), then builds places.json
git diff --stat places/  # review, then commit
```

Public Overpass servers are often busy; the script retries and tries a
second and third server. If a `curated.csv` row no longer matches (OSM
renamed or removed something), the build stops and names the line.

## Add an alias, fix or hide something

Edit `curated.csv`, then run `npm run places:build` and commit both files.
`npm run check` fails if `places.json` is out of date.

Columns: `id,name,aliases,category,lat,lon,address,hide,note`

- **Find what to change** by `id` (e.g. `w200091020`, `s:bowen-rd`; search
  `osm.json`), or by exact `name` if only one entry has it (case, accents and
  Road/Rd don't matter). A name that matches several entries (chains like
  "Tim Hortons") needs the `id`.
- `aliases`: other names, separated by `;` (e.g. `VIU;Malaspina`). They're
  added to the existing ones.
- `category`, `address`, `lat`+`lon`: replace the imported value (places
  only; streets take only aliases and hide).
- `hide`: `yes` removes the entry (duplicates, closed places).
- **A new place** (not in OSM): a `name` nothing else has, plus `lat`, `lon`
  and a `category`. Its id becomes `c:<name>`.
- `note`: for you; ignored.

Examples (from the file):

```csv
w200091020,Vancouver Island University,Malaspina;Malaspina College,,,,,,Nanaimo campus
n1348815512,,,,,,,yes,"Berth 2: duplicate of the ferry terminal"
,Downtown,Downtown Nanaimo;City centre,Neighbourhood,49.1655,-123.9365,,,Added by hand
```

## What's imported

Named landmarks of the kinds in `scripts/places/osm.ts` (`CATEGORIES`:
schools, health, shopping, food, lodging, parks, community, transport,
neighbourhoods …) and named streets (points every ~150 m), kept only if
within 1.5 km of a served bus stop. Edit `CATEGORIES` to change the kinds,
then re-import.

## Licence

OpenStreetMap data © OpenStreetMap contributors, under the Open Database
Licence (ODbL). The credit is shown in Settings → About → Data & credits and
in `places.json`. `places.json` is a derived database, published openly in
this repo and the app, as the ODbL's share-alike asks.
