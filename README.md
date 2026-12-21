# WARP: Winter Alerts & Road Planner

WARP is a mobile-friendly winter storm, commute ice-risk, and county/town DOT salt dispatch web app built for **Hackstead Winterfest** (*Winter Emergency Services*).

Designed as a zero-sensor decision support tool for both everyday drivers and county/municipal road crews across all 50 US states (+ DC): switch between **Driver** mode (plain-English road risk, A → B commute checker, 48-hour driving windows, saved home town) and **Crew** mode (official US town & county borders, All roads vs. County-salted jurisdiction filter, 50-state DOT salt tonnage & truckload estimates, and CSV dispatch export).

> **User Guide:** See [USER_MANUAL.md](USER_MANUAL.md) for step-by-step instructions covering Driver Mode, Commute Checking, County DOT dispatch, and the road-ice physics model.
>
> **Disclaimer:** This app provides planning estimates from forecast and terrain data, not an exact road-ice forecast. Always follow official National Weather Service warnings and local emergency guidance.

---

## Features

- **Driver Mode vs. Crew / County Mode** (`src/ui/mode.ts`, `src/ui/saltCalculator.ts`, `src/ui/infoCard.ts`)
  - **Driver mode** (default): Plain-English safety language (*Avoid / Caution / OK*), **48-hour Best / Worst Time to Drive** summaries, one-tap **Save My Home Town** (persisted in `localStorage` and auto-loaded on return), and hidden DOT salt jargon.
  - **Crew / County mode**: Full 50-state DOT salt application rates, single-pass tonnage & 10-ton truckload estimates, **Town** and official **County** border loading, and RFC-4180 dispatch CSV export.
- **Check My Commute (A → B Route Ice Checker)** (`src/routing/commute.ts`, `src/ui/commute.ts`)
  - Enter any two US towns to fetch a real driving route via OSRM, sample high-resolution local weather and terrain elevation along the drive, highlight slick segments and steep grades directly on the map, and see a 48-hour driving window that updates live as you scrub the timeline.
- **Storm Replay** (`src/weather/stormReplay.ts`, `public/storms/`)
  - Replays the April 2023 Montréal ice storm using the forecast Open-Meteo archived for those days, run through the same risk and salt code as today's weather. A banner stays up the whole time so nobody mistakes it for live conditions.
- **Printable Crew Sheet** (`src/ui/crewSheet.ts`)
  - One page with the most urgent roads, the salt each one needs and the number of truckloads. Prints or saves as a PDF.
- **Checked Against Real Road Sensors** (`scripts/check-road-temps.mjs`, `src/ui/checks.ts`)
  - Compares WARP's estimated road temperature with pavement sensors from state road-weather stations ([Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/)). The results and WARP's limits are shown in the "How WARP works" window.
  - `scripts/check-storm.mjs` does the same for the storm replay, against airport weather reports.
- **High-Resolution Local Weather & Pavement Energy-Balance Physics** (`src/weather/localForecast.ts`, `src/weather/risk.ts`, `src/weather/elevation.ts`)
  - Zoomed-in towns, counties, commutes, and tapped locations upgrade automatically from the nationwide US overview grid to a **local 3×3 Open-Meteo mini-grid (~3 km resolution)** with exact model elevation.
  - Pavement surface temperature accounts for **shortwave solar radiation** (daytime sunlight warming bare asphalt, muted when snow-covered), **0 cm soil temperature** (capturing cold-soaked flash-freeze black ice and warm ground buffering), **elevation lapse rate** (~3.5°F / 1,000 ft), **bridge deck cooling** (~3°F colder, decoupled from soil), and **non-bridge terrain slope** (≥ 5% grade, skipping false DEM canyon artifacts on bridges).
- **County Borders & "All Roads" vs. "County-Salted" Toggle** (`src/roads.ts`, `src/geo/townBoundary.ts`, `src/map/roadsLayer.ts`)
  - Fetch official **US County** polygons via the US Census Bureau TIGERweb API or official **Town** borders via OpenStreetMap.
  - Toggle between **All roads** and **County-salted** (County Routes and secondary/tertiary collectors, automatically excluding State/Federal DOT interstates/highways and local residential side streets) with live map dimming and scoped KPI/tonnage recalculation.
  - Optimized for smooth 48-hour playback via zero-allocation forecast interpolation, Leaflet Canvas polyline rendering, and style-diffed redraws.
- **48-Hour Weather Map, Units, Light/Dark Theme & NWS Safety Guide** (`src/map/fieldCanvas.ts`, `src/map/snowCanvas.ts`, `src/ui/units.ts`, `src/ui/theme.ts`, `src/ui/guide.ts`, `src/guidance/`)
  - Switchable layers (**Ice risk**, **New snow**, **Snowpack**, **Temp**), optional animated snow/freezing rain particles, **US / Metric** unit toggle, **Dark / Light** theme toggle, live **National Weather Service** watches/warnings/advisories, expandable *"I need help with..."* emergency cards, sourced checklists, and 911 / 211 quick links.

---

## Tech Stack

- **Language & Build:** TypeScript, Vite
- **Mapping & Geo:** Leaflet (Canvas renderer), `topojson-client`, `us-atlas`, `lucide`
- **APIs (free, no API keys required):**
  - [Open-Meteo](https://open-meteo.com/) (nationwide + local 3 km 48-hour forecast, solar radiation, soil temperature, elevation & town geocoding)
  - [OpenStreetMap](https://www.openstreetmap.org/) & [Overpass API](https://overpass-api.de/) (base map tiles, road/bridge geometry, route jurisdiction tags & town boundaries)
  - [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) (ground heights in the saved Quick jump towns)
  - [US Census Bureau TIGERweb](https://tigerweb.geo.census.gov/) (official US County boundaries)
  - [OSRM](https://project-osrm.org/) (A → B commute driving routes)
  - [National Weather Service API](https://www.weather.gov/documentation/services-web-api) (active US storm alerts)

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+ recommended) and `npm`

### Install & Run Locally

```bash
npm install
npm run dev
```

`npm run dev` starts Vite with `--host`, making it accessible on your local network for testing on phones.

### Other Scripts

| Command | Description |
| --- | --- |
| `npm run typecheck` | Run TypeScript type-checking (`tsc`) without emitting files |
| `npm run build` | Type-check and build the production bundle into `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run save-towns` | Re-download the saved road maps for the Quick jump towns (`public/saved-towns/`), so they open right away. Weather is always live. |
| `npm run save-storm` | Re-download the archived forecast for the storm replay (`public/storms/`) |
| `npm run check-storm` | Compare the storm replay with Montréal airport weather reports and save the result to `src/weather/stormCheck.json` |
| `npm run check-road-temps` | Compare WARP's road temperatures with real pavement sensors and save the result to `src/weather/roadCheck.json` |

---

## License

This project is licensed under the [MIT License](LICENSE).
