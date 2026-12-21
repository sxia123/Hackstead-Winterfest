// Entry point: builds the map and connects the US forecast, high-resolution
// local forecasts, road ice & salt dispatch calculator, commute route checker,
// county/town boundaries, NWS alerts, and safety guide.

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@fontsource-variable/inter';
import './style.css';

import { loadSavedTown } from './geo/savedTowns';
import {
  fetchCountyBoundary,
  fetchTownBoundary,
  filterRoadsInBoundary,
} from './geo/townBoundary';
import type { TownBoundary } from './geo/townBoundary';
import { CONUS_BOUNDS, US_ALL_BOUNDS, isOnLand } from './geo/usLand';
import { fetchAlerts } from './guidance/alerts';
import { FieldCanvas } from './map/fieldCanvas';
import { RoadsLayer } from './map/roadsLayer';
import type { AudienceMode, RoadScope } from './map/roadsLayer';
import { SnowCanvas } from './map/snowCanvas';
import { computeView } from './map/view';
import type { ViewGeometry } from './map/view';
import { FULL_AREA_LIMITS, clampBox, fetchRoads } from './roads';
import type { BoundingBox } from './roads';
import { setAlertIndicator, setupAlertIndicator } from './ui/alertIndicator';
import { hideBootScreen, setBootStatus } from './ui/bootScreen';
import { setupCommutePanel } from './ui/commute';
import { fillChecks } from './ui/checks';
import { getElement, setReplayTimes } from './ui/dom';
import { hideGuide, isGuideOpen, setupGuide, showGuide } from './ui/guide';
import { fillIcons } from './ui/icons';
import {
  hideInfoCard,
  isInfoCardOpen,
  setInfoCardLoading,
  setupInfoCard,
  showInfoCard,
} from './ui/infoCard';
import { renderLegend } from './ui/legend';
import {
  clearHomePlace,
  loadAudienceMode,
  loadHomePlace,
  loadRoadScope,
  saveAudienceMode,
  saveHomePlace,
  saveRoadScope,
} from './ui/mode';
import type { HomePlace } from './ui/mode';
import {
  addSlidingThumb,
  addTilt,
  avatarGroup,
  morphClose,
  morphOpen,
  revealText,
  swapText,
  tiltAll,
} from './ui/motion';
import {
  cancelSaltCalculatorLoading,
  hideSaltCalculator,
  isSaltCalculatorLoading,
  isSaltCalculatorOpen,
  setupSaltCalculator,
  showSaltCalculator,
  showSaltCalculatorLoading,
} from './ui/saltCalculator';
import { reverseNearestTown, setupSearch } from './ui/search';
import type { Place } from './ui/search';
import { setupThemeToggle } from './ui/theme';
import { Timeline } from './ui/timeline';
import { hideToast, showToast } from './ui/toast';
import { setupTutorial, startTutorial } from './ui/tutorial';
import { formatInches, formatTemp, loadUnits, saveUnits } from './ui/units';
import type { UnitSystem } from './ui/units';
import { DEMO_PRESETS, evaluateSpot, findActiveStormTarget } from './weather/demoSpots';
import { fetchRoadElevations } from './weather/elevation';
import { loadForecast, pointReport, pointSeries } from './weather/forecast';
import { STORMS, loadStorm } from './weather/stormReplay';
import type { StormReplay } from './weather/stormReplay';
import type { Forecast, PointReport, PointSeries } from './weather/forecast';
import { LAYERS } from './weather/layers';
import type { LayerId } from './weather/layers';
import {
  coversPoint,
  fetchLocalForecast,
  fetchSpotLocalForecast,
  localPointSeries,
  sampleLocalReport,
} from './weather/localForecast';
import type { LocalForecast } from './weather/localForecast';
import type { SaltMethod } from './weather/saltCharts';

const ROAD_ZOOM = 11;
const TOWN_BORDER_ZOOM = 9;
const COUNTY_BORDER_ZOOM = 8;
const STREET_ZOOM = 10;
const CENTER_GUESS_ZOOM = 8;
const PLAY_REDRAW_MS = 60;

// ---------- Map ----------

const bounds = L.latLngBounds(
  [CONUS_BOUNDS.south, CONUS_BOUNDS.west],
  [CONUS_BOUNDS.north, CONUS_BOUNDS.east]
);
const maxPanBounds = L.latLngBounds(
  [US_ALL_BOUNDS.south, US_ALL_BOUNDS.west],
  [US_ALL_BOUNDS.north, US_ALL_BOUNDS.east]
);

const map = L.map('map', {
  zoomControl: false,
  attributionControl: true,
  minZoom: 2,
  maxZoom: 17,
  zoomSnap: 0.25,
  zoomDelta: 0.5,
  wheelDebounceTime: 80,
  wheelPxPerZoomLevel: 100,
  inertiaDeceleration: 2400,
  maxBounds: maxPanBounds.pad(0.25),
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
    'Borders US Census &amp; StatCan',
}).addTo(map);

map.createPane('fieldPane').style.zIndex = '350';
map.createPane('snowPane').style.zIndex = '360';

const field = new FieldCanvas(map, 'fieldPane');
const snow = new SnowCanvas(map, 'snowPane');
const roads = new RoadsLayer(map);
let areaOutline: L.Polygon | null = null;

// ---------- State ----------

const state = {
  forecast: null as Forecast | null,
  localForecast: null as LocalForecast | null,
  /** Set while replaying a past storm. `live` is what to go back to. */
  replay: null as { storm: StormReplay; live: Forecast } | null,
  layer: 'ice' as LayerId,
  hour: 0,
  view: null as ViewGeometry | null,
  picked: null as { name: string; latlng: L.LatLng } | null,
  home: loadHomePlace() as HomePlace | null,
  lastDraw: 0,
  drawQueued: false,
  saltMethod: 'prewet' as SaltMethod,
  stateOverride: null as string | null,
  loadingRoads: false,
  areaMode: 'view' as 'view' | 'town' | 'county',
  boundary: null as TownBoundary | null,
  roadScope: loadRoadScope() as RoadScope,
  audience: loadAudienceMode() as AudienceMode,
  units: loadUnits() as UnitSystem,
};

const pickMarker = L.marker([0, 0], {
  icon: L.divIcon({ className: 'pick-marker', html: '<span></span>', iconSize: [22, 22] }),
  interactive: false,
  keyboard: false,
});

// ---------- Commute Route Checker ----------

const commuteBtn = getElement('commute-btn', HTMLButtonElement);
const commute = setupCommutePanel(
  map,
  () => {
    const c = map.getCenter();
    return {
      forecast: state.forecast,
      hour: state.hour,
      units: state.units,
      home: state.home,
      picked: state.picked
        ? { name: state.picked.name, lat: state.picked.latlng.lat, lon: state.picked.latlng.lng }
        : null,
      center: { lat: c.lat, lon: c.lng, zoom: map.getZoom() },
    };
  },
  (msg) => showToast(msg, { kind: 'error', durationMs: 5000 }),
  (msg, loading) =>
    showToast(msg, loading ? { kind: 'loading' } : { durationMs: 4000 })
);

commuteBtn.addEventListener('click', () => {
  if (commute.isOpen()) {
    commute.close();
  } else if (state.replay) {
    showToast('Route checks use today\u2019s weather. Tap "Back to live" first.', { durationMs: 4500 });
  } else {
    hideInfoCard();
    if (window.innerWidth < 760) {
      hideGuide();
      hideSaltCalculator();
      updateRoadsButton();
    }
    const prefill = state.picked
      ? { name: state.picked.name, lat: state.picked.latlng.lat, lon: state.picked.latlng.lng }
      : state.home
        ? { name: state.home.name, lat: state.home.lat, lon: state.home.lon }
        : null;
    commute.open(prefill);
  }
});

// ---------- Drawing ----------

let viewRaf = 0;
let lastViewKey = '';

function redrawView(): void {
  if (!state.forecast) return;
  const center = map.getCenter();
  const size = map.getSize();
  const zoom = map.getZoom();
  const key = `${size.x}x${size.y}@${zoom.toFixed(2)}:${center.lat.toFixed(4)},${center.lng.toFixed(4)}`;
  if (key === lastViewKey && state.view) return;
  lastViewKey = key;

  state.view = computeView(map);
  document.body.classList.toggle('is-street-zoom', zoom >= STREET_ZOOM);
  field.draw(state.view, state.forecast, LAYERS[state.layer], state.hour);
  snow.setView(state.view, state.forecast, state.hour);
  updateRoadsButton();
}

function scheduleRedrawView(): void {
  if (viewRaf) return;
  viewRaf = requestAnimationFrame(() => {
    viewRaf = 0;
    redrawView();
  });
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
  if (!isZooming) {
    field.draw(state.view, state.forecast, LAYERS[state.layer], state.hour);
    snow.updateSnow(state.forecast, state.hour);
  }
  if (roads.count > 0) {
    const summary = roads.recalculate(state.forecast, state.hour, {
      method: state.saltMethod,
      stateOverride: state.stateOverride,
      units: state.units,
      roadScope: state.roadScope,
      audience: state.audience,
      localForecast: state.localForecast,
    });
    if (isSaltCalculatorOpen() && !isSaltCalculatorLoading()) {
      showSaltCalculator(
        summary,
        state.stateOverride,
        { mode: state.areaMode, areaName: state.boundary?.name },
        state.units,
        state.audience
      );
    }
  }
  commute.refresh(state.forecast, state.hour, state.units);
  refreshInfoCard();
}

// True from the start of a zoom until the map settles. state.view is out of date
// in between, so nothing may redraw from it.
let isZooming = false;
let isStepZoom = false; // a wheel/button zoom, which animateZoom() already handles

map.on('zoomstart', () => {
  isZooming = true;
  lastViewKey = '';
  snow.stop();
});
// Fires on every frame of a fly-to or a pinch ("zoomanim" below covers the rest).
map.on('zoom', () => {
  if (!isStepZoom) field.followMap(map);
});
map.on('zoomanim', (ev) => {
  isStepZoom = true;
  document.body.classList.toggle('is-street-zoom', ev.zoom >= STREET_ZOOM);
  field.animateZoom(map, ev);
});
map.on('moveend', () => {
  isZooming = false;
  isStepZoom = false;
  scheduleRedrawView();
});

/** Fly to a place, then run onArrive. Longer zooms get more time, so they stay smooth. */
function flyToPlace(latlng: L.LatLng, zoom: number, onArrive: () => void): void {
  map.stop(); // End any earlier flight first, so its "moveend" can't trigger onArrive.
  map.once('moveend', onArrive);
  const levels = Math.abs(zoom - map.getZoom());
  map.flyTo(latlng, zoom, {
    animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    duration: Math.min(2.2, Math.max(1, 0.8 + levels * 0.15)),
  });
}
map.on('resize', () => {
  lastViewKey = '';
  scheduleRedrawView();
});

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

// One highlight that slides between the selected buttons.
document
  .querySelectorAll<HTMLElement>('.mode-switch, .unit-switch, .layers')
  .forEach(addSlidingThumb);

const snowToggle = getElement('snow-toggle', HTMLInputElement);
snowToggle.addEventListener('change', () => snow.setEnabled(snowToggle.checked));

// ---------- Audience Mode (Driver vs. Crew / County) ----------

const modeDriverBtn = getElement('mode-driver', HTMLButtonElement);
const modeCrewBtn = getElement('mode-crew', HTMLButtonElement);
const brandSubEl = getElement('brand-sub', HTMLSpanElement);
const layerDepthLabel = getElement('layer-depth-label', HTMLSpanElement);
const precipToggleLabel = getElement('precip-toggle-label', HTMLSpanElement);
const townBtnLabel = getElement('town-btn-label', HTMLSpanElement);

function applyAudienceMode(mode: AudienceMode): void {
  state.audience = mode;
  saveAudienceMode(mode);
  document.body.dataset.mode = mode;
  modeDriverBtn.setAttribute('aria-pressed', String(mode === 'driver'));
  modeCrewBtn.setAttribute('aria-pressed', String(mode === 'crew'));

  swapText(brandSubEl, mode === 'driver' ? 'Driver Ice & Storm Guide' : 'County & Town DOT Dispatch');
  swapText(layerDepthLabel, mode === 'driver' ? 'Snowpack' : 'On ground');
  swapText(precipToggleLabel, mode === 'driver' ? 'Snow/Rain' : 'Precip');
  swapText(townBtnLabel, mode === 'driver' ? 'Check local roads' : 'Full town');

  roads.setAudience(mode);
  updateRoadsButton();
  if (roads.count > 0 && isSaltCalculatorOpen()) {
    recalculateRoads();
  }
  if (isInfoCardOpen()) refreshInfoCard();
}

modeDriverBtn.addEventListener('click', () => applyAudienceMode('driver'));
modeCrewBtn.addEventListener('click', () => applyAudienceMode('crew'));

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
  if (state.forecast) commute.refresh(state.forecast, state.hour, units);
  if (isInfoCardOpen()) refreshInfoCard();
  if (isGuideOpen() && state.forecast && state.picked) {
    const { lat, lng } = state.picked.latlng;
    showGuide(
      state.picked.name,
      lat,
      lng,
      activePointSeries(state.forecast, lat, lng),
      state.localForecast?.fetchedAt ?? state.forecast.fetchedAt,
      units
    );
  }
  if (isDemoMenuOpen()) renderDemoMenu();
}

unitUsBtn.addEventListener('click', () => applyUnits('us'));
unitMetricBtn.addEventListener('click', () => applyUnits('metric'));
unitUsBtn.setAttribute('aria-pressed', String(state.units === 'us'));
unitMetricBtn.setAttribute('aria-pressed', String(state.units === 'metric'));

// ---------- Spot details, High-Res Local Forecast & NWS alerts ----------

let alertCheck = 0;
let spotLocalReq = 0;

function activePointReport(fc: Forecast, hour: number, lat: number, lon: number): PointReport {
  if (state.localForecast && coversPoint(state.localForecast, lat, lon)) {
    return sampleLocalReport(state.localForecast, hour, lat, lon);
  }
  return pointReport(fc, hour, lat, lon);
}

function activePointSeries(fc: Forecast, lat: number, lon: number): PointSeries {
  if (state.localForecast && coversPoint(state.localForecast, lat, lon)) {
    return localPointSeries(state.localForecast, lat, lon);
  }
  return pointSeries(fc, lat, lon);
}

let spotNameReq = 0;

map.on('click', (event: L.LeafletMouseEvent) => {
  pickPoint('Finding nearest town…', event.latlng, true);
});

function pickPoint(name: string, latlng: L.LatLng, resolveTown = false): void {
  if (!isOnLand(latlng.lat, latlng.lng)) {
    showToast('This planner covers land across the US and Canada.', { durationMs: 3500 });
    return;
  }
  commute.close();
  spotNameReq++;
  state.picked = { name, latlng };
  pickMarker.setLatLng(latlng).addTo(map);

  // Immediately render with whatever forecast we have, then upgrade asynchronously to 3 km local weather.
  if (isGuideOpen() && state.forecast) {
    showGuide(
      name,
      latlng.lat,
      latlng.lng,
      activePointSeries(state.forecast, latlng.lat, latlng.lng),
      state.localForecast?.fetchedAt ?? state.forecast.fetchedAt,
      state.units
    );
  } else {
    refreshInfoCard();
    void checkAlerts(latlng);
  }

  if (resolveTown) void resolveSpotTownName(latlng);
  void upgradeSpotLocalForecast(latlng.lat, latlng.lng);
}

async function resolveSpotTownName(latlng: L.LatLng): Promise<void> {
  const reqId = spotNameReq;
  const resolved = (await reverseNearestTown(latlng.lat, latlng.lng)) ?? formatLatLon(latlng);
  if (reqId !== spotNameReq || !state.picked || !state.picked.latlng.equals(latlng)) return;
  state.picked.name = resolved;
  if (isGuideOpen() && state.forecast) {
    showGuide(
      resolved,
      latlng.lat,
      latlng.lng,
      activePointSeries(state.forecast, latlng.lat, latlng.lng),
      state.localForecast?.fetchedAt ?? state.forecast.fetchedAt,
      state.units
    );
  } else {
    refreshInfoCard();
  }
}

async function upgradeSpotLocalForecast(lat: number, lon: number): Promise<void> {
  const reqId = ++spotLocalReq;
  if (state.replay) return; // only the live forecast has a sharper version to fetch
  if (state.localForecast && coversPoint(state.localForecast, lat, lon)) return;
  // Placeholder shimmer on the numbers until the sharper forecast arrives.
  setInfoCardLoading(true);
  const local = await fetchSpotLocalForecast(lat, lon);
  if (reqId !== spotLocalReq) return;
  setInfoCardLoading(false);
  if (!local) return;
  state.localForecast = local;
  if (isInfoCardOpen()) refreshInfoCard();
  if (isGuideOpen() && state.forecast && state.picked) {
    const p = state.picked;
    showGuide(
      p.name,
      p.latlng.lat,
      p.latlng.lng,
      activePointSeries(state.forecast, p.latlng.lat, p.latlng.lng),
      local.fetchedAt,
      state.units
    );
  }
}

function isPickedHome(): boolean {
  if (!state.home || !state.picked) return false;
  return (
    Math.abs(state.home.lat - state.picked.latlng.lat) < 0.02 &&
    Math.abs(state.home.lon - state.picked.latlng.lng) < 0.02
  );
}

function refreshInfoCard(): void {
  const fc = state.forecast;
  const picked = state.picked;
  if (!fc || !picked || isGuideOpen() || commute.isOpen()) return;
  const { lat, lng } = picked.latlng;
  const report = activePointReport(fc, state.hour, lat, lng);
  if (report.tempF !== report.tempF) return;
  const series = activePointSeries(fc, lat, lng);
  const when = fc.times[Math.round(state.hour)];
  showInfoCard(picked.name, report, series, when, state.hour, {
    units: state.units,
    audience: state.audience,
    isHome: isPickedHome(),
  });
}

async function checkAlerts(latlng: L.LatLng): Promise<void> {
  const id = ++alertCheck;
  setAlertIndicator(null);
  if (state.replay) return; // today's alerts would be confusing next to an old storm
  try {
    const alerts = await fetchAlerts(latlng.lat, latlng.lng);
    if (id === alertCheck) setAlertIndicator(alerts);
  } catch (err) {
    console.error(err);
  }
}

setupInfoCard({
  onClose: () => {
    hideInfoCard();
    pickMarker.remove();
    state.picked = null;
    setAlertIndicator(null);
  },
  onSeeRoads: () => {
    if (!state.picked) return;
    void loadFullTown(state.picked.latlng.lat, state.picked.latlng.lng);
  },
  onSeeCounty: () => {
    if (!state.picked) return;
    void loadFullCounty(state.picked.latlng.lat, state.picked.latlng.lng);
  },
  onOpenGuide: () => openGuide(),
  onToggleHome: () => {
    if (!state.picked) return;
    if (isPickedHome()) {
      clearHomePlace();
      state.home = null;
      showToast('Removed saved home town.', { durationMs: 2500 });
    } else {
      state.home = {
        name: state.picked.name,
        lat: state.picked.latlng.lat,
        lon: state.picked.latlng.lng,
        zoom: Math.max(11, Math.min(13, map.getZoom())),
      };
      saveHomePlace(state.home);
      showToast(`Saved ${state.home.name} as your home town.`, { durationMs: 3000 });
    }
    refreshInfoCard();
  },
});

// ---------- Safety & NWS Alerts Guide ----------

setupAlertIndicator(() => openGuide());
setupGuide(
  () => {
    hideGuide();
    if (state.picked && !isSaltCalculatorOpen() && !commute.isOpen()) refreshInfoCard();
  },
  (alerts) => setAlertIndicator(alerts)
);
getElement('guide-btn', HTMLButtonElement).addEventListener('click', () => {
  if (isGuideOpen()) hideGuide();
  else openGuide();
});

function openGuide(): void {
  if (state.replay) {
    showToast('Alerts and safety steps use today\u2019s weather. Tap "Back to live" first.', {
      durationMs: 4500,
    });
    return;
  }
  const fc = state.forecast;
  if (!fc) {
    showToast('Forecast is still loading. Try again in a moment.', { durationMs: 3000 });
    return;
  }
  let place = state.picked;
  if (!place && state.boundary) {
    const b = state.boundary.bounds;
    const center = L.latLng((b.south + b.north) / 2, (b.west + b.east) / 2);
    place = { name: state.boundary.name, latlng: center };
  }
  if (!place && state.home) {
    place = { name: state.home.name, latlng: L.latLng(state.home.lat, state.home.lon) };
  }
  let unresolvedCenter: L.LatLng | null = null;
  if (!place) {
    const center = map.getCenter();
    if (map.getZoom() >= CENTER_GUESS_ZOOM && isOnLand(center.lat, center.lng)) {
      place = { name: 'Finding nearest town…', latlng: center };
      unresolvedCenter = center;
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
  showGuide(
    place.name,
    lat,
    lng,
    activePointSeries(fc, lat, lng),
    state.localForecast?.fetchedAt ?? fc.fetchedAt,
    state.units
  );
  if (unresolvedCenter) {
    void reverseNearestTown(lat, lng).then((resolved) => {
      if (!isGuideOpen()) return;
      showGuide(
        resolved ?? formatLatLon(unresolvedCenter),
        lat,
        lng,
        activePointSeries(fc, lat, lng),
        state.localForecast?.fetchedAt ?? fc.fetchedAt,
        state.units
      );
    });
  }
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
    const zoom = place.kind === 'address' || place.kind === 'place' ? 14.5 : place.sublabel ? 12 : 11.5;
    flyToPlace(latlng, zoom, () => pickPoint(place.name, latlng));
  },
  (message) => showToast(message, { kind: 'error', durationMs: 4000 }),
  () => {
    const c = map.getCenter();
    return { lat: c.lat, lon: c.lng, zoom: map.getZoom() };
  },
  () => state.home
);

// ---------- Quick Jump (Home Town, Active Storm & Case-Study Towns) ----------

const demoBtn = getElement('demo-btn', HTMLButtonElement);
const demoMenu = getElement('demo-menu', HTMLDivElement);
const demoHomeBtn = getElement('demo-home-btn', HTMLButtonElement);
const demoHomeSub = getElement('demo-home-sub', HTMLSpanElement);
const demoStormBtn = getElement('demo-storm-btn', HTMLButtonElement);
const demoStormSub = getElement('demo-storm-sub', HTMLSpanElement);
const demoPresetsEl = getElement('demo-presets', HTMLDivElement);
const demoReplaySub = getElement('demo-replay-sub', HTMLSpanElement);

function renderDemoMenu(): void {
  // The menu always describes today, even while a replay is on the map.
  const fc = state.replay?.live ?? state.forecast;
  const hour = state.replay ? 0 : state.hour;
  const storm = STORMS[0];
  demoReplaySub.textContent = `${storm.name} · ${storm.dates}`;
  if (state.home) {
    demoHomeBtn.hidden = false;
    demoHomeSub.textContent = state.home.name;
  } else {
    demoHomeBtn.hidden = true;
  }

  if (fc) {
    const active = findActiveStormTarget(fc, hour);
    const tempStr = formatTemp(active.tempF, state.units);
    const snowStr = formatInches(active.snowRateIn, state.units);
    demoStormSub.classList.remove('shimmer-text');
    demoStormSub.textContent = active.hasActiveRisk
      ? `${active.name} · ${tempStr}${active.snowRateIn >= 0.3 ? ` · ${snowStr} snow` : ''}`
      : `Calm US forecast — jump to ${active.name}`;
  } else {
    demoStormSub.classList.add('shimmer-text');
    demoStormSub.textContent = 'Waiting for US forecast…';
  }

  demoPresetsEl.replaceChildren(
    ...DEMO_PRESETS.map((preset, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'demo-menu__item';
      btn.setAttribute('role', 'menuitem');
      btn.style.setProperty('--j', String(Math.min(index, 12)));
      addTilt(btn, 4);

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
        const cond = evaluateSpot(fc, hour, preset.lat, preset.lon);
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
        exitReplay();
        void loadSavedTown(preset.lat, preset.lon); // get its road map ready while we fly there
        jumpToPlace(preset.name, preset.lat, preset.lon, preset.zoom);
      });
      return btn;
    })
  );
}

function jumpToPlace(name: string, lat: number, lon: number, zoom: number): void {
  const latlng = L.latLng(lat, lon);
  flyToPlace(latlng, zoom, () => pickPoint(name, latlng));
}

function isDemoMenuOpen(): boolean {
  return !demoMenu.hidden && !demoMenu.dataset.closing;
}

/** The menu shrinks back into the Quick jump button. */
function closeDemoMenu(): void {
  demoBtn.setAttribute('aria-expanded', 'false');
  morphClose(demoMenu, demoBtn);
}

demoBtn.addEventListener('click', () => {
  if (!isDemoMenuOpen()) {
    renderDemoMenu();
    // The menu grows out of the Quick jump button.
    morphOpen(demoMenu, demoBtn);
    demoBtn.setAttribute('aria-expanded', 'true');
  } else {
    closeDemoMenu();
  }
});

demoHomeBtn.addEventListener('click', () => {
  closeDemoMenu();
  exitReplay();
  if (!state.home) return;
  jumpToPlace(state.home.name, state.home.lat, state.home.lon, state.home.zoom);
});

demoStormBtn.addEventListener('click', () => {
  closeDemoMenu();
  exitReplay();
  if (!state.forecast) {
    showToast('Forecast is still loading. Try again in a moment.', { durationMs: 3000 });
    return;
  }
  const storm = findActiveStormTarget(state.forecast, state.hour);
  jumpToPlace(storm.name, storm.lat, storm.lon, storm.zoom);
});

document.addEventListener('pointerdown', (event) => {
  if (isDemoMenuOpen() && !(event.target as HTMLElement).closest('.demo-wrap')) {
    closeDemoMenu();
  }
});

// ---------- Storm replay ----------

const replayBar = getElement('replay-bar', HTMLDivElement);
const replaySource = getElement('replay-source', HTMLAnchorElement);

getElement('demo-replay-btn', HTMLButtonElement).addEventListener('click', () => {
  closeDemoMenu();
  void startReplay();
});
getElement('replay-exit', HTMLButtonElement).addEventListener('click', () => {
  exitReplay();
  showToast('Back to the live forecast.', { durationMs: 2500 });
});

/** The sharper local forecast for a box, or the saved one during a replay. */
function localWeather(box: BoundingBox): Promise<LocalForecast | null> {
  return state.replay
    ? Promise.resolve(state.replay.storm.localForecast)
    : fetchLocalForecast(box);
}

/** Clear roads and panels, which belong to the forecast we're about to swap out. */
function clearForNewForecast(): void {
  spotLocalReq++; // ignore a local forecast that is still on its way
  hideInfoCard();
  hideGuide();
  commute.close();
  hideSaltCalculator();
  roads.clear();
  clearAreaBoundary();
  state.areaMode = 'view';
  setAlertIndicator(null);
}

/** Swap in a real past storm, fly to it, load its roads and press play. */
async function startReplay(): Promise<void> {
  const live = state.replay?.live ?? state.forecast;
  if (!live || state.loadingRoads) {
    showToast('Still loading. Try again in a moment.', { durationMs: 3000 });
    return;
  }
  const info = STORMS[0];
  const { place } = info;
  showToast(`Loading the ${info.name} (${info.dates})\u2026`, { kind: 'loading' });
  let storm: StormReplay;
  try {
    void loadSavedTown(place.lat, place.lon);
    storm = await loadStorm(info);
  } catch (err) {
    console.error(err);
    showToast('Could not load the saved storm. Try again in a moment.', { kind: 'error', durationMs: 5000 });
    return;
  }
  clearForNewForecast();
  state.replay = { storm, live };
  state.forecast = storm.forecast;
  state.localForecast = storm.localForecast;
  setReplayTimes(true);
  document.body.classList.add('is-replay');
  getElement('replay-name', HTMLElement).textContent = `${info.name}, ${info.dates}`;
  getElement('replay-facts', HTMLSpanElement).textContent = info.whatHappened;
  replaySource.textContent = info.source.label;
  replaySource.href = info.source.url;
  replayBar.hidden = false;
  timeline.setTimes(storm.forecast.times, 0);

  const latlng = L.latLng(place.lat, place.lon);
  state.picked = { name: place.name, latlng };
  pickMarker.setLatLng(latlng).addTo(map);
  flyToPlace(latlng, place.zoom, () => {
    void loadFullTown(place.lat, place.lon).then(() => {
      if (state.replay?.storm === storm && roads.count > 0) timeline.play();
    });
  });
}

function exitReplay(): void {
  if (!state.replay) return;
  const { live } = state.replay;
  clearForNewForecast();
  state.replay = null;
  state.forecast = live;
  state.localForecast = null;
  setReplayTimes(false);
  document.body.classList.remove('is-replay');
  replayBar.hidden = true;
  timeline.setTimes(live.times, 0);
  updateRoadsButton();
}

// ---------- Roads, County Borders & Salt Calculator ----------

const areaActions = getElement('area-actions', HTMLDivElement);
const roadsBtn = getElement('roads-btn', HTMLButtonElement);
const roadsBtnLabel = roadsBtn.querySelector('span');
const townBtn = getElement('town-btn', HTMLButtonElement);
const countyBtn = getElement('county-btn', HTMLButtonElement);

roadsBtn.addEventListener('click', () => {
  clearAreaBoundary();
  state.areaMode = 'view';
  void loadViewRoads();
});
townBtn.addEventListener('click', () => {
  const pos = state.picked?.latlng ?? map.getCenter();
  void loadFullTown(pos.lat, pos.lng);
});
countyBtn.addEventListener('click', () => {
  const pos = state.picked?.latlng ?? map.getCenter();
  void loadFullCounty(pos.lat, pos.lng);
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
  onScopeChange: (scope) => {
    state.roadScope = scope;
    saveRoadScope(scope);
    recalculateRoads();
  },
  onFocusRoad: (roadId) => roads.focusRoad(roadId, isSaltCalculatorOpen()),
  onJumpToHour: (hour) => {
    timeline.pause();
    timeline.setHour(hour);
  },
  onFullTown: () => {
    const pos = state.picked?.latlng ?? map.getCenter();
    void loadFullTown(pos.lat, pos.lng);
  },
  onFullCounty: () => {
    const pos = state.picked?.latlng ?? map.getCenter();
    void loadFullCounty(pos.lat, pos.lng);
  },
  onOpenGuide: () => openGuide(),
  onRefresh: () => {
    if (state.areaMode === 'county' && state.boundary) {
      const b = state.boundary.bounds;
      void loadFullCounty((b.south + b.north) / 2, (b.west + b.east) / 2);
    } else if (state.areaMode === 'town' && state.boundary) {
      const b = state.boundary.bounds;
      void loadFullTown((b.south + b.north) / 2, (b.west + b.east) / 2);
    } else {
      void loadViewRoads();
    }
  },
  onClose: () => {
    updateRoadsButton();
  },
});

function clearAreaBoundary(): void {
  areaOutline?.remove();
  areaOutline = null;
  state.boundary = null;
}

function setAreaBoundaryOutline(boundary: TownBoundary): void {
  clearAreaBoundary();
  state.boundary = boundary;
  const color = boundary.kind === 'county' ? '#f59e0b' : '#38bdf8';
  areaOutline = L.polygon(boundary.latLngRings, {
    color,
    weight: 2,
    dashArray: '6 4',
    fillColor: color,
    fillOpacity: 0.05,
    interactive: false,
  }).addTo(map);
}

function recalculateRoads(): void {
  // While new roads are loading, the old ones will be replaced anyway.
  if (!state.forecast || roads.count === 0 || isSaltCalculatorLoading()) return;
  const summary = roads.recalculate(state.forecast, state.hour, {
    method: state.saltMethod,
    stateOverride: state.stateOverride,
    units: state.units,
    roadScope: state.roadScope,
    audience: state.audience,
    localForecast: state.localForecast,
  });
  showSaltCalculator(
    summary,
    state.stateOverride,
    { mode: state.areaMode, areaName: state.boundary?.name },
    state.units,
    state.audience
  );
}

function updateRoadsButton(): void {
  const zoom = map.getZoom();
  const minKeepZoom =
    state.areaMode === 'county'
      ? COUNTY_BORDER_ZOOM - 1
      : state.areaMode === 'town'
        ? TOWN_BORDER_ZOOM - 1
        : ROAD_ZOOM - 1;
  if (zoom < minKeepZoom && (roads.count > 0 || isSaltCalculatorOpen())) {
    roads.clear();
    clearAreaBoundary();
    state.areaMode = 'view';
    hideSaltCalculator();
  }
  const canShowActions = Boolean(state.forecast) && !state.loadingRoads && !isSaltCalculatorOpen();
  const showViewBtn = canShowActions && zoom >= ROAD_ZOOM;
  const showTownBtn = canShowActions && zoom >= TOWN_BORDER_ZOOM;
  const showCountyBtn =
    canShowActions && state.audience === 'crew' && zoom >= COUNTY_BORDER_ZOOM;

  roadsBtn.hidden = !showViewBtn;
  townBtn.hidden = !showTownBtn;
  countyBtn.hidden = !showCountyBtn;
  areaActions.hidden = !showViewBtn && !showTownBtn && !showCountyBtn;
  if (roadsBtnLabel) {
    swapText(
      roadsBtnLabel,
      roads.count > 0
        ? state.audience === 'driver'
          ? 'Show road panel'
          : 'Show salt calculator'
        : 'Roads in view'
    );
  }
  if (zoom >= ROAD_ZOOM && isInfoCardOpen()) refreshInfoCard();
}

// Each road load gets a number, so a load that finished (or failed) after a
// newer one started doesn't close the newer one's placeholders.
let roadLoadToken = 0;

/** Open the road panel at once with placeholder rows while roads load. */
function startRoadsSkeleton(title: string): void {
  hideInfoCard();
  if (window.innerWidth < 760) commute.close();
  showSaltCalculatorLoading(title);
}

/** After a load: if no results replaced the placeholders, put things back. */
function endRoadsSkeleton(token: number): void {
  if (token !== roadLoadToken) return;
  const wasPlaceholder = isSaltCalculatorLoading();
  cancelSaltCalculatorLoading();
  if (wasPlaceholder && state.picked && !isGuideOpen() && !commute.isOpen()) refreshInfoCard();
}

async function loadViewRoads(): Promise<void> {
  const fc = state.forecast;
  if (!fc || state.loadingRoads) return;
  if (map.getZoom() < ROAD_ZOOM) {
    showToast('Zoom in closer or click "Check local roads" to calculate by town borders.', {
      durationMs: 3500,
    });
    return;
  }
  const b = map.getBounds();
  const box = {
    south: b.getSouth(),
    west: b.getWest(),
    north: b.getNorth(),
    east: b.getEast(),
  };
  const center = map.getCenter();
  const token = ++roadLoadToken;
  state.loadingRoads = true;
  areaActions.hidden = true;
  showToast('Loading roads, elevation & local 3 km weather…', { kind: 'loading' });
  startRoadsSkeleton(state.audience === 'driver' ? 'Checking roads in view…' : 'Loading roads in view…');
  try {
    const [{ roads: found, clamped }, localFc] = await Promise.all([
      fetchRoads(box),
      localWeather(box),
    ]);
    if (localFc) state.localForecast = localFc;
    const elevations = await fetchRoadElevations(found, center.lat, center.lng);

    hideInfoCard();
    if (window.innerWidth < 760) {
      hideGuide();
      commute.close();
    }

    const summary = roads.show(found, fc, state.hour, elevations, {
      method: state.saltMethod,
      stateOverride: state.stateOverride,
      units: state.units,
      roadScope: state.roadScope,
      audience: state.audience,
      localForecast: state.localForecast,
    });
    showSaltCalculator(summary, state.stateOverride, { mode: 'view' }, state.units, state.audience);
    const scopeNote = clamped ? ' (viewport capped)' : '';
    const modelNote = summary.weatherSource === 'local' ? ' · 3 km model' : '';
    showToast(
      `${summary.roadsCount} roads · ${summary.counts.high} high risk · ${summary.counts.medium} medium${modelNote}${scopeNote}`,
      { durationMs: 4500 }
    );
  } catch (err) {
    console.error(err);
    showToast('Could not load roads (Overpass map servers are busy). Try again in a moment.', {
      kind: 'error',
      durationMs: 6000,
    });
  } finally {
    endRoadsSkeleton(token);
    state.loadingRoads = false;
    updateRoadsButton();
  }
}

async function loadFullTown(lat: number, lon: number): Promise<void> {
  const fc = state.forecast;
  if (!fc || state.loadingRoads) return;
  const token = ++roadLoadToken;
  state.loadingRoads = true;
  areaActions.hidden = true;
  showToast('Finding official town borders…', { kind: 'loading' });
  startRoadsSkeleton('Finding town borders…');
  try {
    const saved = await loadSavedTown(lat, lon); // Quick jump towns come with the site
    const boundary = saved?.boundary ?? (await fetchTownBoundary(lat, lon));
    if (!boundary) {
      state.loadingRoads = false;
      clearAreaBoundary();
      state.areaMode = 'view';
      showToast('No municipal border found here — loading roads in view.', { durationMs: 3500 });
      if (map.getZoom() < ROAD_ZOOM) {
        flyToPlace(L.latLng(lat, lon), 13, () => void loadViewRoads());
      } else {
        void loadViewRoads();
      }
      return;
    }

    state.areaMode = 'town';
    setAreaBoundaryOutline(boundary);
    // Usually the whole town. A few borders are far bigger than the city itself
    // (Anchorage's covers a mountain range), so there we use only the part we load.
    const area =
      saved?.area ??
      clampBox(boundary.bounds, FULL_AREA_LIMITS.maxLatSpan, FULL_AREA_LIMITS.maxLonSpan, { lat, lon }).box;
    const cLat = (area.south + area.north) / 2;
    const cLon = (area.west + area.east) / 2;
    const centerPt = L.latLng(cLat, cLon);
    state.picked = { name: boundary.name, latlng: centerPt };
    void checkAlerts(centerPt);

    const rightPad = window.innerWidth >= 760 ? 440 : 20;
    const bottomPad = window.innerWidth >= 760 ? 120 : 260;
    map.fitBounds(
      [
        [area.south, area.west],
        [area.north, area.east],
      ],
      { paddingTopLeft: [24, 78], paddingBottomRight: [rightPad, bottomPad], maxZoom: 14 }
    );

    showToast(`Loading roads & local 3 km weather in ${boundary.name}…`, { kind: 'loading' });
    const [{ roads: allInBox, clamped }, localFc] = await Promise.all([
      saved ?? fetchRoads(boundary.bounds, { fullArea: true, center: { lat, lon } }),
      localWeather(area),
    ]);
    if (localFc) state.localForecast = localFc;
    const inTown = saved ? allInBox : filterRoadsInBoundary(allInBox, boundary);
    const townRoads = inTown.length > 0 ? inTown : allInBox;
    const elevations = await fetchRoadElevations(townRoads, cLat, cLon);

    hideInfoCard();
    if (window.innerWidth < 760) {
      hideGuide();
      commute.close();
    }

    const summary = roads.show(townRoads, fc, state.hour, elevations, {
      method: state.saltMethod,
      stateOverride: state.stateOverride,
      units: state.units,
      roadScope: state.roadScope,
      audience: state.audience,
      localForecast: state.localForecast,
    });
    showSaltCalculator(
      summary,
      state.stateOverride,
      { mode: 'town', areaName: boundary.name },
      state.units,
      state.audience
    );
    const scopeNote = clamped ? ' (area capped)' : '';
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
    endRoadsSkeleton(token);
    state.loadingRoads = false;
    updateRoadsButton();
  }
}

async function loadFullCounty(lat: number, lon: number): Promise<void> {
  const fc = state.forecast;
  if (!fc || state.loadingRoads) return;
  const token = ++roadLoadToken;
  state.loadingRoads = true;
  areaActions.hidden = true;
  showToast('Finding official county / region borders…', { kind: 'loading' });
  startRoadsSkeleton('Finding county / region borders…');
  try {
    const boundary = await fetchCountyBoundary(lat, lon);
    if (!boundary) {
      showToast('Could not find county or regional borders here. Try town borders instead.', {
        kind: 'error',
        durationMs: 4000,
      });
      return;
    }

    state.areaMode = 'county';
    // Default to County-salted filter when loading an official county border.
    state.roadScope = 'county';
    saveRoadScope('county');
    setAreaBoundaryOutline(boundary);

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
      { paddingTopLeft: [24, 78], paddingBottomRight: [rightPad, bottomPad], maxZoom: 12 }
    );

    const latSpan = boundary.bounds.north - boundary.bounds.south;
    const lonSpan = boundary.bounds.east - boundary.bounds.west;
    const fitsFullRoads =
      latSpan <= FULL_AREA_LIMITS.maxLatSpan && lonSpan <= FULL_AREA_LIMITS.maxLonSpan;

    showToast(`Loading county road network & local weather for ${boundary.name}…`, {
      kind: 'loading',
    });
    const [{ roads: allInBox, clamped }, localFc] = await Promise.all([
      fetchRoads(boundary.bounds, fitsFullRoads ? { fullArea: true } : { countyOnly: true }),
      localWeather(boundary.bounds),
    ]);
    if (localFc) state.localForecast = localFc;
    const inCounty = filterRoadsInBoundary(allInBox, boundary);
    const countyRoads = inCounty.length > 0 ? inCounty : allInBox;
    const elevations = await fetchRoadElevations(countyRoads, cLat, cLon);

    hideInfoCard();
    if (window.innerWidth < 760) {
      hideGuide();
      commute.close();
    }

    const summary = roads.show(countyRoads, fc, state.hour, elevations, {
      method: state.saltMethod,
      stateOverride: state.stateOverride,
      units: state.units,
      roadScope: state.roadScope,
      audience: state.audience,
      localForecast: state.localForecast,
    });
    showSaltCalculator(
      summary,
      state.stateOverride,
      { mode: 'county', areaName: boundary.name },
      state.units,
      state.audience
    );
    const scopeNote = clamped ? ' (large county capped)' : '';
    showToast(
      `${boundary.name}: ${summary.roadsCount} county-salted roads · ${summary.counts.high} high risk${scopeNote}`,
      { durationMs: 5000 }
    );
  } catch (err) {
    console.error(err);
    showToast('Could not load county roads (Overpass servers may be busy). Try again shortly.', {
      kind: 'error',
      durationMs: 6000,
    });
  } finally {
    endRoadsSkeleton(token);
    state.loadingRoads = false;
    updateRoadsButton();
  }
}

// ---------- "How the Model Works" Modal ----------

const welcomeModal = getElement('welcome', HTMLDivElement);

const welcomeTitle = getElement('welcome-title', HTMLHeadingElement);
const welcomeTitleText = welcomeTitle.textContent ?? ''; // the title as written in index.html
tiltAll(welcomeModal, '.model-steps li', 4);
// The open data behind the model, as badges that spread apart on hover.
welcomeModal.querySelector('.fineprint')?.after(
  (() => {
    const row = document.createElement('div');
    row.className = 'm-avatars-row fineprint';
    const label = document.createElement('span');
    label.textContent = 'Data from';
    row.append(
      label,
      avatarGroup([
        { label: 'Open-Meteo', short: 'OM', href: 'https://open-meteo.com/' },
        { label: 'OpenStreetMap', short: 'OSM', href: 'https://www.openstreetmap.org/copyright' },
        { label: 'OSRM routing', short: 'RT', href: 'https://project-osrm.org/' },
        { label: 'US Census Bureau', short: 'USC', href: 'https://tigerweb.geo.census.gov/' },
        { label: 'National Weather Service', short: 'NWS', href: 'https://www.weather.gov/' },
      ])
    );
    return row;
  })()
);

function openModelModal(): void {
  welcomeModal.hidden = false;
  revealText(welcomeTitle, welcomeTitleText, true);
  getElement('welcome-ok', HTMLButtonElement).focus({ preventScroll: true });
  welcomeModal.scrollTop = 0; // open at the top, not at the button
}

function closeModelModal(): void {
  welcomeModal.hidden = true;
}

getElement('help-btn', HTMLButtonElement).addEventListener('click', openModelModal);
getElement('welcome-ok', HTMLButtonElement).addEventListener('click', closeModelModal);
getElement('welcome-close', HTMLButtonElement).addEventListener('click', closeModelModal);
getElement('welcome-tour', HTMLButtonElement).addEventListener('click', () => {
  closeModelModal();
  startTutorial({ force: true });
});
welcomeModal.addEventListener('click', (event) => {
  if (event.target === welcomeModal) closeModelModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (!welcomeModal.hidden) closeModelModal();
    if (isDemoMenuOpen()) closeDemoMenu();
    if (commute.isOpen()) commute.close();
  }
});

// ---------- Start ----------

fillChecks();
setupTutorial();
applyAudienceMode(state.audience);
map.fitBounds(bounds, { paddingTopLeft: [14, 84], paddingBottomRight: [14, 130] });

async function start(): Promise<void> {
  setBootStatus('Fetching 48-hour US & Canada forecast…', 0.25);
  try {
    const { forecast, stale } = await loadForecast();
    setBootStatus('Preparing ice-risk map…', 0.78);
    state.forecast = forecast;
    timeline.setTimes(forecast.times);
    redrawView();
    await hideBootScreen('Ready');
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
    // Automatically jump to saved home town if the user pinned one earlier.
    if (state.home) {
      jumpToPlace(state.home.name, state.home.lat, state.home.lon, state.home.zoom);
    }
    startTutorial();
  } catch (err) {
    console.error(err);
    await hideBootScreen('Forecast unavailable');
    showToast('Could not load the forecast. Check your connection and refresh the page.', {
      kind: 'error',
    });
  }
}
void start();
