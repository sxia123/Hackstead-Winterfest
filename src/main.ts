// Entry point: builds the map and connects the forecast, map layers and
// on-screen controls.
//
// How it fits together:
//   weather/forecast.ts  loads hourly forecast for a grid over the lower 48
//   map/fieldCanvas.ts   paints the chosen layer (ice risk, temperature...)
//   map/windCanvas.ts    animates wind particles
//   map/roadsLayer.ts    colors individual roads when zoomed in to a town
//   ui/*.ts              search, timeline, legend, details card, messages

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';

import { LOWER_48_BOUNDS, isOnLand } from './geo/usLand';
import { FieldCanvas } from './map/fieldCanvas';
import { RoadsLayer } from './map/roadsLayer';
import { computeView } from './map/view';
import type { ViewGeometry } from './map/view';
import { WindCanvas } from './map/windCanvas';
import { fetchRoads } from './roads';
import { getElement } from './ui/dom';
import { hideInfoCard, isInfoCardOpen, setupInfoCard, showInfoCard } from './ui/infoCard';
import { renderLegend } from './ui/legend';
import { setupSearch } from './ui/search';
import type { Place } from './ui/search';
import { Timeline } from './ui/timeline';
import { hideToast, showToast } from './ui/toast';
import { loadForecast, pointReport } from './weather/forecast';
import type { Forecast } from './weather/forecast';
import { LAYERS } from './weather/layers';
import type { LayerId } from './weather/layers';

// Zoom level at which single roads can be shown (about one town on screen).
const ROAD_ZOOM = 12;
// Zoom levels where the weather colors are made fainter so streets show.
const STREET_ZOOM = 10;
// While playing, redraw at most this often (keeps phones smooth).
const PLAY_REDRAW_MS = 60;

// ---------- Map ----------

const bounds = L.latLngBounds(
  [LOWER_48_BOUNDS.south, LOWER_48_BOUNDS.west],
  [LOWER_48_BOUNDS.north, LOWER_48_BOUNDS.east]
);

const map = L.map('map', {
  zoomControl: false,
  attributionControl: true,
  minZoom: 3,
  maxZoom: 17,
  zoomSnap: 0.5,
  maxBounds: bounds.pad(0.4), // stop people scrolling off to the ocean
  maxBoundsViscosity: 0.9,
  worldCopyJump: false,
});
L.control.zoom({ position: 'bottomright' }).addTo(map);
map.attributionControl.setPrefix(false);

// Street map underneath. CSS (.basemap) darkens it so the colors pop.
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  className: 'basemap',
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · ' +
    'Weather <a href="https://open-meteo.com/">Open-Meteo</a> · ' +
    'Borders US Census Bureau',
}).addTo(map);

// Our own layers get their own "panes" so they stack in the right order:
// weather colors, then wind, then roads (Leaflet's overlay pane, z 400).
map.createPane('fieldPane').style.zIndex = '350';
map.createPane('windPane').style.zIndex = '360';

const field = new FieldCanvas(map, 'fieldPane');
const wind = new WindCanvas(map, 'windPane');
const roads = new RoadsLayer(map);

// ---------- State ----------

const state = {
  forecast: null as Forecast | null,
  layer: 'ice' as LayerId,
  hour: 0,
  view: null as ViewGeometry | null,
  picked: null as { name: string; latlng: L.LatLng } | null,
  lastDraw: 0,
  drawQueued: false,
};

// Pulsing dot where the user tapped.
const pickMarker = L.marker([0, 0], {
  icon: L.divIcon({ className: 'pick-marker', html: '<span></span>', iconSize: [22, 22] }),
  interactive: false,
  keyboard: false,
});

// ---------- Drawing ----------

/** Full redraw for a new map view (after panning or zooming). */
function redrawView(): void {
  if (!state.forecast) return;
  state.view = computeView(map);
  document.body.classList.toggle('is-street-zoom', map.getZoom() >= STREET_ZOOM);
  field.draw(state.view, state.forecast, LAYERS[state.layer], state.hour);
  wind.setView(state.view, state.forecast, state.hour);
  updateRoadsButton();
}

/** Redraw for a new hour or layer (same view). Limited while playing. */
function redrawTime(): void {
  if (!state.forecast || !state.view) return;
  const wait = PLAY_REDRAW_MS - (performance.now() - state.lastDraw);
  if (document.body.classList.contains('is-playing') && wait > 0) {
    if (!state.drawQueued) {
      state.drawQueued = true;
      window.setTimeout(() => {
        state.drawQueued = false;
        redrawTime();
      }, wait);
    }
    return;
  }
  state.lastDraw = performance.now();
  field.draw(state.view, state.forecast, LAYERS[state.layer], state.hour);
  wind.updateWind(state.forecast, state.hour);
  if (roads.count > 0) roads.recolor(state.forecast, state.hour);
  refreshInfoCard();
}

map.on('zoomstart', () => {
  field.hide();
  wind.stop();
});
map.on('moveend', redrawView);
map.on('resize', redrawView);

// ---------- Timeline ----------

const timeline = new Timeline((hour) => {
  state.hour = hour;
  redrawTime();
});

// ---------- Layer buttons ----------

const layerButtons = document.querySelectorAll<HTMLButtonElement>('.layer-btn');
layerButtons.forEach((button) => {
  button.addEventListener('click', () => {
    state.layer = button.dataset.layer as LayerId;
    layerButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    renderLegend(LAYERS[state.layer]);
    redrawTime();
  });
});
renderLegend(LAYERS[state.layer]);

const windToggle = getElement('wind-toggle', HTMLInputElement);
windToggle.addEventListener('change', () => wind.setEnabled(windToggle.checked));

// ---------- Tapping the map / details card ----------

map.on('click', (event: L.LeafletMouseEvent) => {
  pickPoint(`${formatLatLon(event.latlng)}`, event.latlng);
});

function pickPoint(name: string, latlng: L.LatLng): void {
  if (!isOnLand(latlng.lat, latlng.lng)) {
    showToast('This map covers land in the lower 48 states for now.', { durationMs: 3500 });
    return;
  }
  state.picked = { name, latlng };
  pickMarker.setLatLng(latlng).addTo(map);
  refreshInfoCard();
}

function refreshInfoCard(): void {
  const fc = state.forecast;
  const picked = state.picked;
  if (!fc || !picked) return;
  const report = pointReport(fc, state.hour, picked.latlng.lat, picked.latlng.lng);
  if (report.tempF !== report.tempF) return; // NaN: no data here
  const when = fc.times[Math.round(state.hour)];
  showInfoCard(picked.name, report, when, state.hour, map.getZoom() < ROAD_ZOOM);
}

setupInfoCard(
  () => {
    hideInfoCard();
    pickMarker.remove();
    state.picked = null;
  },
  () => {
    if (!state.picked) return;
    // Fly in, then load the roads once the map has settled.
    map.once('moveend', () => void loadRoads());
    map.flyTo(state.picked.latlng, 14, { duration: 1.6 });
  }
);

function formatLatLon(latlng: L.LatLng): string {
  const lat = `${Math.abs(latlng.lat).toFixed(2)}°${latlng.lat >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(latlng.lng).toFixed(2)}°${latlng.lng >= 0 ? 'E' : 'W'}`;
  return `Near ${lat}, ${lon}`;
}

// ---------- Search ----------

setupSearch(
  (place: Place) => {
    const latlng = L.latLng(place.lat, place.lon);
    map.flyTo(latlng, 11, { duration: 1.8 });
    map.once('moveend', () => pickPoint(place.name, latlng));
  },
  (message) => showToast(message, { kind: 'error', durationMs: 4000 })
);

// ---------- Roads (town zoom) ----------

const roadsBtn = getElement('roads-btn', HTMLButtonElement);
roadsBtn.addEventListener('click', () => void loadRoads());

function updateRoadsButton(): void {
  const zoom = map.getZoom();
  if (zoom < ROAD_ZOOM - 1 && roads.count > 0) roads.clear();
  roadsBtn.hidden = !state.forecast || zoom < ROAD_ZOOM;
  if (zoom >= ROAD_ZOOM && isInfoCardOpen()) refreshInfoCard();
}

async function loadRoads(): Promise<void> {
  const fc = state.forecast;
  if (!fc) return;
  if (map.getZoom() < ROAD_ZOOM) {
    showToast('Zoom in closer to see single roads.', { durationMs: 3000 });
    return;
  }
  const b = map.getBounds();
  roadsBtn.hidden = true;
  showToast('Loading roads…', { kind: 'loading' });
  try {
    const found = await fetchRoads({
      south: b.getSouth(),
      west: b.getWest(),
      north: b.getNorth(),
      east: b.getEast(),
    });
    roads.show(found, fc, state.hour);
    const counts = roads.recolor(fc, state.hour);
    showToast(
      `${found.length} roads · ${counts.high} high risk · ${counts.medium} medium`,
      { durationMs: 4500 }
    );
  } catch (err) {
    console.error(err);
    showToast('Could not load roads (the map data server may be busy). Try again in a minute.', {
      kind: 'error',
      durationMs: 6000,
    });
  } finally {
    updateRoadsButton();
  }
}

// ---------- Welcome / help ----------

const welcome = getElement('welcome', HTMLDivElement);
const WELCOME_SEEN_KEY = 'welcome-seen-v1';
function openWelcome(): void {
  welcome.hidden = false;
  getElement('welcome-ok', HTMLButtonElement).focus();
}
getElement('welcome-ok', HTMLButtonElement).addEventListener('click', () => {
  welcome.hidden = true;
  localStorage.setItem(WELCOME_SEEN_KEY, '1');
});
getElement('help-btn', HTMLButtonElement).addEventListener('click', openWelcome);
if (!localStorage.getItem(WELCOME_SEEN_KEY)) openWelcome();

// ---------- Start ----------

// Leave room for the search bar on top and timeline at the bottom.
map.fitBounds(bounds, { paddingTopLeft: [10, 70], paddingBottomRight: [10, 150] });
document.body.classList.add('is-ready'); // triggers the intro animation

async function start(): Promise<void> {
  showToast('Loading the forecast…', { kind: 'loading' });
  try {
    const { forecast, stale } = await loadForecast();
    state.forecast = forecast;
    timeline.setTimes(forecast.times);
    redrawView();
    if (stale) {
      const saved = new Date(forecast.fetchedAt).toLocaleString(undefined, {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
      showToast(`Offline: showing the forecast saved ${saved}.`, { durationMs: 6000 });
    } else {
      hideToast();
    }
  } catch (err) {
    console.error(err);
    showToast('Could not load the forecast. Check your connection and refresh the page.', {
      kind: 'error',
    });
  }
}
void start();
