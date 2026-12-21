// How close is WARP's estimated road temperature to real sensors in the pavement?
// Run with `npm run check-road-temps`. Writes src/weather/roadCheck.json, which the
// "How WARP works" window shows, whatever the result is.
//
// The method was fixed before looking at any results:
//   Sensors:  10 stations each from Minnesota, Wisconsin, Iowa and Colorado, evenly
//             spaced through each state's station list (Iowa Environmental Mesonet
//             archive of state road-weather stations). First pavement sensor only.
//   Dates:    the 10th to 12th of December 2023 and January, February, March 2024.
//   Forecast: Open-Meteo's archived forecasts, with the same fields the site uses.
//   Estimate: the site's own estimateSurfaceTempF(), as an ordinary road (the archive
//             doesn't say which sensors are in bridges).
//   Dropped:  readings outside -40 to 150 F, and sensors stuck on one value.

import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATES = ['MN', 'WI', 'IA', 'CO'];
const PER_STATE = 10;
const PERIODS = ['2023-12', '2024-01', '2024-02', '2024-03'].map((m) => [`${m}-10`, `${m}-12`]);
const IEM = 'https://mesonet.agron.iastate.edu';
const FIELDS = 'temperature_2m,snow_depth,shortwave_radiation,soil_temperature_0cm';

const vite = await createServer({
  root,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
});
const { estimateSurfaceTempF } = await vite.ssrLoadModule('/src/weather/risk.ts');

async function get(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(45000),
    headers: { 'User-Agent': 'road-temp-check-script/1.0' },
  });
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

async function pickStations(state) {
  const { features } = await (await get(`${IEM}/geojson/network/${state}_RWIS.geojson`)).json();
  const open = features
    .filter(({ properties: p }) => p.archive_begin && p.archive_begin <= '2023-12-10' && (!p.archive_end || p.archive_end >= '2024-03-12'))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return Array.from({ length: Math.min(PER_STATE, open.length) }, (_, i) => {
    const f = open[Math.floor((i * open.length) / PER_STATE)];
    return { id: f.id, state, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
  });
}

/** Pavement readings by station and hour: the one nearest each hour, within 10 minutes. */
async function sensorReadings(state, stations, [from, to]) {
  const end = new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10);
  const query = new URLSearchParams({
    network: `${state}_RWIS`, stations: stations.map((s) => s.id).join(','), tz: 'UTC', what: 'txt',
    delim: 'comma', src: 'atmos', vars: 'tmpf,tfs0', sts: `${from}T00:00:00Z`, ets: `${end}T00:00:00Z`,
  });
  const [head, ...lines] = (await (await get(`${IEM}/cgi-bin/request/rwis.py?${query}`)).text()).trim().split('\n');
  const cols = head.split(',').map((c) => c.trim());
  const [iStation, iTime, iTemp] = [cols.indexOf('station'), cols.findIndex((c) => /valid|obtime/.test(c)), cols.indexOf('tfs0')];
  if (iStation < 0 || iTime < 0 || iTemp < 0) throw new Error(`unexpected columns: ${head}`);
  const best = new Map();
  for (const line of lines) {
    const v = line.split(',');
    const tempF = v[iTemp]?.trim() ? Number(v[iTemp]) : NaN;
    if (!(tempF > -40 && tempF < 150)) continue;
    const ms = Date.parse(`${v[iTime].trim().replace(' ', 'T').slice(0, 16)}Z`);
    const hour = Math.round(ms / 3_600_000);
    const off = Math.abs(ms - hour * 3_600_000);
    if (off > 600_000) continue;
    const key = `${v[iStation]}|${hour}`;
    if (!best.has(key) || off < best.get(key).off) best.set(key, { off, tempF });
  }
  return best;
}

const pairs = [];
const stationsByState = await Promise.all(STATES.map(pickStations));
const all = stationsByState.flat();
await Promise.all(
  PERIODS.map(async (period) => {
    const query = new URLSearchParams({
      latitude: all.map((s) => s.lat.toFixed(4)).join(','), longitude: all.map((s) => s.lon.toFixed(4)).join(','),
      start_date: period[0], end_date: period[1], hourly: FIELDS,
      temperature_unit: 'fahrenheit', precipitation_unit: 'inch', timezone: 'GMT',
    });
    const forecasts = await (await get(`https://historical-forecast-api.open-meteo.com/v1/forecast?${query}`)).json();
    for (const [n, state] of STATES.entries()) {
      const readings = await sensorReadings(state, stationsByState[n], period);
      for (const station of stationsByState[n]) {
        const { hourly: h } = forecasts[all.indexOf(station)];
        const mine = [];
        h.time.forEach((time, i) => {
          const real = readings.get(`${station.id}|${Date.parse(`${time}Z`) / 3_600_000}`);
          if (!real || h.temperature_2m[i] === null) return;
          const { surfaceTempF } = estimateSurfaceTempF({
            tempF: h.temperature_2m[i],
            snowDepthIn: (h.snow_depth[i] ?? 0) * 12,
            shortwaveRadiationWm2: h.shortwave_radiation[i] ?? undefined,
            soilTempF: h.soil_temperature_0cm[i] ?? undefined,
          });
          mine.push({ station: station.id, state, sun: h.shortwave_radiation[i] > 0, real: real.tempF, est: surfaceTempF, air: h.temperature_2m[i] });
        });
        if (new Set(mine.map((p) => p.real)).size > 1) pairs.push(...mine);
      }
    }
  })
);
await vite.close();

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const round = (x) => Math.round(x * 10) / 10;
function score(list, key = 'est') {
  const errors = list.map((p) => p[key] - p.real);
  const share = (test) => Math.round((list.filter(test).length / list.length) * 100);
  return {
    hours: list.length,
    medianErrorF: round(median(errors.map(Math.abs))),
    averageBiasF: round(errors.reduce((a, b) => a + b, 0) / errors.length),
    within5F: share((p) => Math.abs(p[key] - p.real) <= 5),
    sameSideOfFreezing: share((p) => p[key] <= 32 === p.real <= 32),
  };
}
const frozen = pairs.filter((p) => p.real <= 32);
const result = {
  checkedOn: new Date().toISOString().slice(0, 10),
  stations: new Set(pairs.map((p) => p.station)).size,
  ...score(pairs),
  sensorFrozenShare: Math.round((frozen.length / pairs.length) * 100),
  frozenCaught: Math.round((frozen.filter((p) => p.est <= 32).length / frozen.length) * 100),
  night: score(pairs.filter((p) => !p.sun)),
  day: score(pairs.filter((p) => p.sun)),
  airTempOnly: score(pairs, 'air'),
  byState: Object.fromEntries(STATES.map((s) => [s, score(pairs.filter((p) => p.state === s))])),
};
console.log(JSON.stringify(result, null, 2));
await writeFile(join(root, 'src/weather/roadCheck.json'), JSON.stringify(result, null, 2) + '\n');
process.exit(0);
