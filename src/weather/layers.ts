// The map layers people can switch between, with their color scales and
// legend text. Colors are picked so each step is visible on a dark map.

import type { ForecastField } from './forecast';
import { HIGH_AT, MEDIUM_AT, RISK_LEVELS } from './risk';

export type LayerId = 'ice' | 'snow' | 'depth' | 'temp';

type RGBA = [number, number, number, number]; // alpha 0..1

export interface LayerInfo {
  id: LayerId;
  label: string; // button text
  title: string; // legend title
  field: ForecastField; // which forecast values to color
  // 'sqrt' stretches the low end of the scale (for snow: 1" and 2" look
  // different, while 20" and 21" don't need to). Default is 'linear'.
  scale?: 'linear' | 'sqrt';
  min: number;
  max: number;
  stops: [value: number, color: RGBA][];
  ticks: { value: number; label: string }[]; // labels under the legend bar
}

export const LAYERS: Record<LayerId, LayerInfo> = {
  ice: {
    id: 'ice',
    label: 'Ice risk',
    title: 'Chance of icy roads',
    field: 'iceRisk',
    min: 0,
    max: 1,
    stops: [
      [0, hex(RISK_LEVELS.low.color, 0.55)],
      [MEDIUM_AT - 0.03, hex(RISK_LEVELS.low.color, 0.75)],
      [MEDIUM_AT + 0.02, hex(RISK_LEVELS.medium.color, 0.85)],
      [HIGH_AT - 0.03, hex('#f08a3c', 0.9)],
      [HIGH_AT + 0.02, hex(RISK_LEVELS.high.color, 0.92)],
      [1, hex('#b3246d', 0.95)],
    ],
    ticks: [
      { value: MEDIUM_AT / 2, label: 'Low' },
      { value: (MEDIUM_AT + HIGH_AT) / 2, label: 'Medium' },
      { value: (HIGH_AT + 1) / 2, label: 'High' },
    ],
  },
  temp: {
    id: 'temp',
    label: 'Temperature',
    title: 'Air temperature (°F)',
    field: 'tempF',
    min: -20,
    max: 105,
    stops: [
      [-20, hex('#7c3aed', 0.86)],
      [-5, hex('#4f46e5', 0.86)],
      [10, hex('#2563eb', 0.86)],
      [22, hex('#0284c7', 0.86)],
      [32, hex('#0ea5e9', 0.85)],
      [40, hex('#14b8a6', 0.84)],
      [50, hex('#22c55e', 0.84)],
      [62, hex('#84cc16', 0.84)],
      [72, hex('#eab308', 0.85)],
      [82, hex('#f97316', 0.86)],
      [94, hex('#ef4444', 0.88)],
      [105, hex('#991b1b', 0.9)],
    ],
    ticks: [
      { value: 0, label: '0°' },
      { value: 32, label: '32°' },
      { value: 60, label: '60°' },
      { value: 90, label: '90°' },
    ],
  },
  snow: {
    id: 'snow',
    label: 'New snow',
    title: 'New snow from now (inches)',
    field: 'snowTotalIn',
    scale: 'sqrt', // spreads out the small amounts most places get
    min: 0,
    max: 24,
    stops: [
      [0, [0, 0, 0, 0]],
      [0.05, hex('#a9dcff', 0)],
      [0.3, hex('#a9dcff', 0.6)],
      [1, hex('#6cb6f5', 0.75)],
      [3, hex('#3f7fe8', 0.82)],
      [6, hex('#6a4fe0', 0.88)],
      [12, hex('#b54fd0', 0.92)],
      [24, hex('#f3d9ff', 0.95)],
    ],
    ticks: [
      { value: 1, label: '1"' },
      { value: 3, label: '3"' },
      { value: 6, label: '6"' },
      { value: 12, label: '12"' },
      { value: 24, label: '24"' },
    ],
  },
  depth: {
    id: 'depth',
    label: 'On ground',
    title: 'Snow on the ground (inches)',
    field: 'snowDepthIn',
    scale: 'sqrt',
    min: 0,
    max: 48,
    stops: [
      [0, [0, 0, 0, 0]],
      [0.2, hex('#dceeff', 0)],
      [1, hex('#dceeff', 0.5)],
      [4, hex('#9cc8ff', 0.7)],
      [10, hex('#5c8cf0', 0.8)],
      [24, hex('#7a5ce0', 0.88)],
      [48, hex('#e7dcff', 0.92)],
    ],
    ticks: [
      { value: 1, label: '1"' },
      { value: 4, label: '4"' },
      { value: 12, label: '1 ft' },
      { value: 24, label: '2 ft' },
      { value: 48, label: '4 ft' },
    ],
  },
};

/**
 * A lookup table of 256 colors from min to max, so drawing a pixel is a
 * quick array read instead of working out the color each time.
 * Returns RGBA bytes: [r0, g0, b0, a0, r1, ...].
 */
export function buildColorTable(layer: LayerInfo): Uint8ClampedArray {
  const table = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const value = fromPosition(layer, i / 255);
    const [r, g, b, a] = colorAt(layer, value);
    table.set([r, g, b, a * 255], i * 4);
  }
  return table;
}

/** CSS gradient matching the color scale, for the legend bar. */
export function cssGradient(layer: LayerInfo): string {
  const parts = layer.stops.map(([value, [r, g, b, a]]) => {
    const pct = toPosition(layer, value) * 100;
    // Show faint colors stronger in the legend so they're readable.
    return `rgba(${r},${g},${b},${Math.max(a, 0.25)}) ${pct.toFixed(1)}%`;
  });
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

/**
 * Where a value sits along the color scale, from 0 (min) to 1 (max).
 * Used for the color table, the legend bar and the legend labels.
 */
export function toPosition(layer: LayerInfo, value: number): number {
  const f = layer.scale === 'sqrt' ? Math.sqrt : (v: number) => v;
  const t = (f(Math.max(layer.min, value)) - f(layer.min)) / (f(layer.max) - f(layer.min));
  return Math.min(1, Math.max(0, t));
}

/** The opposite of toPosition: the value at a spot along the scale. */
function fromPosition(layer: LayerInfo, t: number): number {
  if (layer.scale !== 'sqrt') return layer.min + t * (layer.max - layer.min);
  const lo = Math.sqrt(layer.min);
  const hi = Math.sqrt(layer.max);
  return (lo + t * (hi - lo)) ** 2;
}

function colorAt(layer: LayerInfo, value: number): RGBA {
  const stops = layer.stops;
  if (value <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [v1, c1] = stops[i];
    if (value <= v1) {
      const [v0, c0] = stops[i - 1];
      const t = (value - v0) / (v1 - v0);
      return [0, 1, 2, 3].map((k) => c0[k] + (c1[k] - c0[k]) * t) as RGBA;
    }
  }
  return stops[stops.length - 1][1];
}

function hex(color: string, alpha: number): RGBA {
  const n = parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}
