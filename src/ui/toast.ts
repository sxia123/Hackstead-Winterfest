// A short message chip near the top of the screen ("Loading…", errors).

import { getElement } from './dom';

const toast = getElement('toast', HTMLDivElement);
let hideTimer = 0;

/**
 * Show a message. With a duration it hides itself; without one it stays
 * until the next message or hideToast().
 */
export function showToast(
  message: string,
  options: { kind?: 'info' | 'loading' | 'error'; durationMs?: number } = {}
): void {
  window.clearTimeout(hideTimer);
  toast.textContent = message;
  toast.dataset.kind = options.kind ?? 'info';
  toast.hidden = false;
  if (options.durationMs) hideTimer = window.setTimeout(hideToast, options.durationMs);
}

export function hideToast(): void {
  toast.hidden = true;
}
