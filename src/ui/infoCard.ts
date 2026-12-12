// Spot weather, driving-window outlook & quick action card shown when tapping
// or searching a location. Adapts wording for Driver vs. Crew/County modes.

import { windChillF } from '../guidance/conditions';
import type { AudienceMode } from '../map/roadsLayer';
import type { PointReport, PointSeries } from '../weather/forecast';
import { RISK_LEVELS, assessRoadRisk, riskLevel } from '../weather/risk';
import { formatHour, getElement, hoursFromNow } from './dom';
import { analyzeDrivingWindow } from './mode';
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
  homeBtn.addEventListener('click', callbacks.onToggleHome);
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

  place.textContent = placeName;
  time.textContent = `${formatHour(when)} · ${hoursFromNow(hourIndex)}`;
  sourceBadge.hidden = report.source !== 'local';
  sourceBadge.textContent = 'Local 3 km';

  homeBtn.setAttribute('aria-pressed', String(isHome));
  homeBtn.title = isHome ? 'Saved as your home town (click to remove)' : 'Save as your home town';
  const homeLabel = homeBtn.querySelector('span');
  if (homeLabel) homeLabel.textContent = isHome ? 'Home ✓' : 'Set home';

  badge.className = `risk-badge risk-badge--${level}`;
  badge.textContent = report.freezingRain ? 'Freezing rain' : `${info.label} ice risk`;

  if (report.freezingRain) {
    advice.textContent = 'Freezing rain glazes roads and bridges rapidly. Delay travel if possible.';
  } else if (assess.solarWarmingF >= 2.5 && level === 'low' && report.tempF <= 33) {
    advice.textContent = 'Direct sunlight is warming pavement above freezing despite cold air. Watch shaded bridges.';
  } else if (assess.groundOffsetF <= -2 && level !== 'low') {
    advice.textContent = 'Cold-soaked ground is freezing wet pavement even near or slightly above 32°F.';
  } else if (assess.dryCold) {
    advice.textContent =
      audience === 'driver'
        ? 'Cold air, but dry pavement means roads are unlikely to freeze right now.'
        : 'Cold air, but dry pavement limits road icing. Watch bridges if moisture arrives.';
  } else if (assess.frostRisk) {
    advice.textContent = 'High humidity near freezing: watch for black ice and frost on bridges.';
  } else {
    advice.textContent = info.advice;
  }

  // 48-hour driving-window summary ("Worst roads: Thu 4 AM – 9 AM")
  const drivingWindow = analyzeDrivingWindow(series);
  windowEl.dataset.tone = drivingWindow.tone;
  windowTitle.textContent = drivingWindow.headline;
  windowDetail.textContent = drivingWindow.detail;

  temp.textContent = formatTemp(report.tempF, units);
  feels.textContent = formatTemp(windChillF(report.tempF, report.windMph), units);
  depthLabel.textContent = audience === 'driver' ? 'Snowpack' : 'On ground';
  depth.textContent = formatInches(report.snowDepthIn, units);

  if (Math.round(hourIndex) === 0) {
    newSnowLabel.textContent = 'Snow rate';
    newSnow.textContent = formatSnowRate(report.snowRateIn, units);
  } else {
    newSnowLabel.textContent = 'New snow';
    newSnow.textContent = formatInches(report.snowTotalIn, units);
  }

  if (audience === 'driver') {
    roadsBtn.textContent = 'Check local roads';
    countyBtn.hidden = true;
    guideBtn.textContent = 'What should I do?';
  } else {
    roadsBtn.textContent = 'Town salt';
    countyBtn.hidden = false;
    guideBtn.textContent = 'Alerts';
  }

  card.hidden = false;
}

export function hideInfoCard(): void {
  card.hidden = true;
}

export function isInfoCardOpen(): boolean {
  return !card.hidden;
}
