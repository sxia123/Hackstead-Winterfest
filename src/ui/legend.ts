// The color key at the bottom: what each color means for the current layer.

import { getElement } from './dom';
import { cssGradient, toPosition } from '../weather/layers';
import type { LayerInfo } from '../weather/layers';

const title = getElement('legend-title', HTMLDivElement);
const bar = getElement('legend-bar', HTMLDivElement);
const ticks = getElement('legend-ticks', HTMLDivElement);

export function renderLegend(layer: LayerInfo): void {
  title.textContent = layer.title;
  bar.style.background = cssGradient(layer);
  ticks.replaceChildren(
    ...layer.ticks.map((tick) => {
      const span = document.createElement('span');
      span.textContent = tick.label;
      const pct = toPosition(layer, tick.value) * 100;
      span.style.left = `${pct}%`;
      return span;
    })
  );
}
