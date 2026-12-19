// Paints the selected weather layer (ice risk, temperature, ...) as smooth
// colors over US land across all 50 states, plus state borders.

import type L from 'leaflet';
import { normalizeUsLon } from '../geo/usLand';
import {
  FORECAST_REGIONS,
  blendHours,
  sampleAtRegion,
} from '../weather/forecast';
import type { Forecast, GridRegion } from '../weather/forecast';
import { buildColorTable, toPosition } from '../weather/layers';
import type { LayerInfo } from '../weather/layers';
import { fitCanvas } from './view';
import type { ViewGeometry } from './view';

const SAMPLE_STEP = 4; // pixels between color samples
const MAX_REGION_CELLS = Math.max(...FORECAST_REGIONS.map((r) => r.rows * r.cols));

export class FieldCanvas {
  private canvases: [HTMLCanvasElement, HTMLCanvasElement];
  private front = 0;
  private colorTables = new Map<string, Uint8ClampedArray>();
  private lastLayerId = '';
  private drawnNw: L.LatLng | null = null;
  private drawnZoom: number | null = null;
  private following = false; // true while followMap() is moving the canvas
  // Reusable offscreen buffers avoid GC spikes during 48h timeline playback.
  private smallCanvas: HTMLCanvasElement;
  private smallCtx: CanvasRenderingContext2D;
  private blurCanvas: HTMLCanvasElement;
  private blurCtx: CanvasRenderingContext2D;
  private imageData: ImageData | null = null;
  private colLons = new Float64Array(0);
  private blendBuf = new Float32Array(MAX_REGION_CELLS);

  constructor(map: L.Map, paneName: string) {
    const pane = map.getPane(paneName)!;
    this.canvases = [makeCanvas(pane), makeCanvas(pane)];
    this.smallCanvas = document.createElement('canvas');
    this.smallCtx = this.smallCanvas.getContext('2d')!;
    this.blurCanvas = document.createElement('canvas');
    this.blurCtx = this.blurCanvas.getContext('2d')!;
  }

  /** Hide immediately when a hard reset is needed. */
  hide(): void {
    for (const c of this.canvases) c.classList.add('is-hidden', 'no-transition');
  }

  /**
   * Smoothly scale and position the active weather canvas in lockstep with
   * Leaflet's zoom animation so scroll/pinch zooming doesn't flash or jitter.
   */
  animateZoom(map: L.Map, ev: L.ZoomAnimEvent): void {
    if (!this.drawnNw || this.drawnZoom === null) return;
    const active = this.canvases[this.front];
    if (active.classList.contains('is-hidden')) return;

    const scale = map.getZoomScale(ev.zoom, this.drawnZoom);
    const newCenterPx = map.project(ev.center, ev.zoom);
    const halfSize = map.getSize().divideBy(2);
    const newNwContainerPt = map
      .project(this.drawnNw, ev.zoom)
      .subtract(newCenterPx)
      .add(halfSize);
    const newLayerPt = newNwContainerPt.add(map.containerPointToLayerPoint([0, 0]));

    active.classList.remove('no-transition');
    active.style.transform =
      `translate3d(${newLayerPt.x}px, ${newLayerPt.y}px, 0) scale(${scale})`;

    // Gently fade if zoomed very far from the rendered resolution so strokes don't look chunky.
    if (Math.abs(ev.zoom - this.drawnZoom) >= 2) {
      active.classList.add('is-zoom-faded');
    }
  }

  /**
   * Keep the colors glued to the map on every frame of a fly-to or a pinch.
   * Leaflet only sends "zoomanim" for button/wheel zooms, so without this the
   * old country picture would sit frozen on screen while the map flew past it.
   * The picture also fades out as the zoom moves away from what it was drawn
   * for; draw() fades the fresh one in on arrival.
   */
  followMap(map: L.Map): void {
    if (!this.drawnNw || this.drawnZoom === null) return;
    const active = this.canvases[this.front];
    if (active.classList.contains('is-hidden')) return;

    const zoom = map.getZoom();
    const levelsAway = Math.abs(zoom - this.drawnZoom);
    const fade = Math.max(0, Math.min(1, 1 - (levelsAway - 1) / 2));
    this.following = true;
    active.classList.add('no-transition');
    active.style.setProperty('--fly-fade', fade.toFixed(3));
    if (fade === 0) return; // Invisible, so don't bother scaling a huge picture.

    const at = map.project(this.drawnNw, zoom).subtract(map.getPixelOrigin());
    active.style.transform =
      `translate3d(${at.x}px, ${at.y}px, 0) scale(${map.getZoomScale(zoom, this.drawnZoom)})`;
  }

  draw(view: ViewGeometry, fc: Forecast, layer: LayerInfo, hour: number): void {
    const arriving = this.following;
    this.following = false;
    const switchingLayer = this.lastLayerId !== '' && this.lastLayerId !== layer.id;
    this.lastLayerId = layer.id;
    this.drawnNw = view.nw;
    this.drawnZoom = view.zoom;

    if (switchingLayer) this.front = 1 - this.front;
    const canvas = this.canvases[this.front];
    const other = this.canvases[1 - this.front];

    canvas.classList.add('no-transition');
    canvas.classList.remove('is-zoom-faded');
    fitCanvas(canvas, view);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);

    const { canvas: small, primaryRegion } = this.paintSmall(view, fc, layer, hour);

    // Blur once onto a reusable padded offscreen canvas, then stamp inside US
    // and Canada separately so overlapping border edges never cancel out under
    // evenodd clipping and viewport edges never fade to transparent black.
    const pxPerDegree = view.width / Math.max(0.0001, view.lons[view.width - 1] - view.lons[0]);
    const blurPx = Math.min(24, pxPerDegree * primaryRegion.dLon * 0.3);
    const pad = Math.ceil(blurPx);
    const drawW = small.width * SAMPLE_STEP;
    const drawH = small.height * SAMPLE_STEP;
    const bw = view.width + pad * 2;
    const bh = view.height + pad * 2;

    if (this.blurCanvas.width !== bw || this.blurCanvas.height !== bh) {
      this.blurCanvas.width = bw;
      this.blurCanvas.height = bh;
    } else {
      this.blurCtx.clearRect(0, 0, bw, bh);
    }
    this.blurCtx.imageSmoothingEnabled = true;
    this.blurCtx.imageSmoothingQuality = 'high';
    if (blurPx >= 1) this.blurCtx.filter = `blur(${blurPx.toFixed(1)}px)`;
    this.blurCtx.drawImage(small, pad, pad, drawW, drawH);
    if (pad > 0) {
      // Extend edge strips into the blur padding so screen edges stay solid.
      this.blurCtx.drawImage(small, 0, 0, 1, small.height, 0, pad, pad, drawH);
      this.blurCtx.drawImage(small, small.width - 1, 0, 1, small.height, pad + drawW, pad, pad, drawH);
      this.blurCtx.drawImage(small, 0, 0, small.width, 1, pad, 0, drawW, pad);
      this.blurCtx.drawImage(small, 0, small.height - 1, small.width, 1, pad, pad + drawH, drawW, pad);
    }
    this.blurCtx.filter = 'none';

    ctx.save();
    ctx.clip(view.canadaLand, 'evenodd');
    ctx.drawImage(this.blurCanvas, pad, pad, view.width, view.height, 0, 0, view.width, view.height);
    ctx.restore();

    ctx.save();
    ctx.clip(view.usLand, 'evenodd');
    ctx.drawImage(this.blurCanvas, pad, pad, view.width, view.height, 0, 0, view.width, view.height);
    ctx.restore();

    if (view.zoom < 10) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 0.8;
      ctx.stroke(view.borders);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.lineWidth = 1;
      ctx.stroke(view.usLand);
      ctx.stroke(view.canadaLand);
    }

    if (switchingLayer) {
      // Commit the fresh transform immediately while letting opacity crossfade.
      void canvas.offsetWidth;
      canvas.classList.remove('no-transition', 'is-hidden');
      other.classList.remove('no-transition');
      other.classList.add('is-hidden');
    } else if (arriving) {
      // End of a fly-to or pinch: fade the new colors in from where they faded to.
      canvas.classList.remove('is-hidden');
      other.classList.add('is-hidden', 'no-transition');
      void canvas.offsetWidth;
      canvas.classList.remove('no-transition');
    } else {
      canvas.classList.add('no-transition');
      canvas.classList.remove('is-hidden');
      other.classList.add('is-hidden', 'no-transition');
      requestAnimationFrame(() => {
        canvas.classList.remove('no-transition');
        other.classList.remove('no-transition');
      });
    }
    for (const c of this.canvases) c.style.removeProperty('--fly-fade');
  }

  private paintSmall(
    view: ViewGeometry,
    fc: Forecast,
    layer: LayerInfo,
    hour: number
  ): { canvas: HTMLCanvasElement; primaryRegion: GridRegion } {
    const cols = Math.ceil(view.width / SAMPLE_STEP);
    const rows = Math.ceil(view.height / SAMPLE_STEP);
    const table = this.colorTable(layer);

    if (this.colLons.length !== cols) {
      this.colLons = new Float64Array(cols);
    }
    let viewLonMin = Infinity;
    let viewLonMax = -Infinity;
    for (let x = 0; x < cols; x++) {
      const lon = normalizeUsLon(view.lons[Math.min(view.width - 1, x * SAMPLE_STEP)]);
      this.colLons[x] = lon;
      if (lon < viewLonMin) viewLonMin = lon;
      if (lon > viewLonMax) viewLonMax = lon;
    }
    const viewLatMin = view.lats[view.height - 1];
    const viewLatMax = view.lats[0];

    const visibleRegions = fc.regions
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
        values: blendHours(r[layer.field], hour, this.blendBuf.subarray(0, r.region.rows * r.region.cols)).slice(),
      }));

    if (!this.imageData || this.imageData.width !== cols || this.imageData.height !== rows) {
      this.smallCanvas.width = cols;
      this.smallCanvas.height = rows;
      this.imageData = this.smallCtx.createImageData(cols, rows);
    }
    const out = this.imageData.data;
    out.fill(0);

    for (let y = 0; y < rows; y++) {
      const lat = view.lats[Math.min(view.height - 1, y * SAMPLE_STEP)];
      for (const vr of visibleRegions) {
        const g = vr.region;
        const gridRow = (lat - g.latMin) / g.dLat;
        if (gridRow < -1 || gridRow > g.rows) continue;
        for (let x = 0; x < cols; x++) {
          const gridCol = (this.colLons[x] - g.lonMin) / g.dLon;
          if (gridCol < -1 || gridCol > g.cols) continue;
          const v = sampleAtRegion(vr.values, g.rows, g.cols, gridRow, gridCol);
          if (v !== v) continue;
          const i = Math.round(toPosition(layer, v) * 255);
          const o = (y * cols + x) * 4;
          out[o] = table[i * 4];
          out[o + 1] = table[i * 4 + 1];
          out[o + 2] = table[i * 4 + 2];
          out[o + 3] = table[i * 4 + 3];
        }
      }
    }

    // Dilate valid edge colors a few pixels into surrounding empty ocean cells
    // so blurring never fades colors dark/transparent along coastlines.
    dilateColors(out, cols, rows, 4);

    this.smallCtx.putImageData(this.imageData, 0, 0);
    return {
      canvas: this.smallCanvas,
      primaryRegion: visibleRegions[visibleRegions.length - 1]?.region ?? FORECAST_REGIONS[FORECAST_REGIONS.length - 1],
    };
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
  canvas.className = 'map-canvas field-canvas leaflet-zoom-animated is-hidden';
  pane.appendChild(canvas);
  return canvas;
}

/**
 * Expand colored pixels outward into adjacent transparent pixels so Gaussian
 * blurring produces full-strength color right up to clipped coastline edges.
 */
function dilateColors(data: Uint8ClampedArray, cols: number, rows: number, passes: number): void {
  const copy = new Uint8ClampedArray(data.length);
  for (let pass = 0; pass < passes; pass++) {
    copy.set(data);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const o = (y * cols + x) * 4;
        if (copy[o + 3] > 0) continue;
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        if (x > 0) {
          const l = o - 4;
          if (copy[l + 3] > 0) { r += copy[l]; g += copy[l + 1]; b += copy[l + 2]; a += copy[l + 3]; n++; }
        }
        if (x < cols - 1) {
          const ri = o + 4;
          if (copy[ri + 3] > 0) { r += copy[ri]; g += copy[ri + 1]; b += copy[ri + 2]; a += copy[ri + 3]; n++; }
        }
        if (y > 0) {
          const u = o - cols * 4;
          if (copy[u + 3] > 0) { r += copy[u]; g += copy[u + 1]; b += copy[u + 2]; a += copy[u + 3]; n++; }
        }
        if (y < rows - 1) {
          const d = o + cols * 4;
          if (copy[d + 3] > 0) { r += copy[d]; g += copy[d + 1]; b += copy[d + 2]; a += copy[d + 3]; n++; }
        }
        if (n > 0) {
          data[o] = Math.round(r / n);
          data[o + 1] = Math.round(g / n);
          data[o + 2] = Math.round(b / n);
          data[o + 3] = Math.round(a / n);
        }
      }
    }
  }
}
