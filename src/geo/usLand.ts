// The shape of the lower 48 US states, used to keep weather colors and wind
// animation on land only (no oceans, no Canada/Mexico).
//
// Data: "us-atlas" (US Census Bureau cartographic boundaries, 1:10 million),
// in TopoJSON format. topojson-client turns it into normal GeoJSON shapes.

import { merge, mesh } from 'topojson-client';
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

// Each ring's bounding box, so isOnLand can skip rings far from the point.
const ringBoxes = landRings.map((ring) => {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLon, maxLon, minLat, maxLat };
});

/**
 * Is this point on lower-48 land?
 * Uses the "ray casting" test: draw a line from the point to the east and
 * count how many outline edges it crosses. An odd count means inside.
 * (Counting across all rings also handles lakes/holes correctly.)
 */
export function isOnLand(lat: number, lon: number): boolean {
  let inside = false;
  for (let r = 0; r < landRings.length; r++) {
    const box = ringBoxes[r];
    if (lat < box.minLat || lat > box.maxLat || lon > box.maxLon) continue;
    const ring = landRings[r];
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
