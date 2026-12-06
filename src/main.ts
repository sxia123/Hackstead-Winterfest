// Entry point: builds the map and connects the forecast, map layers and
// on-screen controls.
//
// How it fits together:
//   weather/forecast.ts  loads hourly forecast for a grid over the lower 48
//   map/fieldCanvas.ts   paints the chosen layer (ice risk, new snow...)
//   map/snowCanvas.ts    falling snow / freezing rain animation
//   map/roadsLayer.ts    colors individual roads when zoomed in to a town
//   guidance/*.ts        "What should I do?": situation, NWS alerts, tips
//   ui/*.ts              search, timeline, legend, details card, guide

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';

import { LOWER_48_BOUNDS, isOnLand } from './geo/usLand';
import { FieldCanvas } from './map/fieldCanvas';
import { RoadsLayer } from './map/roadsLayer';
import { computeView } from './map/view';
import type { ViewGeometry } from './map/view';
import { SnowCanvas } from './map/snowCanvas';
import { fetchRoads } from './roads';
import { getElement } from './ui/dom';
import { hideGuide, isGuideOpen, setupGuide, showGuide } from './ui/guide';
import { hideInfoCard, isInfoCardOpen, setupInfoCard, showInfoCard } from './ui/infoCard';
import { renderLegend } from './ui/legend';
import { setupSearch } from './ui/search';
import type { Place } from './ui/search';
import { Timeline } from './ui/timeline';
import { hideToast, showToast } from './ui/toast';
import { loadForecast, pointReport, pointSeries } from './weather/forecast';
import type { Forecast } from './weather/forecast';
import { fetchRoadElevations } from './weather/elevation';
import { LAYERS } from './weather/layers';
import type { LayerId } from './weather/layers';
import type { SaltMethod } from './weather/saltCharts';
import {
  hideSaltCalculator,
  isSaltCalculatorOpen,
  setupSaltCalculator,
  showSaltCalculator,
} from './ui/saltCalculator';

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
// weather colors, then falling snow, then roads (Leaflet's overlay pane, z 400).
map.createPane('fieldPane').style.zIndex = '350';
map.createPane('snowPane').style.zIndex = '360';

const field = new FieldCanvas(map, 'fieldPane');
const snow = new SnowCanvas(map, 'snowPane');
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
  saltMethod: 'prewet' as SaltMethod,
  stateOverride: null as string | null,
  loadingRoads: false,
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
  snow.setView(state.view, state.forecast, state.hour);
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
  snow.updateSnow(state.forecast, state.hour);
  if (roads.count > 0) {
    const summary = roads.recalculate(state.forecast, state.hour, {
      method: state.saltMethod,
      stateOverride: state.stateOverride,
    });
    if (isSaltCalculatorOpen()) showSaltCalculator(summary, state.stateOverride);
  }
  refreshInfoCard();
}

map.on('zoomstart', () => {
  field.hide();
  snow.stop();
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

const snowToggle = getElement('snow-toggle', HTMLInputElement);
snowToggle.addEventListener('change', () => snow.setEnabled(snowToggle.checked));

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
  if (isGuideOpen()) openGuide(); // guide follows the newly picked place
  else refreshInfoCard();
}

function refreshInfoCard(): void {
  const fc = state.forecast;
  const picked = state.picked;
  if (!fc || !picked || isGuideOpen()) return; // the guide covers the card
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
  },
  () => openGuide()
);

// ---------- "What should I do?" guide ----------

setupGuide(() => {
  hideGuide();
  getElement('guide-btn', HTMLButtonElement).focus({ preventScroll: true });
});
getElement('guide-btn', HTMLButtonElement).addEventListener('click', () => openGuide());

// Zoom level from which the map center is a good guess for "here".
const CENTER_GUESS_ZOOM = 8;

function openGuide(): void {
  const fc = state.forecast;
  if (!fc) {
    showToast('The forecast is still loading. Try again in a moment.', { durationMs: 3000 });
    return;
  }
  // Use the place the user picked; otherwise the middle of the map if
  // they're zoomed in on land; otherwise ask them to choose a place.
  let place = state.picked;
  if (!place) {
    const center = map.getCenter();
    if (map.getZoom() >= CENTER_GUESS_ZOOM && isOnLand(center.lat, center.lng)) {
      place = { name: formatLatLon(center), latlng: center };
    }
  }
  if (!place) {
    showToast('First search for your town or tap your area on the map.', { durationMs: 4500 });
    getElement('search-input', HTMLInputElement).focus();
    return;
  }
  hideInfoCard();
  if (window.innerWidth < 760) hideSaltCalculator();
  showGuide(place.name, place.latlng.lat, place.latlng.lng, pointSeries(fc, place.latlng.lat, place.latlng.lng));
}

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

// ---------- Roads & Ice Calculator (town zoom only) ----------

const roadsBtn = getElement('roads-btn', HTMLButtonElement);
const roadsBtnLabel = roadsBtn.querySelector('span');
roadsBtn.addEventListener('click', () => void loadRoads());

setupSaltCalculator({
  onMethodChange: (method) => {
    state.saltMethod = method;
    recalculateRoads();
  },
  onStateChange: (code) => {
    state.stateOverride = code;
    recalculateRoads();
  },
  onFocusRoad: (roadId) => roads.focusRoad(roadId),
  onRefresh: () => void loadRoads(),
  onClose: () => {
    updateRoadsButton();
  },
});

function recalculateRoads(): void {
  if (!state.forecast || roads.count === 0) return;
  const summary = roads.recalculate(state.forecast, state.hour, {
    method: state.saltMethod,
    stateOverride: state.stateOverride,
  });
  showSaltCalculator(summary, state.stateOverride);
}

function updateRoadsButton(): void {
  const zoom = map.getZoom();
  if (zoom < ROAD_ZOOM - 1 && (roads.count > 0 || isSaltCalculatorOpen())) {
    roads.clear();
    hideSaltCalculator();
  }
  roadsBtn.hidden = !state.forecast || zoom < ROAD_ZOOM || state.loadingRoads || isSaltCalculatorOpen();
  if (roadsBtnLabel) {
    roadsBtnLabel.textContent =
      roads.count > 0 ? 'Show Ice Calculator' : 'Show roads & Ice Calculator';
  }
  if (zoom >= ROAD_ZOOM && isInfoCardOpen()) refreshInfoCard();
}

async function loadRoads(): Promise<void> {
  const fc = state.forecast;
  if (!fc || state.loadingRoads) return;
  if (map.getZoom() < ROAD_ZOOM) {
    showToast('Zoom in closer to see single roads.', { durationMs: 3000 });
    return;
  }
  const b = map.getBounds();
  const center = map.getCenter();
  state.loadingRoads = true;
  roadsBtn.hidden = true;
  showToast('Loading roads & elevation…', { kind: 'loading' });
  try {
    const { roads: found, clamped } = await fetchRoads({
      south: b.getSouth(),
      west: b.getWest(),
      north: b.getNorth(),
      east: b.getEast(),
    });
    const elevations = await fetchRoadElevations(found, center.lat, center.lng);
    hideInfoCard();
    const summary = roads.show(found, fc, state.hour, elevations, {
      method: state.saltMethod,
      stateOverride: state.stateOverride,
    });
    showSaltCalculator(summary, state.stateOverride);
    const scopeNote = clamped ? ' (area capped near center)' : '';
    showToast(
      `${summary.roadsCount} roads · ${summary.counts.high} high risk · ${summary.counts.medium} medium${scopeNote}`,
      { durationMs: 4500 }
    );
  } catch (err) {
    console.error(err);
    showToast('Could not load roads (Overpass map servers are busy). Try again in a moment.', {
      kind: 'error',
      durationMs: 6000,
    });
  } finally {
    state.loadingRoads = false;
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
