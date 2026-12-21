// Terrain elevation lookup (Open-Meteo Elevation API, batched <= 100 coords/req),
// road length/grade math, and elevation lapse-rate temperature adjustment.
//
// Why this matters:
//   - Hilltops can be several degrees colder than valley weather grid points
//     (~3.5°F colder per 1,000 ft of climb, or 6.5°C per km).
//   - Steep grades (>= 5% slope) lose traction sooner and require priority salting.

import { normalizeUsLon } from '../geo/usLand';
import type { Road } from '../roads';
import { FORECAST_REGIONS } from './forecast';
import { isOpenMeteoRateLimited, markOpenMeteoRateLimited } from './metNo';

const ELEVATION_API = 'https://api.open-meteo.com/v1/elevation';
const BATCH_SIZE = 100;
const TIMEOUT_MS = 12000;
const METERS_PER_MILE = 1609.344;
const FEET_PER_METER = 3.28084;
const LAPSE_RATE_F_PER_1000FT = 3.5;

export const STEEP_GRADE_PCT = 5;

// In-memory elevation cache keyed by rounded coordinates (meters).
const elevCache = new Map<string, number>();

export interface ElevationLookup {
  elevationM(lat: number, lon: number): number | null;
  gridElevationM(lat: number, lon: number): number | null;
}

/** Distance between two lat/lon coordinates in meters (haversine formula). */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Total length of a road polyline in meters and miles. */
export function roadLength(points: [number, number][]): { meters: number; miles: number } {
  let meters = 0;
  for (let i = 1; i < points.length; i++) {
    meters += distanceMeters(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  }
  return { meters, miles: meters / METERS_PER_MILE };
}

/**
 * Adjust air temperature from the coarse weather grid's elevation to the
 * road's elevation using the standard ~3.5°F per 1,000 ft lapse rate.
 */
export function adjustTempForElevation(
  gridTempF: number,
  roadElevM: number | null,
  gridElevM: number | null
): { tempF: number; deltaF: number } {
  if (roadElevM === null || gridElevM === null) {
    return { tempF: gridTempF, deltaF: 0 };
  }
  const diffFt = (roadElevM - gridElevM) * FEET_PER_METER;
  const deltaF = -LAPSE_RATE_F_PER_1000FT * (diffFt / 1000);
  return { tempF: gridTempF + deltaF, deltaF };
}

/**
 * Compute percent grade (slope) between the two ends of a road segment.
 * Skips bridges because DEM elevation samples river/gorge beds under the deck
 * rather than the bridge surface, which causes false steep-grade flags.
 */
export function roadGradePercent(road: Road, lookup: ElevationLookup): number {
  if (road.isBridge || road.points.length < 2) return 0;
  const start = road.points[0];
  const end = road.points[road.points.length - 1];
  const straightMeters = distanceMeters(start[0], start[1], end[0], end[1]);
  // Tiny segments (< 40m) can have noisy DEM elevation differences.
  if (straightMeters < 40) return 0;
  const e1 = lookup.elevationM(start[0], start[1]);
  const e2 = lookup.elevationM(end[0], end[1]);
  if (e1 === null || e2 === null) return 0;
  return (Math.abs(e2 - e1) / straightMeters) * 100;
}

/**
 * Fetch terrain elevation for road endpoints and the surrounding weather grid
 * points. Quantizes endpoints to keep API batches compact (<= ~500 coords).
 * Falls back cleanly if the elevation API is unreachable.
 */
export async function fetchRoadElevations(
  roads: Road[],
  centerLat: number,
  centerLon: number
): Promise<ElevationLookup> {
  const stepDeg = elevationStep(roads.length);

  const missing = new Map<string, { lat: number; lon: number }>();

  const queuePoint = (lat: number, lon: number, exact = false) => {
    const qLat = exact ? Number(lat.toFixed(2)) : quantize(lat, stepDeg);
    const qLon = exact ? Number(lon.toFixed(2)) : quantize(lon, stepDeg);
    const key = `${qLat},${qLon}`;
    if (!elevCache.has(key) && !missing.has(key)) {
      missing.set(key, { lat: qLat, lon: qLon });
    }
  };

  // Queue the 4 surrounding coarse weather-grid corners for lapse-rate baseline.
  const corners = surroundingGridCorners(centerLat, centerLon);
  for (const c of corners) queuePoint(c.lat, c.lon, true);

  // Queue start and end of each road (enough for average elevation + slope).
  for (const road of roads) {
    if (road.points.length === 0) continue;
    const first = road.points[0];
    const last = road.points[road.points.length - 1];
    queuePoint(first[0], first[1]);
    queuePoint(last[0], last[1]);
  }

  const toFetch = Array.from(missing.entries());
  if (toFetch.length > 0 && !isOpenMeteoRateLimited()) {
    const batches: (typeof toFetch)[] = [];
    for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
      batches.push(toFetch.slice(i, i + BATCH_SIZE));
    }
    // Fetch batches with bounded concurrency (2 at a time) for faster town loads
    // without hammering Open-Meteo rate limits.
    const CONCURRENCY = 2;
    let stopFetching = false;
    for (let i = 0; i < batches.length && !stopFetching; i += CONCURRENCY) {
      const slice = batches.slice(i, i + CONCURRENCY);
      await Promise.all(
        slice.map(async (batch) => {
          if (stopFetching) return;
          try {
            const lats = batch.map(([, p]) => p.lat).join(',');
            const lons = batch.map(([, p]) => p.lon).join(',');
            const res = await fetch(`${ELEVATION_API}?latitude=${lats}&longitude=${lons}`, {
              signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (res.status === 429) {
              markOpenMeteoRateLimited();
              stopFetching = true;
              return;
            }
            if (!res.ok) {
              stopFetching = true;
              return;
            }
            const json: { elevation?: number[] } = await res.json();
            if (!Array.isArray(json.elevation)) return;
            batch.forEach(([key], idx) => {
              const val = json.elevation?.[idx];
              if (typeof val === 'number' && Number.isFinite(val)) {
                elevCache.set(key, val);
              }
            });
          } catch {
            stopFetching = true;
          }
        })
      );
    }
  }

  return {
    elevationM(lat: number, lon: number): number | null {
      const key = `${quantize(lat, stepDeg)},${quantize(lon, stepDeg)}`;
      return elevCache.get(key) ?? null;
    },
    gridElevationM(lat: number, lon: number): number | null {
      const c = surroundingGridCorners(lat, lon);
      let sum = 0;
      let weight = 0;
      for (const corner of c) {
        const key = `${Number(corner.lat.toFixed(2))},${Number(corner.lon.toFixed(2))}`;
        const val = elevCache.get(key);
        if (val !== undefined) {
          sum += val * corner.weight;
          weight += corner.weight;
        }
      }
      return weight > 0.001 ? sum / weight : null;
    },
  };
}

/** Spacing of the height samples: wider apart for more roads, to keep requests down. */
export function elevationStep(roadCount: number): number {
  if (roadCount > 750) return 0.0045; // ~500 m
  if (roadCount > 350) return 0.003;
  return 0.002; // ~220 m
}

/** Fill in heights we already know (see geo/savedTowns.ts), so they aren't requested. */
export function primeElevations(step: number, cells: [row: number, col: number, meters: number][]): void {
  for (const [row, col, meters] of cells) {
    elevCache.set(`${quantize(row * step, step)},${quantize(col * step, step)}`, meters);
  }
}

function quantize(value: number, step: number): number {
  return Number((Math.round(value / step) * step).toFixed(4));
}

function surroundingGridCorners(lat: number, lon: number) {
  const nLon = normalizeUsLon(lon);
  const reg =
    FORECAST_REGIONS.find(
      (g) => lat >= g.latMin && lat <= g.latMax && nLon >= g.lonMin && nLon <= g.lonMax
    ) ?? FORECAST_REGIONS[0];
  const fr = (lat - reg.latMin) / reg.dLat;
  const fc = (nLon - reg.lonMin) / reg.dLon;
  const r0 = Math.floor(fr);
  const c0 = Math.floor(fc);
  const tr = fr - r0;
  const tc = fc - c0;
  const lat0 = reg.latMin + r0 * reg.dLat;
  const lat1 = lat0 + reg.dLat;
  const lon0 = reg.lonMin + c0 * reg.dLon;
  const lon1 = lon0 + reg.dLon;
  return [
    { lat: lat0, lon: lon0, weight: (1 - tr) * (1 - tc) },
    { lat: lat0, lon: lon1, weight: (1 - tr) * tc },
    { lat: lat1, lon: lon0, weight: tr * (1 - tc) },
    { lat: lat1, lon: lon1, weight: tr * tc },
  ];
}
