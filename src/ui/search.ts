// US address, landmark, ZIP code & town search (Photon / OSM primary with
// Open-Meteo fallback), plus reverse geocoding and browser geolocation.
//
// Street addresses ("12 Oak St, Ithaca") are also checked against the US
// Census Bureau's address lookup. OpenStreetMap (behind Photon) only knows the
// house numbers volunteers have mapped, so many homes are missing there; the
// Census covers nearly every US street address. Its exact match goes first.

import { US_ALL_BOUNDS, isOnLand } from '../geo/usLand';
import { escapeHtml } from '../map/roadsLayer';
import { getElement } from './dom';
import { addClearButton, shake } from './motion';

const US_SEARCH_BBOX = '-179.9,18.5,-66.5,71.5';

export interface Place {
  name: string; // Full display name, e.g. "312 College Ave, Ithaca, NY"
  label?: string; // Primary line for autocomplete, e.g. "312 College Ave"
  sublabel?: string; // Secondary line, e.g. "Ithaca, NY 14850"
  lat: number;
  lon: number;
}

export interface SearchBias {
  lat: number;
  lon: number;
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
};

const input = getElement('search-input', HTMLInputElement);
const list = getElement('search-results', HTMLUListElement);
const locateBtn = getElement('locate-btn', HTMLButtonElement);
const searchBox = input.closest<HTMLElement>('.search') ?? input;

export function setupSearch(
  onPick: (place: Place) => void,
  onError: (msg: string) => void,
  getBias?: () => SearchBias | null
): void {
  let results: Place[] = [];
  let activeIdx = -1;
  let timer = 0;
  let requestId = 0;

  addClearButton(input, 'Clear search');

  input.addEventListener('input', () => {
    window.clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < 2) return close();
    timer = window.setTimeout(async () => {
      const id = ++requestId;
      try {
        const found = await geocodeUsPlaces(query, getBias?.() ?? undefined);
        if (id !== requestId) return;
        results = found;
        activeIdx = -1;
        render();
      } catch {
        shake(searchBox);
        onError('Search is not working right now. Try again in a moment.');
      }
    }, 240);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close();
      return;
    }
    if (list.hidden || results.length === 0) {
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
      activeIdx = (activeIdx + 1) % results.length;
      highlightActive();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      activeIdx = activeIdx <= 0 ? results.length - 1 : activeIdx - 1;
      highlightActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = results[activeIdx >= 0 ? activeIdx : 0];
      if (target) pick(target);
    }
  });

  list.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement).closest('li');
    if (item?.dataset.index) pick(results[Number(item.dataset.index)]);
  });

  document.addEventListener('pointerdown', (event) => {
    if (!(event.target as HTMLElement).closest('.search')) close();
  });

  locateBtn.addEventListener('click', () => {
    if (!navigator.geolocation) return onError('Your browser cannot share your location.');
    locateBtn.classList.add('is-busy');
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
  });

  function render(): void {
    if (results.length === 0) {
      list.innerHTML = '<li class="search__empty">No US addresses or places found</li>';
      shake(searchBox);
    } else {
      list.innerHTML = results.map((r, i) => renderSuggestionItem(r, i)).join('');
    }
    list.hidden = false;
  }

  function highlightActive(): void {
    list.querySelectorAll<HTMLLIElement>('li[data-index]').forEach((li) => {
      const selected = Number(li.dataset.index) === activeIdx;
      li.classList.toggle('is-active', selected);
      if (selected) li.scrollIntoView({ block: 'nearest' });
    });
  }

  function pick(place: Place): void {
    input.value = place.name;
    input.blur();
    close();
    onPick(place);
  }

  function close(): void {
    list.hidden = true;
    activeIdx = -1;
  }
}

export function renderSuggestionItem(place: Place, index: number): string {
  const title = escapeHtml(place.label ?? place.name);
  const sub = place.sublabel ? `<span class="search__sub">${escapeHtml(place.sublabel)}</span>` : '';
  return `<li role="option" data-index="${index}" style="--i:${index}"><span class="search__main">${title}</span>${sub}</li>`;
}

/**
 * Search US street addresses, POIs, landmarks, ZIP codes, and towns.
 * Uses OSM Photon (with US bounding box + optional proximity bias) and falls
 * back to Open-Meteo town search if Photon fails or yields no results.
 */
export async function geocodeUsPlaces(query: string, bias?: SearchBias): Promise<Place[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  // Ask the Census at the same time as Photon, but only for things that look
  // like a street address. If the Census is slow or down, we just skip it.
  const censusRequest = looksLikeStreetAddress(trimmed)
    ? queryCensus(trimmed).catch(() => [] as Place[])
    : Promise.resolve([] as Place[]);

  let photonResults: Place[] = [];
  try {
    photonResults = await queryPhoton(trimmed, bias);
  } catch {
    // Photon failed: the Census or Open-Meteo results below can still help.
  }

  const exact = await censusRequest;
  if (exact.length > 0) return mergeAddressMatches(exact, photonResults);
  if (photonResults.length > 0) return photonResults;
  return queryOpenMeteoFallback(trimmed);
}

/** "12 Oak St", "71 E Main St" or "12B Main Street": a house number, then a word. */
function looksLikeStreetAddress(query: string): boolean {
  return /^\d+[a-z]?(-\d+)?\s+[a-z]/i.test(query);
}

/** Look up an exact US street address with the Census Bureau (free, no key). */
async function queryCensus(query: string): Promise<Place[]> {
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

async function queryPhoton(query: string, bias?: SearchBias): Promise<Place[]> {
  const params = new URLSearchParams({
    q: query,
    limit: '10',
    lang: 'en',
    bbox: US_SEARCH_BBOX,
  });
  if (bias && isOnLand(bias.lat, bias.lon)) {
    params.set('lat', bias.lat.toFixed(4));
    params.set('lon', bias.lon.toFixed(4));
    params.set('location_bias_scale', '0.3');
  }

  const res = await fetch(`${PHOTON_API}?${params}`, { signal: AbortSignal.timeout(5500) });
  if (!res.ok) throw new Error(`Geocoding returned ${res.status}`);
  const json: PhotonResponse = await res.json();

  const out: Place[] = [];
  const seenLabels = new Set<string>();

  for (const feat of json.features ?? []) {
    const coords = feat.geometry?.coordinates;
    const props = feat.properties;
    if (!coords || !props) continue;
    const [lon, lat] = coords;
    if (props.countrycode && props.countrycode !== 'US') continue;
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
    // Skip near-duplicate house nodes within ~150 m on the same street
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

  return out;
}

function formatPhotonPlace(p: PhotonProperties, lat: number, lon: number): Place {
  const stateAbbr = p.state ? (US_STATE_ABBR[p.state] ?? p.state) : '';
  const city = p.city ?? p.town ?? p.village ?? p.locality ?? p.district ?? '';

  // Primary line: street address ("312 College Ave"), POI name, ZIP, or city name.
  let label = p.name?.trim() ?? '';
  if (p.housenumber && p.street) {
    const streetLine = `${p.housenumber} ${p.street}`;
    // If name is identical or just the house number, display clean street line;
    // if name is a POI ("Walmart Supercenter"), keep POI name first.
    if (!label || label === p.housenumber || label.toLowerCase() === streetLine.toLowerCase()) {
      label = streetLine;
    }
  } else if (!label && p.street) {
    label = p.street;
  } else if (!label && city) {
    label = city;
  } else if (!label && p.postcode) {
    label = p.postcode;
  }

  // Secondary context line: e.g. "Ithaca, NY 14850" or "Fairgrounds Pkwy · Ithaca, NY"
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
    lat,
    lon,
  };
}

async function queryOpenMeteoFallback(query: string): Promise<Place[]> {
  // Open-Meteo only matches bare city names well, so strip trailing ", ST" if typed.
  const cityOnly = query.split(',')[0].trim();
  const params = new URLSearchParams({
    name: cityOnly || query,
    count: '6',
    language: 'en',
    countryCode: 'US',
    format: 'json',
  });
  const response = await fetch(`${OPEN_METEO_GEOCODE}?${params}`, {
    signal: AbortSignal.timeout(5000),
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
        lat: r.latitude,
        lon: r.longitude,
      };
    });
}
