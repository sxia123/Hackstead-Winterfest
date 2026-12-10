// Spot weather & risk card shown when tapping or searching a location.

import { formatHour, getElement, hoursFromNow } from './dom';
import { formatInches, formatSnowRate, formatTemp } from './units';
import type { UnitSystem } from './units';
import { windChillF } from '../guidance/conditions';
import type { PointReport } from '../weather/forecast';
import { RISK_LEVELS, assessRoadRisk, riskLevel } from '../weather/risk';

const card = getElement('info-card', HTMLElement);
const place = getElement('info-place', HTMLDivElement);
const time = getElement('info-time', HTMLDivElement);
const badge = getElement('info-badge', HTMLSpanElement);
const advice = getElement('info-advice', HTMLParagraphElement);
const temp = getElement('info-temp', HTMLElement);
const feels = getElement('info-feels', HTMLElement);
const depth = getElement('info-depth', HTMLElement);
const newSnowLabel = getElement('info-new-label', HTMLElement);
const newSnow = getElement('info-new', HTMLElement);
const roadsBtn = getElement('info-roads', HTMLButtonElement);
const guideBtn = getElement('info-guide', HTMLButtonElement);
const closeBtn = getElement('info-close', HTMLButtonElement);

export function setupInfoCard(
  onClose: () => void,
  onSeeRoads: () => void,
  onOpenGuide: () => void
): void {
  closeBtn.addEventListener('click', onClose);
  roadsBtn.addEventListener('click', onSeeRoads);
  guideBtn.addEventListener('click', onOpenGuide);
}

export function showInfoCard(
  placeName: string,
  report: PointReport,
  when: Date,
  hourIndex: number,
  units: UnitSystem = 'us'
): void {
  const level = riskLevel(report.iceRisk || 0);
  const info = RISK_LEVELS[level];
  const assess = assessRoadRisk({
    tempF: report.tempF,
    dewPointF: report.dewPointF,
    windMph: report.windMph,
    recentPrecipIn: report.recentPrecipIn,
    freezingRain: report.freezingRain,
    snowDepthIn: report.snowDepthIn,
  });

  place.textContent = placeName;
  time.textContent = `${formatHour(when)} · ${hoursFromNow(hourIndex)}`;
  badge.className = `risk-badge risk-badge--${level}`;
  badge.textContent = report.freezingRain ? 'Freezing rain' : `${info.label} ice risk`;

  if (report.freezingRain) {
    advice.textContent = 'Freezing rain glazes roads and bridges rapidly. Avoid travel if possible.';
  } else if (assess.dryCold) {
    advice.textContent = 'Cold air, but dry pavement limits road icing. Watch bridges if moisture arrives.';
  } else if (assess.frostRisk) {
    advice.textContent = 'High humidity near freezing: watch for black ice and frost on bridges.';
  } else {
    advice.textContent = info.advice;
  }

  temp.textContent = formatTemp(report.tempF, units);
  feels.textContent = formatTemp(windChillF(report.tempF, report.windMph), units);
  depth.textContent = formatInches(report.snowDepthIn, units);

  if (Math.round(hourIndex) === 0) {
    newSnowLabel.textContent = 'Snow rate';
    newSnow.textContent = formatSnowRate(report.snowRateIn, units);
  } else {
    newSnowLabel.textContent = 'New snow';
    newSnow.textContent = formatInches(report.snowTotalIn, units);
  }

  card.hidden = false;
}

export function hideInfoCard(): void {
  card.hidden = true;
}

export function isInfoCardOpen(): boolean {
  return !card.hidden;
}
