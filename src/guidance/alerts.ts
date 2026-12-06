// Official watches, warnings and advisories from the National Weather
// Service (NWS) for one spot. Free, no key, US only.
// API docs: https://www.weather.gov/documentation/services-web-api
//
// Browsers send their own User-Agent header (we can't change it from a web
// page), which NWS accepts. Results are kept for 10 minutes so tapping
// around doesn't flood their servers.

/**
 * How urgent an alert is, from the last word of its name
 * ("Winter Storm Warning" -> warning). Meanings follow the NWS
 * definitions: https://www.weather.gov/lwx/warningsdefined
 */
export type AlertTier = 'warning' | 'watch' | 'advisory' | 'other';

export const TIER_INFO: Record<AlertTier, { action: string; meaning: string }> = {
  warning: {
    action: 'Take action now',
    meaning: 'A warning means dangerous weather is happening now or about to happen.',
  },
  watch: {
    action: 'Get ready',
    meaning: 'A watch means dangerous weather is possible, usually within the next 2 days.',
  },
  advisory: {
    action: 'Use caution',
    meaning: 'An advisory means weather that will cause real trouble, but is not severe enough for a warning.',
  },
  other: {
    action: 'Stay informed',
    meaning: 'A statement is extra information from forecasters.',
  },
};

const TIER_ORDER: AlertTier[] = ['warning', 'watch', 'advisory', 'other'];

export function alertTier(event: string): AlertTier {
  if (/(Warning|Emergency)$/i.test(event)) return 'warning';
  if (/Watch$/i.test(event)) return 'watch';
  if (/Advisory$/i.test(event)) return 'advisory';
  return 'other';
}

// Which NWS alerts count as WINTER emergencies for this app. We still show
// other alerts (floods, wind...), but winter ones are listed first.
const WINTER_WORDS = /winter|snow|blizzard|\bice\b|freez|sleet|cold|wind chill|frost|avalanche/i;

export function isWinterAlert(event: string): boolean {
  return WINTER_WORDS.test(event);
}

/** The most urgent level among a list of alerts (or null if none). */
export function topTier(alerts: Alert[]): AlertTier | null {
  return alerts.length ? alerts[0].tier : null;
}

export interface Alert {
  event: string; // e.g. "Winter Storm Warning"
  tier: AlertTier;
  winter: boolean;
  headline: string;
  severity: string; // Extreme, Severe, Moderate, Minor, Unknown
  ends: Date | null;
  instruction: string; // what NWS says to do (may be empty)
  areaDesc: string;
}

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; alerts: Alert[] }>();


interface NwsFeature {
  properties: {
    event: string;
    headline: string | null;
    severity: string;
    ends: string | null;
    expires: string | null;
    instruction: string | null;
    areaDesc: string;
  };
}

export async function fetchAlerts(lat: number, lon: number): Promise<Alert[]> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.alerts;

  const response = await fetch(`https://api.weather.gov/alerts/active?point=${key}`, {
    headers: { Accept: 'application/geo+json' },
  });
  if (!response.ok) throw new Error(`NWS returned ${response.status}`);
  const json: { features: NwsFeature[] } = await response.json();

  const alerts = json.features
    .map(({ properties: p }) => ({
      event: p.event,
      tier: alertTier(p.event),
      winter: isWinterAlert(p.event),
      headline: p.headline ?? p.event,
      severity: p.severity,
      ends: p.ends || p.expires ? new Date((p.ends || p.expires)!) : null,
      instruction: (p.instruction ?? '').replace(/\s+/g, ' ').trim(),
      areaDesc: p.areaDesc,
    }))
    // Most urgent first; among equals, winter alerts first.
    .sort(
      (a, b) =>
        TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier) ||
        Number(b.winter) - Number(a.winter)
    );

  cache.set(key, { at: Date.now(), alerts });
  return alerts;
}

/** Link to the NWS forecast page for a spot, which lists alerts in full. */
export function nwsPageUrl(lat: number, lon: number): string {
  return `https://forecast.weather.gov/MapClick.php?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
}
