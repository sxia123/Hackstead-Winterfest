// Compact spot readout when tapping a location on the map.

import { formatHour, getElement, hoursFromNow } from './dom';
import { windChillF } from '../guidance/conditions';
import type { PointReport } from '../weather/forecast';
import { RISK_LEVELS, riskLevel } from '../weather/risk';

const card = getElement('info-card', HTMLElement);
const place = getElement('info-place', HTMLDivElement);
const time = getElement('info-time', HTMLDivElement);
const badge = getElement('info-badge', HTMLSpanElement);
const temp = getElement('info-temp', HTMLElement);
const feels = getElement('info-feels', HTMLElement);
const depth = getElement('info-depth', HTMLElement);
const newSnowLabel = getElement('info-new-label', HTMLElement);
const newSnow = getElement('info-new', HTMLElement);
const roadsBtn = getElement('info-roads', HTMLButtonElement);
const closeBtn = getElement('info-close', HTMLButtonElement);

export function setupInfoCard(onClose: () => void, onSeeRoads: () => void): void {
  closeBtn.addEventListener('click', onClose);
  roadsBtn.addEventListener('click', onSeeRoads);
}

export function showInfoCard(
  placeName: string,
  report: PointReport,
  when: Date,
  hourIndex: number,
  offerRoads: boolean
): void {
  const level = riskLevel(report.iceRisk || 0);
  const info = RISK_LEVELS[level];
  place.textContent = placeName;
  time.textContent = `${formatHour(when)} · ${hoursFromNow(hourIndex)}`;
  badge.className = `risk-badge risk-badge--${level}`;
  badge.textContent = report.freezingRain ? 'Freezing rain' : `${info.label} risk`;

  temp.textContent = `${Math.round(report.tempF)}°F`;
  feels.textContent = `${Math.round(windChillF(report.tempF, report.windMph))}°F`;
  depth.textContent = inchesText(report.snowDepthIn);

  if (Math.round(hourIndex) === 0) {
    newSnowLabel.textContent = 'Snow';
    newSnow.textContent = report.snowRateIn >= 0.01 ? `${report.snowRateIn.toFixed(1)} in/h` : '0 in';
  } else {
    newSnowLabel.textContent = 'New snow';
    newSnow.textContent = inchesText(report.snowTotalIn);
  }
  roadsBtn.hidden = !offerRoads;
  card.hidden = false;
}

function inchesText(inches: number): string {
  if (!(inches >= 0.1)) return '0 in';
  return inches < 10 ? `${inches.toFixed(1)} in` : `${Math.round(inches)} in`;
}

export function hideInfoCard(): void {
  card.hidden = true;
}

export function isInfoCardOpen(): boolean {
  return !card.hidden;
}
