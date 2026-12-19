// Curated winter case-study towns across all 50 US states and live active-storm finder.

import { isOnLand } from '../geo/usLand';
import { pointReport } from './forecast';
import type { Forecast } from './forecast';
import { HIGH_AT, MEDIUM_AT } from './risk';

export interface DemoPreset {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  zoom: number;
}

export const DEMO_PRESETS: DemoPreset[] = [
  {
    id: 'ithaca',
    name: 'Ithaca, New York',
    subtitle: 'Case study · Steep hills & bridges',
    lat: 42.444,
    lon: -76.5019,
    zoom: 12.5,
  },
  {
    id: 'buffalo',
    name: 'Buffalo, New York',
    subtitle: 'Lake-effect snow & interstate corridor',
    lat: 42.8864,
    lon: -78.8784,
    zoom: 12,
  },
  {
    id: 'duluth',
    name: 'Duluth, Minnesota',
    subtitle: 'Steep grades & cold-salt cutoff test',
    lat: 46.7867,
    lon: -92.1005,
    zoom: 12,
  },
  {
    id: 'denver',
    name: 'Denver, Colorado',
    subtitle: 'Front Range elevation lapse-rate test',
    lat: 39.7392,
    lon: -104.9903,
    zoom: 11.5,
  },
  {
    id: 'anchorage',
    name: 'Anchorage, Alaska',
    subtitle: 'Subarctic snowpack & coastal ice',
    lat: 61.2181,
    lon: -149.9003,
    zoom: 11.5,
  },
  {
    id: 'honolulu',
    name: 'Honolulu, Hawaii',
    subtitle: 'Pacific islands baseline & mountain frost',
    lat: 21.3069,
    lon: -157.8583,
    zoom: 11.5,
  },
  {
    id: 'toronto',
    name: 'Toronto, Ontario',
    subtitle: 'Canada · Lake Ontario & MTO/TAC salt matrix',
    lat: 43.6532,
    lon: -79.3832,
    zoom: 11.5,
  },
  {
    id: 'montreal',
    name: 'Montreal, Quebec',
    subtitle: 'Canada · Island bridges & MTQ winter ops',
    lat: 45.5017,
    lon: -73.5673,
    zoom: 11.5,
  },
  {
    id: 'calgary',
    name: 'Calgary, Alberta',
    subtitle: 'Canada · Foothills freeze-thaw & extreme cold',
    lat: 51.0447,
    lon: -114.0719,
    zoom: 11.5,
  },
];

export interface SpotConditionBadge {
  tempF: number;
  peakRisk: number;
  snow24hIn: number;
  freezingRain: boolean;
  label: string;
  tone: 'high' | 'medium' | 'low';
}

/** Summarize current + next-24h winter severity for a preset location. */
export function evaluateSpot(fc: Forecast, hour: number, lat: number, lon: number): SpotConditionBadge {
  const nowReport = pointReport(fc, hour, lat, lon);
  const startH = Math.max(0, Math.round(hour));
  const endH = Math.min(fc.times.length - 1, startH + 24);

  let peakRisk = nowReport.iceRisk || 0;
  let snow24hIn = 0;
  let freezingRain = nowReport.freezingRain;

  for (let h = startH; h <= endH; h++) {
    const r = pointReport(fc, h, lat, lon);
    if (r.iceRisk > peakRisk) peakRisk = r.iceRisk;
    if (r.freezingRain) freezingRain = true;
    if (h > startH) snow24hIn += r.snowRateIn || 0;
  }

  let tone: 'high' | 'medium' | 'low' = 'low';
  if (peakRisk >= HIGH_AT || freezingRain) tone = 'high';
  else if (peakRisk >= MEDIUM_AT || snow24hIn >= 1) tone = 'medium';

  let label = 'Clear';
  if (freezingRain) label = 'Freezing rain';
  else if (peakRisk >= HIGH_AT) label = 'High ice risk';
  else if (snow24hIn >= 1) label = `${snow24hIn.toFixed(1)}" snow / 24h`;
  else if (peakRisk >= MEDIUM_AT) label = 'Medium risk';

  return {
    tempF: nowReport.tempF,
    peakRisk,
    snow24hIn,
    freezingRain,
    label,
    tone,
  };
}

export interface ActiveStormTarget {
  name: string;
  lat: number;
  lon: number;
  zoom: number;
  peakRisk: number;
  tempF: number;
  snowRateIn: number;
  freezingRain: boolean;
  hasActiveRisk: boolean;
}

/**
 * Scan all 50 US states in the loaded forecast for the spot with the strongest
 * winter road risk right now (or over the next 24h).
 */
export function findActiveStormTarget(fc: Forecast, hour: number): ActiveStormTarget {
  let bestPreset: { preset: DemoPreset; cond: SpotConditionBadge; score: number } | null = null;
  for (const preset of DEMO_PRESETS) {
    const cond = evaluateSpot(fc, hour, preset.lat, preset.lon);
    if (cond.tone === 'low') continue;
    const score = cond.peakRisk + (cond.freezingRain ? 0.4 : 0) + Math.min(0.3, cond.snow24hIn * 0.05);
    if (!bestPreset || score > bestPreset.score) {
      bestPreset = { preset, cond, score };
    }
  }
  if (bestPreset && bestPreset.cond.peakRisk >= HIGH_AT) {
    return {
      name: bestPreset.preset.name,
      lat: bestPreset.preset.lat,
      lon: bestPreset.preset.lon,
      zoom: bestPreset.preset.zoom,
      peakRisk: bestPreset.cond.peakRisk,
      tempF: bestPreset.cond.tempF,
      snowRateIn: bestPreset.cond.snow24hIn,
      freezingRain: bestPreset.cond.freezingRain,
      hasActiveRisk: true,
    };
  }

  const startH = Math.max(0, Math.round(hour));
  const endH = Math.min(fc.times.length - 1, startH + 24);
  let bestScore = -1;
  let bestLat = DEMO_PRESETS[0].lat;
  let bestLon = DEMO_PRESETS[0].lon;
  let bestRisk = 0;
  let bestTemp = 32;
  let bestSnow = 0;
  let bestFrz = false;

  for (const regData of fc.regions) {
    const reg = regData.region;
    for (let row = 0; row < reg.rows; row++) {
      const lat = reg.latMin + row * reg.dLat;
      for (let col = 0; col < reg.cols; col++) {
        const lon = reg.lonMin + col * reg.dLon;
        if (!isOnLand(lat, lon)) continue;
        const cell = row * reg.cols + col;
        const nowIce = regData.iceRisk[startH]?.[cell];
        if (!(nowIce === nowIce)) continue;

        let peakIce = nowIce;
        let snow24 = 0;
        let hasFrz = regData.freezingRain[startH]?.[cell] === 1;
        for (let h = startH; h <= endH; h++) {
          const risk = regData.iceRisk[h]?.[cell] || 0;
          if (risk > peakIce) peakIce = risk;
          if (regData.freezingRain[h]?.[cell] === 1) hasFrz = true;
          if (h > startH) snow24 += regData.snowIn[h]?.[cell] || 0;
        }

        const score = nowIce * 1.4 + peakIce + (hasFrz ? 0.5 : 0) + Math.min(0.4, snow24 * 0.05);
        if (score > bestScore) {
          bestScore = score;
          bestLat = lat;
          bestLon = lon;
          bestRisk = peakIce;
          bestTemp = regData.tempF[startH]?.[cell] ?? 32;
          bestSnow = snow24;
          bestFrz = hasFrz;
        }
      }
    }
  }

  if (bestRisk >= MEDIUM_AT || bestFrz || bestSnow >= 0.5) {
    return {
      name: formatStormZoneName(bestLat, bestLon),
      lat: bestLat,
      lon: bestLon,
      zoom: 10,
      peakRisk: bestRisk,
      tempF: bestTemp,
      snowRateIn: bestSnow,
      freezingRain: bestFrz,
      hasActiveRisk: true,
    };
  }

  const fallback = DEMO_PRESETS[0];
  const cond = evaluateSpot(fc, hour, fallback.lat, fallback.lon);
  return {
    name: fallback.name,
    lat: fallback.lat,
    lon: fallback.lon,
    zoom: fallback.zoom,
    peakRisk: cond.peakRisk,
    tempF: cond.tempF,
    snowRateIn: cond.snow24hIn,
    freezingRain: cond.freezingRain,
    hasActiveRisk: false,
  };
}

function formatStormZoneName(lat: number, lon: number): string {
  const latStr = `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'}`;
  const lonStr = `${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;
  return `Active storm zone (${latStr}, ${lonStr})`;
}
