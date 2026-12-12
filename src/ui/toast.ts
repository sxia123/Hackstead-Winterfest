// A short message chip near the top of the screen ("Loading…", errors).
// It drops in with a little spring, swaps its text in place when a new
// message arrives, shimmers while something is loading, shakes on errors,
// and floats away when it hides.

import { getElement } from './dom';
import { reducedMotion, replayClass, shake, swapText } from './motion';

const toast = getElement('toast', HTMLDivElement);
const message = document.createElement('span');
message.className = 'toast__msg';
toast.replaceChildren(message);

let hideTimer = 0;
let leaveTimer = 0;

/**
 * Show a message. With a duration it hides itself; without one it stays
 * until the next message or hideToast().
 */
export function showToast(
  text: string,
  options: { kind?: 'info' | 'loading' | 'error'; durationMs?: number } = {}
): void {
  window.clearTimeout(hideTimer);
  window.clearTimeout(leaveTimer);
  const kind = options.kind ?? 'info';
  const wasHidden = toast.hidden || toast.classList.contains('is-leaving');
  toast.classList.remove('is-leaving');
  toast.dataset.kind = kind;
  message.classList.toggle('shimmer-text', kind === 'loading');

  if (wasHidden) {
    message.textContent = text;
    toast.hidden = false;
    replayClass(toast, 'is-entering');
    // Let it land before shaking, so the two movements don't blur together.
    if (kind === 'error') window.setTimeout(() => shake(toast), 540);
  } else {
    swapText(message, text);
    if (kind === 'error') shake(toast);
  }
  if (options.durationMs) hideTimer = window.setTimeout(hideToast, options.durationMs);
}

export function hideToast(): void {
  window.clearTimeout(hideTimer);
  if (toast.hidden || toast.classList.contains('is-leaving')) return;
  if (reducedMotion()) {
    toast.hidden = true;
    return;
  }
  toast.classList.add('is-leaving');
  leaveTimer = window.setTimeout(() => {
    toast.classList.remove('is-leaving');
    toast.hidden = true;
  }, 260);
}
