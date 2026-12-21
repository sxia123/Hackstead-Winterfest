# Winter Road Ice Planner — User Manual

> **Safety Disclaimer:** Winter Road Ice Planner provides planning estimates from open weather forecast, routing, and terrain data. Always follow official National Weather Service (NWS) warnings, local DOT advisories, and field observations.

---

## 1. Choosing Your Mode (`Driver` vs `Crew`)

Use the **`Driver` | `Crew`** switch at the top right to tailor every screen, readout, and action to how you use the map:

| Mode | Best for | What changes |
| :--- | :--- | :--- |
| **`Driver`** *(default)* | Everyday commuters & residents | Uses plain-English risk labels (**Avoid / Caution / OK**, **Snowpack**, **Snow/Rain**), hides DOT salt calculations, highlights 48-hour **driving windows**, and keeps focus on **Check My Commute** and local hazard stretches. |
| **`Crew`** | County & town highway departments | Unlocks **48-state + AK/HI/DC (50 states + DC)** DOT salt rate tables, **Pre-wet salt** vs **Dry rock salt** method toggles, 10-ton truckload totals, official **County borders**, and **Export CSV**. |

Your mode, unit system, theme, saved home town, and recent searches stay saved in your browser (`localStorage`).

---

## 2. Finding Locations (`Search` & `Quick jump`)

### Instant Address, Landmark & Town Search
Click the top search bar (**Search address, place, ZIP, or town…**) and results pop up automatically:

- **Before you type (focus on empty bar):** Immediately shows **Your location (GPS)**, your saved **Home** town (if set), and your last 5 **Recent searches** (or starter winter towns if you have no history yet).
- **While typing:** Automatically suggests matching US street addresses (`312 College Ave, Ithaca, NY`), airports/landmarks (`Syracuse Hancock International Airport`), 5-digit ZIP codes (`99501`), and towns across all **50 US states + DC** (including Alaska and Hawaii), with matching words highlighted in bold.
- **Keyboard shortcuts:**
  - `ArrowDown` / `ArrowUp` — move through suggestions
  - `Enter` — jump to the highlighted suggestion (or top match)
  - `Escape` — close the dropdown
- **GPS button (crosshair icon):** Uses browser geolocation and automatically looks up your street or town name.
- **Tap anywhere on US land:** Clicking any state on the map drops a pin and opens live weather details for that spot.

### Quick Jump (`Jump` / `Quick jump`)
Click **Quick jump** in the top bar for one-click navigation to:
1. **My home town** *(shown once you pin a home location)*
2. **Active winter storm** — automatically scans the entire 50-state 48-hour forecast and jumps to the highest-risk storm zone right now.
3. **Case-study towns** — preset benchmarks (Ithaca, NY; Buffalo, NY; Duluth, MN; Denver, CO; Anchorage, AK; Honolulu, HI) with live temperature and 24-hour risk badges.

### Replaying a Real Storm

Choose **`Replay a real storm`** in the Quick jump menu to watch the April 2023 Montréal ice storm hour by hour. It uses the forecast archived for those days, not today's weather. Tap **`Back to live`** to return. Routes, alerts and the storm guide only work with the live forecast.

### Saving Your Home Town
In the Spot Card (left panel after picking any place), click **`Set home`** (`Home ✓`). On future visits, the app opens directly to your home town and pins it inside **Quick jump** and search quick-picks.

---

## 3. Map Layers, Units, Theme & 48-Hour Timeline

### Bottom Operations Dock
- **Map Layers:**
  - **`Ice risk`** — Green (Low), Amber (Medium), Red/Magenta (High) road icing probability.
  - **`New snow`** — Cumulative new snowfall from now up to the selected timeline hour.
  - **`Snowpack`** *(Crew: **`On ground`**)* — Existing snow depth on the ground.
  - **`Temp`** — Surface air temperature gradient.
- **`Snow/Rain`** *(Crew: **`Precip`**)* toggle — Turns animated falling snowflakes and icy freezing-rain streaks on or off.
- **Timeline Slider & Play Button:** Drag to any hour in the next **48 hours**, or press the circular **Play** button to watch storms move across the US (`~2.5 hours/sec`).

### Top Utility Controls
- **`US` | `Metric` (`°C`)** — Switches every map legend, readout, popup, commute stat, and CSV export between US Customary (`°F`, `mi`, `in`, `lb`, `tons`) and Metric (`°C`, `km`, `cm`, `kg`, `t`).
- **Theme toggle (Sun / Moon icon)** — Switches between Dark Mode (default) and Light Mode.
- **Help (`?` icon)** — Opens **How Winter Road Planner Works** with an overview of the physics model.

---

## 4. Spot Weather Card & Driving Windows

Clicking or searching any US location opens the left **Spot Card** showing:
- **`Local 3 km` badge:** Confirms the spot automatically upgraded from the nationwide grid to a high-resolution local 3×3 Open-Meteo mini-grid with solar radiation and soil temperature.
- **NWS Alert Banner:** Appears automatically if the National Weather Service has an active **Warning**, **Watch**, or **Advisory** for that coordinate. Click **Guide ›** to read full NWS instructions.
- **48-Hour Driving Window:** Summarizes in plain English when roads look clear (`Good driving window`) or when peak icing is expected (`Worst roads: ...`, `Best travel before/after ...`).
- **4-Stat Strip:** **Air temp**, **Feels like** (wind chill), **Snowpack** / **On ground**, and **Snow rate** (now) or **New snow** (future hours).

---

## 5. Checking a Commute (`Route`)

Click **`Route`** in the top bar to open **Check My Commute**:

1. **Choose `From` and `To`:**
   - Focus either box to pick **Your location (GPS)**, **Home**, the currently **Selected map pin**, or **Recent searches**.
   - Type any US street address, landmark, ZIP code, or town.
   - Click the **`⇅` Swap** button at any time to reverse your commute direction.
2. **Click `Check drive`:**
   - Fetches real driving route alternatives via OSRM, high-resolution local weather along the trip, and terrain elevations.
   - Evaluates each route stretch **at the time you will reach it** (departure hour + travel progress along the drive), including solar warmth, cold-ground coupling, and steep grades (`≥ 5%`).
3. **Compare Routes & Inspect Stretches:**
   - When multiple routes exist (e.g. `via I 81 & I 81 BUS` vs `via I 81 & NY 13`), click either option card — or click the dashed gray alternate line directly on the map — to switch routes.
   - Scrub the 48-hour timeline at the bottom to test leaving earlier or later; the route colors, verdict, and stretch temps update immediately.
   - Click any stretch in **Notable stretches along route** / **Coldest stretches along route** — or tap any colored segment on the map — to zoom to that stretch and inspect pass time, estimated road temperature, air temperature, grade %, and icing factors.

---

## 6. Safety & Official NWS Alerts (`Safety & Alerts` / `What should I do?`)

Open the **Safety & Alerts** guide from the top bar or Spot/Road panels to view:
- **Next 48 Hours & Day by Day:** Plain-language severity summary and hourly/daily breakdown of snow, freezing rain, and temperatures.
- **Official Alerts:** Live National Weather Service advisories, watches, and warnings with full agency instructions and expiration times.
- **I Need Help With…:** Quick expandable emergency cards for heat, food, shelter, medical needs, stuck vehicles, and power outages.
- **Your Checklist:** Interactive Before / During / After storm checklists segmented for **Drivers**, **Homeowners**, and **Caregivers**.
- **Emergency Calls:** Direct **Call 911** (life-threatening emergencies) and **Call 211** (warming centers and local services) links.

---

## 7. County & Municipal Road Operations (`Crew` Mode)

### Loading a Road Network
Zoom into a town (zoom `≥ 11`) or select a place and use the floating pills above the bottom dock (or inside the Spot Card / Drawer):
- **`Roads in view`** — Loads roads currently visible on screen from OpenStreetMap.
- **`Full town`** *(Driver: **`Check local roads`**)* — Fetches official OSM municipal borders and clips the analysis strictly to roads inside that town/city.
- **`County roads`** / **`Full county`** / **`County borders`** — Fetches official **US Census TIGERweb County/Borough borders** across all 50 states and loads county-scale road networks. *(Automatically defaults the scope toggle to `County-salted` for large counties.)*

### `All roads` vs `County-salted` Jurisdiction Toggle
Inside the Road Drawer:
- **`All roads`** — Includes every drivable class (State/Federal interstates & highways, County Routes, and residential city streets).
- **`County-salted`** — Isolates **County Routes** (`CR`, `County Rd`, `CSAH`) and `secondary` / `tertiary` collectors typically salted by County Highway Departments, while dimming State/Federal DOT routes and local residential side streets on the map and recalculating KPIs, salt tonnage, truckloads, and CSV exports strictly for county routes.

### State DOT Salt Controls & CSV Dispatch Export
In **`Crew`** mode:
- **KPI Strip:** Displays **Total salt** + estimated **10-ton truckloads**, **Treat routes** (and lane-miles / lane-km), and **Priority risk** (`high`, `med`, and hazard zones).
- **`Pre-wet salt` | `Dry rock salt`:** Switch treatment method (pre-wetting melts down to `0°F` / `-18°C`; dry rock salt loses effectiveness around `15°F` / `-9°C`, after which the drawer flags **`Blends / sand`**).
- **State DOT Selector:** Auto-detects the state from official Census state boundaries (all 50 states + DC) or lets you override manually, with expandable **`State DOT rules & sources`**.
- **Filter Tabs:** `All`, `Needs salt` *(Driver: `Risky`)*, `High risk`, and `Bridges & hills`. Clicking any road row zooms the map directly to that segment and opens its telemetry popup.
- **`Print crew sheet`:** Opens a one-page route sheet with the most urgent roads, the salt each one needs and the number of truckloads.
- **`Export CSV`:** Downloads an RFC-4180 spreadsheet matrix sorted by priority with columns including `Priority`, `Road Name`, `Route Ref`, `Jurisdiction`, `Risk Level`, `Bridge`, `Steep Grade`, `Slope (%)`, `Elevation (ft)`, `Air Temp (F)`, `Est Pavement Temp (F)`, `DOT Agency`, `Rate`, `Est Salt`, and `Treatment Action`.

---

## 8. How the Road-Ice Physics Model Works

1. **High-Resolution 3 km Weather:** Nationwide US overviews use a 3-region grid (`CONUS`, `Alaska`, `Hawaii`). Zoomed-in areas, commutes, and tapped spots automatically upgrade to a 3×3 Open-Meteo local grid with exact model elevation.
2. **Moisture Gating:** Cold air alone does not freeze dry asphalt. Moisture comes from freezing rain, recent precipitation (3-hour window), melting/refreezing snowpack, or high humidity near the dew point (frost / black ice).
3. **Pavement Energy Balance:**
   - **Solar radiation:** Incoming sunlight warms bare dark asphalt during the day (strongly muted when snowpack `≥ 0.5 in` reflects sunlight).
   - **0 cm Soil temperature:** Captures cold-soaked pavement that flash-freezes warm rain, as well as warm soil delaying freeze onset.
4. **Bridges & Elevation:**
   - **Bridges** lose heat from both top and underside, stay decoupled from soil warmth, and cool `~3°F` colder than ground asphalt.
   - **Elevation lapse rate:** Adjusts forecast temperature by `~3.5°F` per `1,000 ft` (`6.5°C/km`) between forecast grid elevation and each road's terrain elevation.
   - **Steep slopes:** Roads `≥ 5%` grade amplify risk when wet or icy; **bridges skip DEM grade checks** so riverbeds or canyons underneath decks never cause false steep-slope alerts.

---

## 9. Offline Behavior & Troubleshooting

- **Forecast caching:** Forecasts cache locally for 1 hour (`localStorage`). If you lose connectivity, the app automatically falls back to the last saved forecast and displays a stale-data notice.
- **Rate limits (`429`) or busy map servers (`Overpass`):** Public free APIs (Open-Meteo and Overpass) enforce occasional hourly/burst request limits. If roads fail to load, wait 15–30 seconds and click the reload button in the Road Drawer; if geocoding temporarily fails, the app falls back to Open-Meteo city search.
- **No roads appear when switching to `County-salted`:** Some downtown viewports contain mainly municipal `residential` streets and `primary` State highways. Switch back to **`All roads`** or click **`County borders`** in **`Crew`** mode to load the full county collector network.
