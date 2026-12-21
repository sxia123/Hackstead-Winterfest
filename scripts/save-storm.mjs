// Saves the archived forecast for each storm in src/weather/stormReplay.ts into
// public/storms/. Run with `npm run save-storm`.
//
// Weather: Open-Meteo Historical Forecast API (CC BY 4.0), https://open-meteo.com/
// It keeps past forecasts with the same fields as the live one, so a replay shows what
// the site would have shown. The numbers are only rounded, never changed.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOURS = 48;
const POINTS_AT_ONCE = 20; // the archive is slow: small requests, a few at a time
const REQUESTS_AT_ONCE = 2;
const TRIES = 4;
const RETRY_PAUSE_MS = 6000;
const LEAD_IN = 2; // earlier hours, for "rain in the last 3 hours" at the start

globalThis.window = globalThis;
const vite = await createServer({
  root,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
});
const load = (path) => vite.ssrLoadModule(path);
const { STORMS } = await load('/src/weather/stormReplay.ts');
const { fetchFromOpenMeteo } = await load('/src/weather/forecast.ts');
const { LOCAL_FIELDS, localGrid } = await load('/src/weather/localForecast.ts');
const { default: savedTowns } = await load('/src/geo/savedTowns.json');

const WIDE_FIELDS = LOCAL_FIELDS.split(',').filter((f) => !/shortwave|soil/.test(f));

let running = 0;
const waiting = [];
/** Run a task once fewer than REQUESTS_AT_ONCE others are going. Pause and retry if it fails. */
async function takeTurn(task) {
  if (running >= REQUESTS_AT_ONCE) await new Promise((go) => waiting.push(go));
  running++;
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        return await task();
      } catch (err) {
        console.log(`  try ${attempt} failed: ${err.message}`);
        if (attempt === TRIES) throw err;
        await new Promise((done) => setTimeout(done, RETRY_PAUSE_MS * attempt));
      }
    }
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function pastForecast(lats, lons, fields, start) {
  const parts = [];
  for (let i = 0; i < lats.length; i += POINTS_AT_ONCE) {
    const [la, lo] = [lats, lons].map((list) => list.slice(i, i + POINTS_AT_ONCE));
    parts.push(takeTurn(() => requestPart(la, lo, fields, start)));
  }
  return (await Promise.all(parts)).flat();
}

async function requestPart(lats, lons, fields, start) {
  const first = start - LEAD_IN * 3_600_000;
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const query = new URLSearchParams({
    latitude: lats.join(','), longitude: lons.join(','), hourly: fields.join(','),
    start_date: day(first), end_date: day(start + HOURS * 3_600_000),
    temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch', timezone: 'GMT',
  });
  const began = Date.now();
  const res = await fetch(`https://historical-forecast-api.open-meteo.com/v1/forecast?${query}`, {
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Open-Meteo returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  console.log(`  ${lats.length} points in ${((Date.now() - began) / 1000).toFixed(1)} s`);
  const from = new Date(first).getUTCHours();
  const digits = { precipitation: 3, snowfall: 3, snow_depth: 2, weather_code: 0, shortwave_radiation: 0 };
  return [await res.json()].flat().map(({ elevation, hourly }) => ({
    elevation,
    hourly: Object.fromEntries(
      Object.entries(hourly).map(([field, values]) => [
        field,
        values
          .slice(from, from + LEAD_IN + HOURS)
          .map((v) => (typeof v === 'number' ? Number(v.toFixed(digits[field] ?? 1)) : v)),
      ])
    ),
  }));
}

await mkdir(join(root, 'public/storms'), { recursive: true });
for (const storm of STORMS) {
  const start = Date.parse(storm.start);
  const { lat, lon } = storm.place;
  const town = savedTowns.find((t) => lat >= t.south && lat <= t.north && lon >= t.west && lon <= t.east);
  if (!town) throw new Error(`${storm.id}: add its town to the Quick jump list and run save-towns first`);
  const { lats, lons, ...box } = localGrid(town);
  const [wide, points] = await Promise.all([
    fetchFromOpenMeteo((chunk) =>
      pastForecast(chunk.map((c) => c.lat.toFixed(2)), chunk.map((c) => c.lon.toFixed(2)), WIDE_FIELDS, start)
    ),
    pastForecast(lats, lons, LOCAL_FIELDS.split(','), start),
  ]);
  const json = JSON.stringify({
    source: 'Open-Meteo Historical Forecast API (CC BY 4.0), rounded.',
    wide: { ...wide, fetchedAt: start },
    local: { box, points },
  });
  await writeFile(join(root, `public/storms/${storm.id}.json`), json);
  console.log(`${storm.id}: ${(json.length / 1e6).toFixed(2)} MB (${(gzipSync(json).length / 1e6).toFixed(2)} MB compressed)`);
}
await vite.close();
process.exit(0);
