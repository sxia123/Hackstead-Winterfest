// Replays of real past storms, so there is always a storm to look at.
//
// Each file in public/storms/ holds the forecast Open-Meteo archived for those days,
// with the same fields and the same grid the live site uses. It goes through the same
// risk and salt code as today's weather, and nothing in it is adjusted by hand.
// Make a new one with `npm run save-storm` (scripts/save-storm.mjs).

import type { BoundingBox } from '../roads';
import { buildForecast } from './forecast';
import type { CachedForecast, Forecast } from './forecast';
import { buildLocalForecast } from './localForecast';
import type { LocalForecast, RawLocalPoint } from './localForecast';

export interface StormInfo {
  id: string;
  name: string;
  dates: string;
  /** What officials recorded. Every fact here must come from `source`. */
  whatHappened: string;
  source: { label: string; url: string };
  start: string; // first hour shown, in UTC
  place: { name: string; lat: number; lon: number; zoom: number };
}

export const STORMS: StormInfo[] = [
  {
    id: 'montreal-2023',
    name: 'Montréal ice storm',
    dates: 'April 5–6, 2023',
    whatHappened:
      'Montréal had up to twelve hours of freezing rain in a row. Over a million customers in Québec and Ontario lost power.',
    source: {
      label: 'Environment and Climate Change Canada',
      url: 'https://www.canada.ca/en/environment-climate-change/services/top-ten-weather-stories/2023.html',
    },
    start: '2023-04-05T04:00Z', // midnight in Montréal
    place: { name: 'Montreal, Quebec', lat: 45.5017, lon: -73.5673, zoom: 11.5 },
  },
];

export interface StormFile {
  source: string;
  wide: CachedForecast;
  local: { box: BoundingBox; points: RawLocalPoint[] };
}

export interface StormReplay {
  info: StormInfo;
  forecast: Forecast;
  localForecast: LocalForecast;
}

export async function loadStorm(info: StormInfo): Promise<StormReplay> {
  const res = await fetch(`/storms/${info.id}.json`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Saved storm returned ${res.status}`);
  const file: StormFile = await res.json();
  const start = Date.parse(info.start);
  return {
    info,
    forecast: buildForecast(file.wide, start),
    localForecast: buildLocalForecast(file.local.points, file.local.box, start),
  };
}
