// Startup loading screen controller. Keeps initial load calm and avoids
// flashing raw map controls before the US forecast is ready.

import { getElement } from './dom';

const MIN_DISPLAY_MS = 650;
const FADE_OUT_MS = 420;

const screen = getElement('boot-screen', HTMLDivElement);
const statusEl = getElement('boot-status', HTMLParagraphElement);
const progressEl = getElement('boot-progress-bar', HTMLDivElement);

const shownAt = performance.now();
let dismissed = false;

export function setBootStatus(message: string, progress?: number): void {
  if (dismissed) return;
  statusEl.textContent = message;
  if (typeof progress === 'number') {
    const clamped = Math.max(0.05, Math.min(1, progress));
    screen.classList.add('is-determinate');
    progressEl.style.width = `${Math.round(clamped * 100)}%`;
  }
}

/**
 * Smoothly fade out the loading screen (respecting a brief minimum display
 * time so cached loads don't flicker) and resolve once it is gone.
 */
export function hideBootScreen(finalMessage = 'Ready'): Promise<void> {
  if (dismissed) return Promise.resolve();
  dismissed = true;
  statusEl.textContent = finalMessage;
  screen.classList.add('is-determinate');
  progressEl.style.width = '100%';

  const elapsed = performance.now() - shownAt;
  const waitMs = Math.max(0, MIN_DISPLAY_MS - elapsed);

  return new Promise((resolve) => {
    window.setTimeout(() => {
      document.body.classList.add('is-ready');
      screen.classList.add('is-done');
      window.setTimeout(() => {
        screen.hidden = true;
        resolve();
      }, FADE_OUT_MS);
    }, waitMs + 120);
  });
}
