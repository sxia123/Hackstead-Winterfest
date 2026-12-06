// The map layers people can switch between, with their color scales and
// legend text. Colors are picked so each step is visible on a dark map.

import type { ForecastField } from './forecast';
import { HIGH_AT, MEDIUM_AT, RISK_LEVELS } from './risk';

export type LayerId = 'ice' | 'temp' | 'precip' | 'wind';

type RGBA = [number, number, number, number]; // alpha 0..1

export interface LayerInfo {
  id: LayerId;
  label: string; // button text
  title: string; // legend title
  field: ForecastField; // which forecast values to color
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
      [-20, hex('#9b6fd6', 0.85)],
      [0, hex('#5a6fe0', 0.85)],
      [20, hex('#3fa0e6', 0.85)],
      [32, hex('#a9e2f5', 0.9)], // freezing point stands out
      [33, hex('#6cc49a', 0.85)],
      [50, hex('#9ccf5a', 0.85)],
      [65, hex('#f0d050', 0.85)],
      [80, hex('#f3963c', 0.85)],
      [95, hex('#dc3c32', 0.88)],
      [105, hex('#962040', 0.9)],
    ],
    ticks: [
      { value: 0, label: '0°' },
      { value: 32, label: '32° freezing' },
      { value: 60, label: '60°' },
      { value: 90, label: '90°' },
    ],
  },
  precip: {
    id: 'precip',
    label: 'Rain & snow',
    title: 'Rain & snow (inches per hour)',
    field: 'precipIn',
    min: 0,
    max: 0.3,
    stops: [
      [0, [0, 0, 0, 0]],
      [0.003, hex('#6fb4f0', 0)],
      [0.006, hex('#6fb4f0', 0.6)],
      [0.03, hex('#3c78e6', 0.8)],
      [0.1, hex('#8c50dc', 0.9)],
      [0.3, hex('#e646b4', 0.95)],
    ],
    ticks: [
      { value: 0.01, label: 'Light' },
      { value: 0.1, label: 'Heavy' },
      { value: 0.28, label: '0.3"' },
    ],
  },
  wind: {
    id: 'wind',
    label: 'Wind',
    title: 'Wind speed (mph)',
    field: 'windMph',
    min: 0,
    max: 60,
    stops: [
      [0, hex('#2d468c', 0.75)],
      [8, hex('#328caa', 0.8)],
      [15, hex('#46b478', 0.82)],
      [25, hex('#dcd250', 0.85)],
      [35, hex('#f08c3c', 0.88)],
      [50, hex('#dc3c3c', 0.9)],
      [60, hex('#962a5a', 0.92)],
    ],
    ticks: [
      { value: 0, label: 'Calm' },
      { value: 20, label: '20' },
      { value: 40, label: '40' },
      { value: 60, label: '60 mph' },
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
    const value = layer.min + (i / 255) * (layer.max - layer.min);
    const [r, g, b, a] = colorAt(layer, value);
    table.set([r, g, b, a * 255], i * 4);
  }
  return table;
}

/** CSS gradient matching the color scale, for the legend bar. */
export function cssGradient(layer: LayerInfo): string {
  const parts = layer.stops.map(([value, [r, g, b, a]]) => {
    const pct = ((value - layer.min) / (layer.max - layer.min)) * 100;
    // Show faint colors stronger in the legend so they're readable.
    return `rgba(${r},${g},${b},${Math.max(a, 0.25)}) ${pct.toFixed(1)}%`;
  });
  return `linear-gradient(90deg, ${parts.join(', ')})`;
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
