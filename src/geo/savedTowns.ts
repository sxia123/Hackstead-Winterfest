// Road maps for the Quick jump towns, saved with the site so they open right away.
//
// Borders, road shapes and ground heights rarely change, but downloading them live
// takes 7 to 15 seconds (more when the free map servers are busy). Weather is never
// saved: risk and salt are always worked out from the live forecast.
//
// The files in public/saved-towns/ are made by `npm run save-towns`
// (scripts/save-towns.mjs). If one is missing or broken, the site loads that town
// live, like any other town.

import type { BoundingBox, Road, RoadJurisdiction } from '../roads';
import { primeElevations } from '../weather/elevation';
import savedIndex from './savedTowns.json';
import { buildTownBoundary } from './townBoundary';
import type { TownBoundary } from './townBoundary';

/** One road, packed as a list. Text is stored once in `text` and pointed to by position. */
export type PackedRoad = [
  id: number,
  name: number,
  type: number,
  jurisdiction: number,
  isBridge: 0 | 1,
  lanes: number,
  shape: string, // see packPoints()
  ref?: number, // these four are positions in `text`, or -1 for none
  junctionRef?: number,
  destination?: number,
  destinationRef?: number,
];

export interface SavedTownFile {
  source: string;
  savedOn: string; // e.g. "2026-12-20"
  name: string;
  clamped: boolean; // true when the town is bigger than our area limit
  rings: [lon: number, lat: number][][];
  text: string[];
  roads: PackedRoad[];
  /** Ground height in meters on an even grid, row by row from the south-west corner. */
  heights: { step: number; row0: number; col0: number; cols: number; meters: number[] };
}

export interface SavedTown {
  boundary: TownBoundary;
  area: BoundingBox; // the part we saved (all of it, except in very big cities)
  roads: Road[];
  clamped: boolean;
}

const savedTowns: (BoundingBox & { id: string })[] = savedIndex;
const loading = new Map<string, Promise<SavedTown | null>>();

/** The saved town containing this point, or null if we don't have one. */
export async function loadSavedTown(lat: number, lon: number): Promise<SavedTown | null> {
  const entry = savedTowns.find(
    (t) => lat >= t.south && lat <= t.north && lon >= t.west && lon <= t.east
  );
  if (!entry) return null;

  let task = loading.get(entry.id);
  if (!task) {
    task = readTown(entry.id, entry).catch((err) => {
      console.warn(`Saved map for ${entry.id} not available, loading it live.`, err);
      loading.delete(entry.id);
      return null;
    });
    loading.set(entry.id, task);
  }
  const town = await task;
  // The box above is a rectangle, so check the real border too.
  return town?.boundary.contains(lat, lon) ? town : null;
}

async function readTown(id: string, area: BoundingBox): Promise<SavedTown> {
  const res = await fetch(`/saved-towns/${id}.json`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Saved town returned ${res.status}`);
  const file: SavedTownFile = await res.json();

  const { step, row0, col0, cols, meters } = file.heights;
  primeElevations(step, meters.map((m, i) => [row0 + Math.floor(i / cols), col0 + (i % cols), m]));

  const textAt = (i: number | undefined): string | undefined =>
    i === undefined || i < 0 ? undefined : file.text[i];
  const roads = file.roads.map(
    ([id_, name, type, jurisdiction, isBridge, lanes, shape, ref, junctionRef, dest, destRef]): Road => ({
      id: id_,
      name: file.text[name],
      type: file.text[type],
      jurisdiction: file.text[jurisdiction] as RoadJurisdiction,
      isBridge: isBridge === 1,
      lanes,
      points: unpackPoints(shape),
      ref: textAt(ref),
      junctionRef: textAt(junctionRef),
      destination: textAt(dest),
      destinationRef: textAt(destRef),
    })
  );
  return {
    boundary: buildTownBoundary(file.name, 'town', file.rings),
    area,
    roads,
    clamped: file.clamped,
  };
}

const SCALE = 1e5; // 5 decimal places, about 1 meter

/**
 * Turn a road's points into a short string (the "encoded polyline" format many map
 * tools use). It stores the small step from each point to the next, not full numbers.
 */
export function packPoints(points: [number, number][]): string {
  let out = '';
  let lastLat = 0;
  let lastLon = 0;
  const add = (delta: number): void => {
    let v = delta < 0 ? ~(delta << 1) : delta << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lat, lon] of points) {
    const a = Math.round(lat * SCALE);
    const b = Math.round(lon * SCALE);
    add(a - lastLat);
    add(b - lastLon);
    lastLat = a;
    lastLon = b;
  }
  return out;
}

export function unpackPoints(packed: string): [number, number][] {
  const points: [number, number][] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = packed.charCodeAt(i++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < packed.length) {
    lat += next();
    lon += next();
    points.push([lat / SCALE, lon / SCALE]);
  }
  return points;
}
