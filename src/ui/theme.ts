// Light / dark mode.
//
// The whole look comes from CSS variables in style.css: `:root` holds the
// dark colors and `:root[data-theme='light']` swaps in the light ones. So
// switching mode is just changing one attribute on <html>.
//
// A tiny script in index.html sets the attribute before the page draws, so
// there's no flash of the wrong colors. This file runs the toggle button
// and remembers the choice on this device. Dark is the default.

import { getElement } from './dom';
import { icon } from './icons';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'theme-v1'; // same key as the script in index.html

// Browser toolbar color on phones, matching each mode's map background.
const BAR_COLOR: Record<Theme, string> = { light: '#e8eaed', dark: '#131518' };

const button = getElement('theme-btn', HTMLButtonElement);

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function setupThemeToggle(): void {
  apply(currentTheme());
  button.addEventListener('click', () => {
    const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage blocked: the choice just won't be remembered.
    }
    apply(next);
  });
}

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOR[theme]);
  // The button shows what you'll switch TO: a moon in light mode, a sun in dark.
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  button.replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon', 20));
  button.setAttribute('aria-label', label);
  button.title = label;
}
