// Loads drivable roads for a map area from OpenStreetMap, using the free
// Overpass API. Each road comes back with its shape (list of points) and its
// OSM tags, which tell us things like the road name and whether it's a bridge.

// Overpass is free and run by volunteers, so servers are often busy or down.
// We try them in this order and use the first one that gives a real answer.
const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter', // main server
  'https://overpass.private.coffee/api/interpreter', // mirrors
  'https://overpass.kumi.systems/api/interpreter',
];

// If every server fails, wait this long and go through the list once more.
const RETRY_DELAY_MS = 4000;

// Give up on a server that hasn't answered in this long. Without a limit,
// an overloaded server can leave the page stuck on "Loading roads…" forever.
const SERVER_TIMEOUT_MS = 20000;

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

// Simple in-memory cache so panning back to an area we already loaded doesn't
// call Overpass again. Roads don't change during a storm, so this never
// expires while the page is open.
const cache = new Map();

/**
 * Fetch roads inside a bounding box.
 * @param {{south:number, west:number, north:number, east:number}} box
 * @returns {Promise<Array<Road>>}
 *
 * A Road looks like:
 * {
 *   id: 12345,                // OSM way id
 *   name: 'State Street',     // or a fallback like 'Unnamed residential road'
 *   type: 'residential',      // the OSM highway tag
 *   isBridge: true,
 *   lanes: 2,                 // from OSM if tagged, otherwise a guess (see below)
 *   points: [[lat, lon], ...] // the road's shape
 * }
 */
export async function fetchRoads(box) {
  const key = cacheKey(box);
  if (cache.has(key)) return cache.get(key);

  const typePattern = `^(${ROAD_TYPES.join('|')})(_link)?$`;
  const bbox = `${box.south},${box.west},${box.north},${box.east}`;

  // Overpass QL query. "out geom" returns each way's coordinates directly,
  // so we don't need a second request to look up node positions.
  const query = `
    [out:json][timeout:25];
    way["highway"~"${typePattern}"](${bbox});
    out geom;
  `;

  const json = await queryOverpass(query);
  const roads = json.elements
    .filter((el) => el.type === 'way' && el.geometry)
    .map(toRoad);

  cache.set(key, roads);
  return roads;
}

// Send the query to each server in turn (two rounds) and return the first
// good JSON answer. Throws only if every attempt fails.
async function queryOverpass(query) {
  const errors = [];

  for (let round = 0; round < 2; round++) {
    if (round > 0) await sleep(RETRY_DELAY_MS);

    for (const url of OVERPASS_SERVERS) {
      try {
        return await queryOneServer(url, query);
      } catch (err) {
        errors.push(`${new URL(url).host}: ${err.message}`);
      }
    }
  }

  throw new Error('All Overpass servers failed:\n' + errors.join('\n'));
}

async function queryOneServer(url, query) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(query),
    signal: AbortSignal.timeout(SERVER_TIMEOUT_MS),
  });

  // 429 = too many requests from us, 502/504 = server overloaded.
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  // A broken server can answer "200 OK" with an HTML error page instead of
  // JSON, so parsing can fail even when the status looks fine.
  const json = await response.json().catch(() => {
    throw new Error('answer was not JSON');
  });

  // Overpass reports timeouts as a "remark" next to a partial result.
  // A partial road list would make missing roads look safe, so reject it.
  if (json.remark && /error/i.test(json.remark)) {
    throw new Error(json.remark);
  }

  return json;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Turn one raw Overpass "way" into our simpler Road object.
function toRoad(way) {
  const tags = way.tags || {};
  const type = tags.highway;

  return {
    id: way.id,
    name: tags.name || tags.ref || `Unnamed ${type.replace('_', ' ')} road`,
    type,
    // OSM uses bridge=yes most often, but also bridge=viaduct, bridge=culvert
    // etc. Anything other than "no" means the road is raised off the ground.
    isBridge: Boolean(tags.bridge) && tags.bridge !== 'no',
    lanes: parseLanes(tags, type),
    points: way.geometry.map((p) => [p.lat, p.lon]),
  };
}

// Lane count matters for salt totals (salt rates are per lane-mile).
// Many OSM roads don't have a "lanes" tag, so we fall back to a typical
// value: one-way roads usually have 1 lane, two-way roads usually 2.
function parseLanes(tags, type) {
  const tagged = parseInt(tags.lanes, 10);
  if (tagged > 0) return tagged;
  if (tags.oneway === 'yes' || type.endsWith('_link')) return 1;
  return 2;
}

// Round the box edges so tiny pans still hit the cache.
function cacheKey(box) {
  return [box.south, box.west, box.north, box.east]
    .map((n) => n.toFixed(3))
    .join(',');
}
