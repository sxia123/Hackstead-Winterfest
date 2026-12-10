// Entry point: builds the map and connects the forecast, map layers,
// road ice & salt dispatch calculator, NWS alerts, and safety guide.

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@fontsource-variable/inter'; // the app's font, bundled (no Google Fonts call)
import './style.css';

import { fetchTownBoundary, filterRoadsInBoundary } from './geo/townBoundary';
import type { TownBoundary } from './geo/townBoundary';
import { LOWER_48_BOUNDS, isOnLand } from './geo/usLand';
import { fetchAlerts } from './guidance/alerts';
import { FieldCanvas } from './map/fieldCanvas';
import { RoadsLayer } from './map/roadsLayer';
import { SnowCanvas } from './map/snowCanvas';
import { computeView } from './map/view';
import type { ViewGeometry } from './map/view';
import { fetchRoads } from './roads';
import { setAlertIndicator, setupAlertIndicator } from './ui/alertIndicator';
import { getElement } from './ui/dom';
import { hideGuide, isGuideOpen, setupGuide, showGuide } from './ui/guide';
import { fillIcons } from './ui/icons';
import { setupThemeToggle } from './ui/theme';
import { hideInfoCard, isInfoCardOpen, setupInfoCard, showInfoCard } from './ui/infoCard';
import { renderLegend } from './ui/legend';
import {
  hideSaltCalculator,
  isSaltCalculatorOpen,
  setupSaltCalculator,
  showSaltCalculator,
} from './ui/saltCalculator';
import { setupSearch } from './ui/search';
import type { Place } from './ui/search';
import { Timeline } from './ui/timeline';
import { hideToast, showToast } from './ui/toast';
import { formatInches, formatTemp, loadUnits, saveUnits } from './ui/units';
import type { UnitSystem } from './ui/units';
import { DEMO_PRESETS, evaluateSpot, findActiveStormTarget } from './weather/demoSpots';
import { fetchRoadElevations } from './weather/elevation';
import { loadForecast, pointReport, pointSeries } from './weather/forecast';
import type { Forecast } from './weather/forecast';
import { LAYERS } from './weather/layers';
import type { LayerId } from './weather/layers';
import type { SaltMethod } from './weather/saltCharts';

const ROAD_ZOOM = 11;
const TOWN_BORDER_ZOOM = 9;
const STREET_ZOOM = 10;
const CENTER_GUESS_ZOOM = 8;
const PLAY_REDRAW_MS = 60;
const WORKFLOW_HINT_KEY = 'workflow-hint-dismissed-v1';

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
  maxBounds: bounds.pad(0.4),
  maxBoundsViscosity: 0.9,
  worldCopyJump: false,
});
L.control.zoom({ position: 'topright' }).addTo(map);
map.attributionControl.setPrefix(false);

fillIcons();
setupThemeToggle();
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  className: 'basemap',
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · ' +
    'Weather <a href="https://open-meteo.com/">Open-Meteo</a> · ' +
    'Borders US Census Bureau',
}).addTo(map);

map.createPane('fieldPane').style.zIndex = '350';
map.createPane('snowPane').style.zIndex = '360';

const field = new FieldCanvas(map, 'fieldPane');
const snow = new SnowCanvas(map, 'snowPane');
const roads = new RoadsLayer(map);
let townOutline: L.Polygon | null = null;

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
  areaMode: 'view' as 'view' | 'town',
  townBoundary: null as TownBoundary | null,
  units: loadUnits() as UnitSystem,
};

const pickMarker = L.marker([0, 0], {
  icon: L.divIcon({ className: 'pick-marker', html: '<span></span>', iconSize: [22, 22] }),
  interactive: false,
  keyboard: false,
});

// ---------- Drawing ----------

function redrawView(): void {
  if (!state.forecast) return;
  state.view = computeView(map);
  document.body.classList.toggle('is-street-zoom', map.getZoom() >= STREET_ZOOM);
  field.draw(state.view, state.forecast, LAYERS[state.layer], state.hour);
  snow.setView(state.view, state.forecast, state.hour);
  updateRoadsButton();
}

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
      units: state.units,
    });
    if (isSaltCalculatorOpen()) {
      showSaltCalculator(
        summary,
        state.stateOverride,
        { mode: state.areaMode, townName: state.townBoundary?.name },
        state.units
      );
    }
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
    renderLegend(LAYERS[state.layer], state.units);
    redrawTime();
  });
});
renderLegend(LAYERS[state.layer], state.units);

const snowToggle = getElement('snow-toggle', HTMLInputElement);
snowToggle.addEventListener('change', () => snow.setEnabled(snowToggle.checked));

// ---------- Units toggle ----------

const unitUsBtn = getElement('unit-us', HTMLButtonElement);
const unitMetricBtn = getElement('unit-metric', HTMLButtonElement);

function applyUnits(units: UnitSystem): void {
  state.units = units;
  saveUnits(units);
  unitUsBtn.setAttribute('aria-pressed', String(units === 'us'));
  unitMetricBtn.setAttribute('aria-pressed', String(units === 'metric'));
  renderLegend(LAYERS[state.layer], units);
  roads.setUnits(units);
  if (roads.count > 0) recalculateRoads();
  if (isInfoCardOpen()) refreshInfoCard();
  if (isGuideOpen() && state.forecast && state.picked) {
    showGuide(
      state.picked.name,
      state.picked.latlng.lat,
      state.picked.latlng.lng,
      pointSeries(state.forecast, state.picked.latlng.lat, state.picked.latlng.lng),
      state.forecast.fetchedAt,
      units
    );
  }
  if (!demoMenu.hidden) renderDemoMenu();
}

unitUsBtn.addEventListener('click', () => applyUnits('us'));
unitMetricBtn.addEventListener('click', () => applyUnits('metric'));
unitUsBtn.setAttribute('aria-pressed', String(state.units === 'us'));
unitMetricBtn.setAttribute('aria-pressed', String(state.units === 'metric'));

// ---------- Spot details & NWS alerts ----------

let alertCheck = 0;

map.on('click', (event: L.LeafletMouseEvent) => {
  pickPoint(formatLatLon(event.latlng), event.latlng);
});

function pickPoint(name: string, latlng: L.LatLng): void {
  if (!isOnLand(latlng.lat, latlng.lng)) {
    showToast('This planner covers land in the lower 48 US states.', { durationMs: 3500 });
    return;
  }
  state.picked = { name, latlng };
  pickMarker.setLatLng(latlng).addTo(map);
  if (isGuideOpen() && state.forecast) {
    showGuide(
      name,
      latlng.lat,
      latlng.lng,
      pointSeries(state.forecast, latlng.lat, latlng.lng),
      state.forecast.fetchedAt,
      state.units
    );
  } else {
    refreshInfoCard();
    void checkAlerts(latlng);
  }
}

function refreshInfoCard(): void {
  const fc = state.forecast;
  const picked = state.picked;
  if (!fc || !picked || isGuideOpen()) return;
  const report = pointReport(fc, state.hour, picked.latlng.lat, picked.latlng.lng);
  if (report.tempF !== report.tempF) return;
  const when = fc.times[Math.round(state.hour)];
  showInfoCard(picked.name, report, when, state.hour, state.units);
}

async function checkAlerts(latlng: L.LatLng): Promise<void> {
  const id = ++alertCheck;
  setAlertIndicator(null);
  try {
    const alerts = await fetchAlerts(latlng.lat, latlng.lng);
    if (id === alertCheck) setAlertIndicator(alerts);
  } catch (err) {
    console.error(err);
  }
}

setupInfoCard(
  () => {
    hideInfoCard();
    pickMarker.remove();
    state.picked = null;
    setAlertIndicator(null);
  },
  () => {
    if (!state.picked) return;
    void loadFullTown(state.picked.latlng.lat, state.picked.latlng.lng);
  },
  () => openGuide()
);

// ---------- Safety & NWS Alerts Guide ----------

setupAlertIndicator(() => openGuide());
setupGuide(
  () => {
    hideGuide();
    if (state.picked && !isSaltCalculatorOpen()) refreshInfoCard();
  },
  (alerts) => setAlertIndicator(alerts)
);
getElement('guide-btn', HTMLButtonElement).addEventListener('click', () => {
  if (isGuideOpen()) hideGuide();
  else openGuide();
});

function openGuide(): void {
  const fc = state.forecast;
  if (!fc) {
    showToast('Forecast is still loading. Try again in a moment.', { durationMs: 3000 });
    return;
  }
  let place = state.picked;
  if (!place && state.townBoundary) {
    const b = state.townBoundary.bounds;
    const center = L.latLng((b.south + b.north) / 2, (b.west + b.east) / 2);
    place = { name: state.townBoundary.name, latlng: center };
  }
  if (!place) {
    const center = map.getCenter();
    if (map.getZoom() >= CENTER_GUESS_ZOOM && isOnLand(center.lat, center.lng)) {
      place = { name: formatLatLon(center), latlng: center };
    }
  }
  if (!place) {
    showToast('Search for a town, use Quick jump, or tap anywhere on the map first.', {
      durationMs: 4500,
    });
    getElement('search-input', HTMLInputElement).focus();
    return;
  }
  hideInfoCard();
  if (window.innerWidth < 760 && isSaltCalculatorOpen()) {
    hideSaltCalculator();
    updateRoadsButton();
  }
  const { lat, lng } = place.latlng;
  showGuide(place.name, lat, lng, pointSeries(fc, lat, lng), fc.fetchedAt, state.units);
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
    map.flyTo(latlng, 11, { duration: 1.6 });
    map.once('moveend', () => pickPoint(place.name, latlng));
  },
  (message) => showToast(message, { kind: 'error', durationMs: 4000 })
);

// ---------- Quick Jump (Active Storm & Case-Study Towns) ----------

const demoBtn = getElement('demo-btn', HTMLButtonElement);
const demoMenu = getElement('demo-menu', HTMLDivElement);
const demoStormBtn = getElement('demo-storm-btn', HTMLButtonElement);
const demoStormSub = getElement('demo-storm-sub', HTMLSpanElement);
const demoPresetsEl = getElement('demo-presets', HTMLDivElement);

function renderDemoMenu(): void {
  const fc = state.forecast;
  if (fc) {
    const storm = findActiveStormTarget(fc, state.hour);
    const tempStr = formatTemp(storm.tempF, state.units);
    const snowStr = formatInches(storm.snowRateIn, state.units);
    demoStormSub.textContent = storm.hasActiveRisk
      ? `${storm.name} · ${tempStr}${storm.snowRateIn >= 0.3 ? ` · ${snowStr} snow` : ''}`
      : `Calm US forecast — jump to ${storm.name}`;
  } else {
    demoStormSub.textContent = 'Waiting for US forecast…';
  }

  demoPresetsEl.replaceChildren(
    ...DEMO_PRESETS.map((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'demo-menu__item';
      btn.setAttribute('role', 'menuitem');

      const left = document.createElement('span');
      left.className = 'demo-menu__item-main';
      const title = document.createElement('strong');
      title.textContent = preset.name;
      const sub = document.createElement('span');
      sub.textContent = preset.subtitle;
      left.append(title, sub);

      const badge = document.createElement('span');
      badge.className = 'demo-menu__badge';
      if (fc) {
        const cond = evaluateSpot(fc, state.hour, preset.lat, preset.lon);
        badge.dataset.tone = cond.tone;
        badge.textContent = `${formatTemp(cond.tempF, state.units)} · ${
          cond.freezingRain
            ? 'Freezing rain'
            : cond.tone === 'high'
              ? 'High risk'
              : cond.snow24hIn >= 1
                ? `${formatInches(cond.snow24hIn, state.units)}`
                : cond.tone === 'medium'
                  ? 'Med risk'
                  : 'Clear'
        }`;
      } else {
        badge.textContent = '…';
      }

      btn.append(left, badge);
      btn.addEventListener('click', () => {
        closeDemoMenu();
        jumpToPlace(preset.name, preset.lat, preset.lon, preset.zoom);
      });
      return btn;
    })
  );
}

function jumpToPlace(name: string, lat: number, lon: number, zoom: number): void {
  const latlng = L.latLng(lat, lon);
  map.flyTo(latlng, zoom, { duration: 1.4 });
  map.once('moveend', () => pickPoint(name, latlng));
}

function closeDemoMenu(): void {
  demoMenu.hidden = true;
  demoBtn.setAttribute('aria-expanded', 'false');
}

demoBtn.addEventListener('click', () => {
  const willOpen = demoMenu.hidden;
  if (willOpen) {
    renderDemoMenu();
    demoMenu.hidden = false;
    demoBtn.setAttribute('aria-expanded', 'true');
  } else {
    closeDemoMenu();
  }
});

demoStormBtn.addEventListener('click', () => {
  closeDemoMenu();
  if (!state.forecast) {
    showToast('Forecast is still loading. Try again in a moment.', { durationMs: 3000 });
    return;
  }
  const storm = findActiveStormTarget(state.forecast, state.hour);
  jumpToPlace(storm.name, storm.lat, storm.lon, storm.zoom);
});

document.addEventListener('pointerdown', (event) => {
  if (!demoMenu.hidden && !(event.target as HTMLElement).closest('.demo-wrap')) {
    closeDemoMenu();
  }
});

// ---------- Roads & Salt Calculator ----------

const areaActions = getElement('area-actions', HTMLDivElement);
const roadsBtn = getElement('roads-btn', HTMLButtonElement);
const roadsBtnLabel = roadsBtn.querySelector('span');
const townBtn = getElement('town-btn', HTMLButtonElement);

roadsBtn.addEventListener('click', () => {
  clearTownBoundary();
  state.areaMode = 'view';
  void loadViewRoads();
});
townBtn.addEventListener('click', () => {
  const pos = state.picked?.latlng ?? map.getCenter();
  void loadFullTown(pos.lat, pos.lng);
});

setupSaltCalculator({
  onMethodChange: (method) => {
    state.saltMethod = method;
    recalculateRoads();
  },
  onStateChange: (code) => {
    state.stateOverride = code;
    recalculateRoads();
  },
  onFocusRoad: (roadId) => roads.focusRoad(roadId, isSaltCalculatorOpen()),
  onFullTown: () => {
    const pos = state.picked?.latlng ?? map.getCenter();
    void loadFullTown(pos.lat, pos.lng);
  },
  onOpenGuide: () => openGuide(),
  onRefresh: () => {
    if (state.areaMode === 'town' && state.townBoundary) {
      const b = state.townBoundary.bounds;
      void loadFullTown((b.south + b.north) / 2, (b.west + b.east) / 2);
    } else {
      void loadViewRoads();
    }
  },
  onClose: () => {
    updateRoadsButton();
  },
});

function clearTownBoundary(): void {
  townOutline?.remove();
  townOutline = null;
  state.townBoundary = null;
}

function setTownBoundaryOutline(boundary: TownBoundary): void {
  clearTownBoundary();
  state.townBoundary = boundary;
  townOutline = L.polygon(boundary.latLngRings, {
    color: '#38bdf8',
    weight: 2,
    dashArray: '6 4',
    fillColor: '#38bdf8',
    fillOpacity: 0.05,
    interactive: false,
  }).addTo(map);
}

function recalculateRoads(): void {
  if (!state.forecast || roads.count === 0) return;
  const summary = roads.recalculate(state.forecast, state.hour, {
    method: state.saltMethod,
    stateOverride: state.stateOverride,
    units: state.units,
  });
  showSaltCalculator(
    summary,
    state.stateOverride,
    { mode: state.areaMode, townName: state.townBoundary?.name },
    state.units
  );
}

function updateRoadsButton(): void {
  const zoom = map.getZoom();
  const minKeepZoom = state.areaMode === 'town' ? TOWN_BORDER_ZOOM - 1 : ROAD_ZOOM - 1;
  if (zoom < minKeepZoom && (roads.count > 0 || isSaltCalculatorOpen())) {
    roads.clear();
    clearTownBoundary();
    state.areaMode = 'view';
    hideSaltCalculator();
  }
  const canShowActions = Boolean(state.forecast) && !state.loadingRoads && !isSaltCalculatorOpen();
  const showViewBtn = canShowActions && zoom >= ROAD_ZOOM;
  const showTownBtn = canShowActions && zoom >= TOWN_BORDER_ZOOM;
  roadsBtn.hidden = !showViewBtn;
  townBtn.hidden = !showTownBtn;
  areaActions.hidden = !showViewBtn && !showTownBtn;
  if (roadsBtnLabel) {
    roadsBtnLabel.textContent = roads.count > 0 ? 'Show salt calculator' : 'Roads in view';
  }
  if (zoom >= ROAD_ZOOM && isInfoCardOpen()) refreshInfoCard();
}

async function loadViewRoads(): Promise<void> {
  const fc = state.forecast;
  if (!fc || state.loadingRoads) return;
  if (map.getZoom() < ROAD_ZOOM) {
    showToast('Zoom in closer or click "Calculate full town" to use town borders.', { durationMs: 3500 });
    return;
  }
  const b = map.getBounds();
  const center = map.getCenter();
  state.loadingRoads = true;
  areaActions.hidden = true;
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
    if (window.innerWidth < 760) hideGuide();
    dismissWorkflowHint();

    const summary = roads.show(found, fc, state.hour, elevations, {
      method: state.saltMethod,
      stateOverride: state.stateOverride,
      units: state.units,
    });
    showSaltCalculator(summary, state.stateOverride, { mode: 'view' }, state.units);
    const scopeNote = clamped ? ' (viewport capped)' : '';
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

async function loadFullTown(lat: number, lon: number): Promise<void> {
  const fc = state.forecast;
  if (!fc || state.loadingRoads) return;
  state.loadingRoads = true;
  areaActions.hidden = true;
  showToast('Finding official town borders…', { kind: 'loading' });
  try {
    const boundary = await fetchTownBoundary(lat, lon);
    if (!boundary) {
      state.loadingRoads = false;
      clearTownBoundary();
      state.areaMode = 'view';
      showToast('No municipal border found here — loading roads in view.', { durationMs: 3500 });
      if (map.getZoom() < ROAD_ZOOM) {
        map.once('moveend', () => void loadViewRoads());
        map.flyTo([lat, lon], 13, { duration: 1.2 });
      } else {
        void loadViewRoads();
      }
      return;
    }

    state.areaMode = 'town';
    setTownBoundaryOutline(boundary);
    const cLat = (boundary.bounds.south + boundary.bounds.north) / 2;
    const cLon = (boundary.bounds.west + boundary.bounds.east) / 2;
    const centerPt = L.latLng(cLat, cLon);
    state.picked = { name: boundary.name, latlng: centerPt };
    void checkAlerts(centerPt);

    const rightPad = window.innerWidth >= 760 ? 440 : 20;
    const bottomPad = window.innerWidth >= 760 ? 120 : 260;
    map.fitBounds(
      [
        [boundary.bounds.south, boundary.bounds.west],
        [boundary.bounds.north, boundary.bounds.east],
      ],
      { paddingTopLeft: [24, 78], paddingBottomRight: [rightPad, bottomPad], maxZoom: 14 }
    );

    showToast(`Loading roads & terrain in ${boundary.name}…`, { kind: 'loading' });
    const { roads: allInBox, clamped } = await fetchRoads(boundary.bounds, { fullArea: true });
    const inTown = filterRoadsInBoundary(allInBox, boundary);
    const townRoads = inTown.length > 0 ? inTown : allInBox;
    const elevations = await fetchRoadElevations(townRoads, cLat, cLon);

    hideInfoCard();
    if (window.innerWidth < 760) hideGuide();
    dismissWorkflowHint();

    const summary = roads.show(townRoads, fc, state.hour, elevations, {
      method: state.saltMethod,
      stateOverride: state.stateOverride,
      units: state.units,
    });
    showSaltCalculator(
      summary,
      state.stateOverride,
      { mode: 'town', townName: boundary.name },
      state.units
    );
    const scopeNote = clamped ? ' (area capped to limit)' : '';
    showToast(
      `${boundary.name}: ${summary.roadsCount} roads · ${summary.counts.high} high · ${summary.counts.medium} medium${scopeNote}`,
      { durationMs: 4500 }
    );
  } catch (err) {
    console.error(err);
    showToast('Could not load town roads (map servers may be busy). Try again in a moment.', {
      kind: 'error',
      durationMs: 6000,
    });
  } finally {
    state.loadingRoads = false;
    updateRoadsButton();
  }
}

// ---------- Workflow Hint & "How the Model Works" Modal ----------

const workflowHint = getElement('workflow-hint', HTMLDivElement);
const welcomeModal = getElement('welcome', HTMLDivElement);

function dismissWorkflowHint(): void {
  workflowHint.hidden = true;
  try {
    localStorage.setItem(WORKFLOW_HINT_KEY, '1');
  } catch {
    // Ignore storage errors.
  }
}

function shouldShowWorkflowHint(): boolean {
  try {
    return !localStorage.getItem(WORKFLOW_HINT_KEY);
  } catch {
    return false;
  }
}

function openModelModal(): void {
  welcomeModal.hidden = false;
  getElement('welcome-ok', HTMLButtonElement).focus();
}

function closeModelModal(): void {
  welcomeModal.hidden = true;
}

getElement('workflow-dismiss', HTMLButtonElement).addEventListener('click', dismissWorkflowHint);
getElement('workflow-how', HTMLButtonElement).addEventListener('click', openModelModal);
getElement('help-btn', HTMLButtonElement).addEventListener('click', openModelModal);
getElement('welcome-ok', HTMLButtonElement).addEventListener('click', closeModelModal);
getElement('welcome-close', HTMLButtonElement).addEventListener('click', closeModelModal);
welcomeModal.addEventListener('click', (event) => {
  if (event.target === welcomeModal) closeModelModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (!welcomeModal.hidden) closeModelModal();
    if (!demoMenu.hidden) closeDemoMenu();
  }
});

if (shouldShowWorkflowHint()) {
  workflowHint.hidden = false;
}

// ---------- Start ----------

map.fitBounds(bounds, { paddingTopLeft: [14, 84], paddingBottomRight: [14, 130] });
document.body.classList.add('is-ready');

async function start(): Promise<void> {
  showToast('Loading 48-hour US forecast…', { kind: 'loading' });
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
