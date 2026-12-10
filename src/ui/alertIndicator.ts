// Shows when the National Weather Service has an active alert for the
// chosen place: a red "!" on the "What should I do?" button, and a strip at
// the top of the details card naming the alert ("Winter Storm Warning ·
// Take action now"). Tapping either opens the guide.

import { TIER_INFO } from '../guidance/alerts';
import type { Alert } from '../guidance/alerts';
import { getElement } from './dom';

const badge = getElement('guide-btn-alert', HTMLSpanElement);
const button = getElement('guide-btn', HTMLButtonElement);
const strip = getElement('info-alert', HTMLButtonElement);
const stripEvent = getElement('info-alert-event', HTMLElement);
const stripAction = getElement('info-alert-action', HTMLSpanElement);

export function setupAlertIndicator(onOpen: () => void): void {
  strip.addEventListener('click', onOpen);
}

/** Show the most urgent alert, or clear the indicator (null / empty list). */
export function setAlertIndicator(alerts: Alert[] | null): void {
  const top = alerts && alerts.length ? alerts[0] : null;
  badge.hidden = !top;
  strip.hidden = !top;
  if (!top) {
    button.removeAttribute('data-alert');
    button.setAttribute('aria-label', 'What should I do?');
    return;
  }
  button.dataset.alert = top.tier;
  button.setAttribute('aria-label', `What should I do? Active alert: ${top.event}`);
  strip.dataset.tier = top.tier;
  stripEvent.textContent = top.event;
  const more = alerts!.length > 1 ? ` · +${alerts!.length - 1} more` : '';
  stripAction.textContent = `${TIER_INFO[top.tier].action}${more}`;
}
