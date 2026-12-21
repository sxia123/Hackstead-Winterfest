// High-resolution local town/county forecast fetched on demand from Open-Meteo,
// with automatic MET Norway fallback if Open-Meteo is rate-limited or unreachable.
//
// Why this matters:
//   The US overview map uses a coarse grid so a single page load stays inside
//   Open-Meteo free limits. When inspecting a town, county, or commute route, we
//   fetch a local 3x3 mini-grid (~2-8 km spacing) including solar shortwave
//   radiation, 0 cm soil temperature (cold soak / ground warmth), and terrain elevation.

import type { BoundingBox } from '../roads';
import { dedupeInflight } from '../ui/antiSpam';
import type { PointReport, PointSeries } from './forecast';
import {
  buildAlignedUtcHours,
  fetchMetNoPoint,
  isOpenMeteoRateLimited,
  markOpenMeteoRateLimited,
} from './metNo';
import type { MetNoSeries } from './metNo';
import { iceRiskScore } from './risk';

const FORECAST_HOURS = 48;
const TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 12;
const GRID_SIDE = 3;
export const LOCAL_FIELDS =
  'temperature_2m,dew_point_2m,precipitation,snowfall,snow_depth,weather_code,' +
  'wind_speed_10m,shortwave_radiation,soil_temperature_0cm';
const FREEZING_CODES = new Set([56, 57, 66, 67]);

export interface RawLocalPoint {
  elevation?: number;
  hourly: {
    time: string[];
    temperature_2m: (number | null)[];
    dew_point_2m: (number | null)[];
    precipitation: (number | null)[];
    snowfall: (number | null)[];
    snow_depth: (number | null)[];
    weather_code: (number | null)[];
    wind_speed_10m: (number | null)[];
    shortwave_radiation: (number | null)[];
    soil_temperature_0cm: (number | null)[];
  };
}

export interface LocalForecast {
  fetchedAt: number;
  south: number;
  north: number;
  west: number;
  east: number;
  rows: number;
  cols: number;
  times: Date[];
  /** Open-Meteo model terrain elevation (m) for each cell (length = rows * cols). */
  modelElevationM: Float32Array;
  tempF: Float32Array[];
  dewPointF: Float32Array[];
  precipIn: Float32Array[];
  recentPrecipIn: Float32Array[]; // precomputed 3-hour rolling precip sum
  snowIn: Float32Array[];
  snowTotalIn: Float32Array[];
  snowDepthIn: Float32Array[];
  windMph: Float32Array[];
  freezingRain: Float32Array[];
  shortwaveWm2: Float32Array[];
  soilTempF: Float32Array[];
  iceRisk: Float32Array[];
}

const memCache = new Map<string, LocalForecast>();

/** The 3x3 grid we ask about for `box`: its edges, and the 9 points row by row. */
export function localGrid(box: BoundingBox): BoundingBox & { lats: string[]; lons: string[] } {
  // Pad tiny boxes so the 3x3 grid spans at least ~0.04° (~4 km) across the area.
  const midLat = (box.south + box.north) / 2;
  const midLon = (box.west + box.east) / 2;
  const latSpan = Math.max(0.04, Math.min(1.2, box.north - box.south));
  const lonSpan = Math.max(0.05, Math.min(1.6, box.east - box.west));

  const south = roundCoord(midLat - latSpan / 2);
  const north = roundCoord(midLat + latSpan / 2);
  const west = roundCoord(midLon - lonSpan / 2);
  const east = roundCoord(midLon + lonSpan / 2);
  const lats: string[] = [];
  const lons: string[] = [];
  for (let r = 0; r < GRID_SIDE; r++) {
    const lat = south + ((north - south) * r) / (GRID_SIDE - 1);
    for (let c = 0; c < GRID_SIDE; c++) {
      const lon = west + ((east - west) * c) / (GRID_SIDE - 1);
      lats.push(lat.toFixed(4));
      lons.push(lon.toFixed(4));
    }
  }
  return { south, north, west, east, lats, lons };
}

/** Fetch a high-resolution 3x3 local forecast covering `box` (cached for 30 min). */
export async function fetchLocalForecast(box: BoundingBox): Promise<LocalForecast | null> {
  const { south, north, west, east, lats, lons } = localGrid(box);
  const key = `${south},${west},${north},${east}`;

  const hit = memCache.get(key);
  if (hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
    return hit;
  }

  return dedupeInflight(`local:${key}`, async () => {
    const rows = GRID_SIDE;
    const cols = GRID_SIDE;
    const params = new URLSearchParams({
      latitude: lats.join(','),
      longitude: lons.join(','),
      hourly: LOCAL_FIELDS,
      forecast_hours: String(FORECAST_HOURS),
      temperature_unit: 'fahrenheit',
      wind_speed_unit: 'mph',
      precipitation_unit: 'inch',
      timezone: 'GMT',
    });

    let points: RawLocalPoint[] | null = null;
    if (!isOpenMeteoRateLimited()) {
      try {
        const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 429) {
          markOpenMeteoRateLimited();
        } else if (res.ok) {
          const raw: RawLocalPoint | RawLocalPoint[] = await res.json();
          const list = Array.isArray(raw) ? raw : [raw];
          if (list.length === rows * cols && list[0]?.hourly?.time?.length) {
            points = list;
          }
        }
      } catch {
        // Fall through cleanly to MET Norway backup below.
      }
    }

    if (!points) {
      points = await fetchMetNoLocalGrid(south, north, west, east, rows, cols);
    }
    if (!points) return null;

    const built = buildLocalForecast(points, { south, north, west, east });
    if (memCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = memCache.keys().next().value;
      if (oldestKey) memCache.delete(oldestKey);
    }
    memCache.set(key, built);
    return built;
  });
}

/** Fallback local 3x3 grid via MET Norway using 4 corners + center (5 requests). */
async function fetchMetNoLocalGrid(
  south: number,
  north: number,
  west: number,
  east: number,
  rows: number,
  cols: number
): Promise<RawLocalPoint[] | null> {
  const { utcMs, isoStrings } = buildAlignedUtcHours(FORECAST_HOURS);
  const midLat = (south + north) / 2;
  const midLon = (west + east) / 2;
  const sampleCoords: [number, number][] = [
    [south, west], // cell 0 (SW)
    [south, east], // cell 2 (SE)
    [midLat, midLon], // cell 4 (Center)
    [north, west], // cell 6 (NW)
    [north, east], // cell 8 (NE)
  ];

  const fetched = await Promise.all(
    sampleCoords.map(([la, lo]) => fetchMetNoPoint(la, lo, utcMs).catch(() => null))
  );
  const center = fetched[2];
  if (!center) return null;

  const sw = fetched[0] ?? center;
  const se = fetched[1] ?? center;
  const nw = fetched[3] ?? center;
  const ne = fetched[4] ?? center;

  const avgSeries = (a: MetNoSeries, b: MetNoSeries): MetNoSeries => {
    const avgArr = (x: number[], y: number[]) => x.map((v, i) => (v + y[i]) / 2);
    return {
      elevationM:
        Number.isFinite(a.elevationM) && Number.isFinite(b.elevationM)
          ? (a.elevationM + b.elevationM) / 2
          : center.elevationM,
      tempF: avgArr(a.tempF, b.tempF),
      dewPointF: avgArr(a.dewPointF, b.dewPointF),
      precipIn: avgArr(a.precipIn, b.precipIn),
      snowfallIn: avgArr(a.snowfallIn, b.snowfallIn),
      windMph: avgArr(a.windMph, b.windMph),
      shortwaveWm2: avgArr(a.shortwaveWm2, b.shortwaveWm2),
      code: a.code.map((c, i) => (FREEZING_CODES.has(c) ? c : b.code[i])),
    };
  };

  // Fill 3x3 row-major cells (0..8).
  const gridSeries: MetNoSeries[] = [
    sw,
    avgSeries(sw, se),
    se,
    avgSeries(sw, nw),
    center,
    avgSeries(se, ne),
    nw,
    avgSeries(nw, ne),
    ne,
  ];

  if (rows * cols !== 9) return null;
  const zeros = new Array<number>(isoStrings.length).fill(0);
  const nulls = new Array<number | null>(isoStrings.length).fill(null);

  return gridSeries.map((s) => ({
    elevation: Number.isFinite(s.elevationM) ? s.elevationM : undefined,
    hourly: {
      time: isoStrings,
      temperature_2m: s.tempF,
      dew_point_2m: s.dewPointF,
      precipitation: s.precipIn,
      snowfall: s.snowfallIn,
      snow_depth: zeros,
      weather_code: s.code,
      wind_speed_10m: s.windMph,
      shortwave_radiation: s.shortwaveWm2,
      soil_temperature_0cm: nulls,
    },
  }));
}

/** Fetch a high-resolution local forecast centered on a single spot (~5 km box). */
export function fetchSpotLocalForecast(lat: number, lon: number): Promise<LocalForecast | null> {
  return fetchLocalForecast({
    south: lat - 0.02,
    north: lat + 0.02,
    west: lon - 0.025,
    east: lon + 0.025,
  });
}

/** Check whether (lat, lon) lies within (or closely near) a loaded local forecast box. */
export function coversPoint(local: LocalForecast, lat: number, lon: number): boolean {
  const latPad = Math.max(0.03, (local.north - local.south) * 0.25);
  const lonPad = Math.max(0.04, (local.east - local.west) * 0.25);
  return (
    lat >= local.south - latPad &&
    lat <= local.north + latPad &&
    lon >= local.west - lonPad &&
    lon <= local.east + lonPad
  );
}

/** Zero-allocation bilinear + time-interpolated sampling from the local mini-grid. */
export function sampleLocalReport(
  local: LocalForecast,
  hour: number,
  lat: number,
  lon: number
): PointReport {
  const maxH = local.times.length - 1;
  const clampedH = Math.max(0, Math.min(maxH, hour));
  const h0 = Math.floor(clampedH);
  const h1 = Math.min(maxH, h0 + 1);
  const t = clampedH - h0;
  const hr = Math.round(clampedH);

  // Compute bilinear cell indices & weights ONCE for all fields.
  const fr = clamp(
    ((lat - local.south) / Math.max(0.0001, local.north - local.south)) * (local.rows - 1),
    0,
    local.rows - 1
  );
  const fc = clamp(
    ((lon - local.west) / Math.max(0.0001, local.east - local.west)) * (local.cols - 1),
    0,
    local.cols - 1
  );
  const r0 = Math.min(Math.floor(fr), local.rows - 2);
  const c0 = Math.min(Math.floor(fc), local.cols - 2);
  const tr = fr - r0;
  const tc = fc - c0;
  const idx = r0 * local.cols + c0;
  const i00 = idx;
  const i01 = idx + 1;
  const i10 = idx + local.cols;
  const i11 = idx + local.cols + 1;
  const w00 = (1 - tr) * (1 - tc);
  const w01 = (1 - tr) * tc;
  const w10 = tr * (1 - tc);
  const w11 = tr * tc;

  const sampleGridW = (arr: Float32Array): number => {
    const v00 = arr[i00];
    const v01 = arr[i01];
    const v10 = arr[i10];
    const v11 = arr[i11];
    let sum = 0;
    let w = 0;
    if (v00 === v00) { sum += v00 * w00; w += w00; }
    if (v01 === v01) { sum += v01 * w01; w += w01; }
    if (v10 === v10) { sum += v10 * w10; w += w10; }
    if (v11 === v11) { sum += v11 * w11; w += w11; }
    return w > 0.001 ? sum / w : NaN;
  };

  const at = (series: Float32Array[]): number => {
    const v0 = sampleGridW(series[h0]);
    if (t <= 0 || h0 === h1) return v0;
    const v1 = sampleGridW(series[h1]);
    if (!(v0 === v0)) return v1;
    if (!(v1 === v1)) return v0;
    return v0 + (v1 - v0) * t;
  };

  const modelElev = sampleGridW(local.modelElevationM);

  return {
    tempF: at(local.tempF),
    dewPointF: at(local.dewPointF),
    windMph: at(local.windMph),
    recentPrecipIn: sampleGridW(local.recentPrecipIn[hr]) || 0,
    snowRateIn: at(local.snowIn) || 0,
    snowTotalIn: at(local.snowTotalIn) || 0,
    snowDepthIn: at(local.snowDepthIn) || 0,
    freezingRain: sampleGridW(local.freezingRain[hr]) >= 0.5,
    iceRisk: at(local.iceRisk) || 0,
    shortwaveRadiationWm2: at(local.shortwaveWm2),
    soilTempF: at(local.soilTempF),
    modelElevationM: Number.isFinite(modelElev) ? modelElev : undefined,
    source: 'local',
  };
}

/** Build a 48-hour PointSeries at (lat, lon) from the high-resolution local forecast. */
export function localPointSeries(local: LocalForecast, lat: number, lon: number): PointSeries {
  const n = local.times.length;
  const tempF: number[] = new Array(n);
  const windMph: number[] = new Array(n);
  const snowIn: number[] = new Array(n);
  const snowDepthIn: number[] = new Array(n);
  const freezingRain: boolean[] = new Array(n);
  const iceRisk: number[] = new Array(n);

  for (let h = 0; h < n; h++) {
    const r = sampleLocalReport(local, h, lat, lon);
    tempF[h] = r.tempF;
    windMph[h] = r.windMph;
    snowIn[h] = r.snowRateIn || 0;
    snowDepthIn[h] = r.snowDepthIn || 0;
    freezingRain[h] = r.freezingRain;
    iceRisk[h] = r.iceRisk;
  }

  return { times: local.times, tempF, windMph, snowIn, snowDepthIn, freezingRain, iceRisk };
}

/** Work out risk for every hour from `now` on. A storm replay passes the storm's start. */
export function buildLocalForecast(
  points: RawLocalPoint[],
  { south, north, west, east }: BoundingBox,
  now = Date.now()
): LocalForecast {
  const rows = GRID_SIDE;
  const cols = GRID_SIDE;
  const allTimes = points[0].hourly.time.map((t) => new Date(t + 'Z'));
  const currentHour = new Date(now);
  currentHour.setUTCMinutes(0, 0, 0);
  let first = allTimes.findIndex((t) => t.getTime() >= currentHour.getTime());
  if (first < 0) first = 0;
  const times = allTimes.slice(first);
  const hours = times.length;
  const size = rows * cols;

  const emptyGrids = () => Array.from({ length: hours }, () => new Float32Array(size).fill(NaN));

  const fc: LocalForecast = {
    fetchedAt: Date.now(),
    south,
    north,
    west,
    east,
    rows,
    cols,
    times,
    modelElevationM: new Float32Array(size).fill(NaN),
    tempF: emptyGrids(),
    dewPointF: emptyGrids(),
    precipIn: emptyGrids(),
    recentPrecipIn: emptyGrids(),
    snowIn: emptyGrids(),
    snowTotalIn: emptyGrids(),
    snowDepthIn: emptyGrids(),
    windMph: emptyGrids(),
    freezingRain: emptyGrids(),
    shortwaveWm2: emptyGrids(),
    soilTempF: emptyGrids(),
    iceRisk: emptyGrids(),
  };

  points.forEach((pt, cell) => {
    fc.modelElevationM[cell] =
      typeof pt.elevation === 'number' && Number.isFinite(pt.elevation) ? pt.elevation : NaN;
    const hr = pt.hourly;
    let snowSoFar = 0;
    for (let h = 0; h < hours; h++) {
      const src = h + first;
      const temp = toNum(hr.temperature_2m?.[src]);
      const dew = toNum(hr.dew_point_2m?.[src]);
      const precip = toNum(hr.precipitation?.[src]) || 0;
      const snow = toNum(hr.snowfall?.[src]) || 0;
      const depthIn = (toNum(hr.snow_depth?.[src]) || 0) * 12; // Open-Meteo snow_depth is in feet
      const wind = toNum(hr.wind_speed_10m?.[src]);
      const code = hr.weather_code?.[src] ?? -1;
      const freezing = FREEZING_CODES.has(code) ? 1 : 0;
      const rad = toNum(hr.shortwave_radiation?.[src]);
      const soil = toNum(hr.soil_temperature_0cm?.[src]);

      if (h > 0) snowSoFar += snow;
      let recent = 0;
      for (let k = Math.max(0, src - 2); k <= src; k++) {
        recent += toNum(hr.precipitation?.[k]) || 0;
      }

      fc.tempF[h][cell] = temp;
      fc.dewPointF[h][cell] = dew;
      fc.precipIn[h][cell] = precip;
      fc.recentPrecipIn[h][cell] = recent;
      fc.snowIn[h][cell] = snow;
      fc.snowTotalIn[h][cell] = snowSoFar;
      fc.snowDepthIn[h][cell] = depthIn;
      fc.windMph[h][cell] = wind;
      fc.freezingRain[h][cell] = freezing;
      fc.shortwaveWm2[h][cell] = rad;
      fc.soilTempF[h][cell] = soil;
      fc.iceRisk[h][cell] = iceRiskScore({
        tempF: temp,
        dewPointF: dew,
        windMph: wind,
        recentPrecipIn: recent,
        freezingRain: freezing === 1,
        snowDepthIn: depthIn,
        shortwaveRadiationWm2: rad,
        soilTempF: soil,
      });
    }
  });

  return fc;
}

function toNum(v: number | null | undefined): number {
  return v === null || v === undefined ? NaN : v;
}

function roundCoord(n: number): number {
  return Number(n.toFixed(2));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
