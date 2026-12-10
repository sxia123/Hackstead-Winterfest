// Shared US / Metric unit preference and formatting helpers.

export type UnitSystem = 'us' | 'metric';

const STORAGE_KEY = 'units-system-v1';
const CM_PER_INCH = 2.54;
const KM_PER_MILE = 1.609344;
const METERS_PER_FOOT = 0.3048;

export function loadUnits(): UnitSystem {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'metric' ? 'metric' : 'us';
  } catch {
    return 'us';
  }
}

export function saveUnits(units: UnitSystem): void {
  try {
    localStorage.setItem(STORAGE_KEY, units);
  } catch {
    // Ignore storage errors in private browsing.
  }
}

export function tempFToC(tempF: number): number {
  return ((tempF - 32) * 5) / 9;
}

export function formatTemp(tempF: number, units: UnitSystem): string {
  const val = units === 'metric' ? tempFToC(tempF) : tempF;
  return `${Math.round(val)}°${units === 'metric' ? 'C' : 'F'}`;
}

export function formatTempDelta(deltaF: number, units: UnitSystem): string {
  const val = units === 'metric' ? (deltaF * 5) / 9 : deltaF;
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}°${units === 'metric' ? 'C' : 'F'}`;
}

export function formatInches(inches: number, units: UnitSystem): string {
  if (units === 'metric') {
    const cm = inches * CM_PER_INCH;
    if (!(cm >= 0.2)) return '0 cm';
    return cm < 10 ? `${cm.toFixed(1)} cm` : `${Math.round(cm)} cm`;
  }
  if (!(inches >= 0.1)) return '0 in';
  return inches < 10 ? `${inches.toFixed(1)} in` : `${Math.round(inches)} in`;
}

export function formatSnowRate(inPerHour: number, units: UnitSystem): string {
  if (units === 'metric') {
    const cm = inPerHour * CM_PER_INCH;
    return cm >= 0.03 ? `${cm.toFixed(1)} cm/h` : '0 cm';
  }
  return inPerHour >= 0.01 ? `${inPerHour.toFixed(1)} in/h` : '0 in';
}

export function formatDistanceMi(miles: number, units: UnitSystem): string {
  if (units === 'metric') {
    return `${(miles * KM_PER_MILE).toFixed(2)} km`;
  }
  return `${miles.toFixed(2)} mi`;
}

export function formatLaneDistance(laneMiles: number, laneKm: number, units: UnitSystem): string {
  if (units === 'metric') {
    return `${laneKm.toFixed(1)} lane-km`;
  }
  return `${laneMiles.toFixed(1)} lane-mi`;
}

export function formatElevationFt(feet: number, units: UnitSystem): string {
  if (units === 'metric') {
    return `${Math.round(feet * METERS_PER_FOOT).toLocaleString()} m`;
  }
  return `${feet.toLocaleString()} ft`;
}

export function formatSaltTotal(totalLb: number, totalKg: number, units: UnitSystem): string {
  if (units === 'metric') {
    const tonnes = totalKg / 1000;
    return tonnes >= 0.1 ? `${tonnes.toFixed(1)} t` : `${totalKg.toLocaleString()} kg`;
  }
  const tons = totalLb / 2000;
  return tons >= 0.1 ? `${tons.toFixed(1)} tons` : `${totalLb.toLocaleString()} lb`;
}

export function formatSaltLoad(totalLb: number, totalKg: number, units: UnitSystem): string {
  return units === 'metric'
    ? `${totalKg.toLocaleString()} kg`
    : `${totalLb.toLocaleString()} lb`;
}

export function formatSaltRate(lbPerLaneMi: number, kgPerLaneKm: number, units: UnitSystem): string {
  return units === 'metric'
    ? `${kgPerLaneKm} kg/ln-km`
    : `${lbPerLaneMi} lb/ln-mi`;
}

export function formatWind(mph: number, units: UnitSystem): string {
  if (units === 'metric') {
    return `${Math.round(mph * KM_PER_MILE)} km/h`;
  }
  return `${Math.round(mph)} mph`;
}
