// Falling snow: soft white flakes drift down wherever the forecast says
// snow is falling at the chosen hour, and short ice-blue streaks show where
// freezing rain is expected. Heavier snow = more flakes.
//
// How it works:
// 1. Split the screen into small squares and look up how hard it is
//    snowing (and whether freezing rain is falling) in each one.
// 2. Keep a pool of particles. Each one starts in a random snowy square
//    (heavier squares get picked more often), falls for a few seconds with
//    a gentle side-to-side sway, fades out, and starts again somewhere else.
// 3. If nothing is falling on screen, the animation stops to save battery.

import type L from 'leaflet';
import { normalizeUsLon } from '../geo/usLand';
import { blendHours, sampleAtRegion } from '../weather/forecast';
import type { Forecast } from '../weather/forecast';
import { fitCanvas, isLandPixel } from './view';
import type { ViewGeometry } from './view';

const CELL = 12; // pixels per square when looking up snow amounts
const LIGHTEST_SNOW_IN = 0.01; // inches per hour: less than this shows nothing
const HEAVY_SNOW_IN = 0.5; // inches per hour that gets the most flakes
const FREEZING_MIN = 0.3; // blended freezing-rain value that counts as "yes"
const FADE_FRAMES = 20; // frames to fade a flake in and out

// Where to start new particles: square indexes and a running total of how
// strongly each square should be picked ("weighted random choice").
interface SpawnTable {
  cells: Int32Array;
  cumulative: Float32Array;
  total: number;
}

export class SnowCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private view: ViewGeometry | null = null;
  private cols = 0;
  private snowSpawn: SpawnTable = emptyTable();
  private iceSpawn: SpawnTable = emptyTable();
  // Particle pool. kind: 0 = snowflake, 1 = freezing rain streak.
  private p = {
    x: new Float32Array(0),
    y: new Float32Array(0),
    speed: new Float32Array(0),
    size: new Uint8Array(0), // 0, 1 or 2 (small, medium, large)
    phase: new Float32Array(0),
    age: new Uint16Array(0),
    life: new Uint16Array(0),
    kind: new Uint8Array(0),
  };
  private snowCount = 0;
  private iceCount = 0;
  private sizeScale = 1;
  private sprites: HTMLCanvasElement[] = [];
  private frameId = 0;
  private enabled = true;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(map: L.Map, paneName: string) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'map-canvas snow-canvas is-hidden';
    map.getPane(paneName)!.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.start();
    else this.stop();
  }

  /** Stop animating and fade out gently, e.g. while the map is zooming. */
  stop(): void {
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.canvas.classList.remove('no-transition');
    this.canvas.classList.add('is-hidden');
  }

  /** New map view: resize, size the particle pool, restart. */
  setView(view: ViewGeometry, fc: Forecast, hour: number): void {
    this.view = view;
    fitCanvas(this.canvas, view);
    this.ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);

    // Zoomed in, flakes look bigger and closer, and we need fewer of them.
    this.sizeScale = Math.min(2.2, Math.max(0.8, 0.8 + (view.zoom - 4) * 0.18));
    this.sprites = [1, 1.6, 2.3].map((r) => makeFlakeSprite(r * this.sizeScale, view.dpr));

    const cap = view.width < 700 ? 900 : 2200;
    const zoomFactor = Math.min(1, Math.max(0.35, 1 - (view.zoom - 6) * 0.08));
    const capacity = Math.round(cap * zoomFactor);
    this.p = {
      x: new Float32Array(capacity),
      y: new Float32Array(capacity),
      speed: new Float32Array(capacity),
      size: new Uint8Array(capacity),
      phase: new Float32Array(capacity),
      age: new Uint16Array(capacity),
      life: new Uint16Array(capacity),
      kind: new Uint8Array(capacity),
    };
    this.updateSnow(fc, hour);
    for (let i = 0; i < capacity; i++) this.respawn(i, true);
    this.start();
  }

  /** New hour on the timeline: look up where it's snowing across visible regions. */
  updateSnow(fc: Forecast, hour: number): void {
    const view = this.view;
    if (!view) return;
    const cols = Math.ceil(view.width / CELL);
    const rows = Math.ceil(view.height / CELL);
    this.cols = cols;

    const viewLatMin = view.lats[view.height - 1];
    const viewLatMax = view.lats[0];
    const viewLonMin = normalizeUsLon(view.lons[0]);
    const viewLonMax = normalizeUsLon(view.lons[view.width - 1]);
    const iceHour = Math.round(hour);

    const regions = fc.regions
      .filter((r) => {
        const g = r.region;
        return (
          viewLatMax >= g.latMin - g.dLat &&
          viewLatMin <= g.latMax + g.dLat &&
          viewLonMax >= g.lonMin - g.dLon &&
          viewLonMin <= g.lonMax + g.dLon
        );
      })
      .map((r) => ({
        region: r.region,
        snowGrid: blendHours(r.snowIn, hour),
        iceGrid: blendHours(r.freezingRain, iceHour),
      }));

    const snowCells: number[] = [];
    const snowWeights: number[] = [];
    const iceCells: number[] = [];
    const iceWeights: number[] = [];
    let snowSum = 0;
    let iceSum = 0;
    for (let r = 0; r < rows; r++) {
      const py = Math.min(view.height - 1, r * CELL + CELL / 2);
      const lat = view.lats[py];
      for (let c = 0; c < cols; c++) {
        const px = Math.min(view.width - 1, c * CELL + CELL / 2);
        if (!isLandPixel(view, px, py)) continue;
        const lon = normalizeUsLon(view.lons[px]);

        let freezing = NaN;
        let rate = NaN;
        for (const reg of regions) {
          const g = reg.region;
          const fr = (lat - g.latMin) / g.dLat;
          const fcCol = (lon - g.lonMin) / g.dLon;
          if (fr < 0 || fcCol < 0 || fr > g.rows - 1 || fcCol > g.cols - 1) continue;
          const f = sampleAtRegion(reg.iceGrid, g.rows, g.cols, fr, fcCol);
          const s = sampleAtRegion(reg.snowGrid, g.rows, g.cols, fr, fcCol);
          if (f === f || s === s) {
            freezing = f;
            rate = s;
            break;
          }
        }

        if (freezing >= FREEZING_MIN) {
          iceCells.push(r * cols + c);
          iceWeights.push(freezing);
          iceSum += freezing;
          continue; // freezing rain wins over snow in the same square
        }
        if (!(rate >= LIGHTEST_SNOW_IN)) continue; // also skips NaN
        const strength = Math.min(1, Math.sqrt(rate / HEAVY_SNOW_IN));
        snowCells.push(r * cols + c);
        snowWeights.push(strength);
        snowSum += strength;
      }
    }
    this.snowSpawn = makeTable(snowCells, snowWeights);
    this.iceSpawn = makeTable(iceCells, iceWeights);

    // Particle count follows how much of the screen has snow (and how hard),
    // so a snowy area looks equally dense whether it's big or small.
    const totalCells = cols * rows;
    const capacity = this.p.x.length;
    this.iceCount = Math.round(capacity * Math.min(0.5, (iceSum / totalCells) * 1.2));
    this.snowCount = Math.min(
      capacity - this.iceCount,
      Math.round(capacity * Math.min(1, snowSum / totalCells))
    );
    // Particles that switched role (snow <-> freezing rain) start over.
    const kind = this.p.kind;
    for (let i = 0; i < this.snowCount + this.iceCount; i++) {
      if ((kind[i] === 1) !== i >= this.snowCount) this.respawn(i, true);
    }

    if (this.snowCount + this.iceCount === 0) {
      // Nothing falling here at this hour: stop drawing.
      this.ctx.clearRect(0, 0, view.width, view.height);
      this.stop();
    } else {
      this.start();
    }
  }

  private start(): void {
    if (!this.enabled || !this.view) return;
    if (this.snowCount + this.iceCount === 0) return;
    this.canvas.classList.remove('is-hidden');
    requestAnimationFrame(() => this.canvas.classList.remove('no-transition'));
    if (this.reducedMotion) {
      this.drawFrame(false); // one still picture, no movement
      return;
    }
    if (!this.frameId) this.frameId = requestAnimationFrame(this.frame);
  }

  private frame = (): void => {
    this.frameId = requestAnimationFrame(this.frame);
    this.drawFrame(true);
  };

  private drawFrame(move: boolean): void {
    const view = this.view;
    if (!view) return;
    const ctx = this.ctx;
    const { x, y, speed, size, phase, age, life, kind } = this.p;
    ctx.clearRect(0, 0, view.width, view.height);
    const active = this.snowCount + this.iceCount;

    // Snowflakes: a pre-drawn soft dot, faded in and out over its life.
    for (let i = 0; i < active; i++) {
      if (move) {
        age[i]++;
        const swayX = Math.sin(phase[i] + age[i] * 0.05) * 0.35 * this.sizeScale;
        x[i] += kind[i] === 1 ? speed[i] * 0.35 : swayX;
        y[i] += speed[i];
        if (
          age[i] >= life[i] ||
          x[i] < 0 || y[i] < 0 || x[i] >= view.width || y[i] >= view.height ||
          !isLandPixel(view, x[i], y[i])
        ) {
          this.respawn(i, false);
          continue;
        }
      }
      if (kind[i] !== 0 || y[i] < 0) continue;
      const fade = Math.min(1, age[i] / FADE_FRAMES, (life[i] - age[i]) / FADE_FRAMES);
      const sprite = this.sprites[size[i]];
      const half = sprite.width / view.dpr / 2;
      ctx.globalAlpha = 0.25 + 0.65 * fade * (0.6 + size[i] * 0.2);
      ctx.drawImage(sprite, x[i] - half, y[i] - half, half * 2, half * 2);
    }
    ctx.globalAlpha = 1;

    // Freezing rain: short slanted ice-blue streaks, drawn as one path.
    if (this.iceCount > 0) {
      ctx.beginPath();
      for (let i = 0; i < active; i++) {
        if (kind[i] !== 1 || y[i] < 0) continue;
        const len = 5 * this.sizeScale;
        ctx.moveTo(x[i], y[i]);
        ctx.lineTo(x[i] - len * 0.35, y[i] - len);
      }
      ctx.strokeStyle = 'rgba(150, 230, 255, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }

  // Start particle i again in a random snowy (or icy) square.
  private respawn(i: number, randomAge: boolean): void {
    const view = this.view!;
    const p = this.p;
    const isIce = i >= this.snowCount; // the last few particles are freezing rain
    const table = isIce ? this.iceSpawn : this.snowSpawn;
    p.y[i] = -1; // "parked" until a spot is found
    if (table.total <= 0) return;
    for (let tries = 0; tries < 4; tries++) {
      const cell = pickCell(table);
      const px = (cell % this.cols) * CELL + Math.random() * CELL;
      const py = Math.floor(cell / this.cols) * CELL + Math.random() * CELL;
      if (px >= view.width || py >= view.height || !isLandPixel(view, px, py)) continue;
      p.x[i] = px;
      p.y[i] = py;
      p.kind[i] = isIce ? 1 : 0;
      p.size[i] = Math.random() < 0.55 ? 0 : Math.random() < 0.7 ? 1 : 2;
      // Big (closer) flakes fall a little faster; freezing rain falls fast.
      p.speed[i] = isIce
        ? (2.2 + Math.random() * 1.2) * this.sizeScale
        : (0.25 + 0.2 * p.size[i] + Math.random() * 0.3) * this.sizeScale;
      p.phase[i] = Math.random() * Math.PI * 2;
      p.life[i] = isIce ? 18 + Math.floor(Math.random() * 14) : 90 + Math.floor(Math.random() * 110);
      // Spread ages at the start so flakes don't all appear at once.
      p.age[i] = randomAge ? Math.floor(Math.random() * p.life[i]) : 0;
      return;
    }
  }
}

function emptyTable(): SpawnTable {
  return { cells: new Int32Array(0), cumulative: new Float32Array(0), total: 0 };
}

function makeTable(cells: number[], weights: number[]): SpawnTable {
  const cumulative = new Float32Array(weights.length);
  let total = 0;
  weights.forEach((w, k) => {
    total += w;
    cumulative[k] = total;
  });
  return { cells: Int32Array.from(cells), cumulative, total };
}

/** Weighted random choice with a binary search over the running totals. */
function pickCell(table: SpawnTable): number {
  const target = Math.random() * table.total;
  let lo = 0;
  let hi = table.cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (table.cumulative[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return table.cells[lo];
}

/** A small soft white dot, drawn once and reused for every flake. */
function makeFlakeSprite(radius: number, dpr: number): HTMLCanvasElement {
  const r = radius * dpr;
  const sizePx = Math.ceil(r * 4);
  const canvas = document.createElement('canvas');
  canvas.width = sizePx;
  canvas.height = sizePx;
  const ctx = canvas.getContext('2d')!;
  const c = sizePx / 2;
  const glow = ctx.createRadialGradient(c, c, 0, c, c, c);
  glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
  glow.addColorStop(0.35, 'rgba(255, 255, 255, 0.9)');
  glow.addColorStop(0.55, 'rgba(225, 240, 255, 0.35)');
  glow.addColorStop(1, 'rgba(225, 240, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, sizePx, sizePx);
  return canvas;
}
