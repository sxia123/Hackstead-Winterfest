// Light / dark mode.
//
// The whole look comes from CSS variables in style.css: `:root` holds the
// dark colors and `:root[data-theme='light']` swaps in the light ones. So
// switching mode is just changing one attribute on <html>.
//
// A tiny script in index.html sets the attribute before the page draws, so
// there's no flash of the wrong colors. This file runs the toggle button
// and remembers the choice on this device. Dark is the default.
//
// When switching, the new colors spread out in a circle from the button
// (the browser's View Transitions feature), and the sun/moon icon spins in.
// Browsers without View Transitions just switch instantly.

import { getElement } from './dom';
import { icon } from './icons';
import { reducedMotion } from './motion';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'theme-v1'; // same key as the script in index.html

// Browser toolbar color on phones, matching each mode's map background.
const BAR_COLOR: Record<Theme, string> = { light: '#e8eaed', dark: '#131518' };

const button = getElement('theme-btn', HTMLButtonElement);

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function setupThemeToggle(): void {
  apply(currentTheme(), false);
  button.addEventListener('click', () => {
    const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage blocked: the choice just won't be remembered.
    }
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !reducedMotion()) {
      // Center the reveal circle on the button.
      const r = button.getBoundingClientRect();
      document.documentElement.style.setProperty('--vt-x', `${r.left + r.width / 2}px`);
      document.documentElement.style.setProperty('--vt-y', `${r.top + r.height / 2}px`);
      doc.startViewTransition(() => apply(next, true));
    } else {
      apply(next, true);
    }
  });
}

function apply(theme: Theme, animate: boolean): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOR[theme]);
  // The button shows what you'll switch TO: a moon in light mode, a sun in dark.
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  const next = icon(theme === 'dark' ? 'sun' : 'moon', 20);
  if (animate && !reducedMotion()) next.classList.add('m-icon-in');
  button.replaceChildren(next);
  button.setAttribute('aria-label', label);
  button.title = label;
}
