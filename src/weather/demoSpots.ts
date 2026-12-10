// Curated winter case-study towns and live active-storm finder so users
// and hackathon demos can immediately inspect meaningful road-icing data.

import { isOnLand } from '../geo/usLand';
import { GRID, GRID_COLS, GRID_ROWS, pointReport } from './forecast';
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
    id: 'burlington',
    name: 'Burlington, Vermont',
    subtitle: 'Valley terrain & bridge decks',
    lat: 44.4759,
    lon: -73.2121,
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
 * Scan the loaded US forecast for the spot with the strongest winter road risk
 * right now (or over the next 24h). Prefers a curated town if one has active risk.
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

  // Otherwise scan the lower-48 grid for the strongest active/upcoming winter cell.
  const startH = Math.max(0, Math.round(hour));
  const endH = Math.min(fc.times.length - 1, startH + 24);
  let bestScore = -1;
  let bestLat = DEMO_PRESETS[0].lat;
  let bestLon = DEMO_PRESETS[0].lon;
  let bestRisk = 0;
  let bestTemp = 32;
  let bestSnow = 0;
  let bestFrz = false;

  for (let row = 0; row < GRID_ROWS; row++) {
    const lat = GRID.latMin + row * GRID.dLat;
    for (let col = 0; col < GRID_COLS; col++) {
      const lon = GRID.lonMin + col * GRID.dLon;
      if (!isOnLand(lat, lon)) continue;
      const cell = row * GRID_COLS + col;
      const nowIce = fc.iceRisk[startH]?.[cell];
      if (!(nowIce === nowIce)) continue;

      let peakIce = nowIce;
      let snow24 = 0;
      let hasFrz = fc.freezingRain[startH]?.[cell] === 1;
      for (let h = startH; h <= endH; h++) {
        const risk = fc.iceRisk[h]?.[cell] || 0;
        if (risk > peakIce) peakIce = risk;
        if (fc.freezingRain[h]?.[cell] === 1) hasFrz = true;
        if (h > startH) snow24 += fc.snowIn[h]?.[cell] || 0;
      }

      // Weight current risk higher so the map immediately shows red/amber on arrival.
      const score = nowIce * 1.4 + peakIce + (hasFrz ? 0.5 : 0) + Math.min(0.4, snow24 * 0.05);
      if (score > bestScore) {
        bestScore = score;
        bestLat = lat;
        bestLon = lon;
        bestRisk = peakIce;
        bestTemp = fc.tempF[startH]?.[cell] ?? 32;
        bestSnow = snow24;
        bestFrz = hasFrz;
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

  // Fallback to Ithaca case study if the entire US is dry/warm.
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
