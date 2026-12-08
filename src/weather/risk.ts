// Realistic road icing rules based on FHWA / NOAA / RWIS road-weather science:
//   1. Moisture is required for ice: completely dry pavement stays "low" risk
//      even below freezing (no water = no ice).
//   2. Moisture comes from recent rain/snow, snow on the ground (melt/refreeze),
//      or high humidity near the dew point (frost / black ice).
//   3. Bridges cool ~3°F colder than ground-insulated asphalt because cold air
//      circulates above and below the deck ("bridges freeze first").
//   4. Steep grades (>= 5% slope) worsen traction once ice or wet slush can form,
//      but never create ice on warm (> 35°F) or dry roads.

export type RiskLevel = 'low' | 'medium' | 'high';

export interface RiskInfo {
  label: string; // shown to users
  color: string; // used on the map, legend and badges
  advice: string; // one plain-language sentence
}

export const RISK_LEVELS: Record<RiskLevel, RiskInfo> = {
  low: {
    label: 'Low',
    color: '#3fb68b',
    advice: 'Roads are unlikely to ice up.',
  },
  medium: {
    label: 'Medium',
    color: '#f2b134',
    advice: 'Ice is possible, especially on bridges and hills. Slow down.',
  },
  high: {
    label: 'High',
    color: '#e5484d',
    advice: 'Icy roads are likely. Avoid travel if you can. Crews should treat these roads first.',
  },
};

// Score thresholds between levels (score goes from 0 to 1).
export const MEDIUM_AT = 0.3;
export const HIGH_AT = 0.65;

// Bridge decks lose heat from both top and bottom, cooling ~3°F below ground roads.
export const BRIDGE_COOLING_F = 3;

export interface IceInputs {
  tempF: number;
  dewPointF?: number;
  windMph?: number;
  recentPrecipIn: number; // rain + melted snow in the last 3 hours
  freezingRain: boolean; // forecast says freezing rain or drizzle
  snowDepthIn: number; // snow already on the ground
  isBridge?: boolean;
  isSteep?: boolean;
}

export interface RoadRiskAssessment {
  score: number;
  level: RiskLevel;
  surfaceTempF: number;
  moisture: number;
  frostRisk: boolean;
  dryCold: boolean;
  bridgeCooled: boolean;
  steepAmplified: boolean;
}

/**
 * Assess realistic ice risk for a spot or individual road segment.
 */
export function assessRoadRisk({
  tempF,
  dewPointF = NaN,
  windMph = 10,
  recentPrecipIn,
  freezingRain,
  snowDepthIn,
  isBridge = false,
  isSteep = false,
}: IceInputs): RoadRiskAssessment {
  if (tempF !== tempF) {
    return {
      score: NaN,
      level: 'low',
      surfaceTempF: NaN,
      moisture: 0,
      frostRisk: false,
      dryCold: false,
      bridgeCooled: false,
      steepAmplified: false,
    };
  }

  const surfaceTempF = isBridge ? tempF - BRIDGE_COOLING_F : tempF;

  // Moisture sources (0..1): precipitation, snow on ground, or dew-point frost.
  const wetPrecip = clamp(recentPrecipIn / 0.04, 0, 1);
  const snowCover = snowDepthIn >= 0.5 ? clamp(snowDepthIn / 2, 0.35, 0.8) : 0;
  const spreadF = Number.isFinite(dewPointF) ? tempF - dewPointF : Infinity;
  const frost =
    spreadF <= 4 && surfaceTempF <= 34
      ? clamp((4 - spreadF) / 3, 0, 1) * (windMph <= 8 ? 0.65 : 0.35)
      : 0;
  const moisture = Math.max(wetPrecip, snowCover, frost);
  const frostRisk = frost >= 0.25 && wetPrecip < 0.25 && snowCover === 0;

  if (freezingRain) {
    return {
      score: 0.92,
      level: 'high',
      surfaceTempF,
      moisture: 1,
      frostRisk: false,
      dryCold: false,
      bridgeCooled: isBridge,
      steepAmplified: isSteep,
    };
  }

  // Above 35°F surface temp (38°F air temp on bridges), pavement stays unfrozen.
  if (surfaceTempF > 35) {
    return {
      score: 0,
      level: 'low',
      surfaceTempF,
      moisture,
      frostRisk: false,
      dryCold: false,
      bridgeCooled: false,
      steepAmplified: false,
    };
  }

  // Dry pavement below freezing does not form ice without moisture.
  if (moisture < 0.12) {
    const dryScore = clamp((32 - surfaceTempF) / 24, 0, 0.12);
    return {
      score: dryScore,
      level: 'low',
      surfaceTempF,
      moisture,
      frostRisk: false,
      dryCold: surfaceTempF <= 32,
      bridgeCooled: false,
      steepAmplified: false,
    };
  }

  // Cold + moisture: freezing risk ramps from 35°F down to 26°F.
  const cold = clamp((35 - surfaceTempF) / 9, 0, 1);
  let score = cold * (0.35 + 0.65 * moisture);

  // Active wet pavement at or below 31°F glazes rapidly.
  if (recentPrecipIn >= 0.02 && surfaceTempF <= 31) {
    score = Math.max(score, 0.72);
  }
  // Snow on ground at/below freezing packs and refreezes.
  if (snowDepthIn >= 1 && surfaceTempF <= 32) {
    score = Math.max(score, MEDIUM_AT + 0.08);
  }

  let level = riskLevel(score);
  const bridgeCooled = isBridge && surfaceTempF <= 33 && moisture >= 0.15;
  if (bridgeCooled) {
    level = raiseLevel(level);
  }

  // Steep grades worsen braking/climbing danger only when icing is active.
  const steepAmplified = isSteep && (level !== 'low' || (surfaceTempF <= 33 && moisture >= 0.2));
  if (steepAmplified) {
    level = raiseLevel(level);
  }

  return {
    score: clamp(score, 0, 1),
    level,
    surfaceTempF,
    moisture,
    frostRisk,
    dryCold: false,
    bridgeCooled,
    steepAmplified,
  };
}

/** Convenience wrapper used for the coarse US map canvas. */
export function iceRiskScore(inputs: IceInputs): number {
  return assessRoadRisk(inputs).score;
}

export function riskLevel(score: number): RiskLevel {
  if (score >= HIGH_AT) return 'high';
  if (score >= MEDIUM_AT) return 'medium';
  return 'low';
}

/** One level worse. */
export function raiseLevel(level: RiskLevel): RiskLevel {
  return level === 'low' ? 'medium' : 'high';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
