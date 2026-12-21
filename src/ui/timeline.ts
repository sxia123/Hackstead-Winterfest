// The timeline along the bottom: drag to pick an hour, or press play to
// animate through the next 2 days.

import { formatHour, getElement, hoursFromNow } from './dom';

const HOURS_PER_SECOND = 2.5; // play speed

export class Timeline {
  private slider = getElement('time-slider', HTMLInputElement);
  private playBtn = getElement('play-btn', HTMLButtonElement);
  private label = getElement('time-label', HTMLElement);
  private sub = getElement('time-sub', HTMLSpanElement);
  private days = getElement('time-days', HTMLDivElement);
  private times: Date[] = [];
  private hour = 0;
  private playing = false;
  private lastFrame = 0;
  private frameId = 0;

  /** onChange gets the (possibly fractional) hour index. */
  constructor(private onChange: (hour: number) => void) {
    this.slider.addEventListener('input', () => {
      this.pause();
      this.setHour(parseFloat(this.slider.value));
    });
    // When the user lets go, snap to the nearest whole hour.
    this.slider.addEventListener('change', () => this.setHour(Math.round(this.hour)));
    this.playBtn.addEventListener('click', () => (this.playing ? this.pause() : this.play()));
  }

  /** Load a new set of hours. Pass startAt to also move there (a replay starts at 0). */
  setTimes(times: Date[], startAt?: number): void {
    this.pause();
    this.times = times;
    if (startAt !== undefined) this.hour = startAt;
    this.slider.max = String(times.length - 1);
    this.renderDayMarks();
    this.setHour(Math.min(this.hour, times.length - 1));
  }

  get currentHour(): number {
    return this.hour;
  }

  setHour(hour: number): void {
    this.hour = hour;
    this.slider.value = String(hour);
    // Filled part of the track, drawn with a CSS variable.
    const max = Math.max(1, this.times.length - 1);
    this.slider.style.setProperty('--progress', `${(hour / max) * 100}%`);
    const time = this.times[Math.round(hour)];
    if (time) {
      this.label.classList.remove('shimmer-text'); // was "Loading…"
      this.label.textContent = formatHour(time);
      this.sub.textContent = hoursFromNow(hour);
    }
    this.onChange(hour);
  }

  play(): void {
    if (this.times.length < 2) return;
    if (this.hour >= this.times.length - 1) this.setHour(0); // restart from now
    this.playing = true;
    document.body.classList.add('is-playing');
    this.playBtn.setAttribute('aria-label', 'Pause forecast');
    this.lastFrame = performance.now();
    this.frameId = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.frameId);
    document.body.classList.remove('is-playing');
    this.playBtn.setAttribute('aria-label', 'Play forecast');
    this.setHour(Math.round(this.hour));
  }

  private tick = (now: number): void => {
    // The first frame can be stamped before play() ran (when the page was busy drawing),
    // which would send time backwards past hour 0. So never go below zero.
    const seconds = Math.max(0, now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const next = this.hour + seconds * HOURS_PER_SECOND;
    if (next >= this.times.length - 1) {
      this.setHour(this.times.length - 1);
      this.pause();
      return;
    }
    this.setHour(next);
    this.frameId = requestAnimationFrame(this.tick);
  };

  // Day names under the track, placed at each local midnight.
  private renderDayMarks(): void {
    const max = Math.max(1, this.times.length - 1);
    const marks: HTMLElement[] = [];
    this.times.forEach((time, i) => {
      if (i !== 0 && time.getHours() !== 0) return;
      const mark = document.createElement('span');
      mark.className = 'timeline__day' + (i === 0 ? ' timeline__day--first' : '');
      mark.style.left = `${(i / max) * 100}%`;
      mark.textContent = time.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
      marks.push(mark);
    });
    // Drop the "today" label if the first midnight is right next to it.
    if (marks.length > 1 && parseFloat(marks[1].style.left) < 8) marks.shift();
    this.days.replaceChildren(...marks);
  }
}
