// Loads drivable roads for a map area from OpenStreetMap, using public
// Overpass API mirrors. Each road comes back with its shape (list of points)
// and its OSM tags, which tell us the road name, lanes, and whether it's a bridge.

/** A map area, in degrees of latitude/longitude. */
export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** One road (an OSM "way") in the simple shape the rest of the site uses. */
export interface Road {
  id: number; // OSM way id
  name: string; // e.g. 'State Street', or 'Unnamed residential road'
  type: string; // the OSM highway tag, e.g. 'residential'
  isBridge: boolean;
  lanes: number; // from OSM if tagged, otherwise a guess (see parseLanes)
  points: [lat: number, lon: number][]; // the road's shape
}

type OsmTags = Record<string, string | undefined>;

interface OverpassWay {
  type: 'way';
  id: number;
  tags?: OsmTags;
  geometry?: { lat: number; lon: number }[];
}

interface OverpassResponse {
  elements: { type: string }[];
  remark?: string; // set when Overpass hit a timeout or other problem
}

// Public Overpass servers are run by volunteers and can be busy or temporarily down.
// We race them in parallel and take the first valid JSON response (aborting the rest).
const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const RETRY_DELAY_MS = 1800;
const SERVER_TIMEOUT_MS = 22000;

// Cap huge zoom-12 desktop viewports to ~15 km x 15 km around center so Overpass
// queries stay fast and don't time out on big metro areas.
const MAX_LAT_SPAN = 0.14;
const MAX_LON_SPAN = 0.18;

// Road types we care about: the ones a salt truck would treat.
// We skip footpaths, cycleways, driveways/parking aisles ("service"), etc.
// "_link" roads are on/off ramps, which ice up like bridges do, so keep them.
const ROAD_TYPES = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
];

const cache = new Map<string, Road[]>();
const STORAGE_PREFIX = 'roads-cache-v1:';
const STORAGE_MAX_KEYS = 8;

/** Fetch the drivable roads inside a bounding box (clamped if very wide). */
export async function fetchRoads(box: BoundingBox): Promise<{ roads: Road[]; clamped: boolean }> {
  const { box: queryBox, clamped } = clampBox(box);
  const key = cacheKey(queryBox);

  const memHit = cache.get(key);
  if (memHit) return { roads: memHit, clamped };

  const diskHit = readStoredRoads(key);
  if (diskHit) {
    cache.set(key, diskHit);
    return { roads: diskHit, clamped };
  }

  const typePattern = `^(${ROAD_TYPES.join('|')})(_link)?$`;
  const bbox = `${queryBox.south.toFixed(4)},${queryBox.west.toFixed(4)},${queryBox.north.toFixed(4)},${queryBox.east.toFixed(4)}`;

  // "out geom qt;" returns coordinates directly in quadtree order (faster than ID sort).
  const query = `[out:json][timeout:18];way["highway"~"${typePattern}"](${bbox});out geom qt;`;

  const json = await queryOverpass(query);
  const roads = json.elements.filter(isWayWithGeometry).map(toRoad);

  cache.set(key, roads);
  writeStoredRoads(key, roads);
  return { roads, clamped };
}

function clampBox(box: BoundingBox): { box: BoundingBox; clamped: boolean } {
  const latSpan = box.north - box.south;
  const lonSpan = box.east - box.west;
  if (latSpan <= MAX_LAT_SPAN && lonSpan <= MAX_LON_SPAN) {
    return { box, clamped: false };
  }
  const cLat = (box.south + box.north) / 2;
  const cLon = (box.west + box.east) / 2;
  const halfLat = Math.min(latSpan, MAX_LAT_SPAN) / 2;
  const halfLon = Math.min(lonSpan, MAX_LON_SPAN) / 2;
  return {
    clamped: true,
    box: {
      south: cLat - halfLat,
      north: cLat + halfLat,
      west: cLon - halfLon,
      east: cLon + halfLon,
    },
  };
}

function isWayWithGeometry(
  el: { type: string }
): el is OverpassWay & { geometry: { lat: number; lon: number }[] } {
  return el.type === 'way' && Array.isArray((el as OverpassWay).geometry);
}

/**
 * Race all Overpass mirrors in parallel; the first valid JSON answer wins
 * and cancels the slower/failing requests. Retries once if all mirrors fail.
 */
async function queryOverpass(query: string): Promise<OverpassResponse> {
  const errors: string[] = [];

  for (let round = 0; round < 2; round++) {
    if (round > 0) await sleep(RETRY_DELAY_MS);

    const controller = new AbortController();
    try {
      const result = await Promise.any(
        OVERPASS_SERVERS.map(async (url) => {
          try {
            const data = await queryOneServer(url, query, controller.signal);
            controller.abort(); // cancel remaining in-flight mirrors
            return data;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`${new URL(url).host}: ${msg}`);
            throw err;
          }
        })
      );
      return result;
    } catch {
      controller.abort();
    }
  }

  throw new Error('All Overpass servers failed:\n' + errors.join('\n'));
}

async function queryOneServer(
  url: string,
  query: string,
  sharedSignal: AbortSignal
): Promise<OverpassResponse> {
  const local = new AbortController();
  const timer = window.setTimeout(() => local.abort(), SERVER_TIMEOUT_MS);
  const onSharedAbort = () => local.abort();
  sharedSignal.addEventListener('abort', onSharedAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'data=' + encodeURIComponent(query),
      signal: local.signal,
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    // Broken mirrors sometimes answer "200 OK" with an HTML/XML error page.
    const json: OverpassResponse = await response.json().catch(() => {
      throw new Error('answer was not JSON');
    });

    if (json.remark && /error/i.test(json.remark)) {
      throw new Error(json.remark);
    }
    if (!Array.isArray(json.elements)) {
      throw new Error('answer had no elements list');
    }

    return json;
  } finally {
    window.clearTimeout(timer);
    sharedSignal.removeEventListener('abort', onSharedAbort);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toRoad(
  way: OverpassWay & { geometry: { lat: number; lon: number }[] }
): Road {
  const tags = way.tags ?? {};
  const type = tags.highway ?? 'unknown';

  return {
    id: way.id,
    name: tags.name || tags.ref || `Unnamed ${type.replace('_', ' ')} road`,
    type,
    isBridge: Boolean(tags.bridge) && tags.bridge !== 'no',
    lanes: parseLanes(tags, type),
    points: way.geometry.map((p) => [p.lat, p.lon]),
  };
}

function parseLanes(tags: OsmTags, type: string): number {
  const tagged = parseInt(tags.lanes ?? '', 10);
  if (tagged > 0) return tagged;
  if (tags.oneway === 'yes' || type.endsWith('_link')) return 1;
  return 2;
}

function cacheKey(box: BoundingBox): string {
  return [box.south, box.west, box.north, box.east]
    .map((n) => n.toFixed(3))
    .join(',');
}

function readStoredRoads(key: string): Road[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    return raw ? (JSON.parse(raw) as Road[]) : null;
  } catch {
    return null;
  }
}

function writeStoredRoads(key: string, roads: Road[]): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(STORAGE_PREFIX)) keys.push(k);
    }
    if (keys.length >= STORAGE_MAX_KEYS && keys[0]) {
      localStorage.removeItem(keys[0]);
    }
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(roads));
  } catch {
    // Ignore quota / private-browsing errors.
  }
}
