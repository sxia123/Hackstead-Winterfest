// Did WARP's replay of a past storm match what the airport reported at the time?
// Run with `npm run check-storm` after `npm run save-storm`. Writes
// src/weather/stormCheck.json, which the "How WARP works" window shows, whatever the result is.
//
//   Truth:  hours when the Montréal airport (CYUL) weather reports mention freezing rain or
//           freezing drizzle (Iowa Environmental Mesonet archive of airport reports).
//   WARP:   the site's own risk for an ordinary road at the airport, hour by hour, from the
//           saved forecast. "Warned" means medium or high.

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const AIRPORT = { id: 'CYUL', lat: 45.47, lon: -73.74 };
const HOUR = 3_600_000;

globalThis.window = globalThis; // the site's code expects a browser
const vite = await createServer({
  root,
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
  appType: 'custom',
  logLevel: 'error',
});
const { STORMS, loadStorm } = await vite.ssrLoadModule('/src/weather/stormReplay.ts');
const { sampleLocalReport } = await vite.ssrLoadModule('/src/weather/localForecast.ts');
const { assessRoadRisk } = await vite.ssrLoadModule('/src/weather/risk.ts');

const info = STORMS[0];
const query = new URLSearchParams({
  station: AIRPORT.id, data: 'wxcodes', tz: 'Etc/UTC', format: 'onlycomma', latlon: 'no',
  missing: 'empty', trace: 'empty', year1: '2023', month1: '4', day1: '5', year2: '2023', month2: '4', day2: '8',
});
query.append('report_type', '3');
query.append('report_type', '4');
const res = await fetch(`https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?${query}`, {
  signal: AbortSignal.timeout(30000),
  headers: { 'User-Agent': 'storm-check-script/1.0' },
});
if (!res.ok) throw new Error(`Airport reports returned ${res.status}`);
const reported = new Set();
for (const line of (await res.text()).trim().split('\n').slice(1)) {
  const [, time, weather = ''] = line.split(',');
  if (/FZRA|FZDZ/.test(weather)) reported.add(Math.floor(Date.parse(`${time.replace(' ', 'T')}Z`) / HOUR));
}
if (reported.size === 0) throw new Error('No freezing rain in the airport reports, so something is wrong.');

// loadStorm() downloads the saved file from the site, so hand it the copy on disk.
const saved = await readFile(join(root, 'public/storms', `${info.id}.json`));
globalThis.fetch = async () => new Response(saved);
const { localForecast } = await loadStorm(info);

const rows = localForecast.times.map((time, i) => {
  const r = sampleLocalReport(localForecast, i, AIRPORT.lat, AIRPORT.lon);
  return {
    time,
    icy: reported.has(Math.floor(time.getTime() / HOUR)),
    level: assessRoadRisk(r).level,
    forecastFreezingRain: r.freezingRain,
  };
});
const icy = rows.filter((r) => r.icy);
const warned = (r) => r.level !== 'low';
const result = {
  checkedOn: new Date().toISOString().slice(0, 10),
  storm: info.id,
  freezingRainHours: icy.length,
  warnedHours: icy.filter(warned).length,
  highHours: icy.filter((r) => r.level === 'high').length,
  // How long after the first freezing-rain report WARP first raised the risk (negative = before).
  firstWarningHoursLate: rows.findIndex(warned) - rows.findIndex((r) => r.icy),
  otherHoursWarned: rows.filter((r) => !r.icy && warned(r)).length,
};
for (const r of rows.slice(0, 32)) {
  console.log(
    r.time.toLocaleString('en-CA', { timeZone: 'America/Montreal', day: 'numeric', hour: 'numeric' }),
    r.icy ? 'FZRA reported' : '-', r.level, r.forecastFreezingRain ? 'fzra forecast' : ''
  );
}
console.log(JSON.stringify(result, null, 2));
await writeFile(join(root, 'src/weather/stormCheck.json'), `${JSON.stringify(result, null, 2)}\n`);
await vite.close();
process.exit(0);
