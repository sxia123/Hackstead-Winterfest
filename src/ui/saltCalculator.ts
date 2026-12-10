// The zoomed-in Ice & Salt Dispatch panel:
// - Shown when zoomed into a town or viewport area and roads are loaded.
// - Summarizes area salt totals using the detected state DOT chart and active unit system.
// - Lists each road by treatment priority with clear physics & salting explanations.

import { escapeHtml } from '../map/roadsLayer';
import { exportDispatchMatrixCsv } from './exportMatrix';
import { renderRoadBadgeHtml } from './roadBadge';
import type { AreaSaltSummary, RoadCalculation } from '../map/roadsLayer';
import { RISK_LEVELS } from '../weather/risk';
import { ALL_STATES } from '../weather/saltCharts';
import type { SaltMethod } from '../weather/saltCharts';
import { getElement } from './dom';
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
const guideSwitchBtn = getElement('salt-guide-btn', HTMLButtonElement);
const townBtn = getElement('salt-town-btn', HTMLButtonElement);
const refreshBtn = getElement('salt-refresh-btn', HTMLButtonElement);
const toggleBtn = getElement('salt-toggle-btn', HTMLButtonElement);
const closeBtn = getElement('salt-close-btn', HTMLButtonElement);

const kpiTotalEl = getElement('salt-kpi-total', HTMLElement);
const kpiMethodEl = getElement('salt-kpi-method', HTMLSpanElement);
const kpiTreatEl = getElement('salt-kpi-treat', HTMLElement);
const kpiLanesEl = getElement('salt-kpi-lanes', HTMLSpanElement);
const kpiRiskEl = getElement('salt-kpi-risk', HTMLElement);
const kpiMedEl = getElement('salt-kpi-med', HTMLSpanElement);

const methodHintEl = getElement('salt-method-hint', HTMLParagraphElement);
const fullTownBtn = getElement('salt-full-town-btn', HTMLButtonElement);
const exportBtn = getElement('salt-export-btn', HTMLButtonElement);
const procBrineEl = getElement('proc-brine', HTMLElement);
const procColdEl = getElement('proc-cold', HTMLElement);
const procPriorityEl = getElement('proc-priority', HTMLElement);
const procSourceEl = getElement('proc-source', HTMLParagraphElement);
const roadListEl = getElement('salt-road-list', HTMLUListElement);

let activeFilter: RoadFilter = 'all';
let lastSummary: AreaSaltSummary | null = null;
let lastAreaLabel = 'Current view';
let lastUnits: UnitSystem = 'us';

export interface SaltCalculatorCallbacks {
  onMethodChange: (method: SaltMethod) => void;
  onStateChange: (stateCode: string | null) => void;
  onFocusRoad: (roadId: number) => void;
  onFullTown: () => void;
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
      if (lastSummary) renderRoadList(lastSummary, lastUnits);
    });
  });

  guideSwitchBtn.addEventListener('click', () => callbacks.onOpenGuide());
  townBtn.addEventListener('click', () => callbacks.onFullTown());
  fullTownBtn.addEventListener('click', () => callbacks.onFullTown());
  refreshBtn.addEventListener('click', () => callbacks.onRefresh());
  exportBtn.addEventListener('click', () => {
    if (!lastSummary) return;
    exportDispatchMatrixCsv(lastSummary, lastAreaLabel);
    showToast(`Exported ${lastSummary.roadsCount} roads to dispatch CSV.`, { durationMs: 3000 });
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

  roadListEl.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-road-id]');
    if (!btn?.dataset.roadId) return;
    callbacks.onFocusRoad(Number(btn.dataset.roadId));
  });
}

export interface AreaScopeInfo {
  mode: 'view' | 'town';
  townName?: string | null;
}

export function showSaltCalculator(
  summary: AreaSaltSummary,
  stateOverride: string | null,
  scope: AreaScopeInfo = { mode: 'view' },
  units: UnitSystem = 'us'
): void {
  lastSummary = summary;
  lastUnits = units;
  lastAreaLabel = scope.mode === 'town' && scope.townName ? scope.townName : 'Current view';
  panel.hidden = false;
  document.body.classList.add('salt-open');

  stateSelect.value = stateOverride ?? summary.procedure.code;
  const agencyLabel =
    scope.mode === 'town' && scope.townName
      ? `${summary.procedure.agency} · ${scope.townName}`
      : `${summary.procedure.agency} · Viewport`;
  agencyEl.textContent = agencyLabel;
  agencyEl.title = agencyLabel;
  townBtn.hidden = scope.mode === 'town';
  fullTownBtn.hidden = scope.mode === 'town';

  const methodButtons = panel.querySelectorAll<HTMLButtonElement>('.salt-method-btn');
  methodButtons.forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.method === summary.method))
  );

  // KPI 1: Salt total
  if (summary.totalSaltLb > 0) {
    kpiTotalEl.textContent = formatSaltTotal(summary.totalSaltLb, summary.totalSaltKg, units);
    kpiMethodEl.textContent = summary.method === 'prewet' ? 'Pre-wet NaCl' : 'Dry rock salt';
  } else if (summary.blendOnlyCount > 0) {
    kpiTotalEl.textContent = 'Blends / sand';
    kpiMethodEl.textContent = 'Below NaCl cutoff';
  } else {
    kpiTotalEl.textContent = units === 'metric' ? '0 kg' : '0 lb';
    kpiMethodEl.textContent = 'No salting needed';
  }

  // KPI 2: Treated roads & lane-distance
  kpiTreatEl.textContent = `${summary.treatRoadCount} / ${summary.roadsCount}`;
  kpiLanesEl.textContent = formatLaneDistance(summary.totalLaneMiles, summary.totalLaneKm, units);

  // KPI 3: High risk & structural/terrain hazards
  kpiRiskEl.textContent = `${summary.counts.high} high`;
  kpiMedEl.textContent = `${summary.counts.medium} med · ${summary.hazardCount} hazards`;

  // Contextual method explanation
  if (summary.blendOnlyCount > 0) {
    methodHintEl.textContent = `${summary.blendOnlyCount} road(s) are too cold for straight NaCl — ${summary.procedure.agency} advises blends or traction sand.`;
    methodHintEl.dataset.tone = 'warn';
  } else if (summary.method === 'prewet') {
    const cutoff = units === 'metric' ? '-18°C' : '0°F';
    methodHintEl.textContent = `Pre-wetting cuts bounce & speeds brine melt down to ${cutoff}.`;
    delete methodHintEl.dataset.tone;
  } else {
    const cutoff = units === 'metric' ? '-9°C' : '15°F';
    methodHintEl.textContent = `Dry rock salt slows rapidly below ${cutoff}; switch to Pre-wet in severe cold.`;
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
    treat: 'Needs salt',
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

  renderRoadList(summary, units);
}

export function hideSaltCalculator(): void {
  panel.hidden = true;
  document.body.classList.remove('salt-open');
  lastSummary = null;
}

export function isSaltCalculatorOpen(): boolean {
  return !panel.hidden;
}

function renderRoadList(summary: AreaSaltSummary, units: UnitSystem): void {
  const filtered = summary.items.filter((item) => matchesFilter(item, activeFilter));
  if (filtered.length === 0) {
    roadListEl.innerHTML = '<li class="salt-calc__empty">No roads match this filter.</li>';
    return;
  }

  const shown = filtered.slice(0, MAX_LIST_ITEMS);
  const rows = shown.map((item) => {
    const color = RISK_LEVELS[item.level].color;
    const chips: string[] = [];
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
    if (Math.abs(item.tempDeltaF) >= 1.5) {
      chips.push(`<span class="hazard-chip">Elev ${escapeHtml(formatTempDelta(item.tempDeltaF, units))}</span>`);
    }
    const chipsHtml = chips.length ? `<span class="salt-road-btn__chips">${chips.join('')}</span>` : '';

    let rateHtml = '';
    if (item.salt.status === 'treat') {
      rateHtml = `
        <strong>${escapeHtml(formatSaltLoad(item.totalSaltLb, item.totalSaltKg, units))}</strong>
        <span>${escapeHtml(formatSaltRate(item.salt.lbPerLaneMile, item.salt.kgPerLaneKm, units))}</span>
      `;
    } else if (item.salt.status === 'blend_only') {
      rateHtml = `
        <strong>Blends/sand</strong>
        <span>Too cold (${escapeHtml(formatTemp(item.surfaceTempF, units))})</span>
      `;
    } else {
      const reasonText = item.aboveFreezing
        ? `Above freezing (${formatTemp(item.surfaceTempF, units)})`
        : item.dryCold
          ? `Dry pavement · ${formatTemp(item.surfaceTempF, units)}`
          : `Low risk · ${formatTemp(item.surfaceTempF, units)}`;
      rateHtml = `
        <strong>No salt</strong>
        <span>${escapeHtml(reasonText)}</span>
      `;
    }

    return `
      <li>
        <button type="button" class="salt-road-btn" data-road-id="${item.road.id}">
          <span class="salt-road-btn__dot" style="background:${color}" aria-hidden="true"></span>
          <span class="salt-road-btn__main">
            <span class="salt-road-btn__title">${renderRoadBadgeHtml(item.road)}</span>
            <span class="salt-road-btn__meta">${escapeHtml(item.road.type.replace('_', ' '))} · ${item.road.lanes} ln · ${escapeHtml(formatDistanceMi(item.lengthMiles, units))}</span>
            ${chipsHtml}
          </span>
          <span class="salt-road-btn__rate">${rateHtml}</span>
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
  if (filter === 'treat') return item.salt.status === 'treat' || item.salt.status === 'blend_only';
  if (filter === 'high') return item.level === 'high';
  if (filter === 'hazard') return item.road.isBridge || item.isSteep;
  return true;
}
