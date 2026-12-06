// Draws individual roads (from roads.ts) colored by ice risk for the hour
// picked on the timeline. Bridges count one level riskier, because they
// lose heat from above and below and freeze before other roads.

import L from 'leaflet';
import type { Road } from '../roads';
import { pointReport } from '../weather/forecast';
import type { Forecast } from '../weather/forecast';
import { RISK_LEVELS, raiseLevel, riskLevel } from '../weather/risk';
import type { RiskLevel } from '../weather/risk';

interface DrawnRoad {
  road: Road;
  line: L.Polyline;
  outline: L.Polyline; // dark edge so colors stand out on the map
  level: RiskLevel;
  reasons: string[];
}

export class RoadsLayer {
  private group = L.layerGroup();
  private drawn: DrawnRoad[] = [];

  constructor(map: L.Map) {
    this.group.addTo(map);
  }

  get count(): number {
    return this.drawn.length;
  }

  clear(): void {
    this.group.clearLayers();
    this.drawn = [];
  }

  show(roads: Road[], fc: Forecast, hour: number): void {
    this.clear();
    for (const road of roads) {
      const outline = L.polyline(road.points, {
        color: '#0b0f16',
        weight: road.isBridge ? 9 : 7,
        opacity: 0.55,
        interactive: false,
      });
      const line = L.polyline(road.points, {
        weight: road.isBridge ? 5.5 : 3.5,
        opacity: 0.95,
        className: 'road-line',
      });
      const item: DrawnRoad = { road, line, outline, level: 'low', reasons: [] };
      // The popup text is built when opened, so it matches the current hour.
      line.bindPopup(() => popupHtml(item), { className: 'dark-popup', maxWidth: 260 });
      outline.addTo(this.group);
      line.addTo(this.group);
      this.drawn.push(item);
    }
    this.recolor(fc, hour);
  }

  /** Update colors for a new timeline hour. */
  recolor(fc: Forecast, hour: number): RiskCounts {
    const counts: RiskCounts = { low: 0, medium: 0, high: 0 };
    for (const item of this.drawn) {
      const mid = item.road.points[Math.floor(item.road.points.length / 2)];
      const report = pointReport(fc, hour, mid[0], mid[1]);
      let level = riskLevel(report.iceRisk || 0);
      const reasons = [`Air temperature about ${Math.round(report.tempF)}°F`];
      if (report.freezingRain) reasons.push('Freezing rain forecast');
      else if (report.recentPrecipIn >= 0.005) reasons.push('Rain or snow in the last 3 hours');
      if (report.snowDepthIn >= 1) reasons.push(`About ${Math.round(report.snowDepthIn)} in of snow on the ground`);
      if (item.road.isBridge) {
        level = raiseLevel(level);
        reasons.push('Bridge: freezes before other roads');
      }
      item.level = level;
      item.reasons = reasons;
      item.line.setStyle({ color: RISK_LEVELS[level].color });
      counts[level]++;
    }
    return counts;
  }
}

export type RiskCounts = Record<RiskLevel, number>;

function popupHtml(item: DrawnRoad): string {
  const info = RISK_LEVELS[item.level];
  return `
    <div class="road-popup">
      <div class="road-popup__name">${escapeHtml(item.road.name)}</div>
      <div class="risk-badge risk-badge--${item.level}">${info.label} ice risk</div>
      <ul class="road-popup__reasons">
        ${item.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
      </ul>
      <div class="road-popup__meta">${escapeHtml(item.road.type.replace('_', ' '))} road · ${item.road.lanes} lane${item.road.lanes === 1 ? '' : 's'}</div>
    </div>`;
}

// Road names come from OpenStreetMap (anyone can edit it), so escape them
// before putting them into HTML.
export function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
