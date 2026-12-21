// The zoomed-in Road Hazards & DOT Salt Dispatch panel:
// - Adapts cleanly to 'driver' mode (plain-English local road hazards) vs.
//   'crew' mode (State DOT salt charts, truckload tonnage, CSV dispatch).
// - Includes an All roads | County-salted toggle so county highway departments
//   can isolate County Routes & collectors from State DOT highways and residential streets.
// - While roads load it opens with skeleton placeholders, then the numbers
//   roll in and the road rows rise into place.

import { escapeHtml } from '../map/roadsLayer';
import type { AreaSaltSummary, AudienceMode, RoadCalculation, RoadScope } from '../map/roadsLayer';
import { RISK_LEVELS } from '../weather/risk';
import { ALL_STATES } from '../weather/saltCharts';
import type { SaltMethod } from '../weather/saltCharts';
import { printCrewSheet, truckloads } from './crewSheet';
import { formatHour, getElement } from './dom';
import { exportDispatchMatrixCsv } from './exportMatrix';
import { addSlidingThumb, confettiFrom, countTo, flashSuccess, swapText, tiltAll } from './motion';
import { renderRoadBadgeHtml } from './roadBadge';
import { showToast } from './toast';
import {
  formatDistanceMi,
  formatLaneDistance,
  formatSaltLoad,
  formatSaltRate,
  formatSaltTotal,
  formatTemp,
  formatTempDelta,
} from './units';
import type { UnitSystem } from './units';

type RoadFilter = 'all' | 'treat' | 'high' | 'hazard';

const MAX_LIST_ITEMS = 120;

const panel = getElement('salt-calc', HTMLElement);
const bodyEl = getElement('salt-calc-body', HTMLDivElement);
const stateSelect = getElement('salt-state-select', HTMLSelectElement);
const agencyEl = getElement('salt-agency', HTMLSpanElement);
const weatherBadgeEl = getElement('salt-weather-badge', HTMLSpanElement);
const guideSwitchBtn = getElement('salt-guide-btn', HTMLButtonElement);
const townBtn = getElement('salt-town-btn', HTMLButtonElement);
const countyBtn = getElement('salt-county-btn', HTMLButtonElement);
const refreshBtn = getElement('salt-refresh-btn', HTMLButtonElement);
const toggleBtn = getElement('salt-toggle-btn', HTMLButtonElement);
const closeBtn = getElement('salt-close-btn', HTMLButtonElement);

const kpiLabel1 = getElement('salt-kpi-label-1', HTMLSpanElement);
const kpiTotalEl = getElement('salt-kpi-total', HTMLElement);
const kpiMethodEl = getElement('salt-kpi-method', HTMLSpanElement);
const kpiLabel2 = getElement('salt-kpi-label-2', HTMLSpanElement);
const kpiTreatEl = getElement('salt-kpi-treat', HTMLElement);
const kpiLanesEl = getElement('salt-kpi-lanes', HTMLSpanElement);
const kpiLabel3 = getElement('salt-kpi-label-3', HTMLSpanElement);
const kpiRiskEl = getElement('salt-kpi-risk', HTMLElement);
const kpiMedEl = getElement('salt-kpi-med', HTMLSpanElement);

const scopeAllBtn = getElement('road-scope-all', HTMLButtonElement);
const scopeCountyBtn = getElement('road-scope-county', HTMLButtonElement);
const scopeNoteEl = getElement('road-scope-note', HTMLParagraphElement);

const crewControlsEl = getElement('salt-crew-controls', HTMLDivElement);
const methodHintEl = getElement('salt-method-hint', HTMLParagraphElement);
const fullTownBtn = getElement('salt-full-town-btn', HTMLButtonElement);
const exportBtn = getElement('salt-export-btn', HTMLButtonElement);
const procBrineEl = getElement('proc-brine', HTMLElement);
const procColdEl = getElement('proc-cold', HTMLElement);
const procPriorityEl = getElement('proc-priority', HTMLElement);
const procSourceEl = getElement('proc-source', HTMLParagraphElement);
const roadListEl = getElement('salt-road-list', HTMLUListElement);
const peakNoteEl = getElement('salt-peak-note', HTMLDivElement);
const peakTextEl = getElement('salt-peak-text', HTMLParagraphElement);
const peakBtn = getElement('salt-peak-btn', HTMLButtonElement);

const printBtn = getElement('salt-print-btn', HTMLButtonElement);
const compareEl = getElement('salt-compare', HTMLDivElement);
const comparePctEl = getElement('salt-compare-pct', HTMLElement);
const compareFillEl = getElement('salt-compare-fill', HTMLSpanElement);
const compareTextEl = getElement('salt-compare-text', HTMLParagraphElement);

let activeFilter: RoadFilter = 'all';
let lastSummary: AreaSaltSummary | null = null;
let lastAreaLabel = 'Current view';
let lastUnits: UnitSystem = 'us';
let lastAudience: AudienceMode = 'driver';
let loading = false; // showing skeleton placeholders while roads load
let revealNext = false; // animate the road rows in on the next render

export interface SaltCalculatorCallbacks {
  onMethodChange: (method: SaltMethod) => void;
  onStateChange: (stateCode: string | null) => void;
  onScopeChange: (scope: RoadScope) => void;
  onFocusRoad: (roadId: number) => void;
  onFullTown: () => void;
  /** Move the forecast timeline to this hour (used by the "peaks later" note). */
  onJumpToHour: (hour: number) => void;
  onFullCounty: () => void;
  onOpenGuide: () => void;
  onRefresh: () => void;
  onClose: () => void;
}

export function setupSaltCalculator(callbacks: SaltCalculatorCallbacks): void {
  const autoOpt = document.createElement('option');
  autoOpt.value = '';
  autoOpt.textContent = 'Auto-detect state';
  stateSelect.appendChild(autoOpt);

  for (const st of ALL_STATES) {
    const opt = document.createElement('option');
    opt.value = st.code;
    opt.textContent = `${st.name} (${st.code})`;
    stateSelect.appendChild(opt);
  }

  stateSelect.addEventListener('change', () => {
    callbacks.onStateChange(stateSelect.value || null);
  });

  peakBtn.addEventListener('click', () => {
    const hour = Number(peakBtn.dataset.hour);
    if (Number.isFinite(hour)) callbacks.onJumpToHour(hour);
  });

  scopeAllBtn.addEventListener('click', () => callbacks.onScopeChange('all'));
  scopeCountyBtn.addEventListener('click', () => callbacks.onScopeChange('county'));

  const methodButtons = panel.querySelectorAll<HTMLButtonElement>('.salt-method-btn');
  methodButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const method = btn.dataset.method as SaltMethod;
      methodButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      callbacks.onMethodChange(method);
    });
  });

  const filterButtons = panel.querySelectorAll<HTMLButtonElement>('.salt-filter-btn');
  filterButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter as RoadFilter;
      filterButtons.forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
      revealNext = true;
      if (lastSummary) renderRoadList(lastSummary, lastUnits, lastAudience);
    });
  });

  guideSwitchBtn.addEventListener('click', () => callbacks.onOpenGuide());
  townBtn.addEventListener('click', () => callbacks.onFullTown());
  countyBtn.addEventListener('click', () => callbacks.onFullCounty());
  fullTownBtn.addEventListener('click', () => callbacks.onFullTown());
  refreshBtn.addEventListener('click', () => callbacks.onRefresh());
  exportBtn.addEventListener('click', () => {
    if (!lastSummary) return;
    exportDispatchMatrixCsv(lastSummary, lastAreaLabel);
    flashSuccess(exportBtn, 'CSV ready');
    confettiFrom(exportBtn, 26);
    showToast(`Exported ${lastSummary.roadsCount} roads to dispatch CSV.`, { durationMs: 3000 });
  });

  printBtn.addEventListener('click', () => {
    if (!lastSummary) return;
    const replayName = document.body.classList.contains('is-replay')
      ? getElement('replay-name', HTMLElement).textContent
      : null;
    printCrewSheet(lastSummary, lastAreaLabel, lastUnits, replayName);
  });

  toggleBtn.addEventListener('click', () => {
    const collapsed = panel.classList.toggle('is-collapsed');
    bodyEl.hidden = collapsed;
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  closeBtn.addEventListener('click', () => {
    hideSaltCalculator();
    callbacks.onClose();
  });

  tiltAll(panel, '.kpi-tile', 7);
  panel
    .querySelectorAll<HTMLElement>('.road-scope-switch, .salt-calc__method, .salt-calc__filters')
    .forEach(addSlidingThumb);

  roadListEl.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-road-id]');
    if (!btn?.dataset.roadId) return;
    callbacks.onFocusRoad(Number(btn.dataset.roadId));
  });
}

export interface AreaScopeInfo {
  mode: 'view' | 'town' | 'county';
  areaName?: string | null;
}

/**
 * Open the panel right away with placeholder shapes while roads, elevation
 * and weather load. If the panel already shows an area, keep it and just dim
 * the list (spinning the reload icon) instead.
 */
export function showSaltCalculatorLoading(title: string): void {
  if (!panel.hidden && lastSummary) {
    panel.classList.add('is-refreshing');
    return;
  }
  loading = true;
  lastSummary = null;
  panel.hidden = false;
  panel.classList.add('is-loading');
  panel.classList.remove('is-collapsed');
  bodyEl.hidden = false;
  toggleBtn.setAttribute('aria-expanded', 'true');
  document.body.classList.add('salt-open');
  agencyEl.textContent = title;
  agencyEl.title = title;
  weatherBadgeEl.textContent = 'Loading weather';
  weatherBadgeEl.dataset.local = 'false';
  weatherBadgeEl.classList.add('shimmer-text');
  // Start the numbers from zero once the real values arrive.
  [kpiTotalEl, kpiTreatEl, kpiRiskEl].forEach((el) => {
    delete el.dataset.countText;
    el.textContent = '0';
  });
  scopeNoteEl.hidden = true;
  roadListEl.classList.remove('is-revealing');
  roadListEl.innerHTML = Array.from(
    { length: 7 },
    (_, i) => `
      <li class="skel-row" style="--i:${i}" aria-hidden="true">
        <span class="skel skel-dot"></span>
        <span>
          <span class="skel skel-line" style="width:${58 + ((i * 17) % 30)}%"></span>
          <span class="skel skel-line" style="width:${30 + ((i * 11) % 22)}%"></span>
        </span>
        <span class="skel skel-pill"></span>
      </li>`
  ).join('');
  revealNext = true;
}

/** Loading ended without new results (an error): close the placeholders. */
export function cancelSaltCalculatorLoading(): void {
  panel.classList.remove('is-refreshing');
  if (loading) hideSaltCalculator();
}

export function isSaltCalculatorLoading(): boolean {
  return loading;
}

export function showSaltCalculator(
  summary: AreaSaltSummary,
  stateOverride: string | null,
  scope: AreaScopeInfo = { mode: 'view' },
  units: UnitSystem = 'us',
  audience: AudienceMode = 'driver'
): void {
  if (panel.hidden || loading) revealNext = true;
  loading = false;
  panel.classList.remove('is-loading', 'is-refreshing');
  weatherBadgeEl.classList.remove('shimmer-text');
  lastSummary = summary;
  lastUnits = units;
  lastAudience = audience;
  lastAreaLabel = scope.areaName || 'Current view';
  panel.hidden = false;
  document.body.classList.add('salt-open');

  stateSelect.value = stateOverride ?? summary.procedure.code;
  const titleText =
    audience === 'driver'
      ? scope.areaName
        ? `Roads · ${scope.areaName}`
        : 'Local road conditions'
      : scope.areaName
        ? `${summary.procedure.agency} · ${scope.areaName}`
        : `${summary.procedure.agency} · Viewport`;
  swapText(agencyEl, titleText);
  agencyEl.title = titleText;

  // A replay's archived forecast isn't always on the 3 km model, so don't claim it is.
  const replay = document.body.classList.contains('is-replay');
  weatherBadgeEl.textContent = replay
    ? 'Storm replay'
    : summary.weatherSource === 'local'
      ? '3 km model'
      : 'US grid';
  weatherBadgeEl.dataset.local = String(summary.weatherSource === 'local');
  weatherBadgeEl.title =
    summary.weatherSource === 'local'
      ? 'High-resolution local forecast with solar radiation & soil temperature'
      : 'Coarse US forecast grid';

  townBtn.hidden = scope.mode === 'town';
  countyBtn.hidden = scope.mode === 'county' || audience === 'driver';
  fullTownBtn.hidden = scope.mode !== 'view';
  crewControlsEl.hidden = audience === 'driver';

  // All roads vs. County-salted toggle
  scopeAllBtn.setAttribute('aria-pressed', String(summary.roadScope === 'all'));
  scopeCountyBtn.setAttribute('aria-pressed', String(summary.roadScope === 'county'));
  scopeAllBtn.textContent = `All roads (${summary.totalAllRoadsCount})`;
  scopeCountyBtn.textContent = `County-salted (${summary.countyRoadsCount})`;

  if (summary.roadScope === 'county') {
    scopeNoteEl.textContent =
      `Showing county/regional routes & collectors (${summary.excludedByScopeCount} highway & local streets hidden).`;
    scopeNoteEl.hidden = false;
  } else if (audience === 'crew') {
    scopeNoteEl.textContent =
      `Includes all road classes (${summary.countyRoadsCount} county routes/collectors). Switch to County-salted for county-only totals.`;
    scopeNoteEl.hidden = false;
  } else {
    scopeNoteEl.hidden = true;
  }

  const methodButtons = panel.querySelectorAll<HTMLButtonElement>('.salt-method-btn');
  methodButtons.forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.method === summary.method))
  );

  // KPIs adapt cleanly to Driver vs. Crew/County audience
  if (audience === 'driver') {
    const overall =
      summary.counts.high > 0 ? 'High' : summary.counts.medium > 0 ? 'Medium' : 'Low';
    const riskyCount = summary.counts.high + summary.counts.medium;
    swapText(kpiLabel1, 'Road risk');
    countTo(kpiTotalEl, overall);
    swapText(
      kpiMethodEl,
      overall === 'High'
        ? 'Avoid travel if possible'
        : overall === 'Medium'
          ? 'Watch bridges & hills'
          : 'Mostly passable'
    );

    swapText(kpiLabel2, 'Risky roads');
    countTo(kpiTreatEl, `${riskyCount} / ${summary.roadsCount}`);
    swapText(kpiLanesEl, `${summary.counts.high} high · ${summary.counts.medium} med`);

    swapText(kpiLabel3, 'Bridges & hills');
    countTo(kpiRiskEl, `${summary.hazardCount}`);
    swapText(kpiMedEl, 'Freeze-first zones');
  } else {
    swapText(kpiLabel1, 'Total salt');
    if (summary.totalSaltLb > 0) {
      countTo(kpiTotalEl, formatSaltTotal(summary.totalSaltLb, summary.totalSaltKg, units));
      const tons = summary.totalSaltLb / 2000;
      const trucks = truckloads(summary.totalSaltLb);
      swapText(
        kpiMethodEl,
        tons >= 1
          ? `~${trucks} truckload${trucks === 1 ? '' : 's'} (10t)`
          : summary.method === 'prewet'
            ? 'Pre-wet NaCl'
            : 'Dry rock salt'
      );
    } else if (summary.blendOnlyCount > 0) {
      countTo(kpiTotalEl, 'Blends / sand');
      swapText(kpiMethodEl, 'Below NaCl cutoff');
    } else {
      countTo(kpiTotalEl, units === 'metric' ? '0 kg' : '0 lb');
      swapText(kpiMethodEl, 'No salting needed');
    }

    swapText(kpiLabel2, 'Treat routes');
    countTo(kpiTreatEl, `${summary.treatRoadCount} / ${summary.roadsCount}`);
    swapText(kpiLanesEl, formatLaneDistance(summary.totalLaneMiles, summary.totalLaneKm, units));

    swapText(kpiLabel3, 'Priority risk');
    countTo(kpiRiskEl, `${summary.counts.high} high`);
    swapText(kpiMedEl, `${summary.counts.medium} med · ${summary.hazardCount} zones`);
  }

  renderSaltCompare(summary, units, audience);
  renderPeakNote(summary, units, audience);

  // Contextual method explanation (Crew mode)
  if (summary.blendOnlyCount > 0) {
    methodHintEl.textContent = `${summary.blendOnlyCount} road(s) are too cold for straight NaCl — ${summary.procedure.agency} advises blends or traction sand.`;
    methodHintEl.dataset.tone = 'warn';
  } else if (summary.method === 'prewet') {
    const cutoff = units === 'metric' ? '-18°C' : '0°F';
    methodHintEl.textContent = `Single-pass estimate · Pre-wetting cuts scatter & melts down to ${cutoff}.`;
    delete methodHintEl.dataset.tone;
  } else {
    const cutoff = units === 'metric' ? '-9°C' : '15°F';
    methodHintEl.textContent = `Single-pass estimate · Dry rock salt loses effectiveness below ${cutoff}.`;
    delete methodHintEl.dataset.tone;
  }

  // Live counts on filter tabs
  const countMap: Record<RoadFilter, number> = {
    all: summary.items.length,
    treat: summary.items.filter((i) => matchesFilter(i, 'treat')).length,
    high: summary.items.filter((i) => matchesFilter(i, 'high')).length,
    hazard: summary.items.filter((i) => matchesFilter(i, 'hazard')).length,
  };
  const labelMap: Record<RoadFilter, string> = {
    all: 'All',
    treat: audience === 'driver' ? 'Risky' : 'Needs salt',
    high: 'High risk',
    hazard: 'Bridges & hills',
  };
  panel.querySelectorAll<HTMLButtonElement>('.salt-filter-btn').forEach((btn) => {
    const f = btn.dataset.filter as RoadFilter;
    btn.textContent = `${labelMap[f]} (${countMap[f]})`;
  });

  procBrineEl.textContent = summary.procedure.brinePolicy;
  procColdEl.textContent = summary.procedure.coldPolicy;
  procPriorityEl.textContent = summary.procedure.priorityPolicy;
  procSourceEl.innerHTML = `Source: <a href="${escapeHtml(summary.procedure.sourceUrl)}" target="_blank" rel="noopener">${escapeHtml(summary.procedure.sourceName)}</a>`;

  if (!panel.classList.contains('is-collapsed')) {
    renderRoadList(summary, units, audience);
  }
}

/** Crew mode: compare this plan with salting every road. */
function renderSaltCompare(summary: AreaSaltSummary, units: UnitSystem, audience: AudienceMode): void {
  const every = summary.saltEveryRoad;
  // Round down, so we never claim more than the numbers show (or a silly "100% less").
  const pctLess = every ? Math.floor((1 - summary.totalSaltLb / every.totalLb) * 100) : 0;
  if (!every || audience !== 'crew' || pctLess < 1) {
    compareEl.hidden = true;
    return;
  }
  const roads = (n: number): string => `${n.toLocaleString('en-US')} road${n === 1 ? '' : 's'}`;
  countTo(comparePctEl, `${pctLess}% less salt`);
  compareFillEl.style.width = `${100 - pctLess}%`;
  compareTextEl.textContent =
    `This plan: ${formatSaltTotal(summary.totalSaltLb, summary.totalSaltKg, units)} on ${roads(summary.treatRoadCount)}. ` +
    `Every road at the same average rate: ${formatSaltTotal(every.totalLb, every.totalKg, units)}. ` +
    `${roads(every.skippedRoads)} can wait: low ice risk.`;
  compareEl.hidden = false;
}

/**
 * "Nothing needed right now" note. A bare "0 lb" looks broken when a storm is
 * coming later (the Quick jump badge rates the worst of the next 24 h), so say
 * when the roads will need attention and offer to jump the timeline there.
 */
function renderPeakNote(
  summary: AreaSaltSummary,
  units: UnitSystem,
  audience: AudienceMode
): void {
  const peak = summary.peakAhead;
  if (!peak) {
    peakNoteEl.hidden = true;
    return;
  }
  const when = formatHour(peak.time);
  if (audience === 'crew') {
    const total = formatSaltTotal(peak.totalSaltLb, peak.totalSaltKg, units);
    const roadsWord = peak.treatRoadCount === 1 ? 'road' : 'roads';
    // Zero salt can also mean "icy, but too cold for plain salt". Never call that fine.
    const blend = summary.blendOnlyCount;
    const now =
      blend > 0
        ? `Too cold for plain salt at this hour: ${blend.toLocaleString('en-US')} icy ${blend === 1 ? 'road needs' : 'roads need'} a salt blend or sand.`
        : 'No salt needed at this hour.';
    peakTextEl.textContent =
      peak.totalSaltLb > 0
        ? `${now} Salt needs peak around ${when}: ${total} on ${peak.treatRoadCount} ${roadsWord}.`
        : `${now} Risk peaks around ${when} (${peak.high} high, ${peak.medium} medium).`;
  } else {
    const risky = peak.high + peak.medium;
    peakTextEl.textContent = `Roads look OK at this hour. Ice risk peaks around ${when}: ${risky} risky ${risky === 1 ? 'road' : 'roads'} (${peak.high} high).`;
  }
  peakBtn.textContent = `Jump to ${when}`;
  peakBtn.dataset.hour = String(peak.hour);
  peakNoteEl.hidden = false;
}

export function hideSaltCalculator(): void {
  loading = false;
  panel.classList.remove('is-loading', 'is-refreshing');
  weatherBadgeEl.classList.remove('shimmer-text');
  panel.hidden = true;
  document.body.classList.remove('salt-open');
  lastSummary = null;
}

export function isSaltCalculatorOpen(): boolean {
  return !panel.hidden;
}

function renderRoadList(
  summary: AreaSaltSummary,
  units: UnitSystem,
  audience: AudienceMode
): void {
  const filtered = summary.items.filter((item) => matchesFilter(item, activeFilter));
  const reveal = revealNext;
  revealNext = false;
  roadListEl.classList.toggle('is-revealing', reveal);
  if (filtered.length === 0) {
    const emptyMsg =
      summary.roadScope === 'county' && summary.roadsCount === 0
        ? 'No County-salted roads found in this view. Switch to "All roads" or load a County border.'
        : 'No roads match this filter.';
    roadListEl.innerHTML = `<li class="salt-calc__empty">${emptyMsg}</li>`;
    return;
  }

  const shown = filtered.slice(0, MAX_LIST_ITEMS);
  const rows = shown.map((item, index) => {
    const color = RISK_LEVELS[item.level].color;
    const chips: string[] = [];
    if (audience === 'crew' && summary.roadScope === 'all' && item.road.jurisdiction === 'county') {
      chips.push('<span class="hazard-chip hazard-chip--county">County</span>');
    }
    if (item.road.isBridge) {
      chips.push(
        `<span class="hazard-chip${item.bridgeCooled ? ' hazard-chip--active' : ''}">Bridge</span>`
      );
    }
    if (item.isSteep) {
      chips.push(
        `<span class="hazard-chip${item.steepAmplified ? ' hazard-chip--active' : ''}">${item.gradePct.toFixed(0)}% grade</span>`
      );
    }
    if (item.frostRisk) {
      chips.push('<span class="hazard-chip">Frost</span>');
    }
    if (item.solarWarmingF >= 2.5) {
      chips.push(`<span class="hazard-chip">Sun ${escapeHtml(formatTempDelta(item.solarWarmingF, units))}</span>`);
    } else if (item.groundOffsetF <= -2) {
      chips.push(`<span class="hazard-chip hazard-chip--active">Cold ground</span>`);
    }
    if (Math.abs(item.tempDeltaF) >= 1.5) {
      chips.push(
        `<span class="hazard-chip">Elev ${escapeHtml(formatTempDelta(item.tempDeltaF, units))}</span>`
      );
    }
    const chipsHtml = chips.length ? `<span class="salt-road-btn__chips">${chips.join('')}</span>` : '';

    let rightHtml = '';
    if (audience === 'driver') {
      if (item.level === 'high') {
        rightHtml = `
          <strong style="color:var(--high-ink)">Avoid</strong>
          <span>Likely icy · ${escapeHtml(formatTemp(item.surfaceTempF, units))}</span>
        `;
      } else if (item.level === 'medium') {
        rightHtml = `
          <strong style="color:var(--medium-ink)">Caution</strong>
          <span>Slick spots · ${escapeHtml(formatTemp(item.surfaceTempF, units))}</span>
        `;
      } else {
        const why = item.aboveFreezing
          ? `Above freezing · ${formatTemp(item.surfaceTempF, units)}`
          : item.dryCold
            ? `Cold & dry · ${formatTemp(item.surfaceTempF, units)}`
            : `Low risk · ${formatTemp(item.surfaceTempF, units)}`;
        rightHtml = `
          <strong style="color:var(--low-ink)">OK</strong>
          <span>${escapeHtml(why)}</span>
        `;
      }
    } else if (item.salt.status === 'treat') {
      rightHtml = `
        <strong>${escapeHtml(formatSaltLoad(item.totalSaltLb, item.totalSaltKg, units))}</strong>
        <span>${escapeHtml(formatSaltRate(item.salt.lbPerLaneMile, item.salt.kgPerLaneKm, units))}</span>
      `;
    } else if (item.salt.status === 'blend_only') {
      rightHtml = `
        <strong>Blends/sand</strong>
        <span>Too cold (${escapeHtml(formatTemp(item.surfaceTempF, units))})</span>
      `;
    } else {
      const reasonText = item.aboveFreezing
        ? `Above freezing (${formatTemp(item.surfaceTempF, units)})`
        : item.dryCold
          ? `Dry pavement · ${formatTemp(item.surfaceTempF, units)}`
          : `Low risk · ${formatTemp(item.surfaceTempF, units)}`;
      rightHtml = `
        <strong>No salt</strong>
        <span>${escapeHtml(reasonText)}</span>
      `;
    }

    return `
      <li style="--i:${index}">
        <button type="button" class="salt-road-btn" data-road-id="${item.road.id}">
          <span class="salt-road-btn__dot" style="background:${color}" aria-hidden="true"></span>
          <span class="salt-road-btn__main">
            <span class="salt-road-btn__title">${renderRoadBadgeHtml(item.road)}</span>
            <span class="salt-road-btn__meta">${escapeHtml(item.road.type.replace('_', ' '))} · ${item.road.lanes} ln · ${escapeHtml(formatDistanceMi(item.lengthMiles, units))}</span>
            ${chipsHtml}
          </span>
          <span class="salt-road-btn__rate">${rightHtml}</span>
        </button>
      </li>
    `;
  });

  if (filtered.length > MAX_LIST_ITEMS) {
    rows.push(
      `<li class="salt-calc__more">Showing top ${MAX_LIST_ITEMS} of ${filtered.length} roads by priority.</li>`
    );
  }

  roadListEl.innerHTML = rows.join('');
}

function matchesFilter(item: RoadCalculation, filter: RoadFilter): boolean {
  if (filter === 'treat') {
    return (
      item.level !== 'low' || item.salt.status === 'treat' || item.salt.status === 'blend_only'
    );
  }
  if (filter === 'high') return item.level === 'high';
  if (filter === 'hazard') return item.road.isBridge || item.isSteep;
  return true;
}
