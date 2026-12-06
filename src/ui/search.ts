// Town search (Open-Meteo's free geocoding API, US only) and "my location".

import { getElement } from './dom';
import { escapeHtml } from '../map/roadsLayer';

export interface Place {
  name: string; // e.g. "Ithaca, New York"
  lat: number;
  lon: number;
}

interface GeocodeResult {
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string; // state
}

const input = getElement('search-input', HTMLInputElement);
const list = getElement('search-results', HTMLUListElement);
const locateBtn = getElement('locate-btn', HTMLButtonElement);

export function setupSearch(onPick: (place: Place) => void, onError: (msg: string) => void): void {
  let results: Place[] = [];
  let timer = 0;
  let requestId = 0;

  input.addEventListener('input', () => {
    window.clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < 2) return close();
    // Wait until typing pauses, so we don't search on every key press.
    timer = window.setTimeout(async () => {
      const id = ++requestId;
      try {
        const found = await geocode(query);
        if (id !== requestId) return; // a newer search already started
        results = found;
        render();
      } catch {
        onError('Search is not working right now. Try again in a moment.');
      }
    }, 250);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && results[0]) pick(results[0]);
    if (event.key === 'Escape') close();
  });

  list.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement).closest('li');
    if (item?.dataset.index) pick(results[Number(item.dataset.index)]);
  });

  // Close the list when tapping elsewhere.
  document.addEventListener('pointerdown', (event) => {
    if (!(event.target as HTMLElement).closest('.search')) close();
  });

  locateBtn.addEventListener('click', () => {
    if (!navigator.geolocation) return onError('Your browser cannot share your location.');
    locateBtn.classList.add('is-busy');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locateBtn.classList.remove('is-busy');
        onPick({ name: 'Your location', lat: pos.coords.latitude, lon: pos.coords.longitude });
      },
      () => {
        locateBtn.classList.remove('is-busy');
        onError('Could not get your location. Check that location access is allowed.');
      },
      { enableHighAccuracy: false, timeout: 10000 }
    );
  });

  function render(): void {
    if (results.length === 0) {
      list.innerHTML = '<li class="search__empty">No US towns found</li>';
    } else {
      list.innerHTML = results
        .map((r, i) => `<li role="option" data-index="${i}">${escapeHtml(r.name)}</li>`)
        .join('');
    }
    list.hidden = false;
  }

  function pick(place: Place): void {
    input.value = place.name;
    input.blur(); // hides the phone keyboard
    close();
    onPick(place);
  }

  function close(): void {
    list.hidden = true;
  }
}

async function geocode(query: string): Promise<Place[]> {
  const params = new URLSearchParams({
    name: query,
    count: '6',
    language: 'en',
    countryCode: 'US',
    format: 'json',
  });
  const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`);
  if (!response.ok) throw new Error(`Geocoding returned ${response.status}`);
  const json: { results?: GeocodeResult[] } = await response.json();
  return (json.results ?? []).map((r) => ({
    name: r.admin1 ? `${r.name}, ${r.admin1}` : r.name,
    lat: r.latitude,
    lon: r.longitude,
  }));
}
