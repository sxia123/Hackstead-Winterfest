// Motion helpers shared by the UI: number pop-in, text swaps, word-by-word
// text reveal, 3D tilt on hover, error shake, confetti, a success check,
// a "like" burst, clearing an input with a dissolve, sliding toggle thumbs,
// the dropdown menu morph, and stacked cards that fan out on hover.
//
// Rules every helper follows:
// - If the device asks for reduced motion, content just appears (no movement).
// - The text people read is always set right away; animation is decoration,
//   so screen readers and copy/paste always see the real value.
// - Values that update many times a second (the timeline playing or being
//   dragged) skip the animation, so nothing flickers.
//
// The matching CSS lives in the "Motion" section at the end of style.css.

const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

export function reducedMotion(): boolean {
  return reduceQuery.matches;
}

/** True while the forecast timeline is playing: too many updates to animate. */
function busyUpdating(): boolean {
  return document.body.classList.contains('is-playing');
}

/**
 * Restart a one-shot CSS animation class (e.g. "m-shake"), then remove it
 * when it finishes so it doesn't replay the next time the element is shown.
 */
export function replayClass(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth; // force a reflow so the browser restarts the animation
  el.classList.add(cls);
  const done = (event: AnimationEvent): void => {
    if (event.target !== el) return; // ignore animations bubbling up from children
    el.classList.remove(cls);
    el.removeEventListener('animationend', done);
  };
  el.addEventListener('animationend', done);
}

// Remembers when each element last changed, to spot rapid-fire updates.
const lastChange = new WeakMap<Element, number>();

function isRapid(el: Element): boolean {
  const now = performance.now();
  const prev = lastChange.get(el) ?? 0;
  lastChange.set(el, now);
  return now - prev < 260 || busyUpdating();
}

// ---------- Text state swap ----------

/**
 * Change an element's text with a short slide-and-unblur, only when the text
 * actually changes. Use on plain-text elements (it replaces all children).
 */
export function swapText(el: HTMLElement, text: string): void {
  if (el.textContent === text) return;
  const rapid = isRapid(el);
  if (el instanceof HTMLButtonElement) {
    // Animate only the label, so the button itself stays put.
    const label = document.createElement('span');
    label.textContent = text;
    el.replaceChildren(label);
    if (!reducedMotion() && !rapid) replayClass(label, 'm-swap');
    return;
  }
  el.textContent = text;
  if (!reducedMotion() && !rapid) replayClass(el, 'm-swap');
}

// ---------- Number pop-in ----------

const NUMBER = /-?\d[\d,]*(?:\.\d+)?/g;
const counting = new WeakMap<HTMLElement, number>();

/**
 * Set text that contains numbers ("12 / 40", "3.4 t", "-2°F") and roll each
 * number up from its previous value (or from 0 the first time), then give
 * the value a small pop. Text without numbers falls back to swapText().
 */
export function countTo(el: HTMLElement, text: string, durationMs = 700): void {
  const previous = el.dataset.countText ?? '';
  if (previous === text && el.textContent === text) return;
  el.dataset.countText = text;
  cancelAnimationFrame(counting.get(el) ?? 0);

  const targets = [...text.matchAll(NUMBER)].map((m) => m[0]);
  if (targets.length === 0) {
    swapText(el, text);
    return;
  }
  const rapid = isRapid(el);
  if (reducedMotion() || rapid) {
    el.textContent = text;
    return;
  }

  // Same layout as before ("12 / 40" -> "15 / 40")? Roll from the old numbers.
  const sameShape = previous.replace(NUMBER, '#') === text.replace(NUMBER, '#');
  const before = [...previous.matchAll(NUMBER)].map((m) => parseNumber(m[0]));
  const from = targets.map((_, i) => (sameShape ? before[i] ?? 0 : 0));
  const to = targets.map(parseNumber);
  if (from.every((v, i) => v === to[i])) {
    el.textContent = text;
    return;
  }
  const decimals = targets.map((t) => t.split('.')[1]?.length ?? 0);
  const grouped = targets.map((t) => t.includes(','));

  const start = performance.now();
  const step = (now: number): void => {
    // `now` is when the frame began, which can be well before `start` if a big city
    // took a while to score. Without the clamp, numbers would dip below zero.
    const p = clamp((now - start) / durationMs, 0, 1);
    const eased = 1 - Math.pow(1 - p, 3);
    let i = 0;
    el.textContent = text.replace(NUMBER, () => {
      const value = from[i] + (to[i] - from[i]) * eased;
      const out = formatNumber(value, decimals[i], grouped[i]);
      i += 1;
      return out;
    });
    if (p < 1) counting.set(el, requestAnimationFrame(step));
    else el.textContent = text;
  };
  counting.set(el, requestAnimationFrame(step));
  replayClass(el, 'm-pop');
}

function parseNumber(token: string): number {
  return Number(token.replace(/,/g, ''));
}

function formatNumber(value: number, decimals: number, grouped: boolean): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: grouped,
  });
}

// ---------- Text reveal ----------

/**
 * Show text word by word, each word rising out of a soft blur. Runs only when
 * the text changes (or when `force` is set, e.g. a panel was just opened).
 */
export function revealText(el: HTMLElement, text: string, force = false): void {
  if (!force && el.dataset.revealed === text && el.textContent === text) return;
  el.dataset.revealed = text;
  if (reducedMotion() || busyUpdating()) {
    el.textContent = text;
    return;
  }
  let index = 0;
  el.replaceChildren(
    ...text.split(/(\s+)/).map((part) => {
      if (part === '' || /^\s+$/.test(part)) return document.createTextNode(part);
      const word = document.createElement('span');
      word.className = 'm-word';
      word.style.setProperty('--i', String(Math.min(index++, 24)));
      word.textContent = part;
      return word;
    })
  );
}

// ---------- 3D tilt ----------

const tilted = new WeakSet<HTMLElement>();

/**
 * Tilt a card toward the mouse with a soft light spot, like a physical card.
 * Mouse only: phones and touchscreens keep the card flat.
 */
export function addTilt(el: HTMLElement, maxDeg = 6): void {
  if (tilted.has(el)) return;
  tilted.add(el);
  el.classList.add('m-tilt');
  el.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || !finePointer.matches || reducedMotion()) return;
    const r = el.getBoundingClientRect();
    const x = (event.clientX - r.left) / r.width;
    const y = (event.clientY - r.top) / r.height;
    el.style.setProperty('--tilt-x', `${((0.5 - y) * maxDeg * 2).toFixed(2)}deg`);
    el.style.setProperty('--tilt-y', `${((x - 0.5) * maxDeg * 2).toFixed(2)}deg`);
    el.style.setProperty('--glare-x', `${(x * 100).toFixed(1)}%`);
    el.style.setProperty('--glare-y', `${(y * 100).toFixed(1)}%`);
    el.classList.add('is-tilting');
  });
  el.addEventListener('pointerleave', () => {
    el.classList.remove('is-tilting');
    el.style.setProperty('--tilt-x', '0deg');
    el.style.setProperty('--tilt-y', '0deg');
  });
}

export function tiltAll(root: ParentNode, selector: string, maxDeg?: number): void {
  root.querySelectorAll<HTMLElement>(selector).forEach((el) => addTilt(el, maxDeg));
}

// ---------- Error shake ----------

/** Shake an element side to side with a red edge, for "that didn't work". */
export function shake(el: HTMLElement): void {
  replayClass(el, reducedMotion() ? 'm-error-flash' : 'm-shake');
}

// ---------- Confetti & like burst ----------

const CONFETTI_COLORS = ['#8ab4f8', '#c2e7ff', '#22c58a', '#fdd663', '#f28b82', '#ffffff'];

/** A short burst of confetti from a point on screen (viewport pixels). */
export function confetti(x: number, y: number, count = 30): void {
  if (reducedMotion()) return;
  const layer = document.createElement('div');
  layer.className = 'm-confetti';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  let longest = 0;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    const w = 5 + Math.random() * 5;
    piece.style.width = `${w}px`;
    piece.style.height = `${w * (Math.random() < 0.5 ? 1 : 1.8)}px`;
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    piece.style.borderRadius = Math.random() < 0.4 ? '50%' : '2px';
    layer.append(piece);

    // Shoot mostly upward in a fan, then fall with "gravity".
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.15;
    const speed = 110 + Math.random() * 190;
    const dx = Math.cos(angle) * speed;
    const dy = Math.sin(angle) * speed;
    const spin = (Math.random() - 0.5) * 900;
    const duration = 950 + Math.random() * 650;
    longest = Math.max(longest, duration);
    piece.animate(
      [
        { transform: 'translate(-50%, -50%) rotate(0deg)', opacity: 1 },
        {
          transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${spin / 2}deg)`,
          opacity: 1,
          offset: 0.42,
        },
        {
          transform: `translate(calc(-50% + ${dx * 1.3}px), calc(-50% + ${dy + 240}px)) rotate(${spin}deg)`,
          opacity: 0,
        },
      ],
      { duration, easing: 'cubic-bezier(0.15, 0.7, 0.35, 1)', fill: 'forwards' }
    );
  }
  window.setTimeout(() => layer.remove(), longest + 100);
}

/** Confetti from the middle of an element. */
export function confettiFrom(el: Element, count?: number): void {
  const r = el.getBoundingClientRect();
  confetti(r.left + r.width / 2, r.top + r.height / 2, count);
}

/** The "like" moment: the button pops, a ring pulses, and dots fly out. */
export function likeBurst(btn: HTMLElement): void {
  replayClass(btn, 'm-liked');
  if (reducedMotion()) return;
  const r = btn.getBoundingClientRect();
  const icon = btn.querySelector('svg')?.getBoundingClientRect() ?? r;
  const cx = icon.left + icon.width / 2;
  const cy = icon.top + icon.height / 2;
  const layer = document.createElement('div');
  layer.className = 'm-confetti';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  const dots = 10;
  for (let i = 0; i < dots; i++) {
    const dot = document.createElement('span');
    dot.className = 'm-like-dot';
    dot.style.left = `${cx}px`;
    dot.style.top = `${cy}px`;
    dot.style.background = CONFETTI_COLORS[i % 4];
    layer.append(dot);
    const angle = (i / dots) * Math.PI * 2;
    const dist = 22 + (i % 2) * 8;
    dot.animate(
      [
        { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
        {
          transform: `translate(calc(-50% + ${Math.cos(angle) * dist}px), calc(-50% + ${Math.sin(angle) * dist}px)) scale(0.2)`,
          opacity: 0,
        },
      ],
      { duration: 560, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'forwards' }
    );
  }
  window.setTimeout(() => layer.remove(), 700);
}

// ---------- Success check ----------

const SVG_NS = 'http://www.w3.org/2000/svg';
const successTimers = new WeakMap<HTMLElement, { timer: number; original: Node[] }>();

/** An animated check mark that draws itself (circle, then tick). */
export function checkMark(size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'm-check');
  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('cx', '12');
  ring.setAttribute('cy', '12');
  ring.setAttribute('r', '10');
  ring.setAttribute('class', 'm-check__ring');
  ring.setAttribute('pathLength', '1');
  const tick = document.createElementNS(SVG_NS, 'path');
  tick.setAttribute('d', 'M7.2 12.4l3.2 3.2 6.4-6.6');
  tick.setAttribute('class', 'm-check__tick');
  tick.setAttribute('pathLength', '1');
  svg.append(ring, tick);
  return svg;
}

/**
 * Turn a button into a green "done" state with a drawn check mark and a
 * short label, then put it back the way it was.
 */
export function flashSuccess(btn: HTMLElement, label: string, durationMs = 1900): void {
  const existing = successTimers.get(btn);
  const original = existing ? existing.original : [...btn.childNodes].map((n) => n.cloneNode(true));
  if (existing) window.clearTimeout(existing.timer);
  btn.style.minWidth = `${btn.offsetWidth}px`;
  const text = document.createElement('span');
  text.textContent = label;
  text.className = 'm-swap';
  btn.replaceChildren(checkMark(15), text);
  btn.classList.add('is-success');
  const timer = window.setTimeout(() => {
    btn.replaceChildren(...original);
    btn.classList.remove('is-success');
    btn.style.minWidth = '';
    successTimers.delete(btn);
    if (!reducedMotion()) replayClass(btn, 'm-swap-soft');
  }, durationMs);
  successTimers.set(btn, { timer, original });
}

// ---------- Input clear with dissolve ----------

/**
 * Add a small "x" button to a text field. Tapping it clears the field while
 * the old letters scatter and fade away. The button hides itself (in CSS)
 * whenever the field is empty, so it stays right even when code fills the
 * field.
 */
export function addClearButton(input: HTMLInputElement, label = 'Clear text'): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'field-clear';
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  input.insertAdjacentElement('afterend', btn);
  input.classList.add('has-clear');
  // pointerdown + preventDefault keeps focus (and an open keyboard) in the field.
  btn.addEventListener('pointerdown', (event) => event.preventDefault());
  btn.addEventListener('click', () => {
    dissolveClear(input);
    input.focus();
  });
  return btn;
}

export function dissolveClear(input: HTMLInputElement): void {
  const text = input.value;
  if (!text) return;
  const r = input.getBoundingClientRect();
  const cs = getComputedStyle(input);
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  if (reducedMotion() || r.width === 0) return;

  // Lay the old letters over the field exactly where they were, then scatter them.
  const padLeft = parseFloat(cs.paddingLeft) || 0;
  const padRight = parseFloat(cs.paddingRight) || 0;
  const ghost = document.createElement('div');
  ghost.className = 'm-dissolve';
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    left: `${r.left + padLeft}px`,
    top: `${r.top}px`,
    width: `${Math.max(0, r.width - padLeft - padRight)}px`,
    height: `${r.height}px`,
    lineHeight: `${r.height}px`,
    font: cs.font,
    letterSpacing: cs.letterSpacing,
    color: cs.color,
  });
  const chars = [...text].slice(0, 80);
  chars.forEach((ch, i) => {
    const span = document.createElement('span');
    span.textContent = ch === ' ' ? ' ' : ch;
    ghost.append(span);
    span.animate(
      [
        { opacity: 1, filter: 'blur(0)', transform: 'translate(0, 0) scale(1)' },
        {
          opacity: 0,
          filter: 'blur(5px)',
          transform: `translate(${(Math.random() * 18 - 4).toFixed(1)}px, ${(-6 - Math.random() * 12).toFixed(1)}px) scale(0.55) rotate(${(Math.random() * 40 - 20).toFixed(0)}deg)`,
        },
      ],
      { duration: 460, delay: Math.min(i * 14, 320), easing: 'cubic-bezier(0.3, 0.6, 0.3, 1)', fill: 'forwards' }
    );
  });
  document.body.append(ghost);
  window.setTimeout(() => ghost.remove(), 900);
}

// ---------- Sliding toggle thumb ----------

/**
 * Give a group of toggle buttons one shared highlight that slides to the
 * selected button, instead of the highlight jumping. Works with
 * aria-pressed="true" or aria-selected="true", and keeps following the
 * selection when labels change size or the buttons are re-rendered.
 */
export function addSlidingThumb(group: HTMLElement): void {
  if (group.dataset.thumb) return;
  group.dataset.thumb = 'on';
  group.classList.add('has-thumb');
  const thumb = document.createElement('span');
  thumb.className = 'm-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  let last: { x: number; y: number; w: number; h: number } | null = null;

  const update = (): void => {
    if (!thumb.isConnected) group.prepend(thumb);
    const active = group.querySelector<HTMLElement>('[aria-pressed="true"], [aria-selected="true"]');
    if (!active || active.offsetWidth === 0) {
      thumb.style.opacity = '0';
      return;
    }
    const next = { x: active.offsetLeft, y: active.offsetTop, w: active.offsetWidth, h: active.offsetHeight };
    thumb.style.opacity = '1';
    thumb.style.width = `${next.w}px`;
    thumb.style.height = `${next.h}px`;
    thumb.style.transform = `translate(${next.x}px, ${next.y}px)`;
    if (last && !reducedMotion() && (last.x !== next.x || last.w !== next.w)) {
      thumb.animate(
        [
          { transform: `translate(${last.x}px, ${last.y}px)`, width: `${last.w}px`, height: `${last.h}px` },
          { transform: `translate(${next.x}px, ${next.y}px)`, width: `${next.w}px`, height: `${next.h}px` },
        ],
        { duration: 380, easing: 'cubic-bezier(0.3, 1.25, 0.45, 1)' }
      );
    }
    last = next;
  };

  let queued = false;
  const schedule = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      update();
    });
  };
  new MutationObserver(schedule).observe(group, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-pressed', 'aria-selected', 'hidden'],
  });
  new ResizeObserver(schedule).observe(group);
  schedule();
}

// ---------- Dropdown menu morph ----------

/**
 * Open a menu so it grows out of the button that opened it: it starts as a
 * pill the size of the button and expands into the full menu, then the
 * items drift in one after another.
 */
export function morphOpen(menu: HTMLElement, anchor: HTMLElement): void {
  menu.getAnimations().forEach((a) => a.cancel());
  delete menu.dataset.closing;
  menu.hidden = false;
  if (reducedMotion()) return;
  const m = menu.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  const left = clamp(a.left - m.left, 0, m.width - 24);
  const right = clamp(m.right - a.right, 0, m.width - 24);
  const bottom = clamp(m.height - a.height, 0, m.height);
  const dy = a.top - m.top;
  menu.animate(
    [
      {
        clipPath: `inset(0px ${right}px ${bottom}px ${left}px round ${a.height / 2}px)`,
        transform: `translateY(${dy}px)`,
        opacity: 0.4,
      },
      { clipPath: 'inset(0px 0px 0px 0px round 16px)', transform: 'translateY(0px)', opacity: 1 },
    ],
    { duration: 440, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)' }
  );
  [...menu.children].forEach((child, i) => {
    if (!(child instanceof HTMLElement) || child.hidden) return;
    child.style.setProperty('--i', String(Math.min(i, 10)));
  });
  replayClass(menu, 'is-morphing');
}

/** Shrink the menu back into its button, then hide it. */
export function morphClose(menu: HTMLElement, anchor: HTMLElement): void {
  if (menu.hidden || menu.dataset.closing) return;
  if (reducedMotion()) {
    menu.hidden = true;
    return;
  }
  menu.dataset.closing = 'true';
  const m = menu.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  const left = clamp(a.left - m.left, 0, m.width - 24);
  const right = clamp(m.right - a.right, 0, m.width - 24);
  const bottom = clamp(m.height - a.height, 0, m.height);
  const anim = menu.animate(
    [
      { clipPath: 'inset(0px 0px 0px 0px round 16px)', transform: 'translateY(0px)', opacity: 1 },
      // Stay solid while shrinking; fade only at the very end.
      { offset: 0.7, opacity: 1 },
      {
        clipPath: `inset(0px ${right}px ${bottom}px ${left}px round ${a.height / 2}px)`,
        transform: `translateY(${a.top - m.top}px)`,
        opacity: 0,
      },
    ],
    { duration: 280, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' }
  );
  anim.onfinish = () => {
    if (!menu.dataset.closing) return; // reopened meanwhile
    delete menu.dataset.closing;
    menu.hidden = true;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ---------- Card stack ----------

/**
 * Stack several cards like a deck (only the top one fully visible, the rest
 * peeking out below). Hover, keyboard focus, or a tap fans them out into a
 * normal list. One card is left as is.
 */
export function stackCards(container: HTMLElement): void {
  const cards = [...container.children].filter((c): c is HTMLElement => c.classList.contains('g-card'));
  container.classList.remove('m-stack', 'is-open');
  if (cards.length < 2) return;
  container.classList.add('m-stack');
  requestAnimationFrame(() => {
    cards.forEach((card, i) => {
      card.style.setProperty('--depth', String(i));
      // Pull each card up under the one above it, leaving a 12px sliver.
      card.style.setProperty('--tuck', i === 0 ? '0px' : `${-card.offsetHeight + 12}px`);
      card.style.zIndex = String(cards.length - i);
    });
  });
  if (!container.dataset.stackWired) {
    container.dataset.stackWired = 'true';
    container.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('a')) return;
      if (container.classList.contains('m-stack')) container.classList.toggle('is-open');
    });
  }
}

// ---------- Avatar group ----------

export interface AvatarItem {
  label: string; // full name, shown on hover and read by screen readers
  short: string; // 1–3 letters inside the circle
  href: string;
}

/** Overlapping round badges that spread apart on hover, each a link. */
export function avatarGroup(items: AvatarItem[], extraClass = ''): HTMLDivElement {
  const group = document.createElement('div');
  group.className = `m-avatars ${extraClass}`.trim();
  items.forEach((item, i) => {
    const a = document.createElement('a');
    a.className = 'm-avatar';
    a.href = item.href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('aria-label', item.label);
    a.dataset.label = item.label;
    a.style.setProperty('--i', String(i));
    a.style.setProperty('--hue', String((i * 47 + 205) % 360));
    a.textContent = item.short;
    group.append(a);
  });
  return group;
}

/** "Ready.gov: Winter Weather" -> "RG", "National Weather Service" -> "NWS". */
export function initials(name: string): string {
  const head = name.split(':')[0].trim();
  if (/^[A-Z]{2,4}$/.test(head)) return head;
  const words = head.replace(/\.(gov|org|com)$/i, ' $1').split(/[\s.\-]+/).filter(Boolean);
  const letters = words
    .filter((w) => !/^(of|and|the|for|gov|org|com)$/i.test(w))
    .map((w) => w[0].toUpperCase())
    .join('');
  // A one-word name like "Ready.gov" gets two letters ("Re") so it reads as a name.
  if (letters.length < 2) return head.charAt(0).toUpperCase() + head.charAt(1).toLowerCase();
  return letters.slice(0, 3);
}
