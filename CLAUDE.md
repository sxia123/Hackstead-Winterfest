# Project: WARP (Winter Alerts & Road Planner), a winter road ice-risk and salt planner (Hackstead Winterfest)

Hackathon project for Hackstead Winterfest (theme: Winter Emergency Services). Team of 3 students, 14-day build. Some of us are newer to coding, so keep code readable, comment the non-obvious parts, and explain changes in plain language.

## What we're building

A mobile-friendly website that predicts which roads in an area will ice up first during a winter storm and estimates how much salt each road needs.

- Main users: road crews deciding where to send trucks first and how much salt to load. Secondary: residents checking which routes are riskiest.
- Works for any area a user picks on the map (capped at roughly one town at a time). Our demo case study is a hilly town in upstate New York.
- Present it as a planning tool, not an exact ice forecast.

## How the model works

For each road segment in the selected area:

1. Get forecast temperature and precipitation from the nearest point on a coarse weather grid (about one point every 2 km). Do NOT call the weather API once per road.
2. Adjust temperature for the road's elevation vs. the forecast point's elevation, using a lapse rate of about 3.5°F per 1,000 ft (6.5°C per km).
3. Add risk for bridges/overpasses (OSM tag `bridge=yes`) and steep grades (slope from elevation at each end of the segment).
4. Combine into a risk level: low / medium / high.
5. Look up a salt rate (lb per lane-mile) from a state DOT application-rate chart, keyed on temperature and conditions. Keep the chart in one data file so it is easy to swap. Never invent rate numbers; take them from a published chart and cite it in the file.
6. Sum salt for the whole area. Show units in both lb/lane-mile and kg/lane-km.

## Outputs (UI)

- Map with roads colored by risk
- Tap a road: risk level, reasons (elevation, bridge, slope, temp), suggested salt rate
- Area summary: total salt estimate and a priority list of roads to treat first

## Data sources (free first)

- Map: Leaflet (default) or MapLibre, OpenStreetMap tiles (include attribution)
- Roads and bridges: Overpass API (OpenStreetMap)
- Weather: Open-Meteo forecast API (free, worldwide, no key; attribution required)
- US storm alerts (bonus): NWS API, api.weather.gov (US only; send a User-Agent header)
- Elevation: Open-Meteo Elevation API or Open Topo Data. Batch coordinates per request.
- Optional paid upgrade: Xweather road weather API (road surface temperature). Only via a serverless function.

## Technical rules

- Hosting: Vercel. Any API key lives in a Vercel serverless function and environment variable, never in frontend code.
- Cache API results (weather roughly hourly) so we stay inside free limits.
- Limit the selectable area size; show a friendly message if the user zooms out too far.
- Mobile-first layout; test on real phones.
- Frontend: TypeScript with Vite (see decisions log). `npm run build` type-checks first, so type errors fail the build.

## Decisions log

- Framework: TypeScript with Vite, no UI framework (decided 2026-12-06; switched from plain JavaScript the same day). Leaflet for the map.
- UI: full-screen dark weather map in the style of Windy.com (our own design, no copied branding): layer picker (ice risk, new snow, snow on ground, temperature), falling-snow animation (wind removed), timeline with play, color legend, tap-for-details card. Colors and snow are drawn on land only (decided 2026-12-06).
- Look: dark mode (default since 2026-12-08) and light mode with a toggle in the top bar; all colors are CSS variables in `src/style.css`. Panels use a card layout with Inter font and Lucide line icons (`src/ui/icons.ts`), no emoji (decided 2026-12-07).
- Challenge fit: a "What should I do?" guide covers prepare / during / after a storm for families, neighbors and road crews, with official NWS alerts and checklists. Every safety tip must cite an official source in `src/guidance/advice.ts`; never write safety or medical advice from memory (decided 2026-12-06).
- Coverage: lower 48 US states first; Alaska and Hawaii need their own weather grids. Country view uses a coarse ~400-point Open-Meteo grid fetched by the browser and cached for an hour, to stay inside Open-Meteo's free limits (600/min, 10,000/day).
- Project name: WARP, short for Winter Alerts & Road Planner (decided 2026-12-12; was "Winter Road Ice Planner"). Logo still to come.
- Salt chart used:

## Must-have features

1. Pick any area on the map
2. Roads colored by ice risk
3. Salt rate per road and total for the area
4. Works well on phones

## If time allows

- Installable on home screen with last forecast available offline (PWA)
- NWS alert banner for US users
- Compare our model with Xweather road surface temperatures
- Time slider for hour-by-hour risk through a storm
- Shareable link to a town's map
