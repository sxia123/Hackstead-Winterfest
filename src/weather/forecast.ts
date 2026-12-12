// Hourly forecast for the whole lower 48 on a coarse grid, from Open-Meteo.
//
// Why a coarse grid: Open-Meteo's free tier allows 600 calls a minute and
// 10,000 a day, and a request for many places may count as one call per
// place. ~400 points every 1.5° of latitude by 2° of longitude (~170 km)
// keeps one page load well inside that. The map smooths between points.
// Town-level detail (2 km grid + elevation) is a later step.
//
// The result is cached in the browser for an hour (localStorage), and the
// last forecast is reused if the network is down.

import { isOnLand } from '../geo/usLand';
import { iceRiskScore } from './risk';

export const GRID = {
  latMin: 24,
  latMax: 49.5,
  lonMin: -125,
  lonMax: -67,
  dLat: 1.5,
  dLon: 2,
} as const;
export const GRID_ROWS = Math.round((GRID.latMax - GRID.latMin) / GRID.dLat) + 1;
export const GRID_COLS = Math.round((GRID.lonMax - GRID.lonMin) / GRID.dLon) + 1;

const FORECAST_HOURS = 48;
// Bump the version whenever the saved shape changes, so old copies are ignored.
const CACHE_KEY = 'forecast-grid-v3';
const CACHE_MAX_AGE_MS = 60 * 60 * 1000; // one hour
const POINTS_PER_REQUEST = 200;

// WMO weather codes for freezing drizzle (56, 57) and freezing rain (66, 67).
// Freezing rain is rain that freezes on contact: the worst case for roads
// and power lines.
const FREEZING_CODES = new Set([56, 57, 66, 67]);

/**
 * Forecast values on the grid. Each field is a list with one entry per
 * hour; each entry holds a value per grid cell (index row * GRID_COLS + col).
 * Cells over ocean or outside the US hold NaN ("no data").
 */
export interface Forecast {
  times: Date[]; // start of each hour; times[0] is the current hour
  fetchedAt: number;
  tempF: Float32Array[];
  dewPointF: Float32Array[];
  precipIn: Float32Array[]; // rain + melted snow during that hour, inches
  snowIn: Float32Array[]; // new snow during that hour, inches
  snowTotalIn: Float32Array[]; // new snow from now up to that hour, inches
  snowDepthIn: Float32Array[]; // snow on the ground, inches
  windMph: Float32Array[];
  freezingRain: Float32Array[]; // 1 = freezing rain/drizzle that hour, 0 = no
  iceRisk: Float32Array[]; // 0..1, see risk.ts
}

export type ForecastField = Exclude<keyof Forecast, 'times' | 'fetchedAt'>;

export interface LoadResult {
  forecast: Forecast;
  stale: boolean; // true if we fell back to an old cached copy
}

// What we keep in localStorage: the raw numbers per grid point.
interface CachedForecast {
  fetchedAt: number;
  cells: number[]; // grid cell index of each point
  times: string[]; // ISO hours in UTC, e.g. "2026-12-06T18:00"
  temp: number[][]; // [point][hour]
  dewPoint: number[][];
  precip: number[][];
  snowfall: number[][]; // inches
  snowDepthFt: number[][]; // Open-Meteo gives snow depth in FEET
  code: number[][]; // WMO weather code
  windSpeed: number[][];
}

/** Grid cells on or next to land (neighbors keep coastlines smooth). */
function landCells(): { index: number; lat: number; lon: number }[] {
  const cells = [];
  for (let row = 0; row < GRID_ROWS; row++) {
    for (let col = 0; col < GRID_COLS; col++) {
      const lat = GRID.latMin + row * GRID.dLat;
      const lon = GRID.lonMin + col * GRID.dLon;
      let nearLand = false;
      for (const dy of [-0.5, 0, 0.5]) {
        for (const dx of [-0.5, 0, 0.5]) {
          if (isOnLand(lat + dy * GRID.dLat, lon + dx * GRID.dLon)) nearLand = true;
        }
      }
      if (nearLand) cells.push({ index: row * GRID_COLS + col, lat, lon });
    }
  }
  return cells;
}

export async function loadForecast(): Promise<LoadResult> {
  const cached = readCache();
  if (cached && Date.now() - cached.fetchedAt < CACHE_MAX_AGE_MS) {
    return { forecast: buildForecast(cached), stale: false };
  }
  try {
    const fresh = await fetchFromOpenMeteo();
    writeCache(fresh);
    return { forecast: buildForecast(fresh), stale: false };
  } catch (err) {
    // Offline or Open-Meteo is down: use the last forecast we have, if any.
    if (cached) return { forecast: buildForecast(cached), stale: true };
    throw err;
  }
}

async function fetchFromOpenMeteo(): Promise<CachedForecast> {
  const cells = landCells();
  const chunks: (typeof cells)[] = [];
  for (let i = 0; i < cells.length; i += POINTS_PER_REQUEST) {
    chunks.push(cells.slice(i, i + POINTS_PER_REQUEST));
  }

  const responses = await Promise.all(chunks.map(requestChunk));
  const points = responses.flat();

  return {
    fetchedAt: Date.now(),
    cells: cells.map((c) => c.index),
    times: points[0].hourly.time,
    temp: points.map((p) => p.hourly.temperature_2m),
    dewPoint: points.map((p) => p.hourly.dew_point_2m),
    precip: points.map((p) => p.hourly.precipitation),
    snowfall: points.map((p) => p.hourly.snowfall),
    snowDepthFt: points.map((p) => p.hourly.snow_depth),
    code: points.map((p) => p.hourly.weather_code),
    windSpeed: points.map((p) => p.hourly.wind_speed_10m),
  };
}

interface OpenMeteoPoint {
  hourly: {
    time: string[];
    temperature_2m: number[];
    dew_point_2m: number[];
    precipitation: number[];
    snowfall: number[];
    snow_depth: number[];
    weather_code: number[];
    wind_speed_10m: number[];
  };
}

async function requestChunk(
  cells: { lat: number; lon: number }[]
): Promise<OpenMeteoPoint[]> {
  const params = new URLSearchParams({
    latitude: cells.map((c) => c.lat.toFixed(2)).join(','),
    longitude: cells.map((c) => c.lon.toFixed(2)).join(','),
    hourly: 'temperature_2m,dew_point_2m,precipitation,snowfall,snow_depth,weather_code,wind_speed_10m',
    forecast_hours: String(FORECAST_HOURS),
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch', // also makes snowfall inches (snow depth stays in feet)
    timezone: 'GMT',
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (!response.ok) throw new Error(`Open-Meteo returned ${response.status}`);
  const json: OpenMeteoPoint | OpenMeteoPoint[] = await response.json();
  // One place comes back as an object; several come back as a list.
  return Array.isArray(json) ? json : [json];
}

/** Turn cached raw numbers into per-hour grids the map can draw quickly. */
function buildForecast(raw: CachedForecast): Forecast {
  // Skip hours that are already over (the cache can be up to an hour old).
  const allTimes = raw.times.map((t) => new Date(t + 'Z'));
  const currentHour = new Date();
  currentHour.setUTCMinutes(0, 0, 0);
  let first = allTimes.findIndex((t) => t.getTime() >= currentHour.getTime());
  if (first < 0) first = allTimes.length - 1;
  const times = allTimes.slice(first);

  const size = GRID_ROWS * GRID_COLS;
  const emptyGrids = () => times.map(() => new Float32Array(size).fill(NaN));
  const fc: Forecast = {
    times,
    fetchedAt: raw.fetchedAt,
    tempF: emptyGrids(),
    dewPointF: emptyGrids(),
    precipIn: emptyGrids(),
    snowIn: emptyGrids(),
    snowTotalIn: emptyGrids(),
    snowDepthIn: emptyGrids(),
    windMph: emptyGrids(),
    freezingRain: emptyGrids(),
    iceRisk: emptyGrids(),
  };

  raw.cells.forEach((cell, p) => {
    let snowSoFar = 0;
    for (let h = 0; h < times.length; h++) {
      const src = h + first; // hour index in the raw arrays
      const temp = num(raw.temp[p][src]);
      const dewPoint = num(raw.dewPoint?.[p]?.[src]);
      const wind = num(raw.windSpeed[p][src]);
      const snow = num(raw.snowfall[p][src]) || 0;
      const depthIn = num(raw.snowDepthFt[p][src]) * 12;
      const freezing = FREEZING_CODES.has(raw.code[p][src]) ? 1 : 0;

      // Each hour's value covers the hour BEFORE that time, so the snow
      // that falls "from now on" starts counting at hour 1.
      if (h > 0) snowSoFar += snow;

      // Rain/snow in this hour and the 2 hours before it.
      let recent = 0;
      for (let k = Math.max(0, src - 2); k <= src; k++) recent += num(raw.precip[p][k]) || 0;

      fc.tempF[h][cell] = temp;
      fc.dewPointF[h][cell] = dewPoint;
      fc.precipIn[h][cell] = num(raw.precip[p][src]);
      fc.snowIn[h][cell] = snow;
      fc.snowTotalIn[h][cell] = snowSoFar;
      fc.snowDepthIn[h][cell] = depthIn;
      fc.windMph[h][cell] = wind;
      fc.freezingRain[h][cell] = freezing;
      fc.iceRisk[h][cell] = iceRiskScore({
        tempF: temp,
        dewPointF: dewPoint,
        windMph: wind,
        recentPrecipIn: recent,
        freezingRain: freezing === 1,
        snowDepthIn: depthIn || 0,
      });
    }
  });
  return fc;
}

// Open-Meteo uses null for missing values; we use NaN.
function num(value: number | null | undefined): number {
  return value === null || value === undefined ? NaN : value;
}

function readCache(): CachedForecast | null {
  try {
    const text = localStorage.getItem(CACHE_KEY);
    return text ? (JSON.parse(text) as CachedForecast) : null;
  } catch {
    return null;
  }
}

function writeCache(data: CachedForecast): void {
  try {
    localStorage.removeItem('forecast-grid-v1');
    localStorage.removeItem('forecast-grid-v2');
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    // Storage full or blocked (private browsing): just skip caching.
  }
}

// ---------- Reading values ----------

/**
 * Blend two neighbouring hours so the timeline can move smoothly between
 * them (hour 3.5 = halfway between hour 3 and hour 4).
 * Pass an optional reusable `out` buffer to avoid per-frame allocations.
 */
export function blendHours(
  grids: Float32Array[],
  hour: number,
  out?: Float32Array
): Float32Array {
  const h0 = Math.max(0, Math.min(grids.length - 1, Math.floor(hour)));
  const h1 = Math.min(grids.length - 1, h0 + 1);
  const t = hour - h0;
  if (t <= 0 || h0 === h1) return grids[h0];
  const a = grids[h0];
  const b = grids[h1];
  const target = out && out.length === a.length ? out : new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) target[i] = a[i] + (b[i] - a[i]) * t;
  return target;
}

/** Sample a single point at a fractional hour without allocating full-grid arrays. */
function sampleFieldAtHour(
  grids: Float32Array[],
  hour: number,
  lat: number,
  lon: number
): number {
  const h0 = Math.max(0, Math.min(grids.length - 1, Math.floor(hour)));
  const h1 = Math.min(grids.length - 1, h0 + 1);
  const t = hour - h0;
  const v0 = sampleGrid(grids[h0], lat, lon);
  if (t <= 0 || h0 === h1) return v0;
  const v1 = sampleGrid(grids[h1], lat, lon);
  if (!(v0 === v0)) return v1;
  if (!(v1 === v1)) return v0;
  return v0 + (v1 - v0) * t;
}

/**
 * Value at a lat/lon, smoothly mixed from the 4 surrounding grid points
 * ("bilinear interpolation"). Points with no data are left out of the mix.
 */
export function sampleGrid(values: Float32Array, lat: number, lon: number): number {
  const fr = (lat - GRID.latMin) / GRID.dLat;
  const fc = (lon - GRID.lonMin) / GRID.dLon;
  return sampleAt(values, fr, fc);
}

/** Same as sampleGrid but with grid row/column positions already worked out. */
export function sampleAt(values: Float32Array, fr: number, fc: number): number {
  if (fr < 0 || fc < 0 || fr > GRID_ROWS - 1 || fc > GRID_COLS - 1) return NaN;
  const r0 = Math.min(Math.floor(fr), GRID_ROWS - 2);
  const c0 = Math.min(Math.floor(fc), GRID_COLS - 2);
  const tr = fr - r0;
  const tc = fc - c0;
  const i = r0 * GRID_COLS + c0;
  const v00 = values[i];
  const v01 = values[i + 1];
  const v10 = values[i + GRID_COLS];
  const v11 = values[i + GRID_COLS + 1];
  const w00 = (1 - tr) * (1 - tc);
  const w01 = (1 - tr) * tc;
  const w10 = tr * (1 - tc);
  const w11 = tr * tc;
  let sum = 0;
  let weight = 0;
  if (v00 === v00) { sum += v00 * w00; weight += w00; } // (x === x) is false only for NaN
  if (v01 === v01) { sum += v01 * w01; weight += w01; }
  if (v10 === v10) { sum += v10 * w10; weight += w10; }
  if (v11 === v11) { sum += v11 * w11; weight += w11; }
  return weight > 0.001 ? sum / weight : NaN;
}

/** Everything we know about one spot at one (possibly fractional) hour. */
export interface PointReport {
  tempF: number;
  dewPointF: number;
  windMph: number;
  recentPrecipIn: number;
  snowRateIn: number; // snow falling this hour, inches
  snowTotalIn: number; // new snow from now until this hour
  snowDepthIn: number;
  freezingRain: boolean;
  iceRisk: number;
  shortwaveRadiationWm2?: number;
  soilTempF?: number;
  modelElevationM?: number;
  source?: 'local' | 'coarse';
}

export function pointReport(fc: Forecast, hour: number, lat: number, lon: number): PointReport {
  const at = (field: ForecastField) => sampleFieldAtHour(fc[field], hour, lat, lon);
  const h = Math.max(0, Math.min(fc.times.length - 1, Math.round(hour)));
  let recent = 0;
  for (let k = Math.max(0, h - 2); k <= h; k++) {
    recent += sampleGrid(fc.precipIn[k], lat, lon) || 0;
  }
  return {
    tempF: at('tempF'),
    dewPointF: at('dewPointF'),
    windMph: at('windMph'),
    recentPrecipIn: recent,
    snowRateIn: at('snowIn'),
    snowTotalIn: at('snowTotalIn'),
    snowDepthIn: at('snowDepthIn'),
    freezingRain: sampleGrid(fc.freezingRain[h], lat, lon) >= 0.5,
    iceRisk: at('iceRisk'),
    source: 'coarse',
  };
}

/** One spot, every hour of the forecast (used by the "What should I do?" guide). */
export interface PointSeries {
  times: Date[];
  tempF: number[];
  windMph: number[];
  snowIn: number[];
  snowDepthIn: number[];
  freezingRain: boolean[];
  iceRisk: number[];
}

export function pointSeries(fc: Forecast, lat: number, lon: number): PointSeries {
  const each = (field: ForecastField) => fc[field].map((grid) => sampleGrid(grid, lat, lon));
  return {
    times: fc.times,
    tempF: each('tempF'),
    windMph: each('windMph'),
    snowIn: each('snowIn').map((v) => v || 0),
    snowDepthIn: each('snowDepthIn').map((v) => v || 0),
    // The map blends nearby grid points; call it freezing rain if the
    // nearby points mostly agree.
    freezingRain: each('freezingRain').map((v) => v >= 0.5),
    iceRisk: each('iceRisk'),
  };
}
