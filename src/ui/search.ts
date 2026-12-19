// Google Maps-style instant autocomplete for US addresses, POIs, ZIP codes & towns.
// Uses OSM Photon (with local proximity bias & in-memory cache), Open-Meteo
// fallback, recent-search history, Home/GPS quick picks, and bold match highlights.
//
// Street addresses ("12 Oak St, Ithaca") are also checked against the US Census
// Bureau's address lookup (/api/census-geocode), since OSM often lacks house
// numbers while Census covers nearly every US street address. Exact matches go first.

import { US_ALL_BOUNDS, isInCanada, isOnLand } from '../geo/usLand';
import { escapeHtml } from '../map/roadsLayer';
import { RateLimitError, consumeQuota, dedupeInflight, sanitizeSearchQuery } from './antiSpam';
import { getElement } from './dom';
import { iconHtml } from './icons';
import type { IconName } from './icons';
import type { HomePlace } from './mode';
import { addClearButton, shake } from './motion';

const SEARCH_BBOX = '-179.9,18.5,-52.0,83.2';
const RECENT_KEY = 'recent-searches-v1';
const MAX_RECENT = 5;
const DEBOUNCE_MS = 120;

export type PlaceKind =
  | 'address'
  | 'place'
  | 'city'
  | 'postcode'
  | 'recent'
  | 'home'
  | 'gps';

export interface Place {
  name: string; // Full display name, e.g. "312 College Ave, Ithaca, NY"
  label?: string; // Primary line for autocomplete, e.g. "312 College Ave"
  sublabel?: string; // Secondary line, e.g. "Ithaca, NY 14850"
  kind?: PlaceKind;
  lat: number;
  lon: number;
}

export interface SearchBias {
  lat: number;
  lon: number;
  zoom?: number;
}

interface PhotonProperties {
  name?: string;
  housenumber?: string;
  street?: string;
  locality?: string;
  district?: string;
  city?: string;
  town?: string;
  village?: string;
  county?: string;
  state?: string;
  postcode?: string;
  countrycode?: string;
  osm_key?: string;
  osm_value?: string;
  type?: string;
}

interface PhotonResponse {
  features?: {
    geometry?: { coordinates?: [number, number] };
    properties?: PhotonProperties;
  }[];
}

interface OpenMeteoGeocodeResult {
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string;
}

interface QuickPickRow {
  type: 'gps' | 'place';
  icon: IconName;
  title: string;
  sub: string;
  place?: Place;
}

const PHOTON_API = 'https://photon.komoot.io/api/';
const PHOTON_REVERSE = 'https://photon.komoot.io/reverse';
const OPEN_METEO_GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
// Our own path, relayed to geocoding.geo.census.gov (see vite.config.ts and
// vercel.json). The browser can't call the Census site directly.
const CENSUS_GEOCODE = '/api/census-geocode';

interface CensusResponse {
  result?: {
    addressMatches?: {
      matchedAddress: string; // e.g. "108 E GREEN ST, ITHACA, NY, 14850"
      coordinates: { x: number; y: number }; // x = longitude, y = latitude
    }[];
  };
}

const US_STATE_ABBR: Record<string, string> = {
  Alabama: 'AL',
  Alaska: 'AK',
  Arizona: 'AZ',
  Arkansas: 'AR',
  California: 'CA',
  Colorado: 'CO',
  Connecticut: 'CT',
  Delaware: 'DE',
  'District of Columbia': 'DC',
  Florida: 'FL',
  Georgia: 'GA',
  Hawaii: 'HI',
  Idaho: 'ID',
  Illinois: 'IL',
  Indiana: 'IN',
  Iowa: 'IA',
  Kansas: 'KS',
  Kentucky: 'KY',
  Louisiana: 'LA',
  Maine: 'ME',
  Maryland: 'MD',
  Massachusetts: 'MA',
  Michigan: 'MI',
  Minnesota: 'MN',
  Mississippi: 'MS',
  Missouri: 'MO',
  Montana: 'MT',
  Nebraska: 'NE',
  Nevada: 'NV',
  'New Hampshire': 'NH',
  'New Jersey': 'NJ',
  'New Mexico': 'NM',
  'New York': 'NY',
  'North Carolina': 'NC',
  'North Dakota': 'ND',
  Ohio: 'OH',
  Oklahoma: 'OK',
  Oregon: 'OR',
  Pennsylvania: 'PA',
  'Rhode Island': 'RI',
  'South Carolina': 'SC',
  'South Dakota': 'SD',
  Tennessee: 'TN',
  Texas: 'TX',
  Utah: 'UT',
  Vermont: 'VT',
  Virginia: 'VA',
  Washington: 'WA',
  'West Virginia': 'WV',
  Wisconsin: 'WI',
  Wyoming: 'WY',
  // Canada (provinces & territories)
  Alberta: 'AB',
  'British Columbia': 'BC',
  Manitoba: 'MB',
  'New Brunswick': 'NB',
  'Newfoundland and Labrador': 'NL',
  'Northwest Territories': 'NT',
  'Nova Scotia': 'NS',
  Nunavut: 'NU',
  Ontario: 'ON',
  'Prince Edward Island': 'PE',
  Quebec: 'QC',
  Québec: 'QC',
  Saskatchewan: 'SK',
  Yukon: 'YT',
  'Yukon Territory': 'YT',
};

const STATE_SUFFIX_RE = new RegExp(
  `[,\\s]+(${Object.entries(US_STATE_ABBR)
    .flatMap(([name, abbr]) => [abbr, name.replace(/\s+/g, '\\s+')])
    .join('|')})$`,
  'i'
);

const STARTER_PLACES: Place[] = [
  { name: 'Anchorage, AK', label: 'Anchorage', sublabel: 'Alaska · Active winter conditions', kind: 'city', lat: 61.2181, lon: -149.9003 },
  { name: 'Ithaca, NY', label: 'Ithaca', sublabel: 'New York · Hills & bridges', kind: 'city', lat: 42.444, lon: -76.5019 },
  { name: 'Denver, CO', label: 'Denver', sublabel: 'Colorado · Elevation test', kind: 'city', lat: 39.7392, lon: -104.9903 },
];

// Session cache for instant autocomplete on backspace or repeat queries.
const queryCache = new Map<string, Place[]>();

const input = getElement('search-input', HTMLInputElement);
const list = getElement('search-results', HTMLUListElement);
const locateBtn = getElement('locate-btn', HTMLButtonElement);
const searchBox = input.closest<HTMLElement>('.search') ?? input;

export function setupSearch(
  onPick: (place: Place) => void,
  onError: (msg: string) => void,
  getBias?: () => SearchBias | null,
  getHome?: () => HomePlace | null
): void {
  let results: Place[] = [];
  let quickRows: QuickPickRow[] = [];
  let dropdownMode: 'quick' | 'search' = 'quick';
  let activeIdx = -1;
  let timer = 0;
  let requestId = 0;
  let activeAbort: AbortController | null = null;

  function renderQuickPicks(): void {
    const rows: QuickPickRow[] = [
      {
        type: 'gps',
        icon: 'locate',
        title: 'Your location',
        sub: 'Use current GPS position',
      },
    ];
    const home = getHome?.();
    if (home) {
      rows.push({
        type: 'place',
        icon: 'house',
        title: home.name,
        sub: 'Saved home town',
        place: { name: home.name, label: home.name, sublabel: 'Saved home town', kind: 'home', lat: home.lat, lon: home.lon },
      });
    }
    const recents = loadRecentPlaces();
    for (const r of recents.slice(0, 4)) {
      if (home && Math.abs(r.lat - home.lat) < 0.01 && Math.abs(r.lon - home.lon) < 0.01) continue;
      rows.push({
        type: 'place',
        icon: 'clock',
        title: r.label ?? r.name,
        sub: r.sublabel ?? 'Recent search',
        place: { ...r, kind: 'recent' },
      });
    }
    if (recents.length === 0) {
      for (const s of STARTER_PLACES) {
        if (home && Math.abs(s.lat - home.lat) < 0.01 && Math.abs(s.lon - home.lon) < 0.01) continue;
        rows.push({
          type: 'place',
          icon: 'pin',
          title: s.label ?? s.name,
          sub: s.sublabel ?? s.name,
          place: s,
        });
      }
    }

    quickRows = rows;
    dropdownMode = 'quick';
    activeIdx = -1;
    list.innerHTML = rows
      .map(
        (r, i) => `
          <li role="option" data-quick="${i}">
            <span class="search__row-icon">${iconHtml(r.icon, 15)}</span>
            <span class="search__row-text">
              <span class="search__main">${escapeHtml(r.title)}</span>
              <span class="search__sub">${escapeHtml(r.sub)}</span>
            </span>
          </li>
        `
      )
      .join('');
    openList();
  }

  function runAutocomplete(query: string): void {
    const bias = getBias?.() ?? undefined;
    const cached = getCachedPlaces(query, bias);
    if (cached) {
      results = cached;
      dropdownMode = 'search';
      activeIdx = -1;
      renderResults(query);
      return;
    }

    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;
    const id = ++requestId;
    searchBox.classList.add('is-busy');

    timer = window.setTimeout(async () => {
      try {
        const found = await geocodeUsPlaces(query, bias, controller.signal);
        if (id !== requestId || controller.signal.aborted) return;
        results = found;
        dropdownMode = 'search';
        activeIdx = -1;
        renderResults(query);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        shake(searchBox);
        onError(
          err instanceof RateLimitError
            ? err.message
            : 'Search is not working right now. Try again in a moment.'
        );
      } finally {
        if (id === requestId) searchBox.classList.remove('is-busy');
      }
    }, DEBOUNCE_MS);
  }

  input.addEventListener('focus', () => {
    const q = input.value.trim();
    if (q.length < 2) {
      renderQuickPicks();
    } else if (results.length > 0) {
      dropdownMode = 'search';
      renderResults(q);
    } else {
      runAutocomplete(q);
    }
  });

  addClearButton(input, 'Clear search');

  input.addEventListener('input', () => {
    window.clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < 2) {
      activeAbort?.abort();
      searchBox.classList.remove('is-busy');
      renderQuickPicks();
      return;
    }
    runAutocomplete(query);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close();
      return;
    }
    const count = dropdownMode === 'quick' ? quickRows.length : results.length;
    if (list.hidden || count === 0) {
      if (event.key === 'Enter' && input.value.trim().length >= 2) {
        void (async () => {
          try {
            const found = await geocodeUsPlaces(input.value.trim(), getBias?.() ?? undefined);
            if (found[0]) pick(found[0]);
            else shake(searchBox);
          } catch {
            // Ignore transient error on quick Enter.
          }
        })();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      activeIdx = (activeIdx + 1) % count;
      highlightActive();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      activeIdx = activeIdx <= 0 ? count - 1 : activeIdx - 1;
      highlightActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (dropdownMode === 'quick') {
        const target = quickRows[activeIdx >= 0 ? activeIdx : 0];
        if (target) chooseQuickRow(target);
      } else {
        const target = results[activeIdx >= 0 ? activeIdx : 0];
        if (target) pick(target);
      }
    }
  });

  list.addEventListener('mousedown', (event) => {
    // Keep input focused cleanly until click completes.
    event.preventDefault();
  });

  list.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement).closest('li');
    if (!item) return;
    if (item.dataset.quick !== undefined) {
      const target = quickRows[Number(item.dataset.quick)];
      if (target) chooseQuickRow(target);
      return;
    }
    if (item.dataset.index !== undefined) {
      const target = results[Number(item.dataset.index)];
      if (target) pick(target);
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (!(event.target as HTMLElement).closest('.search')) close();
  });

  document.addEventListener('focusin', (event) => {
    if (!(event.target as HTMLElement).closest('.search')) close();
  });

  locateBtn.addEventListener('click', triggerGpsLocate);

  function triggerGpsLocate(): void {
    if (!navigator.geolocation) return onError('Your browser cannot share your location.');
    locateBtn.classList.add('is-busy');
    close();
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lon } = pos.coords;
        const resolved = await reverseGeocodePlace(lat, lon);
        locateBtn.classList.remove('is-busy');
        onPick({
          name: resolved ?? 'Your location',
          lat,
          lon,
        });
      },
      () => {
        locateBtn.classList.remove('is-busy');
        shake(searchBox);
        onError('Could not get your location. Check that location access is allowed.');
      },
      { enableHighAccuracy: false, timeout: 10000 }
    );
  }

  function chooseQuickRow(row: QuickPickRow): void {
    if (row.type === 'gps') {
      triggerGpsLocate();
    } else if (row.place) {
      pick(row.place);
    }
  }

  function renderResults(query: string): void {
    if (results.length === 0) {
      list.innerHTML = '<li class="search__empty">No US addresses or places found</li>';
      shake(searchBox);
    } else {
      list.innerHTML = results.map((r, i) => renderSuggestionItem(r, i, query)).join('');
    }
    openList();
  }

  function highlightActive(): void {
    list.querySelectorAll<HTMLLIElement>('li[role="option"]').forEach((li, i) => {
      const selected = i === activeIdx;
      li.classList.toggle('is-active', selected);
      if (selected) li.scrollIntoView({ block: 'nearest' });
    });
  }

  function openList(): void {
    list.hidden = false;
    searchBox.classList.add('is-open');
  }

  function pick(place: Place): void {
    saveRecentPlace(place);
    input.value = place.name;
    input.blur();
    close();
    onPick(place);
  }

  function close(): void {
    list.hidden = true;
    searchBox.classList.remove('is-open');
    activeIdx = -1;
  }
}

export function renderSuggestionItem(place: Place, index: number, query = ''): string {
  const iconName = iconForPlaceKind(place.kind);
  const titleHtml = highlightMatch(place.label ?? place.name, query);
  const sub = place.sublabel ? `<span class="search__sub">${escapeHtml(place.sublabel)}</span>` : '';
  return `
    <li role="option" data-index="${index}" style="--i:${index}">
      <span class="search__row-icon">${iconHtml(iconName, 15)}</span>
      <span class="search__row-text">
        <span class="search__main">${titleHtml}</span>
        ${sub}
      </span>
    </li>
  `;
}

function iconForPlaceKind(kind?: PlaceKind): IconName {
  if (kind === 'recent') return 'clock';
  if (kind === 'home') return 'house';
  if (kind === 'gps') return 'locate';
  if (kind === 'place') return 'building';
  return 'pin';
}

function highlightMatch(text: string, query: string): string {
  const tokens = query
    .trim()
    .split(/[\s,]+/)
    .filter((t) => t.length >= 2)
    .slice(0, 4);
  if (tokens.length === 0) return escapeHtml(text);

  const escapedTokens = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escapedTokens.join('|')})`, 'ig');
  let out = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIdx) {
      out += escapeHtml(text.slice(lastIdx, match.index));
    }
    out += `<mark class="search__match">${escapeHtml(match[0])}</mark>`;
    lastIdx = match.index + match[0].length;
    if (match[0].length === 0) break;
  }
  if (lastIdx < text.length) out += escapeHtml(text.slice(lastIdx));
  return out;
}

export function loadRecentPlaces(): Place[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<Place>[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is Place =>
          typeof p.name === 'string' &&
          typeof p.lat === 'number' &&
          typeof p.lon === 'number' &&
          Number.isFinite(p.lat) &&
          Number.isFinite(p.lon)
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function saveRecentPlace(place: Place): void {
  if (!place.name || place.name === 'Your location') return;
  try {
    const current = loadRecentPlaces().filter(
      (p) =>
        p.name.toLowerCase() !== place.name.toLowerCase() &&
        (Math.abs(p.lat - place.lat) > 0.002 || Math.abs(p.lon - place.lon) > 0.002)
    );
    const entry: Place = {
      name: place.name,
      label: place.label,
      sublabel: place.sublabel,
      kind: 'recent',
      lat: place.lat,
      lon: place.lon,
    };
    const next = [entry, ...current].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage limits.
  }
}

function shouldUseLocalBias(query: string, bias?: SearchBias): boolean {
  if (!bias || !isOnLand(bias.lat, bias.lon)) return false;
  if (typeof bias.zoom === 'number' && bias.zoom < 8) return false;
  // Don't override explicit city+state searches like "Buffalo NY" with local streets.
  if (!/^\d/.test(query) && STATE_SUFFIX_RE.test(query)) return false;
  return true;
}

function cacheKey(query: string, bias?: SearchBias): string {
  const useBias = shouldUseLocalBias(query, bias);
  const bKey = useBias && bias ? `@${bias.lat.toFixed(1)},${bias.lon.toFixed(1)}` : '';
  return `${query.toLowerCase()}${bKey}`;
}

function getCachedPlaces(query: string, bias?: SearchBias): Place[] | null {
  return queryCache.get(cacheKey(query, bias)) ?? null;
}

/**
 * Search US street addresses, POIs, landmarks, ZIP codes, and towns.
 * Uses OSM Photon (with smart proximity bias) and falls back cleanly to Open-Meteo.
 */
export async function geocodeUsPlaces(
  query: string,
  bias?: SearchBias,
  signal?: AbortSignal
): Promise<Place[]> {
  const trimmed = sanitizeSearchQuery(query);
  if (trimmed.length < 2) return [];

  const key = cacheKey(trimmed, bias);
  const hit = queryCache.get(key);
  if (hit) return hit;

  consumeQuota('search');

  return dedupeInflight(`geo:${key}`, async () => {
    // Ask US Census in parallel with Photon for US street addresses; skip
    // queries that look Canadian (postal code or province name/code).
    const censusRequest = looksLikeStreetAddress(trimmed) && !looksCanadianQuery(trimmed)
      ? queryCensus(trimmed, signal).catch(() => [] as Place[])
      : Promise.resolve([] as Place[]);

    let photonResults: Place[] = [];
    try {
      photonResults = await queryPhoton(trimmed, bias, signal);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
    }

    const exact = await censusRequest;
    let found = exact.length > 0 ? mergeAddressMatches(exact, photonResults) : photonResults;
    if (found.length === 0) {
      found = await queryOpenMeteoFallback(trimmed, signal);
    }

    if (queryCache.size >= 40) {
      const oldest = queryCache.keys().next().value;
      if (oldest) queryCache.delete(oldest);
    }
    queryCache.set(key, found);
    return found;
  });
}

/** "12 Oak St", "71 E Main St" or "12B Main Street": a house number, then a word. */
function looksLikeStreetAddress(query: string): boolean {
  return /^\d+[a-z]?(-\d+)?\s+[a-z]/i.test(query);
}

const CANADA_QUERY_RE =
  /\b([A-Za-z]\d[A-Za-z]\s?\d[A-Za-z]\d|ON|QC|BC|AB|MB|SK|NS|NB|NL|PE|NT|YT|NU|Ontario|Quebec|Qu[eé]bec|British Columbia|Alberta|Manitoba|Saskatchewan|Nova Scotia|New Brunswick|Newfoundland|Prince Edward Island|Yukon|Nunavut|Northwest Territories)\b/i;

function looksCanadianQuery(query: string): boolean {
  return CANADA_QUERY_RE.test(query);
}

/** Look up an exact US street address with the Census Bureau (free, no key). */
async function queryCensus(query: string, signal?: AbortSignal): Promise<Place[]> {
  if (signal?.aborted) return [];
  const params = new URLSearchParams({
    address: query,
    benchmark: 'Public_AR_Current',
    format: 'json',
  });
  const res = await fetch(`${CENSUS_GEOCODE}?${params}`, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) return [];
  const json: CensusResponse = await res.json();
  return (json.result?.addressMatches ?? []).slice(0, 2).map((match) => {
    // "108 E GREEN ST, ITHACA, NY, 14850" -> street, city, state, ZIP
    const [street = '', city = '', state = '', zip = ''] = match.matchedAddress
      .split(',')
      .map((part) => part.trim());
    const label = titleCase(street);
    const cityState = [titleCase(city), state].filter(Boolean).join(', ');
    return {
      name: cityState ? `${label}, ${cityState}` : label,
      label,
      sublabel: [cityState, zip].filter(Boolean).join(' ') || undefined,
      kind: 'address' as const,
      lat: match.coordinates.y,
      lon: match.coordinates.x,
    };
  });
}

/**
 * Census matches go first. Photon results for the same house are dropped
 * (same house number within about 300 m), the rest stay below.
 */
function mergeAddressMatches(exact: Place[], photon: Place[]): Place[] {
  const houseNumber = (place: Place): string => (place.label ?? '').match(/^\d+\S*/)?.[0] ?? '';
  const others = photon.filter(
    (p) =>
      !exact.some(
        (e) =>
          houseNumber(e) !== '' &&
          houseNumber(e) === houseNumber(p) &&
          Math.abs(e.lat - p.lat) < 0.003 &&
          Math.abs(e.lon - p.lon) < 0.003
      )
  );
  return [...exact, ...others].slice(0, 6);
}

/** "108 E GREEN ST" -> "108 E Green St" (compass directions stay capitals). */
function titleCase(text: string): string {
  return text
    .toLowerCase()
    .split(' ')
    .map((word) =>
      /^(n|s|e|w|ne|nw|se|sw)$/.test(word)
        ? word.toUpperCase()
        : word.charAt(0).toUpperCase() + word.slice(1)
    )
    .join(' ');
}

const nearestTownCache = new Map<string, string>();

/** Resolve a coordinate pair to a readable US street or town name. */
export async function reverseGeocodePlace(lat: number, lon: number): Promise<string | null> {
  try {
    const res = await fetch(`${PHOTON_REVERSE}?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const json: PhotonResponse = await res.json();
    const feat = json.features?.[0];
    if (!feat?.properties) return null;
    const formatted = formatPhotonPlace(feat.properties, lat, lon);
    return formatted.name;
  } catch {
    return null;
  }
}

/**
 * Find the closest US city/town label (e.g. "Near Morris, OK") for any point on land.
 * Uses Photon's city/locality layer first and falls back to NOAA/NWS relativeLocation.
 */
export async function reverseNearestTown(lat: number, lon: number): Promise<string | null> {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = nearestTownCache.get(key);
  if (cached) return cached;

  return dedupeInflight(`town:${key}`, async () => {
    let label: string | null = null;

    try {
      const url = `${PHOTON_REVERSE}?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&layer=city&layer=locality&radius=40`;
      const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (res.ok) {
        const json: PhotonResponse = await res.json();
        const feat = json.features?.find(
          (f) =>
            !f.properties?.countrycode ||
            f.properties.countrycode === 'US' ||
            f.properties.countrycode === 'CA'
        );
        const p = feat?.properties;
        const town = p?.name?.trim() || p?.city || p?.town || p?.village || p?.locality;
        if (town) {
          const st = p?.state ? (US_STATE_ABBR[p.state] ?? p.state) : '';
          label = st ? `Near ${town}, ${st}` : `Near ${town}`;
        }
      }
    } catch {
      // Fall through to NWS relativeLocation below (US only).
    }

    if (!label && !isInCanada(lat, lon)) {
      try {
        const res = await fetch(
          `https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (res.ok) {
          const json: {
            properties?: {
              relativeLocation?: { properties?: { city?: string; state?: string } };
            };
          } = await res.json();
          const rel = json.properties?.relativeLocation?.properties;
          const city = rel?.city?.trim();
          const st = rel?.state?.trim();
          if (city) {
            label = st ? `Near ${city}, ${US_STATE_ABBR[st] ?? st}` : `Near ${city}`;
          }
        }
      } catch {
        // Ignore network failure and return null.
      }
    }

    if (label) nearestTownCache.set(key, label);
    return label;
  });
}

async function queryPhoton(
  query: string,
  bias?: SearchBias,
  externalSignal?: AbortSignal
): Promise<Place[]> {
  const params = new URLSearchParams({
    q: query,
    limit: '10',
    lang: 'en',
    bbox: SEARCH_BBOX,
  });
  if (shouldUseLocalBias(query, bias) && bias) {
    params.set('lat', bias.lat.toFixed(4));
    params.set('lon', bias.lon.toFixed(4));
    params.set('location_bias_scale', '0.18');
  }

  const timeoutSignal = AbortSignal.timeout(5500);
  const signal = externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal;

  const res = await fetch(`${PHOTON_API}?${params}`, { signal });
  if (!res.ok) throw new Error(`Geocoding returned ${res.status}`);
  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('json')) {
    throw new Error('Geocoder returned non-JSON response');
  }
  const json: PhotonResponse = await res.json();

  const isZipQuery =
    /^\d{5}$/.test(query) || /^[A-Za-z]\d[A-Za-z]\s?\d[A-Za-z]\d$/.test(query);
  const out: Place[] = [];
  const seenLabels = new Set<string>();

  for (const feat of json.features ?? []) {
    const coords = feat.geometry?.coordinates;
    const props = feat.properties;
    if (!coords || !props) continue;
    const [lon, lat] = coords;
    if (props.countrycode && props.countrycode !== 'US' && props.countrycode !== 'CA') continue;
    if (
      lat < US_ALL_BOUNDS.south ||
      lat > US_ALL_BOUNDS.north ||
      lon < US_ALL_BOUNDS.west ||
      lon > US_ALL_BOUNDS.east
    ) {
      continue;
    }

    const place = formatPhotonPlace(props, lat, lon);
    const dedupeKey = `${place.label?.toLowerCase() ?? ''}|${place.sublabel?.toLowerCase() ?? ''}`;
    if (seenLabels.has(dedupeKey)) continue;
    const nearDuplicate = out.some(
      (existing) =>
        existing.label === place.label &&
        Math.abs(existing.lat - lat) < 0.0015 &&
        Math.abs(existing.lon - lon) < 0.0015
    );
    if (nearDuplicate) continue;

    seenLabels.add(dedupeKey);
    out.push(place);
    if (out.length >= 6) break;
  }

  if (isZipQuery) {
    out.sort((a, b) => Number(b.kind === 'postcode') - Number(a.kind === 'postcode'));
  }
  return out;
}

function formatPhotonPlace(p: PhotonProperties, lat: number, lon: number): Place {
  const stateAbbr = p.state ? (US_STATE_ABBR[p.state] ?? p.state) : '';
  const city = p.city ?? p.town ?? p.village ?? p.locality ?? p.district ?? '';

  let label = p.name?.trim() ?? '';
  let kind: PlaceKind = 'place';

  if (p.osm_value === 'postcode') {
    kind = 'postcode';
  } else if (p.type === 'city' || p.type === 'town' || p.type === 'district' || p.osm_value === 'city' || p.osm_value === 'town' || p.osm_value === 'village') {
    kind = 'city';
  } else if (p.housenumber && p.street) {
    const streetLine = `${p.housenumber} ${p.street}`;
    if (!label || label === p.housenumber || label.toLowerCase() === streetLine.toLowerCase()) {
      label = streetLine;
      kind = 'address';
    } else {
      kind = 'place';
    }
  } else if (p.type === 'street') {
    kind = 'address';
  }

  if (!label && p.street) {
    label = p.street;
    kind = 'address';
  } else if (!label && city) {
    label = city;
    kind = 'city';
  } else if (!label && p.postcode) {
    label = p.postcode;
    kind = 'postcode';
  }

  const subParts: string[] = [];
  if (p.name && p.street && !label.includes(p.street) && !(p.housenumber && label === `${p.housenumber} ${p.street}`)) {
    subParts.push(p.housenumber ? `${p.housenumber} ${p.street}` : p.street);
  }
  const cityState = [city && city !== label ? city : '', stateAbbr].filter(Boolean).join(', ');
  if (cityState) subParts.push(cityState);
  else if (p.county && p.county !== label) {
    subParts.push([p.county, stateAbbr].filter(Boolean).join(', '));
  }
  if (p.postcode && p.postcode !== label && !cityState.includes(p.postcode)) {
    if (subParts.length > 0) subParts[subParts.length - 1] += ` ${p.postcode}`;
    else subParts.push(p.postcode);
  }

  const sublabel = subParts.join(' · ');
  const compactRegion = [city && city !== label ? city : '', stateAbbr].filter(Boolean).join(', ');
  const fullName = compactRegion ? `${label}, ${compactRegion}` : label || `${lat.toFixed(3)}, ${lon.toFixed(3)}`;

  return {
    name: fullName,
    label: label || fullName,
    sublabel: sublabel || undefined,
    kind,
    lat,
    lon,
  };
}

async function queryOpenMeteoFallback(query: string, signal?: AbortSignal): Promise<Place[]> {
  const cityOnly = query.split(',')[0].trim();
  const params = new URLSearchParams({
    name: cityOnly || query,
    count: '10',
    language: 'en',
    format: 'json',
  });
  const response = await fetch(`${OPEN_METEO_GEOCODE}?${params}`, {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Geocoding returned ${response.status}`);
  const json: { results?: OpenMeteoGeocodeResult[] } = await response.json();
  return (json.results ?? [])
    .filter((r) => isOnLand(r.latitude, r.longitude))
    .map((r) => {
      const abbr = r.admin1 ? (US_STATE_ABBR[r.admin1] ?? r.admin1) : '';
      return {
        name: abbr ? `${r.name}, ${abbr}` : r.name,
        label: r.name,
        sublabel: r.admin1 || undefined,
        kind: 'city',
        lat: r.latitude,
        lon: r.longitude,
      };
    });
}
