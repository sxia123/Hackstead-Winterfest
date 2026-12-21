// Spot weather, driving-window outlook & quick action card shown when tapping
// or searching a location. Adapts wording for Driver vs. Crew/County modes.
// Motion: the place name and advice reveal word by word, numbers roll to
// their new values, and "Set home" works like a like button.

import { windChillF } from '../guidance/conditions';
import type { AudienceMode } from '../map/roadsLayer';
import type { PointReport, PointSeries } from '../weather/forecast';
import { RISK_LEVELS, assessRoadRisk, riskLevel } from '../weather/risk';
import { formatHour, getElement, hoursFromNow } from './dom';
import { analyzeDrivingWindow } from './mode';
import { countTo, likeBurst, revealText, swapText, tiltAll } from './motion';
import { formatInches, formatSnowRate, formatTemp } from './units';
import type { UnitSystem } from './units';

const card = getElement('info-card', HTMLElement);
const place = getElement('info-place', HTMLDivElement);
const time = getElement('info-time', HTMLDivElement);
const sourceBadge = getElement('info-source-badge', HTMLSpanElement);
const homeBtn = getElement('info-home-btn', HTMLButtonElement);
const badge = getElement('info-badge', HTMLSpanElement);
const advice = getElement('info-advice', HTMLParagraphElement);
const windowEl = getElement('info-window', HTMLDivElement);
const windowTitle = getElement('info-window-title', HTMLElement);
const windowDetail = getElement('info-window-detail', HTMLSpanElement);
const temp = getElement('info-temp', HTMLElement);
const feels = getElement('info-feels', HTMLElement);
const depthLabel = getElement('info-depth-label', HTMLElement);
const depth = getElement('info-depth', HTMLElement);
const newSnowLabel = getElement('info-new-label', HTMLElement);
const newSnow = getElement('info-new', HTMLElement);
const roadsBtn = getElement('info-roads', HTMLButtonElement);
const countyBtn = getElement('info-county', HTMLButtonElement);
const guideBtn = getElement('info-guide', HTMLButtonElement);
const closeBtn = getElement('info-close', HTMLButtonElement);

export interface InfoCardCallbacks {
  onClose: () => void;
  onSeeRoads: () => void;
  onSeeCounty: () => void;
  onOpenGuide: () => void;
  onToggleHome: () => void;
}

export function setupInfoCard(callbacks: InfoCardCallbacks): void {
  closeBtn.addEventListener('click', callbacks.onClose);
  roadsBtn.addEventListener('click', callbacks.onSeeRoads);
  countyBtn.addEventListener('click', callbacks.onSeeCounty);
  guideBtn.addEventListener('click', callbacks.onOpenGuide);
  homeBtn.addEventListener('click', () => {
    callbacks.onToggleHome();
    // Celebrate saving (not removing) the home town.
    if (homeBtn.getAttribute('aria-pressed') === 'true') likeBurst(homeBtn);
  });
  tiltAll(card, '.stat-cell', 8);
}

/**
 * While the sharper local 3 km forecast loads, show the numbers as soft
 * placeholders; when it arrives they roll into their new values.
 */
export function setInfoCardLoading(loading: boolean): void {
  card.classList.toggle('is-upgrading', loading);
}

export function showInfoCard(
  placeName: string,
  report: PointReport,
  series: PointSeries,
  when: Date,
  hourIndex: number,
  options: {
    units: UnitSystem;
    audience: AudienceMode;
    isHome: boolean;
  }
): void {
  const { units, audience, isHome } = options;
  const opening = card.hidden === true;
  const assess = assessRoadRisk({
    tempF: report.tempF,
    dewPointF: report.dewPointF,
    windMph: report.windMph,
    recentPrecipIn: report.recentPrecipIn,
    freezingRain: report.freezingRain,
    snowDepthIn: report.snowDepthIn,
    shortwaveRadiationWm2: report.shortwaveRadiationWm2,
    soilTempF: report.soilTempF,
  });
  const level = report.source === 'local' ? assess.level : riskLevel(report.iceRisk || 0);
  const info = RISK_LEVELS[level];

  revealText(place, placeName, opening);
  swapText(time, `${formatHour(when)} · ${hoursFromNow(hourIndex)}`);
  sourceBadge.hidden = report.source !== 'local';
  sourceBadge.textContent = document.body.classList.contains('is-replay') ? 'Storm replay' : 'Local 3 km';

  homeBtn.setAttribute('aria-pressed', String(isHome));
  homeBtn.title = isHome ? 'Saved as your home town (click to remove)' : 'Save as your home town';
  const homeLabel = homeBtn.querySelector('span');
  if (homeLabel) swapText(homeLabel, isHome ? 'Home ✓' : 'Set home');

  badge.className = `risk-badge risk-badge--${level}`;
  swapText(badge, report.freezingRain ? 'Freezing rain' : `${info.label} ice risk`);

  let adviceText: string;
  if (report.freezingRain) {
    adviceText = 'Freezing rain glazes roads and bridges rapidly. Delay travel if possible.';
  } else if (assess.solarWarmingF >= 2.5 && level === 'low' && report.tempF <= 33) {
    adviceText = 'Direct sunlight is warming pavement above freezing despite cold air. Watch shaded bridges.';
  } else if (assess.groundOffsetF <= -2 && level !== 'low') {
    adviceText = 'Cold-soaked ground is freezing wet pavement even near or slightly above 32°F.';
  } else if (assess.dryCold) {
    adviceText =
      audience === 'driver'
        ? 'Cold air, but dry pavement means roads are unlikely to freeze right now.'
        : 'Cold air, but dry pavement limits road icing. Watch bridges if moisture arrives.';
  } else if (assess.frostRisk) {
    adviceText = 'High humidity near freezing: watch for black ice and frost on bridges.';
  } else {
    adviceText = info.advice;
  }
  revealText(advice, adviceText, opening);

  // 48-hour driving-window summary ("Worst roads: Thu 4 AM – 9 AM")
  const drivingWindow = analyzeDrivingWindow(series);
  windowEl.dataset.tone = drivingWindow.tone;
  swapText(windowTitle, drivingWindow.headline);
  swapText(windowDetail, drivingWindow.detail);

  if (opening) [temp, feels, depth, newSnow].forEach((dd) => delete dd.dataset.countText);
  countTo(temp, formatTemp(report.tempF, units));
  countTo(feels, formatTemp(windChillF(report.tempF, report.windMph), units));
  swapText(depthLabel, audience === 'driver' ? 'Snowpack' : 'On ground');
  countTo(depth, formatInches(report.snowDepthIn, units));

  if (Math.round(hourIndex) === 0) {
    swapText(newSnowLabel, 'Snow rate');
    countTo(newSnow, formatSnowRate(report.snowRateIn, units));
  } else {
    swapText(newSnowLabel, 'New snow');
    countTo(newSnow, formatInches(report.snowTotalIn, units));
  }

  if (audience === 'driver') {
    swapText(roadsBtn, 'Check local roads');
    countyBtn.hidden = true;
    swapText(guideBtn, 'What should I do?');
  } else {
    swapText(roadsBtn, 'Town salt');
    countyBtn.hidden = false;
    swapText(guideBtn, 'Alerts');
  }

  card.hidden = false;
}

export function hideInfoCard(): void {
  card.hidden = true;
}

export function isInfoCardOpen(): boolean {
  return !card.hidden;
}
