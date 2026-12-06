// Official watches, warnings and advisories from the National Weather
// Service (NWS) for one spot. Free, no key, US only.
// API docs: https://www.weather.gov/documentation/services-web-api
//
// Browsers send their own User-Agent header (we can't change it from a web
// page), which NWS accepts. Results are kept for 10 minutes so tapping
// around doesn't flood their servers.

export interface Alert {
  event: string; // e.g. "Winter Storm Warning"
  headline: string;
  severity: string; // Extreme, Severe, Moderate, Minor, Unknown
  ends: Date | null;
  instruction: string; // what NWS says to do (may be empty)
  areaDesc: string;
}

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; alerts: Alert[] }>();

const SEVERITY_ORDER = ['Extreme', 'Severe', 'Moderate', 'Minor', 'Unknown'];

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
      headline: p.headline ?? p.event,
      severity: p.severity,
      ends: p.ends || p.expires ? new Date((p.ends || p.expires)!) : null,
      instruction: (p.instruction ?? '').replace(/\s+/g, ' ').trim(),
      areaDesc: p.areaDesc,
    }))
    .sort((a, b) => rank(a.severity) - rank(b.severity));

  cache.set(key, { at: Date.now(), alerts });
  return alerts;
}

function rank(severity: string): number {
  const i = SEVERITY_ORDER.indexOf(severity);
  return i < 0 ? SEVERITY_ORDER.length : i;
}

/** Link to the NWS forecast page for a spot, which lists alerts in full. */
export function nwsPageUrl(lat: number, lon: number): string {
  return `https://forecast.weather.gov/MapClick.php?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
}
