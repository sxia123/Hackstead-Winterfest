// The "What should I do?" panel. For one place it shows:
//   1. the situation in plain words (from guidance/conditions.ts)
//   2. a small 48-hour chart of snow, freezing rain and temperature
//   3. official NWS alerts (guidance/alerts.ts)
//   4. "I need help with..." cards for common emergencies (guidance/help.ts)
//   5. a checklist for before / during / after the storm, for families,
//      neighbors and road crews (guidance/advice.ts). Ticked boxes are
//      remembered on this device.
//   6. emergency numbers
// Bottom sheet on phones, side panel on computers.

import { TIER_INFO, fetchAlerts, nwsPageUrl } from '../guidance/alerts';
import type { Alert } from '../guidance/alerts';
import { AUDIENCES, PHASES, SOURCES, tipsFor } from '../guidance/advice';
import type { Audience, Phase, SourceId } from '../guidance/advice';
import { HELP_TOPICS } from '../guidance/help';
import { SEVERITY_LABEL, analyze } from '../guidance/conditions';
import type { Situation } from '../guidance/conditions';
import type { PointSeries } from '../weather/forecast';
import { formatHour, getElement } from './dom';
import { formatInches, formatTemp } from './units';
import type { UnitSystem } from './units';

const panel = getElement('guide', HTMLElement);
const placeEl = getElement('guide-place', HTMLHeadingElement);
const severityEl = getElement('guide-severity', HTMLSpanElement);
const headlineEl = getElement('guide-headline', HTMLParagraphElement);
const factsEl = getElement('guide-facts', HTMLUListElement);
const chartEl = getElement('guide-chart', HTMLDivElement);
const alertsEl = getElement('guide-alerts', HTMLElement);
const phasesEl = getElement('guide-phases', HTMLDivElement);
const audiencesEl = getElement('guide-audiences', HTMLDivElement);
const tipsEl = getElement('guide-tips', HTMLUListElement);
const tipsNoteEl = getElement('guide-tips-note', HTMLParagraphElement);
const sourcesEl = getElement('guide-sources', HTMLParagraphElement);
const scrollEl = getElement('guide-scroll', HTMLDivElement);
const helpEl = getElement('guide-help', HTMLDivElement);
const checklistTitle = getElement('guide-checklist-title', HTMLHeadingElement);

const CHECKED_KEY = 'guide-checked-v1';
const AUDIENCE_KEY = 'guide-audience-v1';

const state = {
  situation: null as Situation | null,
  phase: 'prepare' as Phase,
  audience: (localStorage.getItem(AUDIENCE_KEY) as Audience | null) ?? 'me',
  checked: loadChecked(),
  alertsRequest: 0, // ignore answers for a place we've moved away from
  onAlerts: (_alerts: Alert[] | null) => {},
};

/**
 * onClose: the close button or Escape was pressed.
 * onAlerts: called with the place's NWS alerts once they load (or null if
 * they couldn't be loaded), so the map can show its alert indicator.
 */
export function setupGuide(onClose: () => void, onAlerts: (alerts: Alert[] | null) => void): void {
  state.onAlerts = onAlerts;
  renderHelp();
  getElement('guide-close', HTMLButtonElement).addEventListener('click', onClose);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') onClose();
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
  units: UnitSystem = 'us'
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
  factsEl.replaceChildren(
    ...situation.facts.map((fact) => {
      const li = document.createElement('li');
      li.textContent = fact;
      return li;
    })
  );
  drawChart(series, units);
  renderTabs();
  renderTips();
  void loadAlerts(lat, lon);

  panel.hidden = false;
  document.body.classList.add('guide-open');
  if (!wasOpen) {
    scrollEl.scrollTop = 0;
    getElement('guide-close', HTMLButtonElement).focus({ preventScroll: true });
  }
}

// ---------- "I need help with..." cards ----------

/** Built once: the same cards for every place. Uses <details> so they open and close without extra code. */
function renderHelp(): void {
  helpEl.replaceChildren(
    ...HELP_TOPICS.map((topic) => {
      const details = document.createElement('details');
      details.className = 'help-card';
      const summary = document.createElement('summary');
      const icon = document.createElement('span');
      icon.className = 'help-card__icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = topic.icon;
      const title = document.createElement('span');
      title.textContent = topic.title;
      summary.append(icon, title);

      const steps = document.createElement('ol');
      steps.className = 'help-card__steps';
      for (const step of topic.steps) {
        const li = document.createElement('li');
        li.append(step.text);
        if (step.source) {
          const src = link(SOURCES[step.source].name.split(':')[0], SOURCES[step.source].url);
          src.className = 'tip-source';
          li.append(document.createElement('br'), src);
        }
        steps.append(li);
      }

      const actions = document.createElement('div');
      actions.className = 'help-card__actions';
      for (const action of topic.actions) {
        const a = document.createElement('a');
        a.className = action.urgent ? 'help-action help-action--urgent' : 'help-action';
        a.href = action.href;
        a.textContent = action.label;
        if (!action.href.startsWith('tel:')) {
          a.target = '_blank';
          a.rel = 'noopener';
        }
        actions.append(a);
      }
      if (topic.linkToChecklist) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'help-action';
        b.textContent = 'Open the Get ready checklist';
        b.addEventListener('click', () => {
          state.phase = 'prepare';
          renderTabs();
          renderTips();
          checklistTitle.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        actions.append(b);
      }
      details.append(summary, steps);
      if (actions.childElementCount) details.append(actions);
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
      if (id === stage) {
        const now = document.createElement('span');
        now.className = 'now-dot';
        now.textContent = 'now';
        b.append(now);
      }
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
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'seg-btn';
  b.setAttribute('role', 'tab');
  b.setAttribute('aria-selected', String(selected));
  b.textContent = label;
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
      : 'Picked for the weather forecast here. Tick them off as you go.';

  const usedSources = new Set<SourceId>();
  tipsEl.replaceChildren(
    ...tips.map((tip) => {
      const li = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = state.checked.has(tip.id);
      box.addEventListener('change', () => {
        if (box.checked) state.checked.add(tip.id);
        else state.checked.delete(tip.id);
        saveChecked(state.checked);
      });
      const text = document.createElement('span');
      text.textContent = tip.text;
      label.append(box, text);
      li.append(label);
      if (tip.source) {
        usedSources.add(tip.source);
        const src = document.createElement('a');
        src.className = 'tip-source';
        src.href = SOURCES[tip.source].url;
        src.target = '_blank';
        src.rel = 'noopener';
        src.textContent = SOURCES[tip.source].name.split(':')[0];
        li.append(src);
      }
      return li;
    })
  );

  // Full source list under the checklist.
  sourcesEl.replaceChildren('Sources: ');
  [...usedSources].forEach((id, i) => {
    if (i > 0) sourcesEl.append(' · ');
    const a = document.createElement('a');
    a.href = SOURCES[id].url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = SOURCES[id].name;
    sourcesEl.append(a);
  });
  if (usedSources.size === 0) sourcesEl.replaceChildren();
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
  alertsEl.className = 'guide__alerts is-loading';
  alertsEl.textContent = 'Checking official National Weather Service alerts…';
  let alerts: Alert[];
  try {
    alerts = await fetchAlerts(lat, lon);
  } catch (err) {
    console.error(err);
    if (request !== state.alertsRequest) return;
    state.onAlerts(null);
    alertsEl.className = 'guide__alerts';
    alertsEl.replaceChildren(
      'Could not reach the National Weather Service. ',
      link('Check weather.gov', nwsPageUrl(lat, lon))
    );
    return;
  }
  if (request !== state.alertsRequest) return;
  state.onAlerts(alerts);

  if (alerts.length === 0) {
    alertsEl.className = 'guide__alerts is-clear';
    alertsEl.replaceChildren('No active National Weather Service alerts here right now.');
    return;
  }

  alertsEl.className = 'guide__alerts';
  const heading = document.createElement('div');
  heading.className = 'guide__alerts-title';
  heading.textContent = 'Official alerts (National Weather Service)';
  alertsEl.replaceChildren(
    heading,
    ...alerts.slice(0, 3).map((alert) => {
      const box = document.createElement('div');
      box.className = `alert alert--${alert.tier}`;
      const tier = document.createElement('span');
      tier.className = `tier tier--${alert.tier}`;
      tier.textContent = TIER_INFO[alert.tier].action;
      const title = document.createElement('strong');
      title.textContent = alert.event;
      const meaning = document.createElement('p');
      meaning.className = 'alert__meaning';
      meaning.textContent = TIER_INFO[alert.tier].meaning;
      const until = document.createElement('span');
      until.className = 'alert__until';
      until.textContent = alert.ends ? `Until ${formatHour(alert.ends)}` : '';
      box.append(tier, title, until, meaning);
      if (alert.instruction) {
        const p = document.createElement('p');
        p.textContent = shorten(alert.instruction, 260);
        box.append(p);
      }
      return box;
    }),
    link(
      alerts.length > 3 ? `See all ${alerts.length} alerts on weather.gov` : 'Read the full alert on weather.gov',
      nwsPageUrl(lat, lon)
    )
  );
}

function link(text: string, href: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = text;
  return a;
}

function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(' ')) + '…';
}

// ---------- 48-hour chart ----------

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Bars = snow per hour, ice-blue bars = freezing rain, line = temperature,
 * dashed line = 32°F (freezing). Drawn as SVG so it stays sharp.
 */
function drawChart(s: PointSeries, units: UnitSystem): void {
  const W = 480;
  const H = 110;
  const top = 8;
  const bottom = 88; // baseline; day labels go below
  const n = s.times.length;
  const barW = W / n;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

  const add = (tag: string, attrs: Record<string, string | number>, text?: string) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (text) el.textContent = text;
    svg.append(el);
    return el;
  };

  // Day lines and names at local midnight.
  s.times.forEach((t, h) => {
    if (h > 0 && t.getHours() === 0) {
      add('line', { x1: h * barW, x2: h * barW, y1: top, y2: bottom, class: 'chart-day' });
      // Skip the first day label if it sits right next to "Now".
      if (h >= 4) {
        add('text', { x: h * barW + 4, y: H - 6, class: 'chart-label' },
          t.toLocaleDateString(undefined, { weekday: 'short' }));
      }
    }
  });
  add('text', { x: 2, y: H - 6, class: 'chart-label' }, 'Now');

  // Snow and freezing rain bars.
  const maxSnow = Math.max(0.3, ...s.snowIn);
  s.snowIn.forEach((snow, h) => {
    if (s.freezingRain[h]) {
      add('rect', { x: h * barW + 0.5, y: bottom - 30, width: barW - 1, height: 30, class: 'chart-ice' });
    } else if (snow > 0.005) {
      const height = Math.max(2, (snow / maxSnow) * (bottom - top - 18));
      add('rect', { x: h * barW + 0.5, y: bottom - height, width: barW - 1, height, rx: 1, class: 'chart-snow' });
    }
  });

  // Temperature line, scaled to fit, with the freezing line if it's in range.
  const temps = s.tempF.filter((t) => t === t);
  if (temps.length > 1) {
    const lo = Math.min(...temps) - 2;
    const hi = Math.max(...temps) + 2;
    const y = (t: number) => bottom - ((t - lo) / (hi - lo)) * (bottom - top);
    if (lo < 32 && hi > 32) {
      add('line', { x1: 0, x2: W, y1: y(32), y2: y(32), class: 'chart-freeze' });
      add('text', { x: W - 4, y: y(32) - 3, class: 'chart-label chart-label--end' }, units === 'metric' ? '0°C' : '32°F');
    }
    const points = s.tempF
      .map((t, h) => (t === t ? `${(h + 0.5) * barW},${y(t).toFixed(1)}` : ''))
      .filter(Boolean)
      .join(' ');
    add('polyline', { points, class: 'chart-temp' });
  }

  const total = s.snowIn.slice(1).reduce((a, b) => a + b, 0);
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `Next 48 hours: ${formatInches(total, units)} of new snow` +
      (s.freezingRain.some(Boolean) ? ', with freezing rain' : '') +
      `. Temperatures from ${formatTemp(Math.min(...temps), units)} to ${formatTemp(Math.max(...temps), units)}.`
  );
  chartEl.replaceChildren(svg);
}
