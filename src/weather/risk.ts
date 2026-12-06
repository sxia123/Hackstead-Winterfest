// Ice risk rules, kept in one place so the team can tune them.
//
// PROVISIONAL: this first version uses only air temperature and recent
// rain/snow from the forecast grid. Later steps from CLAUDE.md add
// elevation (lapse rate), bridges and steep slopes for individual roads.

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

export interface IceInputs {
  tempF: number;
  recentPrecipIn: number; // rain + melted snow in the last 3 hours
  freezingRain: boolean; // forecast says freezing rain or drizzle
  snowDepthIn: number; // snow already on the ground
}

/**
 * Ice risk score from 0 (no risk) to 1 (very likely icy).
 *
 * - "cold" goes from 0 at 36°F (pavement can still freeze a bit above
 *   32°F air temperature) up to 1 at 28°F and colder.
 * - "wet" goes from 0 (dry) up to 1 at 0.05 inches of rain/snow in the
 *   last 3 hours. Wet + freezing is the dangerous combination.
 * - A hard freeze on dry roads still scores "medium", because melted snow
 *   or earlier rain can refreeze as black ice.
 * - Freezing rain glazes roads directly, so it always scores "high".
 * - Snow on the ground at or below freezing can pack down and refreeze on
 *   roads, so it scores at least "medium".
 */
export function iceRiskScore({ tempF, recentPrecipIn, freezingRain, snowDepthIn }: IceInputs): number {
  if (tempF !== tempF) return NaN; // no data
  const cold = clamp((36 - tempF) / 8, 0, 1);
  const wet = clamp(recentPrecipIn / 0.05, 0, 1);
  let score = cold * (0.45 + 0.55 * wet);
  if (freezingRain) score = Math.max(score, 0.9);
  if (snowDepthIn >= 1 && tempF <= 32) score = Math.max(score, MEDIUM_AT + 0.05);
  return score;
}

export function riskLevel(score: number): RiskLevel {
  if (score >= HIGH_AT) return 'high';
  if (score >= MEDIUM_AT) return 'medium';
  return 'low';
}

/** One level worse, e.g. for bridges, which freeze before other roads. */
export function raiseLevel(level: RiskLevel): RiskLevel {
  return level === 'low' ? 'medium' : 'high';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
