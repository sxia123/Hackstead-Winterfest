// The details card for a tapped spot: risk level in words, advice, and the
// weather numbers behind it. Bottom sheet on phones, side card on computers.

import { compassName, formatHour, getElement, hoursFromNow } from './dom';
import type { PointReport } from '../weather/forecast';
import { RISK_LEVELS, riskLevel } from '../weather/risk';

const card = getElement('info-card', HTMLElement);
const place = getElement('info-place', HTMLDivElement);
const time = getElement('info-time', HTMLDivElement);
const badge = getElement('info-badge', HTMLDivElement);
const advice = getElement('info-advice', HTMLParagraphElement);
const temp = getElement('info-temp', HTMLElement);
const precip = getElement('info-precip', HTMLElement);
const wind = getElement('info-wind', HTMLElement);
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
  badge.textContent = `${info.label} ice risk`;
  advice.textContent = info.advice;
  temp.textContent = `${Math.round(report.tempF)}°F`;
  precip.textContent =
    report.recentPrecipIn < 0.005 ? 'None' : `${report.recentPrecipIn.toFixed(2)} in`;
  wind.textContent =
    report.windMph < 1
      ? 'Calm'
      : `${Math.round(report.windMph)} mph from the ${compassName(report.windFrom)}`;
  roadsBtn.hidden = !offerRoads;
  card.hidden = false;
}

export function hideInfoCard(): void {
  card.hidden = true;
}

export function isInfoCardOpen(): boolean {
  return !card.hidden;
}
