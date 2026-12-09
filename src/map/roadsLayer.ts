// Draws individual roads (from roads.ts) colored by ice risk for the hour
// picked on the timeline, and computes each road's state-DOT salt rate and
// total salt estimate (using elevation lapse rate, bridges, and steep grades).

import L from 'leaflet';
import { stateCodeAt } from '../geo/usLand';
import type { Road } from '../roads';
import {
  STEEP_GRADE_PCT,
  adjustTempForElevation,
  roadGradePercent,
  roadLength,
} from '../weather/elevation';
import type { ElevationLookup } from '../weather/elevation';
import { pointReport } from '../weather/forecast';
import type { Forecast } from '../weather/forecast';
import { RISK_LEVELS, assessRoadRisk } from '../weather/risk';
import type { RiskLevel } from '../weather/risk';
import { escapeHtml, renderRoadBadgeHtml } from '../ui/roadBadge';
export { escapeHtml };
import { calculateSaltRate, getStateProcedure } from '../weather/saltCharts';
import type { SaltMethod, SaltRecommendation, StateProcedure } from '../weather/saltCharts';

const KM_PER_MILE = 1.609344;
const FEET_PER_METER = 3.28084;
const PRIORITY_TYPES = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link']);

const CLASS_WEIGHT: Record<string, number> = {
  motorway: 6,
  motorway_link: 5,
  trunk: 5,
  trunk_link: 4,
  primary: 4,
  primary_link: 3,
  secondary: 3,
  secondary_link: 2,
  tertiary: 2,
  tertiary_link: 1,
  unclassified: 1,
  residential: 1,
  living_street: 0,
};

export type RiskCounts = Record<RiskLevel, number>;

export interface RoadCalculation {
  road: Road;
  midLat: number;
  midLon: number;
  lengthMiles: number;
  lengthKm: number;
  laneMiles: number;
  laneKm: number;
  elevationFt: number | null;
  gradePct: number;
  isSteep: boolean;
  adjustedTempF: number;
  tempDeltaF: number;
  score: number;
  level: RiskLevel;
  priorityScore: number;
  reasons: string[];
  salt: SaltRecommendation;
  totalSaltLb: number;
  totalSaltKg: number;
}

export interface AreaSaltSummary {
  counts: RiskCounts;
  roadsCount: number;
  treatRoadCount: number;
  blendOnlyCount: number;
  totalLaneMiles: number;
  totalLaneKm: number;
  totalSaltLb: number;
  totalSaltKg: number;
  procedure: StateProcedure;
  method: SaltMethod;
  forecastTime: Date;
  items: RoadCalculation[];
}

interface DrawnRoad {
  road: Road;
  line: L.Polyline;
  outline: L.Polyline;
  midLat: number;
  midLon: number;
  lengthMiles: number;
  lengthKm: number;
  laneMiles: number;
  laneKm: number;
  roadElevM: number | null;
  gridElevM: number | null;
  gradePct: number;
  isSteep: boolean;
  calc: RoadCalculation | null;
  procedure: StateProcedure | null;
}

export class RoadsLayer {
  private map: L.Map;
  private group = L.layerGroup();
  private drawn: DrawnRoad[] = [];

  constructor(map: L.Map) {
    this.map = map;
    this.group.addTo(map);
  }

  get count(): number {
    return this.drawn.length;
  }

  clear(): void {
    this.group.clearLayers();
    this.drawn = [];
  }

  show(
    roads: Road[],
    fc: Forecast,
    hour: number,
    elevations: ElevationLookup | null,
    options: { method: SaltMethod; stateOverride?: string | null }
  ): AreaSaltSummary {
    this.clear();

    for (const road of roads) {
      if (road.points.length === 0) continue;
      const mid = road.points[Math.floor(road.points.length / 2)];
      const { miles } = roadLength(road.points);
      const km = miles * KM_PER_MILE;
      const laneMiles = miles * road.lanes;
      const laneKm = km * road.lanes;

      const start = road.points[0];
      const end = road.points[road.points.length - 1];
      const eStart = elevations?.elevationM(start[0], start[1]) ?? null;
      const eEnd = elevations?.elevationM(end[0], end[1]) ?? null;
      const roadElevM =
        eStart !== null && eEnd !== null ? (eStart + eEnd) / 2 : (eStart ?? eEnd);
      const gridElevM = elevations?.gridElevationM(mid[0], mid[1]) ?? null;
      const gradePct = elevations ? roadGradePercent(road, elevations) : 0;
      const isSteep = gradePct >= STEEP_GRADE_PCT;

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

      const item: DrawnRoad = {
        road,
        line,
        outline,
        midLat: mid[0],
        midLon: mid[1],
        lengthMiles: miles,
        lengthKm: km,
        laneMiles,
        laneKm,
        roadElevM,
        gridElevM,
        gradePct,
        isSteep,
        calc: null,
        procedure: null,
      };
      // Build popup HTML when opened so it reflects the current timeline hour & DOT chart.
      line.bindPopup(() => popupHtml(item), { className: 'dark-popup', maxWidth: 265 });
      outline.addTo(this.group);
      line.addTo(this.group);
      this.drawn.push(item);
    }

    return this.recalculate(fc, hour, options);
  }

  /** Recalculate ice risk, colors, and state-DOT salt totals for the active hour & method. */
  recalculate(
    fc: Forecast,
    hour: number,
    options: { method: SaltMethod; stateOverride?: string | null }
  ): AreaSaltSummary {
    const center = this.map.getCenter();
    const detectedState =
      options.stateOverride ||
      (this.drawn[0] ? stateCodeAt(this.drawn[0].midLat, this.drawn[0].midLon) : null) ||
      stateCodeAt(center.lat, center.lng);
    const procedure = getStateProcedure(detectedState);

    const counts: RiskCounts = { low: 0, medium: 0, high: 0 };
    const items: RoadCalculation[] = [];
    let treatRoadCount = 0;
    let blendOnlyCount = 0;
    let totalLaneMiles = 0;
    let totalLaneKm = 0;
    let totalSaltLb = 0;
    let totalSaltKg = 0;

    for (const item of this.drawn) {
      const report = pointReport(fc, hour, item.midLat, item.midLon);
      const { tempF: adjustedTempF, deltaF: tempDeltaF } = adjustTempForElevation(
        report.tempF,
        item.roadElevM,
        item.gridElevM
      );

      const assessment = assessRoadRisk({
        tempF: adjustedTempF,
        dewPointF: report.dewPointF,
        windMph: report.windMph,
        recentPrecipIn: report.recentPrecipIn,
        freezingRain: report.freezingRain,
        snowDepthIn: report.snowDepthIn,
        isBridge: item.road.isBridge,
        isSteep: item.isSteep,
      });

      const score = assessment.score;
      const level = assessment.level;
      const reasons: string[] = [];

      if (Math.abs(tempDeltaF) >= 0.8) {
        const sign = tempDeltaF > 0 ? '+' : '';
        reasons.push(
          `Est. air temp ${Math.round(adjustedTempF)}°F (${sign}${tempDeltaF.toFixed(1)}°F for elevation)`
        );
      } else {
        reasons.push(`Air temperature about ${Math.round(adjustedTempF)}°F`);
      }

      if (report.freezingRain) {
        reasons.push('Freezing rain forecast (glazes roads on contact)');
      } else if (report.recentPrecipIn >= 0.005) {
        reasons.push('Rain or snow in the last 3 hours (wet pavement)');
      } else if (assessment.frostRisk) {
        reasons.push('Humid air near dew point: frost / black ice risk');
      } else if (assessment.dryCold) {
        reasons.push('Dry pavement: cold air, but no recent precip or frost');
      }

      if (report.snowDepthIn >= 0.5) {
        reasons.push(`About ${Math.round(report.snowDepthIn)} in of snow on the ground`);
      }

      if (assessment.bridgeCooled) {
        reasons.push('Bridge: deck cools ~3°F faster and freezes first');
      } else if (item.road.isBridge) {
        reasons.push('Bridge structure (above freezing / dry)');
      }

      if (assessment.steepAmplified) {
        reasons.push(`Steep grade (~${item.gradePct.toFixed(1)}% slope): high traction loss risk on ice`);
      } else if (item.isSteep) {
        reasons.push(`Steep grade (~${item.gradePct.toFixed(1)}% slope)`);
      }

      const salt = calculateSaltRate(procedure, assessment.surfaceTempF, level, {
        method: options.method,
        freezingRain: report.freezingRain,
        isPriorityRoute: PRIORITY_TYPES.has(item.road.type),
        isBridgeOrSteep: assessment.bridgeCooled || assessment.steepAmplified,
      });

      const roadSaltLb = Math.round(salt.lbPerLaneMile * item.laneMiles);
      const roadSaltKg = Math.round(salt.kgPerLaneKm * item.laneKm);

      const levelWeight = level === 'high' ? 300 : level === 'medium' ? 150 : 0;
      const priorityScore =
        levelWeight +
        (item.road.isBridge ? 45 : 0) +
        (item.isSteep ? 30 : 0) +
        (CLASS_WEIGHT[item.road.type] ?? 0) * 8 +
        Math.min(20, item.laneMiles * 5);

      const calc: RoadCalculation = {
        road: item.road,
        midLat: item.midLat,
        midLon: item.midLon,
        lengthMiles: item.lengthMiles,
        lengthKm: item.lengthKm,
        laneMiles: item.laneMiles,
        laneKm: item.laneKm,
        elevationFt: item.roadElevM !== null ? Math.round(item.roadElevM * FEET_PER_METER) : null,
        gradePct: item.gradePct,
        isSteep: item.isSteep,
        adjustedTempF,
        tempDeltaF,
        score: score || 0,
        level,
        priorityScore,
        reasons,
        salt,
        totalSaltLb: roadSaltLb,
        totalSaltKg: roadSaltKg,
      };

      item.calc = calc;
      item.procedure = procedure;
      item.line.setStyle({ color: RISK_LEVELS[level].color });

      counts[level]++;
      totalLaneMiles += item.laneMiles;
      totalLaneKm += item.laneKm;
      if (salt.status === 'treat') {
        treatRoadCount++;
        totalSaltLb += roadSaltLb;
        totalSaltKg += roadSaltKg;
      } else if (salt.status === 'blend_only') {
        blendOnlyCount++;
      }
      items.push(calc);
    }

    items.sort((a, b) => b.priorityScore - a.priorityScore);

    const hIdx = Math.max(0, Math.min(fc.times.length - 1, Math.round(hour)));
    return {
      counts,
      roadsCount: items.length,
      treatRoadCount,
      blendOnlyCount,
      totalLaneMiles,
      totalLaneKm,
      totalSaltLb,
      totalSaltKg,
      procedure,
      method: options.method,
      forecastTime: fc.times[hIdx] ?? new Date(),
      items,
    };
  }

  /** Center on a road and open its Ice & Salt Calculator popup in the visible map area. */
  focusRoad(roadId: number, panelOpen = false): void {
    const item = this.drawn.find((d) => d.road.id === roadId);
    if (!item) return;
    if (panelOpen && window.innerWidth >= 760) {
      const targetPt = this.map.project([item.midLat, item.midLon]);
      const shifted = this.map.unproject(L.point(targetPt.x + 195, targetPt.y));
      this.map.panTo(shifted, { animate: true });
    } else {
      this.map.panTo([item.midLat, item.midLon], { animate: true });
    }
    item.line.openPopup([item.midLat, item.midLon]);
  }
}

function popupHtml(item: DrawnRoad): string {
  const calc = item.calc;
  const proc = item.procedure;
  if (!calc || !proc) return '';
  const info = RISK_LEVELS[calc.level];
  const elevText = calc.elevationFt !== null ? ` · Elev ${calc.elevationFt.toLocaleString()} ft` : '';

  let saltHtml = '';
  if (calc.salt.status === 'none') {
    saltHtml = `<div class="road-popup__salt-value">No salt needed</div>`;
  } else if (calc.salt.status === 'blend_only') {
    saltHtml = `<div class="road-popup__salt-value">Blends / sand only</div>
      <div class="road-popup__salt-note">${escapeHtml(calc.salt.note)}</div>`;
  } else {
    saltHtml = `<div class="road-popup__salt-value">${calc.salt.lbPerLaneMile} lb/lane-mi <span class="muted">(${calc.salt.kgPerLaneKm} kg/lane-km)</span></div>
      <div class="road-popup__salt-total">Est. load: <strong>${calc.totalSaltLb.toLocaleString()} lb</strong> (${calc.totalSaltKg.toLocaleString()} kg) · ${escapeHtml(proc.agency)}</div>`;
  }

  return `
    <div class="road-popup">
      <div class="road-popup__name">${renderRoadBadgeHtml(item.road)}</div>
      <div class="road-popup__sub">
        <span class="risk-badge risk-badge--${calc.level}">${info.label} risk</span>
        <span class="road-popup__meta">${escapeHtml(item.road.type.replace('_', ' '))} · ${item.road.lanes} ln · ${calc.lengthMiles.toFixed(2)} mi${escapeHtml(elevText)}</span>
      </div>
      <ul class="road-popup__reasons">
        ${calc.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
      </ul>
      <div class="road-popup__calc">
        ${saltHtml}
      </div>
    </div>`;
}


