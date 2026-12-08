// The "What should I do?" guide. For one place it shows:
//   1. the situation in plain words (guidance/conditions.ts)
//   2. number tiles for the next 48 hours, each with hour-by-hour bars
//   3. a day-by-day table
//   4. official NWS alerts (guidance/alerts.ts)
//   5. "I need help with..." steps for common emergencies (guidance/help.ts)
//   6. a checklist for before / during / after the storm, for families,
//      neighbors and road crews (guidance/advice.ts). Ticked items are
//      remembered on this device.
//   7. emergency numbers
// Full-screen sheet on phones, a large centered window on computers.

import { TIER_INFO, fetchAlerts, nwsPageUrl } from '../guidance/alerts';
import type { Alert } from '../guidance/alerts';
import { AUDIENCES, PHASES, SOURCES, tipsFor } from '../guidance/advice';
import type { Audience, Phase, SourceId } from '../guidance/advice';
import { HELP_TOPICS } from '../guidance/help';
import { SEVERITY_LABEL, analyze, windChillF } from '../guidance/conditions';
import type { Situation } from '../guidance/conditions';
import type { PointSeries } from '../weather/forecast';
import { RISK_LEVELS, riskLevel } from '../weather/risk';
import type { RiskLevel } from '../weather/risk';
import { formatHour, getElement } from './dom';
import { fillIcons, icon } from './icons';
import type { IconName } from './icons';

const panel = getElement('guide', HTMLDivElement);
const placeEl = getElement('guide-place', HTMLParagraphElement);
const severityEl = getElement('guide-severity', HTMLSpanElement);
const headlineEl = getElement('guide-headline', HTMLParagraphElement);
const tilesEl = getElement('guide-tiles', HTMLDivElement);
const daysEl = getElement('guide-days', HTMLDivElement);
const alertsEl = getElement('guide-alerts', HTMLDivElement);
const helpEl = getElement('guide-help', HTMLDivElement);
const phasesEl = getElement('guide-phases', HTMLDivElement);
const audiencesEl = getElement('guide-audiences', HTMLDivElement);
const tipsEl = getElement('guide-tips', HTMLUListElement);
const tipsNoteEl = getElement('guide-tips-note', HTMLParagraphElement);
const updatedEl = getElement('guide-updated', HTMLParagraphElement);
const sourcesEl = getElement('guide-sources', HTMLParagraphElement);
const scrollEl = getElement('guide-scroll', HTMLDivElement);
const closeBtn = getElement('guide-close', HTMLButtonElement);
const checklistTitle = getElement('guide-checklist-title', HTMLHeadingElement);

const CHECKED_KEY = 'guide-checked-v1';
const AUDIENCE_KEY = 'guide-audience-v1';

// Bar colors (match the tile designs in style.css)
const COLOR = {
  temp: '#f5a524',
  snow: '#3b82f6',
  depth: '#93c5fd',
  gray: '#aab1bb',
  freezing: '#22b8cf',
};

const state = {
  situation: null as Situation | null,
  phase: 'prepare' as Phase,
  audience: (localStorage.getItem(AUDIENCE_KEY) as Audience | null) ?? 'me',
  checked: loadChecked(),
  alertsRequest: 0, // ignore answers for a place we've moved away from
  onAlerts: (_alerts: Alert[] | null) => {},
};

/**
 * onClose: the close button, Escape, or a tap outside the window.
 * onAlerts: called with the place's NWS alerts once they load (or null if
 * they couldn't be loaded), so the map can show its alert indicator.
 */
export function setupGuide(onClose: () => void, onAlerts: (alerts: Alert[] | null) => void): void {
  state.onAlerts = onAlerts;
  closeBtn.append(icon('close', 22));
  fillIcons(panel);
  renderHelp();
  closeBtn.addEventListener('click', onClose);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') onClose();
  });
  // Tapping the dimmed area around the window closes it (computers).
  panel.addEventListener('click', (event) => {
    if (event.target === panel) onClose();
  });
}

export function isGuideOpen(): boolean {
  return !panel.hidden;
}

export function hideGuide(): void {
  panel.hidden = true;
  document.body.classList.remove('guide-open');
}

/** Open (or refresh) the guide for a place. */
export function showGuide(
  name: string,
  lat: number,
  lon: number,
  series: PointSeries,
  updatedAt: number
): void {
  const wasOpen = isGuideOpen();
  const situation = analyze(series);
  state.situation = situation;
  // Start on the tab that matches what's happening now.
  state.phase = situation.stage === 'quiet' ? 'prepare' : situation.stage;

  placeEl.textContent = name;
  severityEl.className = `sev-badge sev-badge--${situation.severity}`;
  severityEl.textContent = SEVERITY_LABEL[situation.severity];
  headlineEl.textContent = situation.headline;
  renderTiles(series, situation);
  renderDays(series);
  renderTabs();
  renderTips();
  void loadAlerts(lat, lon);
  updatedEl.textContent = `Forecast updated ${minutesAgo(updatedAt)} · Weather data: Open-Meteo`;

  panel.hidden = false;
  document.body.classList.add('guide-open');
  if (!wasOpen) {
    scrollEl.scrollTop = 0;
    closeBtn.focus({ preventScroll: true });
  }
}

// ---------- Number tiles ----------

interface TileSpec {
  label: string;
  icon: IconName;
  value: string;
  valueColor?: string;
  values: number[]; // one per hour
  max?: number; // bars measure from 0 up to this; omit to fit min..max
  color: string | ((i: number) => string);
}

function renderTiles(s: PointSeries, situation: Situation): void {
  const chill = s.tempF.map((t, h) => windChillF(t, s.windMph[h]));
  const peakSnow = Math.max(...s.snowIn);
  const peakDepth = Math.max(...s.snowDepthIn);
  const maxIce = Math.max(0, ...s.iceRisk.filter((v) => v === v));
  const iceLevel = riskLevel(maxIce);
  const freezingHours = s.freezingRain.filter(Boolean).length;

  const tiles: TileSpec[] = [
    {
      label: 'Temperature',
      icon: 'thermometer',
      value: `${Math.round(s.tempF[0])}°F`,
      values: s.tempF,
      color: COLOR.temp,
    },
    {
      label: 'Feels like',
      icon: 'cold',
      value: `${Math.round(chill[0])}°F`,
      values: chill,
      color: COLOR.gray,
    },
    {
      label: 'New snow',
      icon: 'snowflake',
      value: inches(situation.snowTotalIn, '0 in'),
      values: s.snowIn,
      max: Math.max(0.3, peakSnow),
      color: COLOR.snow,
    },
    {
      label: 'Snow on ground',
      icon: 'depth',
      value: inches(s.snowDepthIn[0], 'None'),
      values: s.snowDepthIn,
      max: Math.max(2, peakDepth),
      color: COLOR.depth,
    },
    {
      label: 'Icy roads',
      icon: 'alert',
      value: RISK_LEVELS[iceLevel].label,
      // Darker text version of the risk color, readable on white (style.css)
      valueColor: `var(--${iceLevel}-ink)`,
      values: s.iceRisk.map((v) => (v === v ? v : 0)),
      max: 1,
      color: (i) => RISK_LEVELS[riskLevel(s.iceRisk[i] || 0)].color,
    },
    freezingHours > 0
      ? {
          label: 'Freezing rain',
          icon: 'freezingRain',
          value: `${freezingHours} h`,
          values: s.freezingRain.map((f) => (f ? 1 : 0)),
          max: 1,
          color: COLOR.freezing,
        }
      : {
          label: 'Wind',
          icon: 'wind',
          value: `${Math.round(s.windMph[0])} mph`,
          values: s.windMph,
          max: Math.max(15, ...s.windMph),
          color: COLOR.gray,
        },
  ];

  const mid = Math.floor(s.times.length / 2);
  const last = s.times.length - 1;
  tilesEl.replaceChildren(
    ...tiles.map((tile) => {
      const card = el('div', 'g-card g-tile');
      const top = el('div', 'g-tile__top');
      const label = el('span', 'g-tile__label');
      label.append(icon(tile.icon), tile.label);
      const value = el('span', 'g-tile__value', tile.value);
      if (tile.valueColor) value.style.color = tile.valueColor;
      top.append(label, value);

      const axis = el('div', 'g-tile__axis');
      axis.append(
        el('span', '', 'Now'),
        el('span', '', shortHour(s.times[mid])),
        el('span', '', shortHour(s.times[last]))
      );
      card.append(top, barChart(tile), axis);
      return card;
    })
  );
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Thin vertical bars, one per hour. Very small values show as a dot so the
 * row still reads as a timeline (the same idea as many weather dashboards).
 */
function barChart(tile: TileSpec): SVGSVGElement {
  const W = 300;
  const H = 34;
  const n = tile.values.length;
  const step = W / n;
  const finite = tile.values.filter((v) => v === v);
  const lo = tile.max === undefined ? Math.min(...finite) : 0;
  const hi = tile.max ?? Math.max(...finite);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'g-bars');
  svg.setAttribute('aria-hidden', 'true');
  tile.values.forEach((v, i) => {
    if (v !== v) return;
    // Fitted scales start bars at 15% so the lowest hour is still visible.
    let t = (v - lo) / (hi - lo || 1);
    if (tile.max === undefined) t = 0.15 + 0.85 * t;
    t = Math.min(1, Math.max(0, t));
    const h = t < 0.07 ? 2.4 : t * H; // tiny = dot
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', (i * step + step / 2 - 1.2).toFixed(2));
    rect.setAttribute('y', (H - h).toFixed(2));
    rect.setAttribute('width', '2.4');
    rect.setAttribute('height', h.toFixed(2));
    rect.setAttribute('rx', '1.2');
    rect.setAttribute('fill', typeof tile.color === 'string' ? tile.color : tile.color(i));
    if (t < 0.07) rect.setAttribute('opacity', '0.55');
    svg.append(rect);
  });
  return svg;
}

// ---------- Day-by-day table ----------

function renderDays(s: PointSeries): void {
  // Group the 48 hours by local calendar day.
  const days: { date: Date; hours: number[] }[] = [];
  s.times.forEach((t, h) => {
    const last = days[days.length - 1];
    if (last && last.date.toDateString() === t.toDateString()) last.hours.push(h);
    else days.push({ date: t, hours: [h] });
  });
  const hasFreezing = s.freezingRain.some(Boolean);

  const table = el('table', 'g-table');
  const head = el('tr');
  head.append(el('th', ''));
  days.forEach((day, i) => {
    const th = el('th');
    th.scope = 'col';
    th.append(
      el('strong', '', i === 0 ? 'Today' : day.date.toLocaleDateString(undefined, { weekday: 'short' })),
      el('span', '', day.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))
    );
    head.append(th);
  });
  const thead = el('thead');
  thead.append(head);

  const pick = (hours: number[], values: number[]) => hours.map((h) => values[h]).filter((v) => v === v);
  const rows: [string, (hours: number[]) => string | HTMLElement][] = [
    ['Icy roads', (hours) => {
      const level: RiskLevel = riskLevel(Math.max(0, ...pick(hours, s.iceRisk)));
      const cell = el('span', 'g-level');
      const dot = el('i');
      dot.style.background = RISK_LEVELS[level].color;
      cell.append(dot, RISK_LEVELS[level].label);
      return cell;
    }],
    ['Temperature', (hours) => {
      const t = pick(hours, s.tempF);
      return `${Math.round(Math.min(...t))}° … ${Math.round(Math.max(...t))}°`;
    }],
    ['Feels like', (hours) => {
      const c = hours.map((h) => windChillF(s.tempF[h], s.windMph[h])).filter((v) => v === v);
      return `${Math.round(Math.min(...c))}°`;
    }],
    ['New snow', (hours) => inches(hours.filter((h) => h > 0).reduce((sum, h) => sum + s.snowIn[h], 0), '0 in')],
    ...(hasFreezing
      ? [['Freezing rain', (hours: number[]) => {
          const n = hours.filter((h) => s.freezingRain[h]).length;
          return n ? `${n} h` : '—';
        }] as [string, (hours: number[]) => string]]
      : []),
    ['Wind', (hours) => `${Math.round(Math.max(...pick(hours, s.windMph)))} mph`],
  ];

  const tbody = el('tbody');
  for (const [label, cell] of rows) {
    const tr = el('tr');
    const th = el('th', '', label);
    th.scope = 'row';
    tr.append(th);
    for (const day of days) {
      const td = el('td');
      td.append(cell(day.hours));
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  daysEl.replaceChildren(table);
}

// ---------- "I need help with..." ----------

/** Built once: the same list for every place. <details> opens and closes without extra code. */
function renderHelp(): void {
  helpEl.replaceChildren(
    ...HELP_TOPICS.map((topic) => {
      const details = el('details', 'g-row');
      const summary = el('summary');
      const badge = el('span', 'g-row__icon');
      badge.append(icon(topic.icon, 20));
      const chevron = icon('chevron', 20);
      chevron.classList.add('g-row__chevron');
      summary.append(badge, el('span', 'g-row__title', topic.title), chevron);

      const body = el('div', 'g-row__body');
      const steps = el('ol', 'g-steps');
      for (const step of topic.steps) {
        const li = el('li', '', step.text);
        if (step.source) li.append(sourceLink(step.source));
        steps.append(li);
      }
      body.append(steps);

      const actions = el('div', 'g-actions');
      for (const action of topic.actions) {
        const a = el('a', action.urgent ? 'g-btn g-btn--urgent' : 'g-btn', action.label);
        a.href = action.href;
        if (!action.href.startsWith('tel:')) {
          a.target = '_blank';
          a.rel = 'noopener';
        }
        actions.append(a);
      }
      if (topic.linkToChecklist) {
        const b = el('button', 'g-btn', 'Open the Get ready checklist');
        b.type = 'button';
        b.addEventListener('click', () => {
          state.phase = 'prepare';
          renderTabs();
          renderTips();
          checklistTitle.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        actions.append(b);
      }
      if (actions.childElementCount) body.append(actions);
      details.append(summary, body);
      return details;
    })
  );
}

// ---------- Tabs and checklist ----------

function renderTabs(): void {
  const stage = state.situation?.stage;
  phasesEl.replaceChildren(
    ...PHASES.map(({ id, label }) => {
      const b = tabButton(label, id === state.phase, () => {
        state.phase = id;
        renderTabs();
        renderTips();
      });
      if (id === stage) b.append(el('span', 'now-dot', 'Now'));
      return b;
    })
  );
  audiencesEl.replaceChildren(
    ...AUDIENCES.map(({ id, label }) =>
      tabButton(label, id === state.audience, () => {
        state.audience = id;
        localStorage.setItem(AUDIENCE_KEY, id);
        renderTabs();
        renderTips();
      })
    )
  );
}

function tabButton(label: string, selected: boolean, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'seg-btn', label);
  b.type = 'button';
  b.setAttribute('role', 'tab');
  b.setAttribute('aria-selected', String(selected));
  b.addEventListener('click', onClick);
  return b;
}

function renderTips(): void {
  const situation = state.situation;
  if (!situation) return;
  const tips = tipsFor(state.phase, state.audience, situation.hazards);
  tipsNoteEl.textContent =
    situation.stage === 'quiet'
      ? 'No storm expected here soon. These are good steps to take before winter weather arrives.'
      : 'Picked for the forecast here. Tick them off as you go.';

  const usedSources = new Set<SourceId>();
  tipsEl.replaceChildren(
    ...tips.map((tip) => {
      const li = el('li');
      const label = el('label');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = state.checked.has(tip.id);
      box.addEventListener('change', () => {
        if (box.checked) state.checked.add(tip.id);
        else state.checked.delete(tip.id);
        saveChecked(state.checked);
      });
      const text = el('span', '', tip.text);
      if (tip.source) {
        usedSources.add(tip.source);
        text.append(sourceLink(tip.source));
      }
      label.append(box, text);
      li.append(label);
      return li;
    })
  );

  // Full source names at the bottom.
  sourcesEl.replaceChildren();
  if (usedSources.size === 0) return;
  sourcesEl.append('Sources: ');
  [...usedSources].forEach((id, i) => {
    if (i > 0) sourcesEl.append(' · ');
    sourcesEl.append(link(SOURCES[id].name, SOURCES[id].url));
  });
}

function loadChecked(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(CHECKED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function saveChecked(checked: Set<string>): void {
  try {
    localStorage.setItem(CHECKED_KEY, JSON.stringify([...checked]));
  } catch {
    // Storage blocked: the boxes just won't be remembered.
  }
}

// ---------- NWS alerts ----------

async function loadAlerts(lat: number, lon: number): Promise<void> {
  const request = ++state.alertsRequest;
  alertsEl.replaceChildren(el('div', 'g-card g-alert g-muted', 'Checking official alerts…'));
  let alerts: Alert[];
  try {
    alerts = await fetchAlerts(lat, lon);
  } catch (err) {
    console.error(err);
    if (request !== state.alertsRequest) return;
    state.onAlerts(null);
    const card = el('div', 'g-card g-alert', 'Could not reach the National Weather Service. ');
    card.append(link('Check weather.gov', nwsPageUrl(lat, lon)));
    alertsEl.replaceChildren(card);
    return;
  }
  if (request !== state.alertsRequest) return;
  state.onAlerts(alerts);

  if (alerts.length === 0) {
    const card = el('div', 'g-card g-alert g-alert--clear');
    card.append(icon('check', 20), 'No active alerts here right now.');
    alertsEl.replaceChildren(card);
    return;
  }

  alertsEl.replaceChildren(
    ...alerts.slice(0, 3).map((alert) => {
      const card = el('div', `g-card g-alert g-alert--${alert.tier}`);
      const top = el('div', 'g-alert__top');
      top.append(
        el('span', `tier tier--${alert.tier}`, TIER_INFO[alert.tier].action),
        el('span', 'g-muted', alert.ends ? `Until ${formatHour(alert.ends)}` : '')
      );
      card.append(top, el('strong', 'g-alert__event', alert.event));
      card.append(el('p', 'g-muted', TIER_INFO[alert.tier].meaning));
      if (alert.instruction) card.append(el('p', '', shorten(alert.instruction, 260)));
      return card;
    })
  );
  const more = link(
    alerts.length > 3 ? `See all ${alerts.length} alerts on weather.gov` : 'Read the full alert on weather.gov',
    nwsPageUrl(lat, lon)
  );
  more.className = 'g-link';
  alertsEl.append(more);
}

// ---------- Small helpers ----------

/** Make an element with an optional class and text. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(text: string, href: string): HTMLAnchorElement {
  const a = el('a', '', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

/** Small "Ready.gov" style source link under a tip. */
function sourceLink(id: SourceId): HTMLAnchorElement {
  const a = link(SOURCES[id].name.split(':')[0], SOURCES[id].url);
  a.className = 'tip-source';
  return a;
}

function inches(n: number, zero: string): string {
  if (!(n >= 0.1)) return zero;
  return n < 10 ? `${n.toFixed(1)} in` : `${Math.round(n)} in`;
}

function shortHour(date: Date): string {
  return date.toLocaleString(undefined, { weekday: 'short', hour: 'numeric' });
}

function minutesAgo(time: number): string {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return `${Math.round(min / 60)} h ago`;
}

function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(' ')) + '…';
}
