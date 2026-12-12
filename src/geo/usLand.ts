// The shape of all 50 US states (+ DC), used to keep weather colors and wind
// animation on US land only (no oceans, no Canada/Mexico).
//
// Data: "us-atlas" (US Census Bureau cartographic boundaries, 1:10 million),
// in TopoJSON format. topojson-client turns it into normal GeoJSON shapes.

import { feature, merge, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import type { Position } from 'geojson';
import statesTopology from 'us-atlas/states-10m.json' with { type: 'json' };

type StatesTopology = Topology<{
  states: GeometryCollection<{ name: string }>;
}>;
const topology = statesTopology as unknown as StatesTopology;

// Territories excluded so weather/map bounds stay focused on the 50 states + DC.
const US_TERRITORIES = new Set(['60', '66', '69', '72', '78']);
const isUsState = (id: string | number | undefined) =>
  id !== undefined && !US_TERRITORIES.has(String(id).padStart(2, '0'));

/** Shift far-west Aleutian coordinates (+172°..+180°) west of -180° so Alaska stays contiguous on Mercator maps. */
export function normalizeUsLon(lon: number): number {
  return lon > 100 ? lon - 360 : lon;
}

function normalizeRings(rings: Position[][]): Position[][] {
  return rings.map((ring) => ring.map(([lon, lat]) => [normalizeUsLon(lon), lat]));
}

const usStates = topology.objects.states.geometries.filter((g) => isUsState(g.id));

/** Every ring (outline) of all 50 US states (+ DC), as [lon, lat] points. */
export const landRings: Position[][] = normalizeRings(
  merge(topology, usStates as Parameters<typeof merge>[1]).coordinates.flat()
);

/** Lines along borders shared by two US states. */
export const stateBorderLines: Position[][] = normalizeRings(
  mesh(
    topology,
    topology.objects.states,
    (a, b) => a !== b && isUsState(a.id) && isUsState(b.id)
  ).coordinates
);

/** Bounding box of the contiguous lower 48 states, used for initial startup framing. */
export const CONUS_BOUNDS = {
  south: 24.4,
  west: -124.9,
  north: 49.5,
  east: -66.9,
};

/** Combined pan/zoom bounds covering all 50 US states (Hawaii, Alaska, CONUS). */
export const US_ALL_BOUNDS = {
  south: 15.5,
  west: -188.5,
  north: 73.5,
  east: -64.0,
};

interface RingBox {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

function computeRingBox(ring: Position[]): RingBox {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLon, maxLon, minLat, maxLat };
}

/**
 * Ray-casting point-in-rings test: draws a ray east from (lat, lon) and
 * counts ring edge crossings. An odd count means inside.
 */
function pointInRings(lat: number, lon: number, rings: Position[][], boxes: RingBox[]): boolean {
  let inside = false;
  for (let r = 0; r < rings.length; r++) {
    const box = boxes[r];
    if (lat < box.minLat || lat > box.maxLat || lon < box.minLon || lon > box.maxLon) continue;
    const ring = rings[r];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

const ringBoxes = landRings.map(computeRingBox);

/**
 * Is this point on US state land (all 50 states + DC)?
 */
export function isOnLand(lat: number, lon: number): boolean {
  return pointInRings(lat, normalizeUsLon(lon), landRings, ringBoxes);
}

// US Census FIPS codes for all 50 states + DC.
const FIPS_TO_STATE: Record<string, string> = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT',
  '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL',
  '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME',
  '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO',
  '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM',
  '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR',
  '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX',
  '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI',
  '56': 'WY',
};

interface StatePolygon {
  code: string;
  rings: Position[][];
  boxes: RingBox[];
  bounds: RingBox;
}

const statePolygons: StatePolygon[] = (() => {
  const collection = feature(topology, topology.objects.states);
  const out: StatePolygon[] = [];
  for (const item of collection.features) {
    const fips = item.id !== undefined ? String(item.id).padStart(2, '0') : '';
    const code = FIPS_TO_STATE[fips];
    if (!code || !item.geometry) continue;
    const rawRings: Position[][] =
      item.geometry.type === 'Polygon'
        ? item.geometry.coordinates
        : item.geometry.type === 'MultiPolygon'
          ? item.geometry.coordinates.flat()
          : [];
    if (rawRings.length === 0) continue;
    const rings = normalizeRings(rawRings);
    const boxes = rings.map(computeRingBox);
    const bounds: RingBox = {
      minLon: Math.min(...boxes.map((b) => b.minLon)),
      maxLon: Math.max(...boxes.map((b) => b.maxLon)),
      minLat: Math.min(...boxes.map((b) => b.minLat)),
      maxLat: Math.max(...boxes.map((b) => b.maxLat)),
    };
    out.push({ code, rings, boxes, bounds });
  }
  return out;
})();

/** Return the 2-letter US state code (e.g. 'NY', 'AK', 'HI') for a point, or null if outside. */
export function stateCodeAt(lat: number, lon: number): string | null {
  const nLon = normalizeUsLon(lon);
  for (const state of statePolygons) {
    const b = state.bounds;
    if (lat < b.minLat || lat > b.maxLat || nLon < b.minLon || nLon > b.maxLon) continue;
    if (pointInRings(lat, nLon, state.rings, state.boxes)) return state.code;
  }
  return null;
}
