// "Check My Commute" A -> B route checker panel and map overlay:
// supports full street addresses / landmarks / ZIPs, GPS + Home quick-picks,
// swap A <-> B, alternative route selection, arrival-time progression, and
// interactive per-segment road hazard popups.

import L from 'leaflet';
import { escapeHtml } from '../map/roadsLayer';
import { evaluateCommute, fetchCommuteRoute } from '../routing/commute';
import type { CommuteReport, EvaluatedSegment, LoadedCommute, RouteEndpoint } from '../routing/commute';
import type { Forecast } from '../weather/forecast';
import { RISK_LEVELS } from '../weather/risk';
import { formatHour, getElement } from './dom';
import { iconHtml } from './icons';
import type { IconName } from './icons';
import type { HomePlace } from './mode';
import { RateLimitError, consumeQuota } from './antiSpam';
import { addClearButton, countTo, flashSuccess, replayClass, revealText, shake, swapText } from './motion';
import {
  SEARCH_DEBOUNCE_MS,
  emptyRowHtml,
  geocodeUsPlaces,
  loadRecentPlaces,
  noMatchHint,
  renderSuggestionList,
  locateUser,
  searchErrorMessage,
  saveRecentPlace,
} from './search';
import type { Place, SearchBias } from './search';
import { formatDistanceMi, formatTemp } from './units';
import type { UnitSystem } from './units';

export interface CommuteContext {
  forecast: Forecast | null;
  hour: number;
  units: UnitSystem;
  home: HomePlace | null;
  picked: RouteEndpoint | null;
  center: SearchBias;
}

export interface CommuteController {
  open: (prefillFrom?: RouteEndpoint | null) => void;
  close: () => void;
  isOpen: () => boolean;
  clearRoute: () => void;
  refresh: (fc: Forecast, hour: number, units: UnitSystem) => void;
}

interface QuickActionItem {
  kind: 'gps' | 'place';
  icon: IconName;
  title: string;
  sub: string;
  place?: Place;
}

export function setupCommutePanel(
  map: L.Map,
  getContext: () => CommuteContext,
  onError: (msg: string) => void,
  onStatus: (msg: string, loading?: boolean) => void
): CommuteController {
  const panel = getElement('commute-panel', HTMLElement);
  const closeBtn = getElement('commute-close', HTMLButtonElement);
  const swapBtn = getElement('commute-swap', HTMLButtonElement);
  const fromInput = getElement('commute-from', HTMLInputElement);
  const toInput = getElement('commute-to', HTMLInputElement);
  const fromList = getElement('commute-from-results', HTMLUListElement);
  const toList = getElement('commute-to-results', HTMLUListElement);
  const form = getElement('commute-form', HTMLFormElement);
  const submitBtn = getElement('commute-submit', HTMLButtonElement);
  const clearBtn = getElement('commute-clear', HTMLButtonElement);
  const resultEl = getElement('commute-result', HTMLDivElement);
  const routesEl = getElement('commute-routes', HTMLDivElement);
  const badgeEl = getElement('commute-badge', HTMLSpanElement);
  const weatherBadgeEl = getElement('commute-weather-badge', HTMLSpanElement);
  const verdictEl = getElement('commute-verdict', HTMLParagraphElement);
  const statsEl = getElement('commute-stats', HTMLDListElement);
  const windowEl = getElement('commute-window', HTMLDivElement);
  const hazardsWrapEl = getElement('commute-hazards-wrap', HTMLDivElement);
  const hazardsListEl = getElement('commute-hazards', HTMLUListElement);

  const routeLayer = L.layerGroup().addTo(map);
  const routeRenderer = L.canvas({ padding: 0.5 });
  const segmentLayers = new Map<number, L.Polyline>();

  let fromPlace: RouteEndpoint | null = null;
  let toPlace: RouteEndpoint | null = null;
  let activeCommute: LoadedCommute | null = null;

  addClearButton(fromInput, 'Clear starting point');
  addClearButton(toInput, 'Clear destination');
  const fieldBox = (input: HTMLInputElement): HTMLElement =>
    input.closest<HTMLElement>('.commute-field__box') ?? input;

  wireAutocomplete(
    fromInput,
    fromList,
    () => getContext(),
    (p) => {
      fromPlace = p;
    },
    onError
  );
  wireAutocomplete(
    toInput,
    toList,
    () => getContext(),
    (p) => {
      toPlace = p;
    },
    onError
  );

  fromInput.addEventListener('input', () => {
    if (fromPlace && fromInput.value.trim() !== fromPlace.name) fromPlace = null;
  });
  toInput.addEventListener('input', () => {
    if (toPlace && toInput.value.trim() !== toPlace.name) toPlace = null;
  });

  swapBtn.addEventListener('click', () => {
    replayClass(swapBtn, 'm-spin-half');
    replayClass(fromInput, 'm-swap');
    replayClass(toInput, 'm-swap');
    const tmpVal = fromInput.value;
    const tmpPlace = fromPlace;
    fromInput.value = toInput.value;
    fromPlace = toPlace;
    toInput.value = tmpVal;
    toPlace = tmpPlace;
    if (activeCommute && fromInput.value.trim() && toInput.value.trim()) {
      void runCheck();
    }
  });

  routesEl.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-route-idx]');
    if (!btn?.dataset.routeIdx || !activeCommute) return;
    const idx = Number(btn.dataset.routeIdx);
    if (idx === activeCommute.selectedIndex) return;
    activeCommute.selectedIndex = idx;
    const { forecast, hour, units } = getContext();
    if (!forecast) return;
    const report = evaluateCommute(activeCommute, forecast, hour, idx);
    drawRoute(activeCommute, report, forecast, hour, units);
    renderReport(report, forecast, hour, units);
  });

  hazardsListEl.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-seg-idx]');
    if (!btn?.dataset.segIdx || !activeCommute) return;
    const idx = Number(btn.dataset.segIdx);
    const poly = segmentLayers.get(idx);
    if (!poly) return;
    const bounds = poly.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.6), { maxZoom: 14 });
    }
    poly.openPopup();
  });

  closeBtn.addEventListener('click', close);
  clearBtn.addEventListener('click', () => {
    clearRoute();
    fromInput.value = '';
    toInput.value = '';
    fromPlace = null;
    toPlace = null;
  });

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    void runCheck();
  });

  async function runCheck(): Promise<void> {
    const { forecast, hour, units, center } = getContext();
    if (!forecast) {
      onError('Forecast is still loading. Try again in a moment.');
      return;
    }

    const fromQuery = fromInput.value.trim();
    const toQuery = toInput.value.trim();
    if (fromQuery.length < 2 || toQuery.length < 2) {
      if (fromQuery.length < 2) shake(fieldBox(fromInput));
      if (toQuery.length < 2) shake(fieldBox(toInput));
      onError('Enter both a starting place and a destination.');
      return;
    }

    let checked = false;
    try {
      consumeQuota('route');
    } catch (err) {
      shake(form);
      onError(err instanceof RateLimitError ? err.message : 'Please wait before checking again.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.classList.add('is-busy');
    swapText(submitBtn, 'Checking…');
    onStatus('Checking routes, local weather & terrain…', true);
    try {
      const start = fromPlace ?? (await resolveFirst(fromQuery, center));
      const end = toPlace ?? (await resolveFirst(toQuery, start ?? center));
      if (!start) {
        shake(fieldBox(fromInput));
        onError(`Could not find "${fromQuery}" in the US or Canada. Try adding the town and state.`);
        return;
      }
      if (!end) {
        shake(fieldBox(toInput));
        onError(`Could not find "${toQuery}" in the US or Canada. Try adding the town and state.`);
        return;
      }
      fromPlace = start;
      toPlace = end;
      fromInput.value = start.name;
      toInput.value = end.name;
      saveRecentPlace(start);
      saveRecentPlace(end);

      const loaded = await fetchCommuteRoute(start, end);
      activeCommute = loaded;
      const report = evaluateCommute(loaded, forecast, hour, 0);
      drawRoute(loaded, report, forecast, hour, units);
      renderReport(report, forecast, hour, units);

      const leftPad = window.innerWidth >= 760 ? 395 : 20;
      const rightPad = document.body.classList.contains('salt-open') && window.innerWidth >= 760 ? 440 : 24;
      map.fitBounds(
        [
          [loaded.bounds.south, loaded.bounds.west],
          [loaded.bounds.north, loaded.bounds.east],
        ],
        { paddingTopLeft: [leftPad, 84], paddingBottomRight: [rightPad, 156], maxZoom: 13 }
      );
      onStatus(`${start.name} → ${end.name}: ${RISK_LEVELS[report.overallLevel].label} drive risk`, false);
      checked = true;
    } catch (err) {
      console.error(err);
      shake(form);
      onError(err instanceof Error ? err.message : 'Could not calculate route right now.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.classList.remove('is-busy');
      submitBtn.textContent = 'Check drive';
      if (checked) flashSuccess(submitBtn, 'Route checked', 1600);
    }
  }

  function drawRoute(
    commute: LoadedCommute,
    report: CommuteReport,
    fc: Forecast,
    hour: number,
    units: UnitSystem
  ): void {
    routeLayer.clearLayers();
    segmentLayers.clear();

    // Draw inactive alternative routes beneath the active one so users can click to compare.
    for (const alt of commute.routes) {
      if (alt.index === report.selectedIndex) continue;
      const pts = alt.segments.flatMap((s) => s.points);
      const altLine = L.polyline(pts, {
        renderer: routeRenderer,
        color: '#64748b',
        weight: 4,
        opacity: 0.55,
        dashArray: '6 6',
      }).addTo(routeLayer);
      altLine.on('click', () => {
        commute.selectedIndex = alt.index;
        const nextReport = evaluateCommute(commute, fc, hour, alt.index);
        drawRoute(commute, nextReport, fc, hour, units);
        renderReport(nextReport, fc, hour, units);
      });
    }

    // Draw selected route segments with subtle casing and interactive weather popups.
    for (const seg of report.segments) {
      L.polyline(seg.segment.points, {
        renderer: routeRenderer,
        color: '#0f172a',
        weight: 8,
        opacity: 0.55,
        interactive: false,
      }).addTo(routeLayer);

      const line = L.polyline(seg.segment.points, {
        renderer: routeRenderer,
        color: RISK_LEVELS[seg.level].color,
        weight: 5,
        opacity: 0.96,
      }).addTo(routeLayer);
      line.bindPopup(() => buildSegmentPopup(seg, fc, units), {
        className: 'dark-popup',
        maxWidth: 270,
      });
      segmentLayers.set(seg.segment.index, line);
    }

    L.marker([commute.from.lat, commute.from.lon], {
      icon: L.divIcon({
        className: 'route-pin route-pin--a',
        html: '<span>A</span>',
        iconSize: [24, 24],
      }),
      interactive: false,
    }).addTo(routeLayer);
    L.marker([commute.to.lat, commute.to.lon], {
      icon: L.divIcon({
        className: 'route-pin route-pin--b',
        html: '<span>B</span>',
        iconSize: [24, 24],
      }),
      interactive: false,
    }).addTo(routeLayer);
  }

  function renderReport(
    report: CommuteReport,
    _fc: Forecast,
    _hour: number,
    units: UnitSystem
  ): void {
    const firstShow = resultEl.hidden === true;
    resultEl.hidden = false;
    clearBtn.hidden = false;

    if (report.routes.length > 1) {
      routesEl.hidden = false;
      routesEl.innerHTML = report.routes
        .map((r) => {
          const hrs = Math.floor(r.durationMin / 60);
          const mins = r.durationMin % 60;
          const dur = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
          const selected = r.index === report.selectedIndex;
          return `
            <button type="button" class="commute-route-btn" data-route-idx="${r.index}" aria-pressed="${selected}">
              <span class="commute-route-btn__dot" style="background:${RISK_LEVELS[r.overallLevel].color}"></span>
              <span class="commute-route-btn__main">
                <strong>${escapeHtml(r.via)}</strong>
                <span>${dur} · ${RISK_LEVELS[r.overallLevel].label}</span>
              </span>
            </button>
          `;
        })
        .join('');
    } else {
      routesEl.hidden = true;
      routesEl.innerHTML = '';
    }

    badgeEl.className = `risk-badge risk-badge--${report.overallLevel}`;
    swapText(badgeEl, `${RISK_LEVELS[report.overallLevel].label} drive risk`);

    weatherBadgeEl.hidden = report.weatherSource !== 'local';
    weatherBadgeEl.dataset.local = String(report.weatherSource === 'local');
    weatherBadgeEl.textContent = 'Local 3 km';

    revealText(verdictEl, report.verdict, firstShow);

    const hrs = Math.floor(report.durationMin / 60);
    const mins = report.durationMin % 60;
    const durText = hrs > 0 ? `${hrs}h ${mins}m` : `${mins} min`;

    const distVal = units === 'metric' ? report.distanceMiles * 1.60934 : report.distanceMiles;
    const distUnit = units === 'metric' ? 'km' : 'mi';
    const distText =
      distVal >= 10
        ? `${distVal.toFixed(1)} ${distUnit}`
        : formatDistanceMi(report.distanceMiles, units);

    // Built once, then updated in place so the numbers can roll to new values.
    if (!statsEl.dataset.built) {
      statsEl.dataset.built = 'true';
      statsEl.innerHTML = `
        <div class="stat-cell"><dt>Distance</dt><dd data-stat="dist"></dd></div>
        <div class="stat-cell"><dt>Est. drive</dt><dd data-stat="dur"></dd></div>
        <div class="stat-cell"><dt>Min road</dt><dd data-stat="temp"></dd></div>
        <div class="stat-cell"><dt>Steep hills</dt><dd data-stat="steep"></dd></div>
      `;
    }
    const stat = (key: string): HTMLElement => statsEl.querySelector<HTMLElement>(`[data-stat="${key}"]`)!;
    countTo(stat('dist'), distText);
    countTo(stat('dur'), durText);
    countTo(stat('temp'), formatTemp(report.minSurfaceTempF, units));
    countTo(stat('steep'), String(report.steepCount));

    windowEl.dataset.tone = report.drivingWindow.tone;
    windowEl.innerHTML = `
      <strong>${escapeHtml(report.drivingWindow.headline)}</strong>
      <span>${escapeHtml(report.drivingWindow.detail)}</span>
    `;

    if (report.hotspots.length > 0) {
      hazardsWrapEl.hidden = false;
      const titleEl = hazardsWrapEl.querySelector('.commute-hazards-title');
      if (titleEl) {
        titleEl.textContent =
          report.highCount > 0 || report.mediumCount > 0 || report.steepCount > 0
            ? 'Notable stretches along route'
            : 'Coldest stretches along route';
      }
      hazardsListEl.innerHTML = report.hotspots
        .map((seg) => {
          const mile = formatMileRange(seg.segment.startMile, seg.segment.endMile, units);
          const tag =
            seg.level !== 'low'
              ? RISK_LEVELS[seg.level].label
              : seg.segment.isSteep
                ? `${seg.segment.gradePct.toFixed(0)}% grade`
                : RISK_LEVELS[seg.level].label;
          return `
            <li>
              <button type="button" class="commute-hazard-btn" data-seg-idx="${seg.segment.index}">
                <span class="salt-road-btn__dot" style="background:${RISK_LEVELS[seg.level].color}"></span>
                <span class="commute-hazard-btn__main">
                  <strong>${escapeHtml(seg.segment.roadName)}</strong>
                  <span>${escapeHtml(mile)} · ${escapeHtml(formatTemp(seg.surfaceTempF, units))} road</span>
                </span>
                <span class="commute-hazard-btn__tag" data-level="${seg.level}">${escapeHtml(tag)}</span>
              </button>
            </li>
          `;
        })
        .join('');
    } else {
      hazardsWrapEl.hidden = true;
      hazardsListEl.innerHTML = '';
    }
  }

  function open(prefillFrom?: RouteEndpoint | null): void {
    if (prefillFrom && !fromPlace && !fromInput.value.trim()) {
      fromPlace = prefillFrom;
      fromInput.value = prefillFrom.name;
    }
    panel.hidden = false;
    document.body.classList.add('commute-open');
    (fromInput.value ? toInput : fromInput).focus();
  }

  function close(): void {
    panel.hidden = true;
    document.body.classList.remove('commute-open');
  }

  function clearRoute(): void {
    activeCommute = null;
    routeLayer.clearLayers();
    segmentLayers.clear();
    resultEl.hidden = true;
    routesEl.hidden = true;
    hazardsWrapEl.hidden = true;
    clearBtn.hidden = true;
  }

  function refresh(fc: Forecast, hour: number, units: UnitSystem): void {
    if (!activeCommute) return;
    const report = evaluateCommute(activeCommute, fc, hour, activeCommute.selectedIndex);
    drawRoute(activeCommute, report, fc, hour, units);
    renderReport(report, fc, hour, units);
  }

  return {
    open,
    close,
    isOpen: () => !panel.hidden,
    clearRoute,
    refresh,
  };
}

function buildSegmentPopup(seg: EvaluatedSegment, fc: Forecast, units: UnitSystem): string {
  const info = RISK_LEVELS[seg.level];
  const when = fc.times[Math.round(seg.evalHour)];
  const mile = formatMileRange(seg.segment.startMile, seg.segment.endMile, units);
  const gradeText =
    seg.segment.gradePct >= 2 ? ` · ${seg.segment.gradePct.toFixed(0)}% grade` : '';
  const reasons = seg.reasons
    .map((r) => `<li>${escapeHtml(r)}</li>`)
    .join('');

  return `
    <div class="road-popup">
      <div class="road-popup__name">${escapeHtml(seg.segment.roadName)}</div>
      <div class="road-popup__sub">
        <span class="risk-badge risk-badge--${seg.level}">${info.label} risk</span>
        <span class="road-popup__meta">${escapeHtml(mile)}${escapeHtml(gradeText)}</span>
      </div>
      <div class="road-popup__meta">Pass time ~${escapeHtml(formatHour(when))} · Road ${escapeHtml(formatTemp(seg.surfaceTempF, units))} (Air ${escapeHtml(formatTemp(seg.adjustedTempF, units))})</div>
      <ul class="road-popup__reasons">${reasons}</ul>
    </div>
  `;
}

function formatMileRange(startMi: number, endMi: number, units: UnitSystem): string {
  if (units === 'metric') {
    return `km ${(startMi * 1.60934).toFixed(1)}–${(endMi * 1.60934).toFixed(1)}`;
  }
  return `Mi ${startMi.toFixed(1)}–${endMi.toFixed(1)}`;
}

function wireAutocomplete(
  input: HTMLInputElement,
  list: HTMLUListElement,
  getContext: () => CommuteContext,
  onSelect: (place: Place) => void,
  onError: (msg: string) => void
): void {
  const fieldBox = input.closest<HTMLElement>('.commute-field')!;
  let timer = 0;
  let reqId = 0;
  let activeAbort: AbortController | null = null;
  let items: Place[] = [];
  let itemsQuery = ''; // The text `items` belongs to.
  let quickItems: QuickActionItem[] = [];
  let mode: 'quick' | 'search' = 'quick';
  let activeIdx = -1;

  function openList(): void {
    list.hidden = false;
    fieldBox.classList.add('is-open');
  }

  function closeList(): void {
    list.hidden = true;
    fieldBox.classList.remove('is-open');
    activeIdx = -1;
  }

  /** Stop a waiting or running search so it can't reopen the list later. */
  function cancelPending(): void {
    window.clearTimeout(timer);
    activeAbort?.abort();
    reqId++;
  }

  function renderQuickSuggestions(): void {
    const ctx = getContext();
    quickItems = [
      { kind: 'gps', icon: 'locate', title: 'Your location', sub: 'Use current GPS position' },
    ];
    if (ctx.home) {
      quickItems.push({
        kind: 'place',
        icon: 'house',
        title: ctx.home.name,
        sub: 'Saved home town',
        place: { name: ctx.home.name, lat: ctx.home.lat, lon: ctx.home.lon },
      });
    }
    if (
      ctx.picked &&
      (!ctx.home ||
        Math.abs(ctx.picked.lat - ctx.home.lat) > 0.01 ||
        Math.abs(ctx.picked.lon - ctx.home.lon) > 0.01)
    ) {
      quickItems.push({
        kind: 'place',
        icon: 'pin',
        title: ctx.picked.name,
        sub: 'Selected map pin',
        place: ctx.picked,
      });
    }
    for (const r of loadRecentPlaces().slice(0, 3)) {
      const dupHome = ctx.home && Math.abs(r.lat - ctx.home.lat) < 0.01 && Math.abs(r.lon - ctx.home.lon) < 0.01;
      const dupPicked = ctx.picked && Math.abs(r.lat - ctx.picked.lat) < 0.01 && Math.abs(r.lon - ctx.picked.lon) < 0.01;
      if (dupHome || dupPicked) continue;
      quickItems.push({
        kind: 'place',
        icon: 'clock',
        title: r.label ?? r.name,
        sub: r.sublabel ?? 'Recent search',
        place: r,
      });
    }
    mode = 'quick';
    activeIdx = -1;
    list.innerHTML = quickItems
      .map(
        (q, i) => `
          <li role="option" data-quick="${i}">
            <span class="search__row-icon">${iconHtml(q.icon, 15)}</span>
            <span class="search__row-text">
              <span class="search__main">${escapeHtml(q.title)}</span>
              <span class="search__sub">${escapeHtml(q.sub)}</span>
            </span>
          </li>
        `
      )
      .join('');
    openList();
  }

  function highlightActive(total: number): void {
    const rows = list.querySelectorAll<HTMLLIElement>('li[role="option"]');
    rows.forEach((li, i) => {
      const selected = i === activeIdx;
      li.classList.toggle('is-active', selected);
      if (selected && total > 0) li.scrollIntoView({ block: 'nearest' });
    });
  }

  function chooseQuick(q: QuickActionItem): void {
    closeList();
    if (q.kind === 'place' && q.place) {
      input.value = q.place.name;
      onSelect(q.place);
      return;
    }
    input.value = 'Locating…';
    locateUser()
      .then((place) => {
        input.value = place.name;
        onSelect(place);
      })
      .catch((err: Error) => {
        input.value = '';
        onError(err.message);
      });
  }

  input.addEventListener('focus', () => {
    const q = input.value.trim();
    if (q.length < 2) {
      renderQuickSuggestions();
    } else if (items.length > 0 && itemsQuery === q) {
      mode = 'search';
      list.innerHTML = renderSuggestionList(items, q);
      openList();
    }
  });

  input.addEventListener('input', () => {
    window.clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) {
      cancelPending();
      renderQuickSuggestions();
      return;
    }
    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;
    const id = ++reqId;
    timer = window.setTimeout(async () => {
      try {
        const found = await geocodeUsPlaces(q, getContext().center, controller.signal);
        if (id !== reqId || controller.signal.aborted) return;
        items = found;
        itemsQuery = q;
        mode = 'search';
        activeIdx = -1;
        if (items.length === 0) {
          list.innerHTML = emptyRowHtml(noMatchHint(q));
        } else {
          list.innerHTML = renderSuggestionList(items, q);
        }
        openList();
      } catch (err) {
        if (id !== reqId || (err as Error)?.name === 'AbortError') return;
        // Still typing, so show a quiet note in the list instead of a pop-up.
        items = [];
        itemsQuery = '';
        mode = 'search';
        list.innerHTML = emptyRowHtml(searchErrorMessage(err));
        openList();
      }
    }, SEARCH_DEBOUNCE_MS);
  });

  // "Check drive" does its own lookup, so a late suggestion must not reopen the list.
  input.form?.addEventListener('submit', () => {
    cancelPending();
    closeList();
  });

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      closeList();
      return;
    }
    if (list.hidden) return;
    const count = mode === 'quick' ? quickItems.length : items.length;
    if (count === 0) return;

    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      activeIdx = (activeIdx + 1) % count;
      highlightActive(count);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      activeIdx = activeIdx <= 0 ? count - 1 : activeIdx - 1;
      highlightActive(count);
    } else if (ev.key === 'Enter' && activeIdx >= 0) {
      ev.preventDefault();
      if (mode === 'quick') {
        const pickedQuick = quickItems[activeIdx];
        if (pickedQuick) chooseQuick(pickedQuick);
      } else {
        const picked = items[activeIdx];
        if (picked) {
          saveRecentPlace(picked);
          input.value = picked.name;
          closeList();
          onSelect(picked);
        }
      }
    }
  });

  list.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
  });

  list.addEventListener('click', (ev) => {
    const li = (ev.target as HTMLElement).closest('li');
    if (!li) return;
    if (li.dataset.quick !== undefined) {
      const q = quickItems[Number(li.dataset.quick)];
      if (q) chooseQuick(q);
      return;
    }
    if (li.dataset.index !== undefined) {
      const picked = items[Number(li.dataset.index)];
      if (!picked) return;
      saveRecentPlace(picked);
      input.value = picked.name;
      closeList();
      onSelect(picked);
    }
  });

  document.addEventListener('pointerdown', (ev) => {
    if (!fieldBox.contains(ev.target as Node)) {
      closeList();
    }
  });

  document.addEventListener('focusin', (ev) => {
    if (!fieldBox.contains(ev.target as Node)) {
      closeList();
    }
  });
}

async function resolveFirst(query: string, bias?: SearchBias): Promise<Place | null> {
  const results = await geocodeUsPlaces(query, bias, undefined, true);
  return results[0] ?? null;
}
