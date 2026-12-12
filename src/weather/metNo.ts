// Shared MET Norway (Locationforecast 2.0) fallback provider and Open-Meteo
// rate-limit cooldown tracker. Used automatically whenever Open-Meteo hits its
// daily free quota (HTTP 429) or fails, keeping forecasts live across all 50 US states.

const MET_NO_API = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const MET_TIMEOUT_MS = 8000;
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes before retrying Open-Meteo

let openMeteoBlockedUntil = 0;

export function isOpenMeteoRateLimited(): boolean {
  return Date.now() < openMeteoBlockedUntil;
}

export function markOpenMeteoRateLimited(): void {
  openMeteoBlockedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
}

export interface MetNoSeries {
  elevationM: number;
  tempF: number[];
  dewPointF: number[];
  precipIn: number[];
  snowfallIn: number[];
  code: number[];
  windMph: number[];
  shortwaveWm2: number[];
}

interface MetNoEntry {
  time: string;
  data?: {
    instant?: {
      details?: {
        air_temperature?: number;
        relative_humidity?: number;
        wind_speed?: number;
        cloud_area_fraction?: number;
      };
    };
    next_1_hours?: {
      summary?: { symbol_code?: string };
      details?: { precipitation_amount?: number };
    };
    next_6_hours?: {
      summary?: { symbol_code?: string };
      details?: { precipitation_amount?: number };
    };
  };
}

interface MetNoResponse {
  geometry?: { coordinates?: number[] };
  properties?: { timeseries?: MetNoEntry[] };
}

/** Build `count` aligned hourly UTC timestamps (and Open-Meteo-style strings) starting at current UTC hour. */
export function buildAlignedUtcHours(count: number): {
  utcMs: number[];
  isoStrings: string[];
} {
  const now = new Date();
  now.setUTCMinutes(0, 0, 0);
  const startMs = now.getTime();
  const utcMs: number[] = new Array(count);
  const isoStrings: string[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const ms = startMs + i * 3600_000;
    utcMs[i] = ms;
    // Match Open-Meteo format ("YYYY-MM-DDTHH:00") so Date.parse(`${iso}Z`) works uniformly.
    isoStrings[i] = new Date(ms).toISOString().slice(0, 16);
  }
  return { utcMs, isoStrings };
}

/** Fetch hourly winter-weather series from MET Norway aligned to `targetUtcMs`. */
export async function fetchMetNoPoint(
  lat: number,
  lon: number,
  targetUtcMs: number[]
): Promise<MetNoSeries | null> {
  const url = `${MET_NO_API}?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(MET_TIMEOUT_MS) });
  if (!res.ok) return null;

  const json: MetNoResponse = await res.json();
  const series = json.properties?.timeseries;
  if (!Array.isArray(series) || series.length === 0) return null;

  const parsed = series
    .map((entry) => ({ ms: Date.parse(entry.time), entry }))
    .filter((item) => Number.isFinite(item.ms));
  if (parsed.length === 0) return null;

  const elev = json.geometry?.coordinates?.[2];
  const elevationM = typeof elev === 'number' && Number.isFinite(elev) ? elev : NaN;

  const n = targetUtcMs.length;
  const tempF = new Array<number>(n);
  const dewPointF = new Array<number>(n);
  const precipIn = new Array<number>(n);
  const snowfallIn = new Array<number>(n);
  const code = new Array<number>(n);
  const windMph = new Array<number>(n);
  const shortwaveWm2 = new Array<number>(n);

  let cursor = 0;
  for (let h = 0; h < n; h++) {
    const target = targetUtcMs[h];
    while (cursor + 1 < parsed.length && parsed[cursor + 1].ms <= target) {
      cursor++;
    }
    // Choose nearest entry (1-hourly data matches exact UTC hours up to ~55h out).
    let idx = cursor;
    if (
      cursor + 1 < parsed.length &&
      Math.abs(parsed[cursor + 1].ms - target) < Math.abs(target - parsed[cursor].ms)
    ) {
      idx = cursor + 1;
    }

    const d = parsed[idx].entry.data;
    const instant = d?.instant?.details;
    const tempC = finiteOr(instant?.air_temperature, NaN);
    const rh = finiteOr(instant?.relative_humidity, NaN);
    const windMs = finiteOr(instant?.wind_speed, 0);
    const cloudPct = finiteOr(instant?.cloud_area_fraction, 50);

    const tF = Number.isFinite(tempC) ? tempC * (9 / 5) + 32 : NaN;
    const dewC = Number.isFinite(tempC) && Number.isFinite(rh) ? dewPointCelsius(tempC, rh) : NaN;
    const dpF = Number.isFinite(dewC) ? dewC * (9 / 5) + 32 : NaN;

    const hr1 = d?.next_1_hours;
    const hr6 = d?.next_6_hours;
    const precipMm =
      typeof hr1?.details?.precipitation_amount === 'number'
        ? hr1.details.precipitation_amount
        : typeof hr6?.details?.precipitation_amount === 'number'
          ? hr6.details.precipitation_amount / 6
          : 0;
    const pIn = Math.max(0, precipMm) / 25.4;
    const sym = (hr1?.summary?.symbol_code ?? hr6?.summary?.symbol_code ?? '').toLowerCase();

    const { wmoCode, snowInches } = classifyWinterPrecip(sym, tF, pIn);

    tempF[h] = tF;
    dewPointF[h] = dpF;
    precipIn[h] = pIn;
    snowfallIn[h] = snowInches;
    code[h] = wmoCode;
    windMph[h] = Math.max(0, windMs) * 2.23694;
    shortwaveWm2[h] = estimateSolarWm2(lat, lon, target, cloudPct);
  }

  return { elevationM, tempF, dewPointF, precipIn, snowfallIn, code, windMph, shortwaveWm2 };
}

function dewPointCelsius(tempC: number, relativeHumidityPct: number): number {
  const a = 17.625;
  const b = 243.04;
  const rh = Math.max(1, Math.min(100, relativeHumidityPct));
  const gamma = Math.log(rh / 100) + (a * tempC) / (b + tempC);
  return (b * gamma) / (a - gamma);
}

function classifyWinterPrecip(
  symbolCode: string,
  tempF: number,
  precipIn: number
): { wmoCode: number; snowInches: number } {
  if (precipIn <= 0.0005) {
    return { wmoCode: symbolCode.includes('snow') ? 71 : 0, snowInches: 0 };
  }
  if (symbolCode.includes('sleet')) {
    return { wmoCode: 56, snowInches: precipIn * 4 };
  }
  if (symbolCode.includes('snow')) {
    const ratio = tempF < 20 ? 15 : tempF < 29 ? 12 : 10;
    return { wmoCode: 73, snowInches: precipIn * ratio };
  }
  // Rain or drizzle falling onto subfreezing air indicates freezing rain risk.
  if (Number.isFinite(tempF) && tempF <= 32.5) {
    return { wmoCode: 66, snowInches: 0 };
  }
  return { wmoCode: 61, snowInches: 0 };
}

/** Clear-sky solar irradiance estimate attenuated by cloud cover (Kasten-Czeplak). */
function estimateSolarWm2(lat: number, lon: number, utcMs: number, cloudPct: number): number {
  const date = new Date(utcMs);
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((utcMs - startOfYear) / 86400_000) + 1;
  const decl = (23.44 * Math.PI) / 180 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const solarHour = utcHours + lon / 15;
  const hourAngle = ((solarHour - 12) * 15 * Math.PI) / 180;
  const latRad = (lat * Math.PI) / 180;

  const sinAlt =
    Math.sin(latRad) * Math.sin(decl) + Math.cos(latRad) * Math.cos(decl) * Math.cos(hourAngle);
  if (sinAlt <= 0) return 0;

  const clearSky = 990 * sinAlt - 30;
  if (clearSky <= 0) return 0;
  const cloudFrac = Math.max(0, Math.min(1, cloudPct / 100));
  return Math.max(0, clearSky * (1 - 0.75 * cloudFrac ** 3.4));
}

function finiteOr(v: number | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
