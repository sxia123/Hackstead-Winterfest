# Winter Road Ice Planner

A mobile-friendly winter storm and road ice-risk planning web app built for **Hackstead Winterfest** (*Winter Emergency Services*).

It lets road crews and residents watch winter weather move across the lower 48 US states over a 48-hour timeline, inspect town-level road ice risk (including bridges), and open a stage-by-stage emergency guidance panel with live National Weather Service (NWS) alerts and sourced checklists.

> **Disclaimer:** This app provides planning estimates from forecast data, not an exact road-ice forecast. Always follow official National Weather Service warnings and local emergency guidance.

---

## Features

- **48-Hour Weather & Ice Risk Map** (`src/map/fieldCanvas.ts`, `src/weather/layers.ts`)
  - Full-screen dark Leaflet map masked to land in the lower 48 US states (`src/geo/usLand.ts`).
  - Switchable layers: **Ice risk**, **New snow**, **On ground**, and **Temperature**, paired with a dynamic legend (`src/ui/legend.ts`).
  - Optional animated falling snow and freezing rain overlay (`src/map/snowCanvas.ts`).
  - Interactive timeline slider with play/pause controls (`src/ui/timeline.ts`).
- **Town Search, Geolocation & Spot Details** (`src/ui/search.ts`, `src/ui/infoCard.ts`)
  - Search US towns and cities via Open-Meteo Geocoding or jump to your current location.
  - Tap any land location on the map to view temperature, feels-like temperature, snow on ground, new snow, and an ice-risk summary.
- **Road-Level Ice Risk Overlay** (`src/roads.ts`, `src/map/roadsLayer.ts`)
  - Zoom in to a town and load drivable OpenStreetMap roads (`motorway`, `trunk`, `primary`, `secondary`, `tertiary`, `unclassified`, `residential`, `living_street`, and `_link` ramps) from Overpass API mirrors with automatic failover and in-memory caching.
  - Roads are colored **Low**, **Medium**, or **High** risk based on forecast air temperature, recent precipitation, freezing rain, and snow depth (`src/weather/risk.ts`), with bridges (`bridge=yes`) automatically bumped one risk level higher.
  - Tap any road to see its name, risk level, contributing factors, road class, and lane count.
- **"What Should I Do?" Emergency Guide** (`src/ui/guide.ts`, `src/guidance/`)
  - Plain-language storm severity summary and 48-hour snow, freezing rain, and temperature chart (`src/guidance/conditions.ts`).
  - Live active watches, warnings, and advisories from the National Weather Service (`src/guidance/alerts.ts`).
  - Interactive checklists saved locally for **Get ready**, **During**, and **After** stages across three audiences: **Me & family**, **Neighbors**, and **Road crews**—each safety tip backed by cited official sources (`src/guidance/advice.ts`).
  - Direct quick-action links for **911** and **211**.
- **Offline Forecast Resilience** (`src/weather/forecast.ts`)
  - Forecast data is fetched on a coarse ~400-point US grid to stay within Open-Meteo free-tier limits, cached in `localStorage` for 1 hour, and reused if offline.

---

## Tech Stack

- **Language & Build:** TypeScript, Vite
- **Mapping & Geo:** Leaflet, `topojson-client`, `us-atlas`
- **APIs (free, no API keys required):**
  - [Open-Meteo](https://open-meteo.com/) (48-hour forecast & town geocoding)
  - [OpenStreetMap](https://www.openstreetmap.org/) & [Overpass API](https://overpass-api.de/) (base map tiles & road/bridge geometry)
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

## Project Structure

```text
src/
├── main.ts                 # App entry point, map setup, state & event wiring
├── roads.ts                # Overpass API client and road/bridge parser
├── style.css               # Mobile-first dark map UI styles
├── geo/
│   └── usLand.ts           # Lower-48 land boundary mask using us-atlas
├── guidance/
│   ├── advice.ts           # Cited emergency checklists by stage & audience
│   ├── alerts.ts           # NWS active alerts fetcher & cache
│   └── conditions.ts       # 48-hour point analysis & plain-language summary
├── map/
│   ├── fieldCanvas.ts      # Smooth grid interpolation canvas for map layers
│   ├── roadsLayer.ts       # Leaflet road polylines, risk styling & popups
│   ├── snowCanvas.ts       # Falling snow & freezing rain particle canvas
│   └── view.ts             # Map viewport geometry helpers
├── ui/
│   ├── dom.ts              # DOM lookup & formatting helpers
│   ├── guide.ts            # "What should I do?" panel & 48h chart
│   ├── infoCard.ts         # Tapped-location weather & risk card
│   ├── legend.ts           # Color scale legend bar
│   ├── search.ts           # Town search & browser geolocation
│   ├── timeline.ts         # Forecast hour slider & playback loop
│   └── toast.ts            # Status & error toast notifications
└── weather/
    ├── forecast.ts         # Coarse US Open-Meteo grid loader & localStorage cache
    ├── layers.ts           # Layer definitions, color stops & legend ticks
    └── risk.ts             # Ice risk scoring formula & risk levels
```

---

## Roadmap / Planned Work

See [CLAUDE.md](CLAUDE.md) for the full project design and remaining goals, including:

- Elevation lapse-rate temperature adjustments and road slope/grade risk factors
- State DOT salt application-rate lookup (`lb/lane-mile` and `kg/lane-km`) and total area salt estimates
- Priority road treatment list for crews

---

## License

This project is licensed under the [MIT License](LICENSE).
