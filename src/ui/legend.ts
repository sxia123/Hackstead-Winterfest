// The color key at the bottom: what each color means for the current layer.

import { getElement } from './dom';
import { tempFToC } from './units';
import type { UnitSystem } from './units';
import { cssGradient, toPosition } from '../weather/layers';
import type { LayerInfo } from '../weather/layers';

const title = getElement('legend-title', HTMLDivElement);
const bar = getElement('legend-bar', HTMLDivElement);
const ticks = getElement('legend-ticks', HTMLDivElement);

export function renderLegend(layer: LayerInfo, units: UnitSystem = 'us'): void {
  title.textContent = formatLegendTitle(layer, units);
  bar.style.background = cssGradient(layer);
  ticks.replaceChildren(
    ...layer.ticks.map((tick) => {
      const span = document.createElement('span');
      span.textContent = formatTickLabel(layer, tick.value, tick.label, units);
      const pct = toPosition(layer, tick.value) * 100;
      span.style.left = `${pct}%`;
      return span;
    })
  );
}

function formatLegendTitle(layer: LayerInfo, units: UnitSystem): string {
  if (units === 'us') return layer.title;
  if (layer.id === 'temp') return 'Air temperature (°C)';
  if (layer.id === 'snow') return 'New snow from now (cm)';
  if (layer.id === 'depth') return 'Snow on the ground (cm)';
  return layer.title;
}

function formatTickLabel(
  layer: LayerInfo,
  value: number,
  usLabel: string,
  units: UnitSystem
): string {
  if (units === 'us') return usLabel;
  if (layer.id === 'temp') return `${Math.round(tempFToC(value))}°`;
  if (layer.id === 'snow' || layer.id === 'depth') {
    const cm = value * 2.54;
    if (cm >= 100) return `${(cm / 100).toFixed(1)}m`;
    return cm < 5 ? `${cm.toFixed(0)}cm` : `${Math.round(cm)}cm`;
  }
  return usLabel;
}
