// Interactive first-visit spotlight tour. Guides new users through WARP's
// controls one step at a time with a clear Skip button on every step.

import { getElement } from './dom';

const TUTORIAL_SEEN_KEY = 'warp-tutorial-seen-v1';

interface TutorialStep {
  title: string;
  body: string;
  target?: string; // CSS selector for the control to spotlight
  pad?: number;
  legend?: boolean;
  note?: string;
  primaryLabel?: string;
}

const STEPS: TutorialStep[] = [
  {
    title: 'Welcome to WARP',
    body:
      'Winter Alerts & Road Planner shows which US and Canadian roads are most likely to ice over ' +
      'in the next 48 hours, checks commute routes, and estimates DOT/TAC salt needs when zoomed in. ' +
      'Take a quick 30-second tour to learn the controls.',
    legend: true,
    primaryLabel: 'Start quick tour',
  },
  {
    title: 'Find any address, ZIP, or town',
    body:
      'Search a US or Canadian address, landmark, postal/ZIP code, or town to fly straight there — ' +
      'or tap the crosshair button to jump to your current location.',
    target: '.search',
    pad: 8,
  },
  {
    title: 'Driver or Crew mode',
    body:
      'Driver mode gives plain-language road safety and commute tips. ' +
      'Crew mode unlocks county & town DOT salt rates, truckloads, and CSV dispatch export.',
    target: '.mode-switch',
    pad: 8,
  },
  {
    title: 'Switch map layers & snow',
    body:
      'Toggle Ice risk, New snow, Snowpack, and Temperature. ' +
      'Use the Snow/Rain switch to turn the falling precipitation animation on or off.',
    target: '.layers',
    pad: 8,
  },
  {
    title: 'Play through the next 48 hours',
    body:
      'Drag the slider or press Play to watch ice risk and snow move across the map hour by hour.',
    target: '.timeline',
    pad: 8,
  },
  {
    title: 'Tap for details & zoom in for roads',
    body:
      'Tap anywhere on land for a local weather card and NWS alerts. Zoom in to a town or county ' +
      'to inspect individual streets, bridges, steep hills, and salt estimates — or use Route and Quick jump in the top bar.',
    note: 'Tip: Replay this tour anytime from the ? button → Take quick tour.',
    primaryLabel: 'Start exploring',
  },
];

const root = getElement('tutorial', HTMLDivElement);
const spotlight = getElement('tutorial-spotlight', HTMLDivElement);
const card = getElement('tutorial-card', HTMLElement);
const stepCountEl = getElement('tutorial-count', HTMLSpanElement);
const titleEl = getElement('tutorial-title', HTMLHeadingElement);
const bodyEl = getElement('tutorial-body', HTMLParagraphElement);
const legendEl = getElement('tutorial-legend', HTMLDivElement);
const noteEl = getElement('tutorial-note', HTMLParagraphElement);
const dotsEl = getElement('tutorial-dots', HTMLDivElement);
const skipBtn = getElement('tutorial-skip', HTMLButtonElement);
const backBtn = getElement('tutorial-back', HTMLButtonElement);
const nextBtn = getElement('tutorial-next', HTMLButtonElement);

let currentIndex = 0;
let active = false;
let initialized = false;

export function hasSeenTutorial(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(TUTORIAL_SEEN_KEY, '1');
  } catch {
    // Storage unavailable — continue cleanly.
  }
}

export function setupTutorial(): void {
  if (initialized) return;
  initialized = true;

  skipBtn.addEventListener('click', () => finishTutorial());
  backBtn.addEventListener('click', () => {
    if (currentIndex > 0) {
      currentIndex--;
      renderStep();
    }
  });
  nextBtn.addEventListener('click', () => {
    if (currentIndex < STEPS.length - 1) {
      currentIndex++;
      renderStep();
    } else {
      finishTutorial();
    }
  });

  window.addEventListener('resize', () => {
    if (active) positionSpotlightAndCard();
  });

  document.addEventListener('keydown', (event) => {
    if (!active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      finishTutorial();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      nextBtn.click();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      backBtn.click();
    }
  });
}

export function startTutorial(options: { force?: boolean } = {}): void {
  if (!initialized) setupTutorial();
  if (!options.force && hasSeenTutorial()) return;
  currentIndex = 0;
  active = true;
  root.hidden = false;
  document.body.classList.add('tutorial-open');
  renderDots();
  renderStep();
  requestAnimationFrame(() => nextBtn.focus({ preventScroll: true }));
}

export function finishTutorial(): void {
  if (!active) return;
  active = false;
  markSeen();
  document.body.classList.remove('tutorial-open');
  root.classList.add('is-closing');
  window.setTimeout(() => {
    root.hidden = true;
    root.classList.remove('is-closing');
  }, 220);
}

function renderDots(): void {
  dotsEl.replaceChildren(
    ...STEPS.map((_, idx) => {
      const dot = document.createElement('span');
      dot.className = 'tutorial__dot';
      dot.dataset.index = String(idx);
      dot.setAttribute('aria-hidden', 'true');
      return dot;
    })
  );
}

function renderStep(): void {
  const step = STEPS[currentIndex];
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === STEPS.length - 1;

  stepCountEl.textContent = `${currentIndex + 1} / ${STEPS.length}`;
  titleEl.textContent = step.title;
  bodyEl.textContent = step.body;
  legendEl.hidden = !step.legend;
  noteEl.hidden = !step.note;
  if (step.note) noteEl.textContent = step.note;

  backBtn.hidden = isFirst;
  skipBtn.hidden = isLast;
  nextBtn.textContent = step.primaryLabel ?? (isLast ? 'Done' : 'Next');

  const dots = dotsEl.querySelectorAll<HTMLSpanElement>('.tutorial__dot');
  dots.forEach((d, idx) => d.classList.toggle('is-active', idx === currentIndex));

  positionSpotlightAndCard();
}

function positionSpotlightAndCard(): void {
  const step = STEPS[currentIndex];
  const targetEl = step.target ? document.querySelector<HTMLElement>(step.target) : null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 14;

  // Reset inline placement so card measures naturally.
  card.style.left = '';
  card.style.right = '';
  card.style.top = '';
  card.style.bottom = '';
  card.style.transform = '';

  // Use getBoundingClientRect() instead of offsetParent so position: fixed
  // elements (like desktop rails/docks) are still spotlighted cleanly.
  const rect = targetEl ? targetEl.getBoundingClientRect() : null;
  if (
    !targetEl ||
    !rect ||
    getComputedStyle(targetEl).visibility === 'hidden' ||
    rect.width === 0 ||
    rect.height === 0
  ) {
    root.classList.add('is-centered');
    spotlight.classList.remove('is-visible');
    return;
  }

  root.classList.remove('is-centered');
  const pad = step.pad ?? 8;
  const left = Math.max(4, rect.left - pad);
  const top = Math.max(4, rect.top - pad);
  const right = Math.min(vw - 4, rect.right + pad);
  const bottom = Math.min(vh - 4, rect.bottom + pad);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);

  spotlight.style.left = `${left}px`;
  spotlight.style.top = `${top}px`;
  spotlight.style.width = `${width}px`;
  spotlight.style.height = `${height}px`;
  spotlight.classList.add('is-visible');

  // Measure card after applying text/visibility.
  const cardRect = card.getBoundingClientRect();
  const cw = cardRect.width;
  const ch = cardRect.height;
  const gap = 14;

  const spaceBelow = vh - bottom - margin;
  const spaceAbove = top - margin;
  const spaceLeft = left - margin;
  const spaceRight = vw - right - margin;

  let cx = left + width / 2 - cw / 2;
  let cy = vh / 2 - ch / 2;
  const isTallTarget = height > width * 1.15;

  if (isTallTarget && spaceLeft >= cw + gap) {
    cx = left - cw - gap;
    cy = top + height / 2 - ch / 2;
  } else if (isTallTarget && spaceRight >= cw + gap) {
    cx = right + gap;
    cy = top + height / 2 - ch / 2;
  } else if (spaceBelow >= ch + gap) {
    cy = bottom + gap;
  } else if (spaceAbove >= ch + gap) {
    cy = top - ch - gap;
  } else if (spaceLeft >= cw + gap) {
    cx = left - cw - gap;
    cy = top + height / 2 - ch / 2;
  } else if (spaceRight >= cw + gap) {
    cx = right + gap;
    cy = top + height / 2 - ch / 2;
  }

  // Clamp cleanly inside viewport safe margins.
  cx = Math.max(margin, Math.min(vw - cw - margin, cx));
  cy = Math.max(margin, Math.min(vh - ch - margin, cy));

  card.style.left = `${Math.round(cx)}px`;
  card.style.top = `${Math.round(cy)}px`;
}
