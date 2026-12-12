// Paints the selected weather layer (ice risk, temperature, ...) as smooth
// colors over US land, plus state borders.
//
// How: work out a color every 4 pixels into a small image, then stretch it
// to full size with smoothing (fast, and looks soft like a weather map),
// clipped to the land outline so oceans stay dark.
//
// Two canvases take turns so that switching layers can crossfade.

import type L from 'leaflet';
import { GRID, GRID_COLS, GRID_ROWS, blendHours, sampleAt } from '../weather/forecast';
import type { Forecast } from '../weather/forecast';
import { buildColorTable, toPosition } from '../weather/layers';
import type { LayerInfo } from '../weather/layers';
import { fitCanvas } from './view';
import type { ViewGeometry } from './view';

const SAMPLE_STEP = 4; // pixels between color samples

export class FieldCanvas {
  private canvases: [HTMLCanvasElement, HTMLCanvasElement];
  private front = 0; // which canvas is showing
  private colorTables = new Map<string, Uint8ClampedArray>();
  private lastLayerId = '';
  // Reusable offscreen buffers avoid GC spikes during 48h timeline playback.
  private smallCanvas: HTMLCanvasElement;
  private smallCtx: CanvasRenderingContext2D;
  private imageData: ImageData | null = null;
  private gridColBuf = new Float64Array(0);
  private blendBuf = new Float32Array(GRID_ROWS * GRID_COLS);

  constructor(map: L.Map, paneName: string) {
    const pane = map.getPane(paneName)!;
    this.canvases = [makeCanvas(pane), makeCanvas(pane)];
    this.smallCanvas = document.createElement('canvas');
    this.smallCtx = this.smallCanvas.getContext('2d')!;
  }

  /** Hide immediately while Leaflet animates a zoom (no 300ms trailing ghost). */
  hide(): void {
    for (const c of this.canvases) c.classList.add('is-hidden', 'no-transition');
  }

  draw(view: ViewGeometry, fc: Forecast, layer: LayerInfo, hour: number): void {
    const switchingLayer = this.lastLayerId !== '' && this.lastLayerId !== layer.id;
    this.lastLayerId = layer.id;

    // Crossfade: draw on the back canvas, then swap which one is visible.
    if (switchingLayer) this.front = 1 - this.front;
    const canvas = this.canvases[this.front];
    const other = this.canvases[1 - this.front];

    fitCanvas(canvas, view);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);

    const small = this.paintSmall(view, fc, layer, hour);

    // Stretch the small image to full size, only inside the land outline.
    ctx.save();
    ctx.clip(view.land, 'evenodd');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // The forecast grid is coarse (~170 km), so sharp color steps would
    // show its squares. A blur about a third of a grid square hides them.
    const pxPerDegree = view.width / Math.max(0.0001, view.lons[view.width - 1] - view.lons[0]);
    const blurPx = Math.min(24, pxPerDegree * GRID.dLon * 0.3);
    if (blurPx >= 1) ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
    ctx.drawImage(small, 0, 0, small.width * SAMPLE_STEP, small.height * SAMPLE_STEP);
    ctx.filter = 'none';
    ctx.restore();

    // Thin state borders and coastline outline at regional/country zoom (< 10).
    // At street zoom (>= 10), OSM tiles show exact coastlines and borders so
    // the coarse 1:10m us-atlas outline doesn't look offset.
    if (view.zoom < 10) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 0.8;
      ctx.stroke(view.borders);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.lineWidth = 1;
      ctx.stroke(view.land);
    }

    if (switchingLayer) {
      canvas.classList.remove('no-transition', 'is-hidden');
      other.classList.remove('no-transition');
      other.classList.add('is-hidden'); // CSS fades it out
    } else {
      canvas.classList.add('no-transition');
      canvas.classList.remove('is-hidden');
      other.classList.add('is-hidden', 'no-transition');
      requestAnimationFrame(() => {
        canvas.classList.remove('no-transition');
        other.classList.remove('no-transition');
      });
    }
  }

  private paintSmall(
    view: ViewGeometry,
    fc: Forecast,
    layer: LayerInfo,
    hour: number
  ): HTMLCanvasElement {
    const cols = Math.ceil(view.width / SAMPLE_STEP);
    const rows = Math.ceil(view.height / SAMPLE_STEP);
    const values = blendHours(fc[layer.field], hour, this.blendBuf);
    const table = this.colorTable(layer);

    if (this.gridColBuf.length !== cols) {
      this.gridColBuf = new Float64Array(cols);
    }
    const gridCol = this.gridColBuf;
    for (let x = 0; x < cols; x++) {
      const lon = view.lons[Math.min(view.width - 1, x * SAMPLE_STEP)];
      gridCol[x] = (lon - GRID.lonMin) / GRID.dLon;
    }

    if (!this.imageData || this.imageData.width !== cols || this.imageData.height !== rows) {
      this.smallCanvas.width = cols;
      this.smallCanvas.height = rows;
      this.imageData = this.smallCtx.createImageData(cols, rows);
    }
    const out = this.imageData.data;
    out.fill(0);
    for (let y = 0; y < rows; y++) {
      const lat = view.lats[Math.min(view.height - 1, y * SAMPLE_STEP)];
      const gridRow = (lat - GRID.latMin) / GRID.dLat;
      if (gridRow < -1 || gridRow > GRID_ROWS) continue;
      for (let x = 0; x < cols; x++) {
        if (gridCol[x] < -1 || gridCol[x] > GRID_COLS) continue;
        const v = sampleAt(values, gridRow, gridCol[x]);
        if (v !== v) continue; // NaN: no data, leave transparent
        const i = Math.round(toPosition(layer, v) * 255);
        const o = (y * cols + x) * 4;
        out[o] = table[i * 4];
        out[o + 1] = table[i * 4 + 1];
        out[o + 2] = table[i * 4 + 2];
        out[o + 3] = table[i * 4 + 3];
      }
    }

    this.smallCtx.putImageData(this.imageData, 0, 0);
    return this.smallCanvas;
  }

  private colorTable(layer: LayerInfo): Uint8ClampedArray {
    let table = this.colorTables.get(layer.id);
    if (!table) {
      table = buildColorTable(layer);
      this.colorTables.set(layer.id, table);
    }
    return table;
  }
}

function makeCanvas(pane: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.className = 'map-canvas field-canvas is-hidden';
  pane.appendChild(canvas);
  return canvas;
}
