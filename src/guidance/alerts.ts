// Official watches, warnings and advisories:
//   - US: National Weather Service (api.weather.gov)
//   - Canada: Environment and Climate Change Canada (api.weather.gc.ca)
// Free, no key. Results are cached for 10 minutes.

import { isInCanada } from '../geo/usLand';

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

interface EcccFeature {
  properties: {
    alert_type?: string | null;
    alert_name_en?: string | null;
    alert_short_name_en?: string | null;
    alert_text_en?: string | null;
    feature_name_en?: string | null;
    province?: string | null;
    status_en?: string | null;
    risk_colour_en?: string | null;
    expiration_datetime?: string | null;
    event_end_datetime?: string | null;
  };
}

function ecccTier(alertType: string, event: string): AlertTier {
  const t = alertType.toLowerCase();
  if (t.includes('warning') || t.includes('emergency')) return 'warning';
  if (t.includes('watch')) return 'watch';
  if (t.includes('advisory')) return 'advisory';
  return alertTier(event);
}

function ecccSeverity(tier: AlertTier, riskColour: string | null | undefined): string {
  const c = (riskColour ?? '').toLowerCase();
  if (c === 'red') return 'Extreme';
  if (c === 'orange' || tier === 'warning') return 'Severe';
  if (c === 'yellow' || tier === 'watch') return 'Moderate';
  return 'Minor';
}

function titleCase(text: string): string {
  return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function shortEcccInstruction(text: string | null | undefined): string {
  if (!text) return '';
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return '';
  // Skip boilerplate "Please continue to monitor..." footer lines.
  const useful = paragraphs.find((p) => !/^please continue to monitor/i.test(p)) ?? paragraphs[0];
  return useful;
}

async function fetchCanadaAlerts(lat: number, lon: number): Promise<Alert[]> {
  const pad = 0.05;
  const bbox = `${(lon - pad).toFixed(3)},${(lat - pad).toFixed(3)},${(lon + pad).toFixed(3)},${(lat + pad).toFixed(3)}`;
  const url = `https://api.weather.gc.ca/collections/weather-alerts/items?f=json&limit=10&bbox=${bbox}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Environment Canada returned ${response.status}`);
  const json: { features?: EcccFeature[] } = await response.json();

  const seen = new Set<string>();
  const alerts: Alert[] = [];

  for (const feat of json.features ?? []) {
    const p = feat.properties;
    if (!p || p.status_en?.toLowerCase() === 'ended') continue;
    const rawName = p.alert_name_en?.trim() || p.alert_short_name_en?.trim();
    if (!rawName) continue;
    const event = titleCase(rawName);
    const areaDesc = p.feature_name_en?.trim() || p.province?.trim() || 'Canada';
    const dedupeKey = `${event.toLowerCase()}|${areaDesc.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const tier = ecccTier(p.alert_type ?? '', event);
    const endsRaw = p.event_end_datetime || p.expiration_datetime;
    alerts.push({
      event,
      tier,
      winter: isWinterAlert(event),
      headline: `${event} — ${areaDesc}`,
      severity: ecccSeverity(tier, p.risk_colour_en),
      ends: endsRaw ? new Date(endsRaw) : null,
      instruction: shortEcccInstruction(p.alert_text_en),
      areaDesc,
    });
  }

  return alerts.sort(
    (a, b) =>
      TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier) ||
      Number(b.winter) - Number(a.winter)
  );
}

export async function fetchAlerts(lat: number, lon: number): Promise<Alert[]> {
  const key = `${isInCanada(lat, lon) ? 'CA' : 'US'}:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.alerts;

  if (isInCanada(lat, lon)) {
    const alerts = await fetchCanadaAlerts(lat, lon);
    cache.set(key, { at: Date.now(), alerts });
    return alerts;
  }

  const point = `${lat.toFixed(2)},${lon.toFixed(2)}`; // not `key`: NWS rejects the "US:" prefix
  const response = await fetch(`https://api.weather.gov/alerts/active?point=${point}`, {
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

/** Link to Environment and Climate Change Canada's official weather alerts. */
export function ecccAlertsUrl(): string {
  return 'https://weather.gc.ca/warnings/index_e.html';
}
