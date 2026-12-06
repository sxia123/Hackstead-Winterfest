// Animated wind: thousands of little particles drift with the forecast wind
// and leave fading trails, so you can see which way the storm air moves.
//
// Each frame we fade the previous picture a little, then move every
// particle a step along the wind and draw that step as a short line.
// Particles that leave land or get old start again at a random spot.

import type L from 'leaflet';
import { GRID, blendHours, sampleAt } from '../weather/forecast';
import type { Forecast } from '../weather/forecast';
import { fitCanvas, isLandPixel } from './view';
import type { ViewGeometry } from './view';

const VECTOR_STEP = 6; // pixels between wind samples
const SPEED_SCALE = 0.07; // screen pixels per frame for each mph of wind
// How much of the old trail stays each frame. Zoomed in, the wind looks
// the same everywhere, so shorter trails keep it from looking like rain.
const FADE_COUNTRY = 0.93;
const FADE_TOWN = 0.84;
const MAX_AGE = 90; // frames before a particle restarts

export class WindCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private view: ViewGeometry | null = null;
  private vectors: { u: Float32Array; v: Float32Array; cols: number; rows: number } | null = null;
  private particles = { x: new Float32Array(0), y: new Float32Array(0), age: new Uint16Array(0) };
  private frameId = 0;
  private enabled = true;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(map: L.Map, paneName: string) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'map-canvas wind-canvas is-hidden';
    map.getPane(paneName)!.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.start();
    else this.stop();
  }

  /** Stop and clear, e.g. while the map is moving or zooming. */
  stop(): void {
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.canvas.classList.add('is-hidden');
  }

  /** New map view: resize, refill particles, restart. */
  setView(view: ViewGeometry, fc: Forecast, hour: number): void {
    this.view = view;
    fitCanvas(this.canvas, view);
    this.ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    this.updateWind(fc, hour);

    // Fewer particles on small screens, when little land is visible, and
    // when zoomed in (at town level, dense lines would hide the streets).
    const cap = view.width < 700 ? 1800 : 4500;
    const zoomFactor = Math.min(1, Math.max(0.15, 1 - (view.zoom - 6) * 0.12));
    const count = Math.round(
      Math.min(cap, (view.width * view.height * view.landFraction) / 220) * zoomFactor
    );
    this.particles = {
      x: new Float32Array(count),
      y: new Float32Array(count),
      age: new Uint16Array(count),
    };
    for (let i = 0; i < count; i++) this.respawn(i, true);
    this.start();
  }

  /** New hour on the timeline: just update the wind vectors. */
  updateWind(fc: Forecast, hour: number): void {
    const view = this.view;
    if (!view) return;
    const cols = Math.ceil(view.width / VECTOR_STEP) + 1;
    const rows = Math.ceil(view.height / VECTOR_STEP) + 1;
    const uGrid = blendHours(fc.windU, hour);
    const vGrid = blendHours(fc.windV, hour);
    const u = new Float32Array(cols * rows).fill(NaN);
    const v = new Float32Array(cols * rows).fill(NaN);
    for (let r = 0; r < rows; r++) {
      const py = Math.min(view.height - 1, r * VECTOR_STEP);
      const gridRow = (view.lats[py] - GRID.latMin) / GRID.dLat;
      for (let c = 0; c < cols; c++) {
        const px = Math.min(view.width - 1, c * VECTOR_STEP);
        if (!isLandPixel(view, px, py)) continue;
        const gridCol = (view.lons[px] - GRID.lonMin) / GRID.dLon;
        u[r * cols + c] = sampleAt(uGrid, gridRow, gridCol);
        v[r * cols + c] = sampleAt(vGrid, gridRow, gridCol);
      }
    }
    this.vectors = { u, v, cols, rows };
  }

  private start(): void {
    if (!this.enabled || !this.view || this.reducedMotion) return;
    this.canvas.classList.remove('is-hidden');
    if (!this.frameId) this.frameId = requestAnimationFrame(this.frame);
  }

  private frame = (): void => {
    this.frameId = requestAnimationFrame(this.frame);
    const view = this.view;
    const vec = this.vectors;
    if (!view || !vec) return;
    const ctx = this.ctx;
    const { x, y, age } = this.particles;

    // Fade old trails a little.
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = `rgba(0, 0, 0, ${view.zoom >= 9 ? FADE_TOWN : FADE_COUNTRY})`;
    ctx.fillRect(0, 0, view.width, view.height);
    ctx.globalCompositeOperation = 'source-over';

    ctx.beginPath();
    for (let i = 0; i < x.length; i++) {
      const c = Math.round(x[i] / VECTOR_STEP);
      const r = Math.round(y[i] / VECTOR_STEP);
      const k = r * vec.cols + c;
      const u = vec.u[k];
      const v = vec.v[k];
      if (age[i] > MAX_AGE || u !== u || v !== v) {
        this.respawn(i, false);
        continue;
      }
      const nx = x[i] + u * SPEED_SCALE;
      const ny = y[i] - v * SPEED_SCALE; // screen y grows downward
      ctx.moveTo(x[i], y[i]);
      ctx.lineTo(nx, ny);
      x[i] = nx;
      y[i] = ny;
      age[i]++;
      if (nx < 0 || ny < 0 || nx >= view.width || ny >= view.height) this.respawn(i, false);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    ctx.stroke();
  };

  // Put particle i at a random spot on land.
  private respawn(i: number, randomAge: boolean): void {
    const view = this.view!;
    const { x, y, age } = this.particles;
    for (let tries = 0; tries < 12; tries++) {
      const px = Math.random() * view.width;
      const py = Math.random() * view.height;
      if (isLandPixel(view, px, py)) {
        x[i] = px;
        y[i] = py;
        // Spread out ages at the start so particles don't all reset at once.
        age[i] = randomAge ? Math.floor(Math.random() * MAX_AGE) : 0;
        return;
      }
    }
    x[i] = -1; // no land found; this particle sits out until next time
    y[i] = -1;
    age[i] = MAX_AGE + 1;
  }
}
