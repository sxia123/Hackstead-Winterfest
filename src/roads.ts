// Loads drivable roads for a map area from OpenStreetMap, using public
// Overpass API mirrors. Each road comes back with its shape (list of points)
// and its OSM tags, including highway route numbers (ref) and exit numbers.

import { consumeQuota, dedupeInflight } from './ui/antiSpam';

/** A map area, in degrees of latitude/longitude. */
export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Who typically maintains & salts this road segment in the US. */
export type RoadJurisdiction = 'state_federal' | 'county' | 'local';

/** One road (an OSM "way") in the simple shape the rest of the site uses. */
export interface Road {
  id: number; // OSM way id
  name: string; // e.g. 'State Street', 'I-89', or 'Exit 8'
  ref?: string; // e.g. 'I 89', 'US 2', 'NY 13', 'CR 109'
  junctionRef?: string; // e.g. '8', '14A'
  destination?: string; // e.g. 'Montpelier;Saint Johnsbury'
  destinationRef?: string; // e.g. 'US 2'
  type: string; // the OSM highway tag, e.g. 'residential', 'motorway'
  jurisdiction: RoadJurisdiction;
  isBridge: boolean;
  lanes: number; // from OSM if tagged, otherwise a realistic estimate
  points: [lat: number, lon: number][]; // the road's shape
}

/** True when a road is typically maintained/salted by a County Highway Dept. */
export function isCountySalted(road: Road): boolean {
  return road.jurisdiction === 'county';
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

// Cap default viewport queries to ~15 km x 15 km; town mode allows ~38 km x 38 km;
// county-salted mode filters out residential streets on Overpass so ~85 km x 85 km counties load cleanly.
const MAX_LAT_SPAN = 0.14;
const MAX_LON_SPAN = 0.18;
export const FULL_AREA_LIMITS = {
  maxLatSpan: 0.35,
  maxLonSpan: 0.45,
};
export const COUNTY_AREA_LIMITS = {
  maxLatSpan: 0.75,
  maxLonSpan: 0.95,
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

const COUNTY_QUERY_TYPES = ['primary', 'secondary', 'tertiary', 'unclassified'];

const cache = new Map<string, Road[]>();
const STORAGE_PREFIX = 'roads-cache-v4:';
const STORAGE_MAX_KEYS = 8;

/**
 * Fetch drivable roads inside a bounding box. Use fullArea or countyOnly for larger borders.
 * If the box is over the size limit, only part of it loads: the part around `center`.
 */
export async function fetchRoads(
  box: BoundingBox,
  options: { fullArea?: boolean; countyOnly?: boolean; center?: { lat: number; lon: number } } = {}
): Promise<{ roads: Road[]; clamped: boolean }> {
  const fullArea = Boolean(options.fullArea);
  const countyOnly = Boolean(options.countyOnly);
  const maxLat = countyOnly
    ? COUNTY_AREA_LIMITS.maxLatSpan
    : fullArea
      ? FULL_AREA_LIMITS.maxLatSpan
      : MAX_LAT_SPAN;
  const maxLon = countyOnly
    ? COUNTY_AREA_LIMITS.maxLonSpan
    : fullArea
      ? FULL_AREA_LIMITS.maxLonSpan
      : MAX_LON_SPAN;

  const { box: queryBox, clamped } = clampBox(box, maxLat, maxLon, options.center);
  const key = `${countyOnly ? 'county:' : 'all:'}${cacheKey(queryBox)}`;

  const memHit = cache.get(key);
  if (memHit) return { roads: memHit, clamped };

  const diskHit = readStoredRoads(key);
  if (diskHit) {
    cache.set(key, diskHit);
    return { roads: diskHit, clamped };
  }

  return dedupeInflight(`roads:${key}`, async () => {
    consumeQuota('roads');
    const roads = await downloadRoads(queryBox, { fullArea, countyOnly });
    cache.set(key, roads);
    writeStoredRoads(key, roads);
    return { roads, clamped };
  });
}

/** Ask OpenStreetMap for the roads in a box. No caching or limits: the site uses fetchRoads(). */
export async function downloadRoads(
  queryBox: BoundingBox,
  { fullArea = false, countyOnly = false }: { fullArea?: boolean; countyOnly?: boolean } = {}
): Promise<Road[]> {
  const bbox = `${queryBox.south.toFixed(4)},${queryBox.west.toFixed(4)},${queryBox.north.toFixed(4)},${queryBox.east.toFixed(4)}`;
  const overpassTimeoutSec = fullArea || countyOnly ? 28 : 18;
  const httpTimeoutMs = fullArea || countyOnly ? FULL_AREA_TIMEOUT_MS : SERVER_TIMEOUT_MS;

  let query: string;
  if (countyOnly) {
    // County-wide optimization: skip residential side streets and Interstates on the server
    // so full-county highway networks stay fast and compact on public Overpass mirrors.
    const countyPattern = `^(${COUNTY_QUERY_TYPES.join('|')})(_link)?$`;
    query =
      `[out:json][timeout:${overpassTimeoutSec}];(` +
      `way["highway"~"${countyPattern}"](${bbox});` +
      `way["highway"]["ref"~"^(CR|Co\\\\.?\\\\s*Rd|County|CSAH|CTH|CH)[\\\\s-]",i](${bbox});` +
      `);out geom qt;`;
  } else {
    const typePattern = `^(${ROAD_TYPES.join('|')})(_link)?$`;
    query = `[out:json][timeout:${overpassTimeoutSec}];(way["highway"~"${typePattern}"](${bbox});node(w)["highway"="motorway_junction"];);out geom qt;`;
  }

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
  return buildRoads(ways, junctionByCoord);
}

export function clampBox(
  box: BoundingBox,
  maxLat: number,
  maxLon: number,
  center = { lat: (box.south + box.north) / 2, lon: (box.west + box.east) / 2 }
): { box: BoundingBox; clamped: boolean } {
  const latSpan = box.north - box.south;
  const lonSpan = box.east - box.west;
  if (latSpan <= maxLat && lonSpan <= maxLon) {
    return { box, clamped: false };
  }
  const halfLat = Math.min(latSpan, maxLat) / 2;
  const halfLon = Math.min(lonSpan, maxLon) / 2;
  // Stay around the chosen spot, but don't reach past the edge of the area.
  const cLat = Math.min(box.north - halfLat, Math.max(box.south + halfLat, center.lat));
  const cLon = Math.min(box.east - halfLon, Math.max(box.west + halfLon, center.lon));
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
      jurisdiction: classifyJurisdiction(d.tags, d.type, d.ref, name),
      isBridge: Boolean(d.tags.bridge) && d.tags.bridge !== 'no',
      lanes: parseLanes(d.tags, d.type),
      points: d.pts.map((p) => [p.lat, p.lon]),
    };
  });
}

// Explicit County Route route-ref patterns across US states (CR, Co Rd, CSAH, CTH, CH, etc.)
const COUNTY_REF_RE = /^(?:CR|Co\.?\s*Rd\.?|County\s+(?:Route|Road|Hwy|Highway)|CSAH|CTH|CH)[\s-]?\w+/i;
const COUNTY_NAME_RE = /\b(?:county\s+(?:route|road|highway|hwy)|co\.?\s*rd\.?)\b/i;
// Interstate, US Route, or State Route prefixes (e.g. "I 81", "US 2", "NY 13", "SR 5", "SH 9")
const STATE_FED_REF_RE = /^(?:I|Interstate|US|SR|SH|State\s+Route|[A-Z]{2})[-\s]\d+[A-Z]?$/i;

/**
 * Classify whether a road segment is typically salted by State/Federal DOT,
 * a County Highway Dept, or a local city/town DPW.
 */
function classifyJurisdiction(
  tags: OsmTags,
  type: string,
  ref: string | undefined,
  name: string
): RoadJurisdiction {
  const operatorText = `${tags.operator ?? ''} ${tags.owner ?? ''} ${tags.maintainer ?? ''} ${tags.network ?? ''}`;
  const refs = (ref ?? '')
    .split(';')
    .map((r) => r.trim())
    .filter(Boolean);

  // 1. Explicit County route tags, county operator, or County Route name.
  if (
    refs.some((r) => COUNTY_REF_RE.test(r)) ||
    /\bcounty\b/i.test(operatorText) ||
    COUNTY_NAME_RE.test(name)
  ) {
    return 'county';
  }

  // 2. Interstates, expressways, US highways, and numbered State Routes -> State DOT.
  if (
    type === 'motorway' ||
    type === 'motorway_link' ||
    type === 'trunk' ||
    type === 'trunk_link' ||
    refs.some((r) => STATE_FED_REF_RE.test(r)) ||
    /\b(?:dot|state\s+highway|department\s+of\s+transportation|thruway|turnpike)\b/i.test(operatorText)
  ) {
    return 'state_federal';
  }

  // 3. Unnumbered secondary/tertiary collectors & arterials -> County Highway Dept.
  if (
    type === 'secondary' ||
    type === 'secondary_link' ||
    type === 'tertiary' ||
    type === 'tertiary_link'
  ) {
    return 'county';
  }

  // 4. Primary highways without an explicit county tag are usually State DOT maintained.
  if (type === 'primary' || type === 'primary_link') {
    return 'state_federal';
  }

  // 5. Residential streets, living streets, and local unclassified roads -> City/Town DPW.
  return 'local';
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
  if (type.endsWith('_link')) return 1;
  // Divided Interstates/expressways mapped as separate one-way ways almost always have >= 2 lanes.
  if (tags.oneway === 'yes') {
    if (type === 'motorway' || type === 'trunk') return 2;
    return 1;
  }
  if (type === 'motorway') return 4;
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
