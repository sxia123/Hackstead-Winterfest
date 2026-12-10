# Winter Road Ice Planner

A mobile-friendly winter storm, road ice-risk, and state DOT salt dispatch web app built for **Hackstead Winterfest** (*Winter Emergency Services*).

Designed as a zero-sensor decision support tool for local road crews and residents across the lower 48 US states: watch winter storms move over a 48-hour timeline, inspect town-level road and bridge ice risk adjusted for elevation and slope, calculate state DOT salt tonnage with CSV dispatch export, and access live National Weather Service (NWS) alerts and sourced safety checklists.

> **Disclaimer:** This app provides planning estimates from forecast and terrain data, not an exact road-ice forecast. Always follow official National Weather Service warnings and local emergency guidance.

---

## Features

- **48-Hour Weather & Ice Risk Map** (`src/map/fieldCanvas.ts`, `src/weather/layers.ts`)
  - Full-screen dark Leaflet map masked to land in the lower 48 US states (`src/geo/usLand.ts`).
  - Switchable layers: **Ice risk**, **New snow**, **On ground**, and **Temperature**, paired with a dynamic unit-aware legend (`src/ui/legend.ts`).
  - Optional animated falling snow and freezing rain overlay (`src/map/snowCanvas.ts`).
  - Interactive timeline slider with play/pause controls (`src/ui/timeline.ts`).
- **Quick Jump, Town Search & Spot Telemetry** (`src/weather/demoSpots.ts`, `src/ui/search.ts`, `src/ui/infoCard.ts`)
  - Jump directly to the strongest active winter storm in the US forecast or explore winter case-study towns (e.g., Ithaca, NY; Buffalo, NY; Duluth, MN; Burlington, VT; Denver, CO).
  - Search US towns and cities via Open-Meteo Geocoding or use browser geolocation.
  - Tap any land location to view air temperature, wind chill, snow depth, new snow, ice risk explanation, and live NWS alert status.
- **Road-Level Icing Physics & State DOT Salt Dispatch** (`src/roads.ts`, `src/map/roadsLayer.ts`, `src/weather/elevation.ts`, `src/weather/saltCharts.ts`, `src/ui/saltCalculator.ts`)
  - Load roads within the current map view or clip precisely to official US Census / OSM town borders (`src/geo/townBoundary.ts`).
  - Moisture-gated road-weather model (`src/weather/risk.ts`): dry sub-freezing pavement stays low risk; freezing rain, recent precipitation, snowpack, and near-dew-point frost drive icing.
  - Adjusts forecast temperatures per road using elevation lapse rate (~3.5°F per 1,000 ft), cools bridge decks (~3°F colder), and flags steep grades (≥ 5% slope).
  - Looks up published lower-48 state DOT application rates (`lb/lane-mile` and `kg/lane-km`) for **Pre-wet salt** vs. **Dry rock salt**, computes area tonnage, renders Interstate/US highway shields and exit badges (`src/ui/roadBadge.ts`), and exports an RFC-4180 dispatch matrix CSV (`src/ui/exportMatrix.ts`).
- **US / Metric Unit Switcher** (`src/ui/units.ts`)
  - Switch cleanly between US Customary (`°F`, `mi`, `in`, `lb`, `tons`) and Metric (`°C`, `km`, `cm`, `kg`, `t`) across the map legend, spot card, road popups, and salt calculator.
- **Safety & NWS Alerts Guide** (`src/ui/guide.ts`, `src/ui/alertIndicator.ts`, `src/guidance/`)
  - Plain-language storm severity summary and 48-hour snow, freezing rain, and temperature chart (`src/guidance/conditions.ts`).
  - Live active watches, warnings, and advisories from the National Weather Service (`src/guidance/alerts.ts`) with urgent alert indicators.
  - Expandable *"I need help with..."* emergency cards (`src/guidance/help.ts`), sourced before/during/after checklists (`src/guidance/advice.ts`), and quick-action links for **911** and **211**.
- **Offline Forecast Resilience** (`src/weather/forecast.ts`)
  - Forecast data is fetched on a coarse ~400-point US grid to stay within Open-Meteo free-tier limits, cached in `localStorage` for 1 hour, and reused if offline.

---

## Tech Stack

- **Language & Build:** TypeScript, Vite
- **Mapping & Geo:** Leaflet, `topojson-client`, `us-atlas`
- **APIs (free, no API keys required):**
  - [Open-Meteo](https://open-meteo.com/) (48-hour forecast, elevation & town geocoding)
  - [OpenStreetMap](https://www.openstreetmap.org/) & [Overpass API](https://overpass-api.de/) (base map tiles, road/bridge geometry & municipal boundaries)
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

---

## License

This project is licensed under the [MIT License](LICENSE).
