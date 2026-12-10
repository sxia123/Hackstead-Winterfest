// Reads the next 48 hours of forecast for one place and sums it up in plain
// words: is a storm coming, happening now, or over? How much snow, how
// cold, any freezing rain?
//
// The thresholds below (what counts as "serious", etc.) are OUR OWN choices
// for this app, not official NWS categories. Official watches and warnings
// come from alerts.ts and always take priority.

import { formatHour } from '../ui/dom';
import type { PointSeries } from '../weather/forecast';
import { HIGH_AT, MEDIUM_AT } from '../weather/risk';

/** Where we are in the storm: before, during, after, or nothing going on. */
export type Stage = 'prepare' | 'during' | 'after' | 'quiet';

export type Severity = 'calm' | 'caution' | 'serious' | 'dangerous';

/** Conditions that decide which tips to show. */
export type Hazard = 'snow' | 'heavySnow' | 'ice' | 'freezingRain' | 'cold';

export interface Situation {
  stage: Stage;
  severity: Severity;
  headline: string; // one plain sentence
  facts: string[]; // short supporting lines
  hazards: Set<Hazard>;
  snowTotalIn: number; // new snow over the next 48 h
  snowDepthNowIn: number;
  minWindChillF: number | null; // null when wind chill doesn't apply
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  calm: 'All clear',
  caution: 'Be careful',
  serious: 'Serious',
  dangerous: 'Dangerous',
};

const SNOWING_NOW_IN = 0.02; // inches in an hour that counts as "snowing"

/**
 * NWS wind chill formula (°F, mph). Only defined at 50°F or colder with
 * wind above 3 mph; otherwise "feels like" is just the air temperature.
 * Source: https://www.weather.gov/safety/cold-faqs
 */
export function windChillF(tempF: number, windMph: number): number {
  if (!(tempF <= 50) || !(windMph > 3)) return tempF;
  const v = windMph ** 0.16;
  return 35.74 + 0.6215 * tempF - 35.75 * v + 0.4275 * tempF * v;
}

export function analyze(s: PointSeries): Situation {
  const hours = s.times.length;

  // --- Snow ---
  let snowTotal = 0;
  let snowStart = -1;
  let snowEnd = -1;
  let peakRate = 0;
  for (let h = 1; h < hours; h++) {
    snowTotal += s.snowIn[h];
    if (s.snowIn[h] >= SNOWING_NOW_IN) {
      if (snowStart < 0) snowStart = h;
      snowEnd = h;
    }
    peakRate = Math.max(peakRate, s.snowIn[h]);
  }
  if (snowStart < 0) snowStart = Math.max(1, s.snowIn.findIndex((v, h) => h > 0 && v > 0));
  const snowingNow = s.snowIn[0] >= SNOWING_NOW_IN || s.snowIn[1] >= SNOWING_NOW_IN;

  // --- Freezing rain ---
  const freezingHours = s.freezingRain.filter(Boolean).length;
  const firstFreezing = s.freezingRain.indexOf(true);
  const freezingNow = s.freezingRain[0] || s.freezingRain[1];

  // --- Cold (wind chill) ---
  let minChill = Infinity;
  let minChillAt = 0;
  for (let h = 0; h < hours; h++) {
    if (s.tempF[h] !== s.tempF[h]) continue;
    const chill = windChillF(s.tempF[h], s.windMph[h]);
    if (chill < minChill) {
      minChill = chill;
      minChillAt = h;
    }
  }
  const hasChill = minChill !== Infinity;

  // --- Icy roads ---
  let maxIce = 0;
  let maxIceAt = 0;
  for (let h = 0; h < hours; h++) {
    if (s.iceRisk[h] > maxIce) {
      maxIce = s.iceRisk[h];
      maxIceAt = h;
    }
  }
  const iceNow = s.iceRisk[0] || 0;
  const depthNow = s.snowDepthIn[0];

  // --- Which hazards apply ---
  const hazards = new Set<Hazard>();
  if (snowTotal >= 0.5 || snowingNow || depthNow >= 1) hazards.add('snow');
  if (snowTotal >= 6) hazards.add('heavySnow');
  if (freezingHours > 0) hazards.add('freezingRain');
  if (maxIce >= MEDIUM_AT || freezingHours > 0) hazards.add('ice');
  if (hasChill && minChill <= 0) hazards.add('cold');

  // --- Severity (our own thresholds; tune here) ---
  let severity: Severity = 'calm';
  if (snowTotal >= 1 || maxIce >= MEDIUM_AT || depthNow >= 1 || (hasChill && minChill <= 10)) {
    severity = 'caution';
  }
  if (snowTotal >= 6 || freezingHours > 0 || maxIce >= HIGH_AT || (hasChill && minChill <= -10)) {
    severity = 'serious';
  }
  if (snowTotal >= 12 || freezingHours >= 3 || (hasChill && minChill <= -25)) {
    severity = 'dangerous';
  }

  // --- Stage ---
  let stage: Stage = 'quiet';
  if (snowingNow || freezingNow) stage = 'during';
  else if (snowTotal >= 0.5 || freezingHours > 0 || maxIce >= HIGH_AT || (hasChill && minChill <= 0)) {
    stage = 'prepare';
  } else if (depthNow >= 1 || iceNow >= MEDIUM_AT) stage = 'after';
  else if (maxIce >= MEDIUM_AT) stage = 'prepare'; // icy patches possible later

  // --- Words ---
  const at = (h: number) => formatHour(s.times[h]);
  const inches = (n: number) => (n < 1 ? 'under 1 inch' : `about ${Math.round(n)} inch${Math.round(n) === 1 ? '' : 'es'}`);
  let headline: string;
  if (stage === 'during' && freezingNow) {
    headline = 'Freezing rain now. Roads, sidewalks and power lines can ice over fast.';
  } else if (stage === 'during') {
    if (snowTotal >= 0.1) {
      const until = snowEnd > 0 ? ` through ${at(snowEnd)}` : '';
      headline = `Snowing now. ${capitalize(inches(snowTotal))} more expected${until}.`;
    } else {
      headline = 'Snowing now, but it should end soon.';
    }
  } else if (stage === 'prepare' && firstFreezing >= 0) {
    headline = `Freezing rain expected around ${at(firstFreezing)}. Get ready for ice and possible power outages.`;
  } else if (stage === 'prepare' && snowTotal >= 0.5) {
    headline = `Snow on the way: ${inches(snowTotal)}, starting around ${at(snowStart)}.`;
  } else if (stage === 'prepare' && hasChill && minChill <= 0) {
    headline = `Dangerous cold coming: it will feel like ${Math.round(minChill)}°F around ${at(minChillAt)}.`;
  } else if (stage === 'prepare' && maxIce >= HIGH_AT) {
    headline = `Icy roads likely around ${at(maxIceAt)}.`;
  } else if (stage === 'prepare') {
    headline = `Icy patches possible around ${at(maxIceAt)}, especially on bridges and overpasses.`;
  } else if (stage === 'after') {
    headline =
      depthNow >= 1
        ? `The snow has stopped, with ${inches(depthNow)} on the ground. Roads and sidewalks may stay icy.`
        : 'No snow falling, but roads may be icy right now.';
  } else {
    headline = 'No winter storm expected here in the next 2 days.';
  }

  const facts: string[] = [];
  if (snowTotal >= 0.1) {
    facts.push(`New snow, next 48 hours: ${snowTotal.toFixed(snowTotal < 10 ? 1 : 0)} in`);
    if (peakRate >= 0.5) facts.push(`Heaviest snow: about ${peakRate.toFixed(1)} in per hour`);
  }
  if (freezingHours > 0) facts.push(`Freezing rain: about ${freezingHours} hour${freezingHours === 1 ? '' : 's'}`);
  if (depthNow >= 0.5) facts.push(`Snow on the ground now: ${Math.round(depthNow)} in`);
  if (hasChill) {
    facts.push(`Coldest it will feel: ${Math.round(minChill)}°F (${at(minChillAt)})`);
  }
  if (maxIce >= MEDIUM_AT) {
    facts.push(`Icy roads most likely: ${at(maxIceAt)}`);
  }

  return {
    stage,
    severity,
    headline,
    facts,
    hazards,
    snowTotalIn: snowTotal,
    snowDepthNowIn: depthNow,
    minWindChillF: hasChill ? minChill : null,
  };
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
