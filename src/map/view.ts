// Screen geometry for the current map view, worked out once each time the
// map stops moving and shared by the color layer and the wind animation.

import L from 'leaflet';
import type { Position } from 'geojson';
import { canadaLandRings, stateBorderLines, usLandRings } from '../geo/usLand';

export interface ViewGeometry {
  width: number; // CSS pixels
  height: number;
  dpr: number; // device pixel ratio (2 on most phones), capped for speed
  origin: L.Point; // where the canvases sit inside Leaflet's moving pane
  zoom: number;
  nw: L.LatLng; // geographic top-left corner (for smooth zoom animation)
  lons: Float64Array; // longitude of each pixel column
  lats: Float64Array; // latitude of each pixel row
  usLand: Path2D; // 50 US states outline in screen pixels
  canadaLand: Path2D; // 13 Canadian provinces/territories outline in screen pixels
  land: Path2D; // combined outline for coastline stroking
  borders: Path2D; // state & province borders in screen pixels
  landMask: Uint8Array; // 1 where there's land, on a grid every MASK_STEP px
  maskCols: number;
  landFraction: number; // share of the screen that is land (0..1)
}

export const MASK_STEP = 4;

// Reusable offscreen canvas for the land hit-test mask (avoids reallocating on every pan/zoom).
let maskCanvas: HTMLCanvasElement | null = null;
let maskCtx: CanvasRenderingContext2D | null = null;

export function computeView(map: L.Map): ViewGeometry {
  const size = map.getSize();
  const width = size.x;
  const height = size.y;

  // The map uses the Web Mercator projection, where longitude depends only
  // on the x position and latitude only on the y position. So one list per
  // axis is enough to know the lat/lon of every pixel.
  const lons = new Float64Array(width);
  for (let x = 0; x < width; x++) lons[x] = map.containerPointToLatLng([x + 0.5, 0]).lng;
  const lats = new Float64Array(height);
  for (let y = 0; y < height; y++) lats[y] = map.containerPointToLatLng([0, y + 0.5]).lat;

  const project = (p: Position) => map.latLngToContainerPoint([p[1], p[0]]);
  const usLand = tracePath(usLandRings, project, true);
  const canadaLand = tracePath(canadaLandRings, project, true);
  const land = new Path2D();
  land.addPath(usLand);
  land.addPath(canadaLand);
  const borders = tracePath(stateBorderLines, project, false);

  // Small black/white picture of where land is, for quick "is this pixel
  // on land?" checks in the snow animation. Filling US and Canada separately
  // prevents evenodd overlap holes along the shared border.
  const maskCols = Math.ceil(width / MASK_STEP);
  const maskRows = Math.ceil(height / MASK_STEP);
  if (!maskCanvas || !maskCtx) {
    maskCanvas = document.createElement('canvas');
    maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true })!;
  }
  if (maskCanvas.width !== maskCols || maskCanvas.height !== maskRows) {
    maskCanvas.width = maskCols;
    maskCanvas.height = maskRows;
  } else {
    maskCtx.setTransform(1, 0, 0, 1, 0, 0);
    maskCtx.clearRect(0, 0, maskCols, maskRows);
  }
  maskCtx.scale(1 / MASK_STEP, 1 / MASK_STEP);
  maskCtx.fill(usLand, 'evenodd');
  maskCtx.fill(canadaLand, 'evenodd');
  const pixels = maskCtx.getImageData(0, 0, maskCols, maskRows).data;
  const landMask = new Uint8Array(maskCols * maskRows);
  let landCount = 0;
  for (let i = 0; i < landMask.length; i++) {
    if (pixels[i * 4 + 3] > 127) {
      landMask[i] = 1;
      landCount++;
    }
  }

  return {
    width,
    height,
    dpr: Math.min(window.devicePixelRatio || 1, 2),
    origin: map.containerPointToLayerPoint([0, 0]),
    zoom: map.getZoom(),
    nw: map.containerPointToLatLng([0, 0]),
    lons,
    lats,
    usLand,
    canadaLand,
    land,
    borders,
    landMask,
    maskCols,
    landFraction: landCount / landMask.length,
  };
}

export function isLandPixel(view: ViewGeometry, x: number, y: number): boolean {
  const col = Math.floor(x / MASK_STEP);
  const row = Math.floor(y / MASK_STEP);
  return view.landMask[row * view.maskCols + col] === 1;
}

/** Size a canvas to the view and place it at the view's top-left corner. */
export function fitCanvas(canvas: HTMLCanvasElement, view: ViewGeometry): void {
  canvas.width = Math.round(view.width * view.dpr);
  canvas.height = Math.round(view.height * view.dpr);
  canvas.style.width = `${view.width}px`;
  canvas.style.height = `${view.height}px`;
  L.DomUtil.setPosition(canvas, view.origin);
}

// Turn lists of [lon, lat] points into a canvas path in screen pixels.
// Points less than half a pixel apart are skipped (they'd be invisible).
function tracePath(
  lines: Position[][],
  project: (p: Position) => L.Point,
  close: boolean
): Path2D {
  const path = new Path2D();
  for (const line of lines) {
    let lastX = NaN;
    let lastY = NaN;
    line.forEach((p, i) => {
      const { x, y } = project(p);
      if (i === 0) {
        path.moveTo(x, y);
      } else if (Math.abs(x - lastX) + Math.abs(y - lastY) > 0.25 || i === line.length - 1) {
        path.lineTo(x, y);
      } else {
        return;
      }
      lastX = x;
      lastY = y;
    });
    if (close) path.closePath();
  }
  return path;
}
