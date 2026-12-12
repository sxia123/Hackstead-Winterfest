// Persisted audience mode ('driver' vs 'crew'), road jurisdiction scope ('all' vs 'county'),
// saved home town, and plain-English 48-hour driving-window analyzer.

import type { AudienceMode, RoadScope } from '../map/roadsLayer';
import type { PointSeries } from '../weather/forecast';
import { HIGH_AT, MEDIUM_AT } from '../weather/risk';
import { formatHour } from './dom';

const MODE_KEY = 'audience-mode-v1';
const SCOPE_KEY = 'road-scope-v1';
const HOME_KEY = 'home-place-v1';

export interface HomePlace {
  name: string;
  lat: number;
  lon: number;
  zoom: number;
}

export function loadAudienceMode(): AudienceMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'crew' ? 'crew' : 'driver';
  } catch {
    return 'driver';
  }
}

export function saveAudienceMode(mode: AudienceMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Ignore private-browsing storage restrictions.
  }
}

export function loadRoadScope(): RoadScope {
  try {
    return localStorage.getItem(SCOPE_KEY) === 'county' ? 'county' : 'all';
  } catch {
    return 'all';
  }
}

export function saveRoadScope(scope: RoadScope): void {
  try {
    localStorage.setItem(SCOPE_KEY, scope);
  } catch {
    // Ignore storage errors.
  }
}

export function loadHomePlace(): HomePlace | null {
  try {
    const raw = localStorage.getItem(HOME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HomePlace>;
    if (
      typeof parsed.name === 'string' &&
      typeof parsed.lat === 'number' &&
      typeof parsed.lon === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lon)
    ) {
      return {
        name: parsed.name,
        lat: parsed.lat,
        lon: parsed.lon,
        zoom: typeof parsed.zoom === 'number' ? parsed.zoom : 11.5,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveHomePlace(place: HomePlace): void {
  try {
    localStorage.setItem(HOME_KEY, JSON.stringify(place));
  } catch {
    // Ignore storage errors.
  }
}

export function clearHomePlace(): void {
  try {
    localStorage.removeItem(HOME_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export interface DrivingWindowSummary {
  tone: 'low' | 'medium' | 'high';
  headline: string;
  detail: string;
}

/**
 * Scan a 48-hour forecast series to tell everyday drivers the worst and best
 * times to be on the road in plain English.
 */
export function analyzeDrivingWindow(series: PointSeries): DrivingWindowSummary {
  const n = series.times.length;
  let firstRisky = -1;
  let lastRisky = -1;
  let peakHour = -1;
  let peakScore = 0;
  let hasFreezingRain = false;

  for (let h = 0; h < n; h++) {
    const score = series.freezingRain[h] ? Math.max(0.92, series.iceRisk[h] || 0) : series.iceRisk[h] || 0;
    if (series.freezingRain[h]) hasFreezingRain = true;
    if (score >= MEDIUM_AT) {
      if (firstRisky < 0) firstRisky = h;
      lastRisky = h;
    }
    if (score > peakScore) {
      peakScore = score;
      peakHour = h;
    }
  }

  if (firstRisky < 0) {
    return {
      tone: 'low',
      headline: 'Good driving window (next 48h)',
      detail: 'No widespread icy road windows forecast here over the next 2 days.',
    };
  }

  const tone: 'medium' | 'high' = peakScore >= HIGH_AT || hasFreezingRain ? 'high' : 'medium';
  const startLabel = formatHour(series.times[firstRisky]);
  const peakLabel = formatHour(series.times[peakHour]);
  const clearsIdx = lastRisky + 1;
  const clearsLabel = clearsIdx < n ? formatHour(series.times[clearsIdx]) : null;

  if (firstRisky <= 1) {
    return {
      tone,
      headline: clearsLabel ? `Slippery now · Improves around ${clearsLabel}` : 'Slippery roads through the next 48h',
      detail: hasFreezingRain
        ? `Freezing rain risk peaks near ${peakLabel}. Delay non-essential trips.`
        : `Peak ice risk around ${peakLabel}. Watch bridges and shaded hills.`,
    };
  }

  const windowEnd = formatHour(series.times[lastRisky]);
  const rangeText = firstRisky === lastRisky ? startLabel : `${startLabel} – ${windowEnd}`;
  return {
    tone,
    headline: `Worst roads: ${rangeText}`,
    detail: clearsLabel
      ? `Best travel before ${startLabel} or after ${clearsLabel}.`
      : `Plan errands before ${startLabel}; slick conditions persist afterward.`,
  };
}
