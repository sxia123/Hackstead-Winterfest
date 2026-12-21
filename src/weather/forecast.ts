// Hourly forecast for all 50 US states (+ DC) and all 13 Canadian provinces
// & territories on coarse regional grids from Open-Meteo (2 small batched
// requests), with automatic fallback to MET Norway Locationforecast if
// Open-Meteo is rate-limited or unreachable. Cached in localStorage for 1 hour.

import { isOnLand, normalizeUsLon } from '../geo/usLand';
import {
  buildAlignedUtcHours,
  fetchMetNoPoint,
  isOpenMeteoRateLimited,
  markOpenMeteoRateLimited,
} from './metNo';
import type { MetNoSeries } from './metNo';
import { iceRiskScore } from './risk';

export type RegionId = 'canada_north' | 'canada_south' | 'alaska' | 'conus' | 'hawaii';

export interface GridRegion {
  id: RegionId;
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
  dLat: number;
  dLon: number;
  rows: number;
  cols: number;
}

function makeRegion(
  id: RegionId,
  latMin: number,
  latMax: number,
  lonMin: number,
  lonMax: number,
  dLat: number,
  dLon: number
): GridRegion {
  return {
    id,
    latMin,
    latMax,
    lonMin,
    lonMax,
    dLat,
    dLon,
    rows: Math.round((latMax - latMin) / dLat) + 1,
    cols: Math.round((lonMax - lonMin) / dLon) + 1,
  };
}

// Ordered coarsest -> finest so fieldCanvas draws higher-resolution grids on
// top along the US-Canada border. Bounds cover all 50 US states + all 13
// Canadian provinces & territories including Ellesmere Island (83°N).
export const FORECAST_REGIONS: GridRegion[] = [
  makeRegion('canada_north', 60, 84, -144, -56, 4.0, 8.0),
  makeRegion('canada_south', 40, 60, -144, -52, 2.5, 4.0),
  makeRegion('alaska', 51, 71, -180, -130, 2.5, 5.0),
  makeRegion('conus', 24, 50, -125, -65, 2.0, 2.5),
  makeRegion('hawaii', 18.4, 22.6, -160.8, -154.2, 0.7, 0.825),
];

const FORECAST_HOURS = 48;
const CACHE_KEY = 'forecast-grid-v8';
const CACHE_MAX_AGE_MS = 60 * 60 * 1000;
const POINTS_PER_REQUEST = 200;

const FREEZING_CODES = new Set([56, 57, 66, 67]);

export type ForecastField =
  | 'tempF'
  | 'dewPointF'
  | 'precipIn'
  | 'snowIn'
  | 'snowTotalIn'
  | 'snowDepthIn'
  | 'windMph'
  | 'freezingRain'
  | 'iceRisk';

export interface RegionGridData {
  region: GridRegion;
  tempF: Float32Array[];
  dewPointF: Float32Array[];
  precipIn: Float32Array[];
  snowIn: Float32Array[];
  snowTotalIn: Float32Array[];
  snowDepthIn: Float32Array[];
  windMph: Float32Array[];
  freezingRain: Float32Array[];
  iceRisk: Float32Array[];
}

export interface Forecast {
  times: Date[];
  fetchedAt: number;
  regions: RegionGridData[];
}

export interface LoadResult {
  forecast: Forecast;
  stale: boolean;
}

interface CachedRegionPoints {
  id: RegionId;
  cells: number[];
  temp: number[][];
  dewPoint: number[][];
  precip: number[][];
  snowfall: number[][];
  snowDepthFt: number[][];
  code: number[][];
  windSpeed: number[][];
}

/** The map-wide forecast as downloaded, before risk is worked out. */
export interface CachedForecast {
  fetchedAt: number;
  times: string[];
  regions: CachedRegionPoints[];
}

export interface RegionCellQuery {
  regionIndex: number;
  cellIndex: number;
  lat: number;
  lon: number;
}

/** Land cells across CONUS, Alaska, and Hawaii (neighbors keep coastlines smooth). */
function allLandCells(): RegionCellQuery[] {
  const queries: RegionCellQuery[] = [];
  FORECAST_REGIONS.forEach((reg, regionIndex) => {
    for (let row = 0; row < reg.rows; row++) {
      for (let col = 0; col < reg.cols; col++) {
        const lat = reg.latMin + row * reg.dLat;
        const lon = reg.lonMin + col * reg.dLon;
        let nearLand = false;
        for (const dy of [-0.5, 0, 0.5]) {
          for (const dx of [-0.5, 0, 0.5]) {
            if (isOnLand(lat + dy * reg.dLat, lon + dx * reg.dLon)) nearLand = true;
          }
        }
        if (nearLand) {
          queries.push({
            regionIndex,
            cellIndex: row * reg.cols + col,
            lat,
            lon,
          });
        }
      }
    }
  });
  return queries;
}

export async function loadForecast(): Promise<LoadResult> {
  const cached = readCache();
  if (cached && Date.now() - cached.fetchedAt < CACHE_MAX_AGE_MS) {
    return { forecast: buildForecast(cached), stale: false };
  }
  try {
    const fresh = await fetchFreshForecast();
    writeCache(fresh);
    return { forecast: buildForecast(fresh), stale: false };
  } catch (err) {
    if (cached) return { forecast: buildForecast(cached), stale: true };
    throw err;
  }
}

async function fetchFreshForecast(): Promise<CachedForecast> {
  if (!isOpenMeteoRateLimited()) {
    try {
      return await fetchFromOpenMeteo();
    } catch (err) {
      console.warn('Open-Meteo unavailable, switching to MET Norway fallback:', err);
    }
  }
  return fetchFromMetNoFallback();
}

/**
 * Download the map-wide forecast. `requestPoints` can be swapped so
 * scripts/save-storm.mjs can ask for a past date on the very same grid.
 */
export async function fetchFromOpenMeteo(
  requestPoints: (chunk: RegionCellQuery[]) => Promise<OpenMeteoPoint[]> = requestChunk
): Promise<CachedForecast> {
  const cells = allLandCells();
  const chunks: RegionCellQuery[][] = [];
  for (let i = 0; i < cells.length; i += POINTS_PER_REQUEST) {
    chunks.push(cells.slice(i, i + POINTS_PER_REQUEST));
  }

  const responses = await Promise.all(chunks.map((chunk) => requestPoints(chunk)));
  const points = responses.flat();

  const regionBuckets: CachedRegionPoints[] = FORECAST_REGIONS.map((reg) => ({
    id: reg.id,
    cells: [],
    temp: [],
    dewPoint: [],
    precip: [],
    snowfall: [],
    snowDepthFt: [],
    code: [],
    windSpeed: [],
  }));

  cells.forEach((meta, i) => {
    const bucket = regionBuckets[meta.regionIndex];
    const p = points[i];
    bucket.cells.push(meta.cellIndex);
    bucket.temp.push(p.hourly.temperature_2m);
    bucket.dewPoint.push(p.hourly.dew_point_2m);
    bucket.precip.push(p.hourly.precipitation);
    bucket.snowfall.push(p.hourly.snowfall);
    bucket.snowDepthFt.push(p.hourly.snow_depth);
    bucket.code.push(p.hourly.weather_code);
    bucket.windSpeed.push(p.hourly.wind_speed_10m);
  });

  return {
    fetchedAt: Date.now(),
    times: points[0].hourly.time,
    regions: regionBuckets,
  };
}

export interface OpenMeteoPoint {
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

async function requestChunk(chunk: RegionCellQuery[]): Promise<OpenMeteoPoint[]> {
  const params = new URLSearchParams({
    latitude: chunk.map((c) => c.lat.toFixed(2)).join(','),
    longitude: chunk.map((c) => c.lon.toFixed(2)).join(','),
    hourly: [
      'temperature_2m',
      'dew_point_2m',
      'precipitation',
      'snowfall',
      'snow_depth',
      'weather_code',
      'wind_speed_10m',
    ].join(','),
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    timezone: 'GMT',
    forecast_hours: '52',
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (response.status === 429) {
    markOpenMeteoRateLimited();
  }
  if (!response.ok) throw new Error(`Open-Meteo returned ${response.status}`);
  const data: OpenMeteoPoint | OpenMeteoPoint[] = await response.json();
  return Array.isArray(data) ? data : [data];
}

interface AnchorSample {
  cellIndex: number;
  lat: number;
  lon: number;
  series: MetNoSeries;
}

/**
 * Backup overview forecast using MET Norway when Open-Meteo hits rate limits.
 * Samples ~55-65 evenly spaced anchor points across CONUS/AK/HI and fills the
 * remaining land cells by inverse-distance interpolation.
 */
async function fetchFromMetNoFallback(): Promise<CachedForecast> {
  const cells = allLandCells();
  const { utcMs, isoStrings } = buildAlignedUtcHours(FORECAST_HOURS + 2);
  const hourCount = utcMs.length;

  const anchorsToFetch = cells.filter((meta) => {
    const reg = FORECAST_REGIONS[meta.regionIndex];
    const row = Math.floor(meta.cellIndex / reg.cols);
    const col = meta.cellIndex % reg.cols;
    if (reg.id === 'hawaii') return row % 3 === 0 && col % 3 === 0;
    return row % 2 === 0 && col % 2 === 0;
  });

  const anchorsByRegion: AnchorSample[][] = FORECAST_REGIONS.map(() => []);
  const anchorByRegionCell = new Map<string, MetNoSeries>();

  const queue = [...anchorsToFetch];
  const workerCount = Math.min(10, queue.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (queue.length > 0) {
        const meta = queue.shift();
        if (!meta) return;
        try {
          const series = await fetchMetNoPoint(meta.lat, meta.lon, utcMs);
          if (!series) continue;
          anchorsByRegion[meta.regionIndex].push({
            cellIndex: meta.cellIndex,
            lat: meta.lat,
            lon: meta.lon,
            series,
          });
          anchorByRegionCell.set(`${meta.regionIndex}:${meta.cellIndex}`, series);
        } catch {
          // Skip individual point failures cleanly; neighbors interpolate the gap.
        }
      }
    })
  );

  if (anchorsByRegion[0].length === 0) {
    throw new Error('Both Open-Meteo and MET Norway fallback failed');
  }

  const regionBuckets: CachedRegionPoints[] = FORECAST_REGIONS.map((reg) => ({
    id: reg.id,
    cells: [],
    temp: [],
    dewPoint: [],
    precip: [],
    snowfall: [],
    snowDepthFt: [],
    code: [],
    windSpeed: [],
  }));

  const zeros = () => new Array<number>(hourCount).fill(0);

  for (const meta of cells) {
    const bucket = regionBuckets[meta.regionIndex];
    const exact = anchorByRegionCell.get(`${meta.regionIndex}:${meta.cellIndex}`);
    if (exact) {
      bucket.cells.push(meta.cellIndex);
      bucket.temp.push(exact.tempF);
      bucket.dewPoint.push(exact.dewPointF);
      bucket.precip.push(exact.precipIn);
      bucket.snowfall.push(exact.snowfallIn);
      bucket.snowDepthFt.push(zeros());
      bucket.code.push(exact.code);
      bucket.windSpeed.push(exact.windMph);
      continue;
    }

    const pool = anchorsByRegion[meta.regionIndex];
    const interp = interpolateAnchors(meta.lat, meta.lon, pool, hourCount);
    if (!interp) continue;
    bucket.cells.push(meta.cellIndex);
    bucket.temp.push(interp.tempF);
    bucket.dewPoint.push(interp.dewPointF);
    bucket.precip.push(interp.precipIn);
    bucket.snowfall.push(interp.snowfallIn);
    bucket.snowDepthFt.push(zeros());
    bucket.code.push(interp.code);
    bucket.windSpeed.push(interp.windMph);
  }

  return {
    fetchedAt: Date.now(),
    times: isoStrings,
    regions: regionBuckets,
  };
}

function interpolateAnchors(
  lat: number,
  lon: number,
  anchors: AnchorSample[],
  hours: number
): Omit<MetNoSeries, 'elevationM' | 'shortwaveWm2'> | null {
  if (anchors.length === 0) return null;
  const nearest = anchors
    .map((a) => ({
      a,
      d2: (a.lat - lat) ** 2 + ((a.lon - lon) * Math.cos((lat * Math.PI) / 180)) ** 2,
    }))
    .sort((x, y) => x.d2 - y.d2)
    .slice(0, 4);

  const weights = nearest.map((n) => 1 / Math.max(0.01, n.d2));
  const tempF = new Array<number>(hours);
  const dewPointF = new Array<number>(hours);
  const precipIn = new Array<number>(hours);
  const snowfallIn = new Array<number>(hours);
  const windMph = new Array<number>(hours);
  const code = new Array<number>(hours);

  const blendField = (pick: (s: MetNoSeries, h: number) => number, h: number): number => {
    let sum = 0;
    let wSum = 0;
    for (let i = 0; i < nearest.length; i++) {
      const v = pick(nearest[i].a.series, h);
      if (!Number.isFinite(v)) continue;
      sum += v * weights[i];
      wSum += weights[i];
    }
    return wSum > 0 ? sum / wSum : NaN;
  };

  for (let h = 0; h < hours; h++) {
    tempF[h] = blendField((s, idx) => s.tempF[idx], h);
    dewPointF[h] = blendField((s, idx) => s.dewPointF[idx], h);
    precipIn[h] = blendField((s, idx) => s.precipIn[idx], h) || 0;
    snowfallIn[h] = blendField((s, idx) => s.snowfallIn[idx], h) || 0;
    windMph[h] = blendField((s, idx) => s.windMph[idx], h) || 0;

    let freezeWeight = 0;
    let totalWeight = 0;
    for (let i = 0; i < nearest.length; i++) {
      const c = nearest[i].a.series.code[h];
      if (FREEZING_CODES.has(c)) freezeWeight += weights[i];
      totalWeight += weights[i];
    }
    code[h] = totalWeight > 0 && freezeWeight / totalWeight >= 0.35 ? 66 : nearest[0].a.series.code[h];
  }

  return { tempF, dewPointF, precipIn, snowfallIn, windMph, code };
}

/** Work out risk for every hour from `now` on. A storm replay passes the storm's start. */
export function buildForecast(raw: CachedForecast, now = Date.now()): Forecast {
  const timesMs = raw.times.map((iso) => Date.parse(`${iso}Z`));
  let start = 0;
  for (let i = 0; i < timesMs.length; i++) {
    if (timesMs[i] <= now) start = i;
  }
  const count = Math.min(FORECAST_HOURS, raw.times.length - start);
  const times = timesMs.slice(start, start + count).map((ms) => new Date(ms));

  const regions: RegionGridData[] = FORECAST_REGIONS.map((reg) => {
    const rawReg = raw.regions.find((r) => r.id === reg.id);
    const cellCount = reg.rows * reg.cols;
    const makeField = () =>
      Array.from({ length: count }, () => new Float32Array(cellCount).fill(NaN));
    const data: RegionGridData = {
      region: reg,
      tempF: makeField(),
      dewPointF: makeField(),
      precipIn: makeField(),
      snowIn: makeField(),
      snowTotalIn: makeField(),
      snowDepthIn: makeField(),
      windMph: makeField(),
      freezingRain: makeField(),
      iceRisk: makeField(),
    };

    if (!rawReg) return data;

    rawReg.cells.forEach((cell, p) => {
      let snowSoFar = 0;
      for (let h = 0; h < count; h++) {
        const src = start + h;
        const temp = num(rawReg.temp[p][src]);
        const dewPoint = num(rawReg.dewPoint?.[p]?.[src]);
        const wind = num(rawReg.windSpeed[p][src]);
        const snow = num(rawReg.snowfall[p][src]) || 0;
        const depthIn = num(rawReg.snowDepthFt[p][src]) * 12;
        const freezing = FREEZING_CODES.has(rawReg.code[p][src]) ? 1 : 0;

        if (h > 0) snowSoFar += snow;
        let recent = 0;
        for (let k = Math.max(0, src - 2); k <= src; k++) {
          recent += num(rawReg.precip[p][k]) || 0;
        }

        data.tempF[h][cell] = temp;
        data.dewPointF[h][cell] = dewPoint;
        data.precipIn[h][cell] = num(rawReg.precip[p][src]);
        data.snowIn[h][cell] = snow;
        data.snowTotalIn[h][cell] = snowSoFar;
        data.snowDepthIn[h][cell] = depthIn;
        data.windMph[h][cell] = wind;
        data.freezingRain[h][cell] = freezing;
        data.iceRisk[h][cell] = iceRiskScore({
          tempF: temp,
          dewPointF: dewPoint,
          windMph: wind,
          recentPrecipIn: recent,
          freezingRain: freezing === 1,
          snowDepthIn: depthIn || 0,
        });
      }
    });

    return data;
  });

  return { times, fetchedAt: raw.fetchedAt, regions };
}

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
    localStorage.removeItem('forecast-grid-v3');
    localStorage.removeItem('forecast-grid-v4');
    localStorage.removeItem('forecast-grid-v5');
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    // Storage full or blocked: skip caching.
  }
}

// ---------- Reading values ----------

export function regionForPoint(fc: Forecast, lat: number, lon: number): RegionGridData | null {
  const nLon = normalizeUsLon(lon);
  let best: RegionGridData | null = null;
  let bestCellArea = Infinity;
  for (const r of fc.regions) {
    const reg = r.region;
    if (lat < reg.latMin || lat > reg.latMax || nLon < reg.lonMin || nLon > reg.lonMax) continue;
    const area = reg.dLat * reg.dLon;
    if (area >= bestCellArea) continue;
    const probe = sampleRegionGrid(r.tempF[0], reg, lat, nLon);
    if (probe === probe) {
      best = r;
      bestCellArea = area;
    }
  }
  return best;
}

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

function sampleRegionFieldAtHour(
  grids: Float32Array[],
  region: GridRegion,
  hour: number,
  lat: number,
  lon: number
): number {
  const h0 = Math.max(0, Math.min(grids.length - 1, Math.floor(hour)));
  const h1 = Math.min(grids.length - 1, h0 + 1);
  const t = hour - h0;
  const v0 = sampleRegionGrid(grids[h0], region, lat, lon);
  if (t <= 0 || h0 === h1) return v0;
  const v1 = sampleRegionGrid(grids[h1], region, lat, lon);
  if (!(v0 === v0)) return v1;
  if (!(v1 === v1)) return v0;
  return v0 + (v1 - v0) * t;
}

export function sampleRegionGrid(
  values: Float32Array,
  region: GridRegion,
  lat: number,
  lon: number
): number {
  const fr = (lat - region.latMin) / region.dLat;
  const fc = (normalizeUsLon(lon) - region.lonMin) / region.dLon;
  return sampleAtRegion(values, region.rows, region.cols, fr, fc);
}

export function sampleAtRegion(
  values: Float32Array,
  rows: number,
  cols: number,
  fr: number,
  fc: number
): number {
  if (fr < 0 || fc < 0 || fr > rows - 1 || fc > cols - 1) return NaN;
  const r0 = Math.min(Math.floor(fr), rows - 2);
  const c0 = Math.min(Math.floor(fc), cols - 2);
  const tr = fr - r0;
  const tc = fc - c0;
  const i = r0 * cols + c0;
  const v00 = values[i];
  const v01 = values[i + 1];
  const v10 = values[i + cols];
  const v11 = values[i + cols + 1];
  const w00 = (1 - tr) * (1 - tc);
  const w01 = (1 - tr) * tc;
  const w10 = tr * (1 - tc);
  const w11 = tr * tc;
  let sum = 0;
  let weight = 0;
  if (v00 === v00) { sum += v00 * w00; weight += w00; }
  if (v01 === v01) { sum += v01 * w01; weight += w01; }
  if (v10 === v10) { sum += v10 * w10; weight += w10; }
  if (v11 === v11) { sum += v11 * w11; weight += w11; }
  return weight > 0.001 ? sum / weight : NaN;
}

export interface PointReport {
  tempF: number;
  dewPointF: number;
  windMph: number;
  recentPrecipIn: number;
  snowRateIn: number;
  snowTotalIn: number;
  snowDepthIn: number;
  freezingRain: boolean;
  iceRisk: number;
  shortwaveRadiationWm2?: number;
  soilTempF?: number;
  modelElevationM?: number;
  source?: 'local' | 'coarse';
}

export function pointReport(fc: Forecast, hour: number, lat: number, lon: number): PointReport {
  const regData = regionForPoint(fc, lat, lon);
  if (!regData) {
    return {
      tempF: NaN,
      dewPointF: NaN,
      windMph: NaN,
      recentPrecipIn: 0,
      snowRateIn: 0,
      snowTotalIn: 0,
      snowDepthIn: 0,
      freezingRain: false,
      iceRisk: NaN,
      source: 'coarse',
    };
  }
  const { region } = regData;
  const at = (field: ForecastField) =>
    sampleRegionFieldAtHour(regData[field], region, hour, lat, lon);
  const h = Math.max(0, Math.min(fc.times.length - 1, Math.round(hour)));
  let recent = 0;
  for (let k = Math.max(0, h - 2); k <= h; k++) {
    recent += sampleRegionGrid(regData.precipIn[k], region, lat, lon) || 0;
  }
  return {
    tempF: at('tempF'),
    dewPointF: at('dewPointF'),
    windMph: at('windMph'),
    recentPrecipIn: recent,
    snowRateIn: at('snowIn'),
    snowTotalIn: at('snowTotalIn'),
    snowDepthIn: at('snowDepthIn'),
    freezingRain: sampleRegionGrid(regData.freezingRain[h], region, lat, lon) >= 0.5,
    iceRisk: at('iceRisk'),
    source: 'coarse',
  };
}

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
  const regData = regionForPoint(fc, lat, lon);
  if (!regData) {
    const emptyNums = fc.times.map(() => NaN);
    const zeros = fc.times.map(() => 0);
    const falses = fc.times.map(() => false);
    return {
      times: fc.times,
      tempF: emptyNums,
      windMph: emptyNums,
      snowIn: zeros,
      snowDepthIn: zeros,
      freezingRain: falses,
      iceRisk: emptyNums,
    };
  }
  const each = (field: ForecastField) =>
    regData[field].map((grid) => sampleRegionGrid(grid, regData.region, lat, lon));
  return {
    times: fc.times,
    tempF: each('tempF'),
    windMph: each('windMph'),
    snowIn: each('snowIn').map((v) => v || 0),
    snowDepthIn: each('snowDepthIn').map((v) => v || 0),
    freezingRain: each('freezingRain').map((v) => v >= 0.5),
    iceRisk: each('iceRisk'),
  };
}
