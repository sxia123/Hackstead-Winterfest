// Loads drivable roads for a map area from OpenStreetMap, using public
// Overpass API mirrors. Each road comes back with its shape (list of points)
// and its OSM tags, including highway route numbers (ref) and exit numbers.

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
  name: string; // e.g. 'State Street', 'I-89', or 'Exit 8'
  ref?: string; // e.g. 'I 89', 'US 2', 'NY 13'
  junctionRef?: string; // e.g. '8', '14A'
  destination?: string; // e.g. 'Montpelier;Saint Johnsbury'
  destinationRef?: string; // e.g. 'US 2'
  type: string; // the OSM highway tag, e.g. 'residential', 'motorway'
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

interface OverpassNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
  tags?: OsmTags;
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
const FULL_AREA_TIMEOUT_MS = 32000;

// Cap default viewport queries to ~15 km x 15 km; complete-area mode allows up to ~38 km x 38 km.
const MAX_LAT_SPAN = 0.14;
const MAX_LON_SPAN = 0.18;
export const FULL_AREA_LIMITS = {
  maxLatSpan: 0.35,
  maxLonSpan: 0.45,
};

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
const STORAGE_PREFIX = 'roads-cache-v3:';
const STORAGE_MAX_KEYS = 8;

/** Fetch drivable roads inside a bounding box. Use fullArea for complete-area calculations. */
export async function fetchRoads(
  box: BoundingBox,
  options: { fullArea?: boolean } = {}
): Promise<{ roads: Road[]; clamped: boolean }> {
  const fullArea = Boolean(options.fullArea);
  const { box: queryBox, clamped } = clampBox(
    box,
    fullArea ? FULL_AREA_LIMITS.maxLatSpan : MAX_LAT_SPAN,
    fullArea ? FULL_AREA_LIMITS.maxLonSpan : MAX_LON_SPAN
  );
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
  const overpassTimeoutSec = fullArea ? 28 : 18;
  const httpTimeoutMs = fullArea ? FULL_AREA_TIMEOUT_MS : SERVER_TIMEOUT_MS;

  // Fetch drivable ways plus any motorway_junction nodes on them so exit
  // numbers are available even when the ramp way itself omits junction:ref.
  const query = `[out:json][timeout:${overpassTimeoutSec}];(way["highway"~"${typePattern}"](${bbox});node(w)["highway"="motorway_junction"];);out geom qt;`;

  const json = await queryOverpass(query, httpTimeoutMs);

  // Index motorway_junction nodes and parent motorway/trunk refs by coordinate
  // so exit ramps can inherit their exit number and parent Interstate ref.
  const junctionByCoord = new Map<string, string>();
  for (const el of json.elements) {
    if (isJunctionNode(el) && el.tags?.ref) {
      junctionByCoord.set(coordKey(el.lat, el.lon), el.tags.ref);
    }
  }

  const ways = json.elements.filter(isWayWithGeometry);
  const roads = buildRoads(ways, junctionByCoord);

  cache.set(key, roads);
  writeStoredRoads(key, roads);
  return { roads, clamped };
}

function clampBox(
  box: BoundingBox,
  maxLat: number,
  maxLon: number
): { box: BoundingBox; clamped: boolean } {
  const latSpan = box.north - box.south;
  const lonSpan = box.east - box.west;
  if (latSpan <= maxLat && lonSpan <= maxLon) {
    return { box, clamped: false };
  }
  const cLat = (box.south + box.north) / 2;
  const cLon = (box.west + box.east) / 2;
  const halfLat = Math.min(latSpan, maxLat) / 2;
  const halfLon = Math.min(lonSpan, maxLon) / 2;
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

function isJunctionNode(el: { type: string }): el is OverpassNode {
  return el.type === 'node' && typeof (el as OverpassNode).lat === 'number';
}

function coordKey(lat: number, lon: number): string {
  return `${lat.toFixed(6)},${lon.toFixed(6)}`;
}

/**
 * Race all Overpass mirrors in parallel; the first valid JSON answer wins
 * and cancels the slower/failing requests. Retries once if all mirrors fail.
 */
async function queryOverpass(query: string, timeoutMs: number): Promise<OverpassResponse> {
  const errors: string[] = [];

  for (let round = 0; round < 2; round++) {
    if (round > 0) await sleep(RETRY_DELAY_MS);

    const controller = new AbortController();
    try {
      const result = await Promise.any(
        OVERPASS_SERVERS.map(async (url) => {
          try {
            const data = await queryOneServer(url, query, controller.signal, timeoutMs);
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
  sharedSignal: AbortSignal,
  timeoutMs: number
): Promise<OverpassResponse> {
  const local = new AbortController();
  const timer = window.setTimeout(() => local.abort(), timeoutMs);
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

interface ConnectedRoad {
  ref?: string;
  name?: string;
  priority: number;
}

const WAY_PRIORITY: Record<string, number> = {
  motorway: 7,
  trunk: 6,
  primary: 5,
  secondary: 4,
  tertiary: 3,
  unclassified: 2,
  residential: 1,
  living_street: 0,
};

function buildRoads(
  ways: (OverpassWay & { geometry: { lat: number; lon: number }[] })[],
  junctionByCoord: Map<string, string>
): Road[] {
  // 1. Index every coordinate of non-link roads that have a route ref or name.
  const roadByCoord = new Map<string, ConnectedRoad>();
  for (const w of ways) {
    const hw = w.tags?.highway ?? '';
    if (hw.endsWith('_link')) continue;
    const ref = w.tags?.ref || w.tags?.int_ref || w.tags?.nat_ref || extractInterstateRef(w.tags?.name);
    const name = w.tags?.name;
    if (!ref && !name) continue;
    const candidate: ConnectedRoad = { ref, name, priority: WAY_PRIORITY[hw] ?? 0 };
    for (const pt of w.geometry) {
      const k = coordKey(pt.lat, pt.lon);
      const existing = roadByCoord.get(k);
      if (!existing || candidate.priority > existing.priority) {
        roadByCoord.set(k, candidate);
      }
    }
  }

  // 2. First pass: resolve each way using its own tags + direct junctions.
  const drafts = ways.map((w) => {
    const tags = w.tags ?? {};
    const type = tags.highway ?? 'unknown';
    const pts = w.geometry;
    const startKey = pts.length > 0 ? coordKey(pts[0].lat, pts[0].lon) : '';
    const endKey = pts.length > 0 ? coordKey(pts[pts.length - 1].lat, pts[pts.length - 1].lon) : '';

    let ref = tags.ref || tags.int_ref || tags.nat_ref || extractInterstateRef(tags.name);
    let junctionRef = tags['junction:ref'];
    let parentName: string | undefined;

    if (type.endsWith('_link')) {
      if (!junctionRef) {
        junctionRef = junctionByCoord.get(startKey) || junctionByCoord.get(endKey);
      }
      const conn = pickBestConnection(roadByCoord.get(startKey), roadByCoord.get(endKey));
      if (conn) {
        if (!ref && conn.ref) ref = conn.ref;
        if (!tags.name && conn.name) parentName = conn.name;
      }
    }

    return { w, tags, type, pts, startKey, endKey, ref, junctionRef, parentName };
  });

  // 3. Second pass: propagate connected road info across split/chained ramp segments.
  for (let pass = 0; pass < 2; pass++) {
    const linkByCoord = new Map<string, ConnectedRoad>();
    for (const d of drafts) {
      if (!d.type.endsWith('_link') || (!d.ref && !d.parentName && !d.tags.name)) continue;
      const info: ConnectedRoad = {
        ref: d.ref,
        name: d.tags.name || d.parentName,
        priority: WAY_PRIORITY[d.type.replace('_link', '')] ?? 0,
      };
      if (d.startKey) linkByCoord.set(d.startKey, info);
      if (d.endKey) linkByCoord.set(d.endKey, info);
    }

    let changed = false;
    for (const d of drafts) {
      if (!d.type.endsWith('_link') || d.ref || d.parentName || d.tags.name) continue;
      const conn = pickBestConnection(linkByCoord.get(d.startKey), linkByCoord.get(d.endKey));
      if (conn) {
        if (conn.ref) d.ref = conn.ref;
        if (conn.name) d.parentName = conn.name;
        changed = true;
      }
    }
    if (!changed) break;
  }

  return drafts.map((d) => {
    const destination = d.tags.destination;
    const destinationRef = d.tags['destination:ref'];
    const name = buildPlainName(
      d.tags,
      d.type,
      d.ref,
      d.junctionRef,
      d.parentName,
      destination,
      destinationRef
    );
    return {
      id: d.w.id,
      name,
      ref: d.ref,
      junctionRef: d.junctionRef,
      destination,
      destinationRef,
      type: d.type,
      isBridge: Boolean(d.tags.bridge) && d.tags.bridge !== 'no',
      lanes: parseLanes(d.tags, d.type),
      points: d.pts.map((p) => [p.lat, p.lon]),
    };
  });
}

function pickBestConnection(
  a: ConnectedRoad | undefined,
  b: ConnectedRoad | undefined
): ConnectedRoad | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.priority !== b.priority) return a.priority > b.priority ? a : b;
  if (a.ref && !b.ref) return a;
  if (b.ref && !a.ref) return b;
  return a;
}

function extractInterstateRef(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const match = /\b(?:Interstate|I)[-\s]?(\d+[A-Z]?)\b/i.exec(name);
  return match ? `I ${match[1].toUpperCase()}` : undefined;
}

function buildPlainName(
  tags: OsmTags,
  type: string,
  ref: string | undefined,
  junctionRef: string | undefined,
  parentName: string | undefined,
  destination: string | undefined,
  destinationRef: string | undefined
): string {
  if (type.endsWith('_link')) {
    const kindWord = type === 'motorway_link' || type === 'trunk_link' ? 'Ramp' : 'Link';
    const parts: string[] = [];
    if (junctionRef) parts.push(`Exit ${junctionRef}`);
    else if (tags.name) parts.push(tags.name);
    else if (ref) parts.push(`${ref} ${kindWord}`);
    else if (parentName) parts.push(`${parentName} ${kindWord}`);
    const dest = destinationRef || destination?.split(';')[0];
    if (dest) parts.push(`to ${dest}`);
    if (parts.length > 0) return parts.join(' ');
  }
  if (type === 'motorway' && ref) {
    return ref.replace(/^I\s+(\d+)/i, 'I-$1');
  }
  return tags.name || ref || `Unnamed ${type.replace('_', ' ')} road`;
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
