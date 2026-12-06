// The zoomed-in Ice & Salt Calculator panel:
// - Only shown when zoomed into a town and roads are loaded.
// - Summarizes area salt totals (US & metric) using the detected state DOT chart.
// - Lists each road by treatment priority with its rate, length, lanes & load.

import { escapeHtml } from '../map/roadsLayer';
import type { AreaSaltSummary, RoadCalculation } from '../map/roadsLayer';
import { RISK_LEVELS } from '../weather/risk';
import { ALL_STATES } from '../weather/saltCharts';
import type { SaltMethod } from '../weather/saltCharts';
import { getElement } from './dom';

type RoadFilter = 'all' | 'treat' | 'high' | 'hazard';

const MAX_LIST_ITEMS = 120;

const panel = getElement('salt-calc', HTMLElement);
const bodyEl = getElement('salt-calc-body', HTMLDivElement);
const stateSelect = getElement('salt-state-select', HTMLSelectElement);
const agencyEl = getElement('salt-agency', HTMLSpanElement);
const refreshBtn = getElement('salt-refresh-btn', HTMLButtonElement);
const toggleBtn = getElement('salt-toggle-btn', HTMLButtonElement);
const closeBtn = getElement('salt-close-btn', HTMLButtonElement);
const totalTonsEl = getElement('salt-total-tons', HTMLElement);
const totalSubEl = getElement('salt-total-sub', HTMLSpanElement);
const riskCountsEl = getElement('salt-risk-counts', HTMLDivElement);
const procBrineEl = getElement('proc-brine', HTMLElement);
const procColdEl = getElement('proc-cold', HTMLElement);
const procPriorityEl = getElement('proc-priority', HTMLElement);
const procSourceEl = getElement('proc-source', HTMLParagraphElement);
const roadListEl = getElement('salt-road-list', HTMLUListElement);

let activeFilter: RoadFilter = 'all';
let lastSummary: AreaSaltSummary | null = null;

export interface SaltCalculatorCallbacks {
  onMethodChange: (method: SaltMethod) => void;
  onStateChange: (stateCode: string | null) => void;
  onFocusRoad: (roadId: number) => void;
  onRefresh: () => void;
  onClose: () => void;
}

export function setupSaltCalculator(callbacks: SaltCalculatorCallbacks): void {
  // Populate all lower-48 state DOT options.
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
      if (lastSummary) renderRoadList(lastSummary);
    });
  });

  refreshBtn.addEventListener('click', () => callbacks.onRefresh());

  toggleBtn.addEventListener('click', () => {
    const collapsed = panel.classList.toggle('is-collapsed');
    bodyEl.hidden = collapsed;
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleBtn.textContent = collapsed ? '▸' : '▾';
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

export function showSaltCalculator(summary: AreaSaltSummary, stateOverride: string | null): void {
  lastSummary = summary;
  panel.hidden = false;

  // Keep dropdown synced: show auto-detected state when not overridden, or the override.
  stateSelect.value = stateOverride ?? summary.procedure.code;
  agencyEl.textContent = summary.procedure.agency;

  const methodButtons = panel.querySelectorAll<HTMLButtonElement>('.salt-method-btn');
  methodButtons.forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.method === summary.method))
  );

  // Totals in tons, lb, and kg + lane-miles / lane-km.
  if (summary.totalSaltLb > 0) {
    const tons = summary.totalSaltLb / 2000;
    const tonnes = summary.totalSaltKg / 1000;
    totalTonsEl.textContent =
      tons >= 0.1
        ? `${tons.toFixed(1)} tons (${tonnes.toFixed(1)} t)`
        : `${summary.totalSaltLb.toLocaleString()} lb (${summary.totalSaltKg.toLocaleString()} kg)`;
    totalSubEl.textContent =
      `${summary.totalSaltLb.toLocaleString()} lb · ${summary.totalSaltKg.toLocaleString()} kg ` +
      `across ${summary.treatRoadCount} of ${summary.roadsCount} roads ` +
      `(${summary.totalLaneMiles.toFixed(1)} lane-mi / ${summary.totalLaneKm.toFixed(1)} lane-km)`;
  } else if (summary.blendOnlyCount > 0) {
    totalTonsEl.textContent = 'Blends / sand only';
    totalSubEl.textContent =
      `Too cold for straight rock salt on ${summary.blendOnlyCount} road(s); see ${summary.procedure.agency} procedure below.`;
  } else {
    totalTonsEl.textContent = '0 lb · 0 kg';
    totalSubEl.textContent =
      `No salting needed across ${summary.roadsCount} roads (${summary.totalLaneMiles.toFixed(1)} lane-mi).`;
  }

  riskCountsEl.innerHTML = `
    <span class="salt-pill salt-pill--high">${summary.counts.high} High</span>
    <span class="salt-pill salt-pill--medium">${summary.counts.medium} Medium</span>
    <span class="salt-pill salt-pill--low">${summary.counts.low} Low</span>
  `;

  procBrineEl.textContent = summary.procedure.brinePolicy;
  procColdEl.textContent = summary.procedure.coldPolicy;
  procPriorityEl.textContent = summary.procedure.priorityPolicy;
  procSourceEl.innerHTML = `Source: <a href="${escapeHtml(summary.procedure.sourceUrl)}" target="_blank" rel="noopener">${escapeHtml(summary.procedure.sourceName)}</a>`;

  renderRoadList(summary);
}

export function hideSaltCalculator(): void {
  panel.hidden = true;
  lastSummary = null;
}

export function isSaltCalculatorOpen(): boolean {
  return !panel.hidden;
}

function renderRoadList(summary: AreaSaltSummary): void {
  const filtered = summary.items.filter((item) => matchesFilter(item, activeFilter));
  if (filtered.length === 0) {
    roadListEl.innerHTML = '<li class="salt-calc__empty">No roads match this filter.</li>';
    return;
  }

  const shown = filtered.slice(0, MAX_LIST_ITEMS);
  const rows = shown.map((item) => {
    const color = RISK_LEVELS[item.level].color;
    const tags: string[] = [];
    if (item.road.isBridge) tags.push('<span class="salt-tag salt-tag--warn">Bridge</span>');
    if (item.isSteep) {
      tags.push(`<span class="salt-tag salt-tag--warn">Slope ${item.gradePct.toFixed(0)}%</span>`);
    }

    let rateHtml = '';
    if (item.salt.status === 'treat') {
      rateHtml = `
        <strong>${item.totalSaltLb.toLocaleString()} lb</strong>
        <span>${item.salt.lbPerLaneMile} lb/ln-mi · ${item.salt.kgPerLaneKm} kg/ln-km</span>
      `;
    } else if (item.salt.status === 'blend_only') {
      rateHtml = `
        <strong>Blends/sand</strong>
        <span>${escapeHtml(item.salt.bracketLabel)}</span>
      `;
    } else {
      rateHtml = `
        <strong>No salt</strong>
        <span>${Math.round(item.adjustedTempF)}°F</span>
      `;
    }

    return `
      <li>
        <button type="button" class="salt-road-btn" data-road-id="${item.road.id}">
          <span class="salt-road-btn__dot" style="background:${color}" aria-hidden="true"></span>
          <span class="salt-road-btn__main">
            <span class="salt-road-btn__title">${escapeHtml(item.road.name)} ${tags.join('')}</span>
            <span class="salt-road-btn__meta">${escapeHtml(item.road.type.replace('_', ' '))} · ${item.road.lanes} ln · ${item.lengthMiles.toFixed(2)} mi (${item.laneMiles.toFixed(2)} ln-mi)</span>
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
