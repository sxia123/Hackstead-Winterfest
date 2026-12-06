// The shape of the lower 48 US states, used to keep weather colors and wind
// animation on land only (no oceans, no Canada/Mexico).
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

// State FIPS codes we leave out for now: Alaska, Hawaii and the territories.
// We start with the lower 48; Alaska/Hawaii need their own weather grids.
const NOT_LOWER_48 = new Set(['02', '15', '60', '66', '69', '72', '78']);
const isLower48 = (id: string | number | undefined) =>
  id !== undefined && !NOT_LOWER_48.has(String(id));

const lower48 = topology.objects.states.geometries.filter((g) => isLower48(g.id));

/** Every ring (outline) of the lower-48 land area, as [lon, lat] points. */
export const landRings: Position[][] = merge(
  topology,
  lower48 as Parameters<typeof merge>[1]
).coordinates.flat();

/** Lines along borders shared by two lower-48 states. */
export const stateBorderLines: Position[][] = mesh(
  topology,
  topology.objects.states,
  (a, b) => a !== b && isLower48(a.id) && isLower48(b.id)
).coordinates;

/** Bounding box of the lower 48, used for the map's starting view. */
export const LOWER_48_BOUNDS = {
  south: 24.4,
  west: -124.9,
  north: 49.5,
  east: -66.9,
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

// Each ring's bounding box, so isOnLand can skip rings far from the point.
const ringBoxes = landRings.map(computeRingBox);

/**
 * Is this point on lower-48 land?
 */
export function isOnLand(lat: number, lon: number): boolean {
  return pointInRings(lat, lon, landRings, ringBoxes);
}

// US Census FIPS codes for the lower 48 states + DC.
const FIPS_TO_STATE: Record<string, string> = {
  '01': 'AL', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT',
  '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '16': 'ID', '17': 'IL',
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
    const rings: Position[][] =
      item.geometry.type === 'Polygon'
        ? item.geometry.coordinates
        : item.geometry.type === 'MultiPolygon'
          ? item.geometry.coordinates.flat()
          : [];
    if (rings.length === 0) continue;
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

/** Return the 2-letter US state code (e.g. 'NY') for a point, or null if outside. */
export function stateCodeAt(lat: number, lon: number): string | null {
  for (const state of statePolygons) {
    const b = state.bounds;
    if (lat < b.minLat || lat > b.maxLat || lon < b.minLon || lon > b.maxLon) continue;
    if (pointInRings(lat, lon, state.rings, state.boxes)) return state.code;
  }
  return null;
}
