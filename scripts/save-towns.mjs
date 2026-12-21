// Saves the road map of every Quick jump town into public/saved-towns/, so those
// towns open right away. Run with `npm run save-towns` after changing DEMO_PRESETS
// in src/weather/demoSpots.ts, or to pick up new roads.
//
// It uses the site's own code for borders and roads, so a saved town matches a live one.
//   Roads:   © OpenStreetMap contributors (ODbL), via the Overpass API
//   Borders: US Census TIGERweb, Statistics Canada
//   Heights: Terrain Tiles on AWS (https://registry.opendata.aws/terrain-tiles/),
//            used here because it has no daily limit

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, inflateSync } from 'node:zlib';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public/saved-towns');
const only = process.argv.slice(2); // optional: just these town ids
const PAUSE_MS = 12000; // between towns: the free map servers limit quick repeats
const MAX_DAYS_OLD = 7;
const TILE_ZOOM = 12;

// The site's code expects a browser; this is all of it that these parts need.
globalThis.window = globalThis;
// Overpass turns away scripts that don't say what they are.
const plainFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const res = await plainFetch(url, {
    ...options,
    headers: { 'User-Agent': 'road-map-build-script/1.0', ...options.headers },
  });
  if (!res.ok || !String(url).endsWith('/interpreter')) return res;
  // Some Overpass mirrors fall months behind. Failing here lets a current one win the race.
  const body = await res.text();
  const updated = body.match(/"timestamp_osm_base":\s*"([^"]+)"/)?.[1];
  const daysOld = (Date.now() - Date.parse(updated)) / 86_400_000;
  if (!(daysOld < MAX_DAYS_OLD)) throw new Error(`road data is from ${updated ?? 'an unknown date'}`);
  return new Response(body, { headers: { 'Content-Type': 'application/json' } });
};

const vite = await createServer({
  root,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
});
const load = (path) => vite.ssrLoadModule(path);
const { DEMO_PRESETS } = await load('/src/weather/demoSpots.ts');
const { fetchTownBoundary, filterRoadsInBoundary } = await load('/src/geo/townBoundary.ts');
const { FULL_AREA_LIMITS, clampBox, downloadRoads } = await load('/src/roads.ts');
const { elevationStep } = await load('/src/weather/elevation.ts');
const { packPoints } = await load('/src/geo/savedTowns.ts');

async function saveTown(preset) {
  const boundary = await fetchTownBoundary(preset.lat, preset.lon);
  if (!boundary) throw new Error('no border found');
  const { box, clamped } = clampBox(
    boundary.bounds,
    FULL_AREA_LIMITS.maxLatSpan,
    FULL_AREA_LIMITS.maxLonSpan,
    preset
  );
  const roads = filterRoadsInBoundary(await downloadRoads(box, { fullArea: true }), boundary);
  if (roads.length === 0) throw new Error('no roads found');

  const text = [];
  const textIndex = new Map();
  const put = (value) => {
    if (value === undefined) return -1;
    if (!textIndex.has(value)) textIndex.set(value, text.push(value) - 1);
    return textIndex.get(value);
  };
  const packed = roads.map((r) => {
    const row = [
      r.id, put(r.name), put(r.type), put(r.jurisdiction), r.isBridge ? 1 : 0, r.lanes,
      packPoints(r.points),
      put(r.ref), put(r.junctionRef), put(r.destination), put(r.destinationRef),
    ];
    while (row.at(-1) === -1) row.pop(); // most roads have none of the last four
    return row;
  });

  const file = {
    source: 'Roads © OpenStreetMap contributors (ODbL). Borders: US Census / Statistics Canada. Heights: Terrain Tiles on AWS.',
    savedOn: new Date().toISOString().slice(0, 10),
    name: boundary.name,
    clamped,
    rings: boundary.latLngRings.map((ring) => ring.map(([lat, lon]) => [+lon.toFixed(5), +lat.toFixed(5)])),
    text,
    roads: packed,
    heights: await sampleHeights(roads),
  };
  const json = JSON.stringify(file);
  await writeFile(join(outDir, `${preset.id}.json`), json);
  // The part we saved, which for a very big city is smaller than its border. Spots
  // outside it load live.
  const { south, west, north, east } = box;
  console.log(
    `${preset.id}: ${boundary.name}, ${roads.length} roads, ${(json.length / 1e6).toFixed(1)} MB` +
      ` (${(gzipSync(json).length / 1e6).toFixed(2)} MB compressed)${clamped ? ', capped' : ''}`
  );
  return { id: preset.id, south, west, north, east };
}

/** Ground height on the same grid the site uses for this many roads. */
async function sampleHeights(roads) {
  const step = elevationStep(roads.length);
  let [row0, row1, col0, col1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const r of roads) {
    for (const [lat, lon] of [r.points[0], r.points.at(-1)]) {
      row0 = Math.min(row0, Math.round(lat / step));
      row1 = Math.max(row1, Math.round(lat / step));
      col0 = Math.min(col0, Math.round(lon / step));
      col1 = Math.max(col1, Math.round(lon / step));
    }
  }
  const spots = [];
  for (let row = row0; row <= row1; row++) {
    for (let col = col0; col <= col1; col++) spots.push([row * step, col * step]);
  }
  const meters = await Promise.all(spots.map(([lat, lon]) => heightAt(lat, lon)));
  return { step, row0, col0, cols: col1 - col0 + 1, meters };
}

const tiles = new Map();

async function heightAt(lat, lon) {
  const n = 2 ** TILE_ZOOM;
  const rad = (lat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  const key = `${TILE_ZOOM}/${Math.floor(x)}/${Math.floor(y)}`;
  if (!tiles.has(key)) tiles.set(key, readTile(key));
  const { width, channels, pixels } = await tiles.get(key);
  const at = (Math.floor((y % 1) * width) * width + Math.floor((x % 1) * width)) * channels;
  // "Terrarium" tiles store height in the red, green and blue of each pixel.
  const height = pixels[at] * 256 + pixels[at + 1] + pixels[at + 2] / 256 - 32768;
  return Math.max(0, Math.round(height)); // lake and sea floors count as water level
}

async function readTile(key) {
  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`terrain tile ${key} returned ${res.status}`);
  return decodePng(Buffer.from(await res.arrayBuffer()));
}

/** Just enough PNG reading for these tiles: 8-bit RGB or RGBA, not interlaced. */
function decodePng(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[png[25]];
  if (png[24] !== 8 || !channels || png[28] !== 0) throw new Error('unexpected PNG type');
  const parts = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? pixels[y * stride + i - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + i] : 0;
      const upLeft = y > 0 && i >= channels ? pixels[(y - 1) * stride + i - channels] : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const guess = left + up - upLeft;
        const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - upLeft)];
        add = a <= b && a <= c ? left : b <= c ? up : upLeft;
      }
      pixels[y * stride + i] = raw[y * (stride + 1) + 1 + i] + add;
    }
  }
  return { width, channels, pixels };
}

// ---------- Run ----------

await mkdir(outDir, { recursive: true });
const { default: oldIndex } = await load('/src/geo/savedTowns.json');
const index = new Map(oldIndex.map((t) => [t.id, t]));
const queue = DEMO_PRESETS.filter((p) => only.length === 0 || only.includes(p.id));
const failed = [];
for (const [i, preset] of queue.entries()) {
  if (i > 0) await new Promise((done) => setTimeout(done, PAUSE_MS));
  try {
    index.set(preset.id, await saveTown(preset));
  } catch (err) {
    failed.push(preset.id);
    console.error(`${preset.id}: ${err.message.split('\n').slice(0, 5).join(' | ')}`);
  }
}
// Keep the menu's order, and drop towns that are no longer in it.
const entries = DEMO_PRESETS.map((p) => index.get(p.id)).filter(Boolean);
await writeFile(join(root, 'src/geo/savedTowns.json'), JSON.stringify(entries, null, 2) + '\n');
await vite.close();
if (failed.length > 0) console.error(`Not saved: ${failed.join(', ')}. Try: npm run save-towns ${failed.join(' ')}`);
process.exit(failed.length > 0 ? 1 : 0);
