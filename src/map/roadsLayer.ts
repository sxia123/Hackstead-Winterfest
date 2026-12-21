// Draws individual roads (from roads.ts) colored by ice risk for the hour
// picked on the timeline, and computes each road's state-DOT salt rate and
// total salt estimate using:
//   - High-resolution local Open-Meteo forecasts (solar radiation, 0 cm soil temp,
//     exact model elevation) when available, with coarse US grid fallback
//   - Elevation lapse-rate temperature adjustment, bridge cooling, and non-bridge slope
//   - Jurisdiction filtering ('all' roads vs. 'county' salted routes only)
//   - Leaflet Canvas renderer + style-diffing for smooth 60fps timeline playback

import L from 'leaflet';
import { stateCodeAt } from '../geo/usLand';
import { isCountySalted } from '../roads';
import type { Road, RoadJurisdiction } from '../roads';
import { escapeHtml, renderRoadBadgeHtml } from '../ui/roadBadge';
export { escapeHtml };
import {
  formatDistanceMi,
  formatElevationFt,
  formatSaltLoad,
  formatSaltRate,
  formatTemp,
  formatTempDelta,
} from '../ui/units';
import type { UnitSystem } from '../ui/units';
import {
  STEEP_GRADE_PCT,
  adjustTempForElevation,
  roadGradePercent,
  roadLength,
} from '../weather/elevation';
import type { ElevationLookup } from '../weather/elevation';
import { pointReport } from '../weather/forecast';
import type { Forecast } from '../weather/forecast';
import { coversPoint, sampleLocalReport } from '../weather/localForecast';
import type { LocalForecast } from '../weather/localForecast';
import { RISK_LEVELS, assessRoadRisk } from '../weather/risk';
import type { RiskLevel } from '../weather/risk';
import { calculateSaltRate, getStateProcedure } from '../weather/saltCharts';
import type { SaltMethod, SaltRecommendation, StateProcedure } from '../weather/saltCharts';

export type RoadScope = 'all' | 'county';
export type AudienceMode = 'driver' | 'crew';

const KM_PER_MILE = 1.609344;
const FEET_PER_METER = 3.28084;
const PRIORITY_TYPES = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
]);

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

const JURISDICTION_LABELS: Record<RoadJurisdiction, string> = {
  state_federal: 'State / Federal DOT',
  county: 'County highway',
  local: 'Local / municipal street',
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
  surfaceTempF: number;
  solarWarmingF: number;
  groundOffsetF: number;
  dryCold: boolean;
  frostRisk: boolean;
  bridgeCooled: boolean;
  steepAmplified: boolean;
  aboveFreezing: boolean;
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
  totalAllRoadsCount: number;
  countyRoadsCount: number;
  excludedByScopeCount: number;
  treatRoadCount: number;
  blendOnlyCount: number;
  hazardCount: number;
  totalLaneMiles: number;
  totalLaneKm: number;
  totalSaltLb: number;
  totalSaltKg: number;
  procedure: StateProcedure;
  method: SaltMethod;
  roadScope: RoadScope;
  weatherSource: 'local' | 'coarse';
  forecastTime: Date;
  items: RoadCalculation[];
  /**
   * Only set when no road needs attention at the current hour: the later forecast
   * hour when the most roads need salt (Crew) or are risky (Driver), so the panel
   * can say "nothing needed now, but it peaks at Sun 7 PM" instead of a bare 0.
   */
  peakAhead: PeakAhead | null;
  /**
   * What salting EVERY road would take, at the average rate of the roads that do need
   * salt. Shows how much skipping low-risk roads cuts. Null when there is nothing to
   * skip or nothing to salt.
   */
  saltEveryRoad: { totalLb: number; totalKg: number; skippedRoads: number } | null;
}

export interface PeakAhead {
  hour: number;
  time: Date;
  totalSaltLb: number;
  totalSaltKg: number;
  treatRoadCount: number;
  high: number;
  medium: number;
}

/** How many roads to sample per hour when hunting for the peak hour (keeps big cities fast). */
const PEAK_SCAN_SAMPLE = 1000;

export interface RecalcOptions {
  method: SaltMethod;
  stateOverride?: string | null;
  units?: UnitSystem;
  roadScope?: RoadScope;
  audience?: AudienceMode;
  localForecast?: LocalForecast | null;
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
  lastColor: string;
  lastIncluded: boolean;
}

export class RoadsLayer {
  private map: L.Map;
  /** Cached peak-hour scan; cleared whenever a new set of roads is shown. */
  private peakCache: { key: string; fromHour: number; result: PeakAhead | null } | null = null;
  private canvasRenderer: L.Canvas;
  private group = L.layerGroup();
  private drawn: DrawnRoad[] = [];
  private units: UnitSystem = 'us';
  private audience: AudienceMode = 'driver';

  constructor(map: L.Map) {
    this.map = map;
    this.canvasRenderer = L.canvas({ padding: 0.5 });
    this.group.addTo(map);
  }

  get count(): number {
    return this.drawn.length;
  }

  setUnits(units: UnitSystem): void {
    this.units = units;
  }

  setAudience(audience: AudienceMode): void {
    this.audience = audience;
    for (const item of this.drawn) {
      if (item.line.isPopupOpen()) {
        item.line.setPopupContent(popupHtml(item, this.units, this.audience));
      }
    }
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
    options: RecalcOptions
  ): AreaSaltSummary {
    this.clear();
    this.peakCache = null;
    if (options.units) this.units = options.units;
    if (options.audience) this.audience = options.audience;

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
      const isSteep = !road.isBridge && gradePct >= STEEP_GRADE_PCT;

      const outline = L.polyline(road.points, {
        renderer: this.canvasRenderer,
        color: '#0b0f16',
        weight: road.isBridge ? 9 : 7,
        opacity: 0.55,
        interactive: false,
      });
      const line = L.polyline(road.points, {
        renderer: this.canvasRenderer,
        weight: road.isBridge ? 5.5 : 3.5,
        opacity: 0.95,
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
        lastColor: '',
        lastIncluded: true,
      };
      line.bindPopup(() => popupHtml(item, this.units, this.audience), {
        className: 'dark-popup',
        maxWidth: 295,
      });
      outline.addTo(this.group);
      line.addTo(this.group);
      this.drawn.push(item);
    }

    return this.recalculate(fc, hour, options);
  }

  /** Recalculate ice risk, colors, and state-DOT salt totals for the active hour, scope & method. */
  recalculate(fc: Forecast, hour: number, options: RecalcOptions): AreaSaltSummary {
    if (options.units) this.units = options.units;
    if (options.audience) this.audience = options.audience;
    const roadScope: RoadScope = options.roadScope ?? 'all';
    const localFc = options.localForecast ?? null;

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
    let treatLaneMiles = 0;
    let skipLaneMiles = 0;
    let skipCount = 0;
    let hazardCount = 0;
    let countyRoadsCount = 0;
    let excludedByScopeCount = 0;
    let totalLaneMiles = 0;
    let totalLaneKm = 0;
    let totalSaltLb = 0;
    let totalSaltKg = 0;
    let usedLocalCount = 0;

    for (const item of this.drawn) {
      const isCounty = isCountySalted(item.road);
      if (isCounty) countyRoadsCount++;
      const included = roadScope === 'all' || isCounty;

      if (!included) {
        excludedByScopeCount++;
        if (item.lastIncluded) {
          item.lastIncluded = false;
          item.lastColor = '#64748b';
          item.outline.setStyle({ opacity: 0 });
          item.line.setStyle({ color: '#64748b', opacity: 0.14, weight: 2 });
        }
        continue;
      }

      const { report, useLocal, adjustedTempF, tempDeltaF, assessment } = this.assessAt(
        item,
        fc,
        hour,
        localFc
      );
      if (useLocal) usedLocalCount++;

      const score = assessment.score;
      const level = assessment.level;
      const reasons: string[] = [];

      if (Math.abs(tempDeltaF) >= 0.8) {
        reasons.push(
          `Est. air ${formatTemp(adjustedTempF, this.units)} (${formatTempDelta(tempDeltaF, this.units)} elevation) · Pavement ~${formatTemp(assessment.surfaceTempF, this.units)}`
        );
      } else {
        reasons.push(
          `Air ${formatTemp(adjustedTempF, this.units)} · Est. pavement ${formatTemp(assessment.surfaceTempF, this.units)}`
        );
      }

      if (assessment.solarWarmingF >= 1.5) {
        reasons.push(
          `Direct sunlight warms dark asphalt (${formatTempDelta(assessment.solarWarmingF, this.units)})`
        );
      }
      if (assessment.groundOffsetF <= -1.5) {
        reasons.push(
          `Cold-soaked ground cools pavement (${formatTempDelta(assessment.groundOffsetF, this.units)})`
        );
      } else if (assessment.groundOffsetF >= 1.5) {
        reasons.push(
          `Warm roadbed buffers freezing (${formatTempDelta(assessment.groundOffsetF, this.units)})`
        );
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
        const depthStr =
          this.units === 'metric'
            ? `${Math.round(report.snowDepthIn * 2.54)} cm`
            : `${Math.round(report.snowDepthIn)} in`;
        reasons.push(`About ${depthStr} of snowpack on ground`);
      }

      if (assessment.bridgeCooled) {
        const coolStr = this.units === 'metric' ? '~1.7°C' : '~3°F';
        reasons.push(`Bridge: deck cools ${coolStr} faster and freezes first`);
      } else if (item.road.isBridge) {
        reasons.push('Bridge deck (monitored for early refreeze)');
      }

      if (assessment.steepAmplified) {
        reasons.push(
          `Steep grade (~${item.gradePct.toFixed(1)}% slope): high traction loss risk on ice`
        );
      } else if (item.isSteep) {
        reasons.push(`Steep grade (~${item.gradePct.toFixed(1)}% slope)`);
      }

      const { salt, roadSaltLb, roadSaltKg } = this.saltFor(
        item,
        procedure,
        assessment,
        report.freezingRain,
        options.method
      );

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
        surfaceTempF: assessment.surfaceTempF,
        solarWarmingF: assessment.solarWarmingF,
        groundOffsetF: assessment.groundOffsetF,
        dryCold: assessment.dryCold,
        frostRisk: assessment.frostRisk,
        bridgeCooled: assessment.bridgeCooled,
        steepAmplified: assessment.steepAmplified,
        aboveFreezing: assessment.surfaceTempF > 35,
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

      const color = RISK_LEVELS[level].color;
      if (!item.lastIncluded || item.lastColor !== color) {
        if (!item.lastIncluded) {
          item.outline.setStyle({ opacity: 0.55 });
        }
        item.line.setStyle({
          color,
          opacity: 0.95,
          weight: item.road.isBridge ? 5.5 : 3.5,
        });
        item.lastColor = color;
        item.lastIncluded = true;
      }

      if (item.line.isPopupOpen()) {
        item.line.setPopupContent(popupHtml(item, this.units, this.audience));
      }

      counts[level]++;
      if (item.road.isBridge || item.isSteep) hazardCount++;
      totalLaneMiles += item.laneMiles;
      totalLaneKm += item.laneKm;
      if (salt.status === 'treat') {
        treatRoadCount++;
        treatLaneMiles += item.laneMiles;
        totalSaltLb += roadSaltLb;
        totalSaltKg += roadSaltKg;
      } else if (salt.status === 'blend_only') {
        blendOnlyCount++;
      } else {
        skipCount++;
        skipLaneMiles += item.laneMiles;
      }
      items.push(calc);
    }

    items.sort((a, b) => b.priorityScore - a.priorityScore);

    const hIdx = Math.max(0, Math.min(fc.times.length - 1, Math.round(hour)));
    const audience = options.audience ?? this.audience;
    const nothingNow =
      items.length > 0 &&
      (audience === 'crew' ? treatRoadCount === 0 : counts.high + counts.medium === 0);
    const peakAhead = nothingNow
      ? this.findPeakAhead(fc, hour, localFc, procedure, options.method, roadScope, audience)
      : null;
    // Same average rate, spread over the skipped roads too. Roads too cold for plain
    // salt are left out of both sides, so they can't make the saving look bigger.
    const everyRoadFactor = treatLaneMiles > 0 ? (treatLaneMiles + skipLaneMiles) / treatLaneMiles : 1;
    const saltEveryRoad =
      totalSaltLb > 0 && skipCount > 0
        ? {
            totalLb: totalSaltLb * everyRoadFactor,
            totalKg: totalSaltKg * everyRoadFactor,
            skippedRoads: skipCount,
          }
        : null;
    return {
      counts,
      roadsCount: items.length,
      totalAllRoadsCount: this.drawn.length,
      countyRoadsCount,
      excludedByScopeCount,
      treatRoadCount,
      blendOnlyCount,
      hazardCount,
      totalLaneMiles,
      totalLaneKm,
      totalSaltLb,
      totalSaltKg,
      procedure,
      method: options.method,
      roadScope,
      weatherSource: usedLocalCount > 0 ? 'local' : 'coarse',
      forecastTime: fc.times[hIdx] ?? new Date(),
      items,
      peakAhead,
      saltEveryRoad,
    };
  }

  /** Weather at a road for one forecast hour, corrected for elevation, plus its ice-risk assessment. */
  private assessAt(item: DrawnRoad, fc: Forecast, hour: number, localFc: LocalForecast | null) {
    const useLocal = localFc !== null && coversPoint(localFc, item.midLat, item.midLon);
    const report = useLocal
      ? sampleLocalReport(localFc, hour, item.midLat, item.midLon)
      : pointReport(fc, hour, item.midLat, item.midLon);

    const baselineElevM =
      report.modelElevationM !== undefined ? report.modelElevationM : item.gridElevM;
    const { tempF: adjustedTempF, deltaF: tempDeltaF } = adjustTempForElevation(
      report.tempF,
      item.roadElevM,
      baselineElevM
    );

    const assessment = assessRoadRisk({
      tempF: adjustedTempF,
      dewPointF: report.dewPointF,
      windMph: report.windMph,
      recentPrecipIn: report.recentPrecipIn,
      freezingRain: report.freezingRain,
      snowDepthIn: report.snowDepthIn,
      shortwaveRadiationWm2: report.shortwaveRadiationWm2,
      soilTempF: report.soilTempF,
      isBridge: item.road.isBridge,
      isSteep: item.isSteep,
    });
    return { report, useLocal, adjustedTempF, tempDeltaF, assessment };
  }

  /** State/provincial salt rate for one road, and how much that is for the road's lane-miles. */
  private saltFor(
    item: DrawnRoad,
    procedure: StateProcedure,
    assessment: ReturnType<typeof assessRoadRisk>,
    freezingRain: boolean,
    method: SaltMethod
  ) {
    const salt = calculateSaltRate(procedure, assessment.surfaceTempF, assessment.level, {
      method,
      freezingRain,
      isPriorityRoute: PRIORITY_TYPES.has(item.road.type),
      isBridgeOrSteep: assessment.bridgeCooled || assessment.steepAmplified,
    });
    return {
      salt,
      roadSaltLb: Math.round(salt.lbPerLaneMile * item.laneMiles),
      roadSaltKg: Math.round(salt.kgPerLaneKm * item.laneKm),
    };
  }

  /**
   * Find the later forecast hour when these roads need the most salt (Crew) or have the
   * most risky roads (Driver). To stay fast on big cities it first scores a sample of up to
   * PEAK_SCAN_SAMPLE roads for every hour, then does one exact pass over all roads at the
   * winning hour. Cached until the roads, scope, method, state or mode change.
   */
  private findPeakAhead(
    fc: Forecast,
    hour: number,
    localFc: LocalForecast | null,
    procedure: StateProcedure,
    method: SaltMethod,
    roadScope: RoadScope,
    audience: AudienceMode
  ): PeakAhead | null {
    const key = `${method}|${roadScope}|${procedure.code}|${audience}`;
    const cached = this.peakCache;
    if (cached && cached.key === key && cached.fromHour <= hour) {
      // A cached peak still ahead of us is still the answer. "Nothing ahead" stays true too.
      if (cached.result === null || cached.result.hour > hour) return cached.result;
    }

    const included = this.drawn.filter(
      (item) => roadScope === 'all' || isCountySalted(item.road)
    );
    const maxH = fc.times.length - 1;
    const firstH = Math.floor(hour) + 1;
    let result: PeakAhead | null = null;

    if (included.length > 0 && firstH <= maxH) {
      const stride = Math.max(1, Math.ceil(included.length / PEAK_SCAN_SAMPLE));
      let bestHour = -1;
      let bestValue = 0;
      for (let h = firstH; h <= maxH; h++) {
        let value = 0;
        for (let i = 0; i < included.length; i += stride) {
          const item = included[i];
          const { report, assessment } = this.assessAt(item, fc, h, localFc);
          if (audience === 'crew') {
            const { salt, roadSaltLb } = this.saltFor(
              item,
              procedure,
              assessment,
              report.freezingRain,
              method
            );
            if (salt.status === 'treat') value += roadSaltLb;
          } else if (assessment.level !== 'low') {
            value += 1;
          }
        }
        if (value > bestValue) {
          bestValue = value;
          bestHour = h;
        }
      }

      if (bestHour >= 0) {
        // Exact totals at the peak hour, over every included road.
        const peak: PeakAhead = {
          hour: bestHour,
          time: fc.times[bestHour] ?? new Date(),
          totalSaltLb: 0,
          totalSaltKg: 0,
          treatRoadCount: 0,
          high: 0,
          medium: 0,
        };
        for (const item of included) {
          const { report, assessment } = this.assessAt(item, fc, bestHour, localFc);
          if (assessment.level === 'high') peak.high++;
          else if (assessment.level === 'medium') peak.medium++;
          const { salt, roadSaltLb, roadSaltKg } = this.saltFor(
            item,
            procedure,
            assessment,
            report.freezingRain,
            method
          );
          if (salt.status === 'treat') {
            peak.treatRoadCount++;
            peak.totalSaltLb += roadSaltLb;
            peak.totalSaltKg += roadSaltKg;
          }
        }
        result = peak;
      }
    }

    this.peakCache = { key, fromHour: hour, result };
    return result;
  }

  /** Center on a road and open its popup in the visible map area. */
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

function popupHtml(item: DrawnRoad, units: UnitSystem, audience: AudienceMode): string {
  const calc = item.calc;
  const proc = item.procedure;
  if (!calc || !proc) {
    return `<div class="road-popup">
      <div class="road-popup__name">${renderRoadBadgeHtml(item.road)}</div>
      <div class="road-popup__meta">${escapeHtml(JURISDICTION_LABELS[item.road.jurisdiction])} · Excluded by County-salted filter</div>
    </div>`;
  }
  const info = RISK_LEVELS[calc.level];
  const elevText =
    calc.elevationFt !== null ? ` · Elev ${formatElevationFt(calc.elevationFt, units)}` : '';

  let footerHtml = '';
  if (audience === 'driver') {
    const driverTip =
      calc.level === 'high'
        ? 'Icy conditions likely — delay travel or pick an alternate road.'
        : calc.level === 'medium'
          ? 'Possible slick spots — slow down and leave extra braking distance.'
          : calc.dryCold
            ? 'Cold air, but dry pavement limits icing right now.'
            : 'Roads look passable at this hour.';
    footerHtml = `<div class="road-popup__salt-note">${escapeHtml(driverTip)}</div>`;
  } else if (calc.salt.status === 'none') {
    const why = calc.aboveFreezing
      ? 'Pavement above freezing threshold'
      : calc.dryCold
        ? 'Dry pavement (no moisture)'
        : 'Low ice risk';
    footerHtml = `<div class="road-popup__salt-value">No salt needed</div>
      <div class="road-popup__salt-note">${why} · ${escapeHtml(JURISDICTION_LABELS[item.road.jurisdiction])}</div>`;
  } else if (calc.salt.status === 'blend_only') {
    footerHtml = `<div class="road-popup__salt-value">Blends / sand only</div>
      <div class="road-popup__salt-note">${escapeHtml(calc.salt.note)}</div>`;
  } else {
    footerHtml = `<div class="road-popup__salt-value">${formatSaltRate(calc.salt.lbPerLaneMile, calc.salt.kgPerLaneKm, units)}</div>
      <div class="road-popup__salt-total">Est. load: <strong>${formatSaltLoad(calc.totalSaltLb, calc.totalSaltKg, units)}</strong> · ${escapeHtml(proc.agency)} · ${escapeHtml(JURISDICTION_LABELS[item.road.jurisdiction])}</div>`;
  }

  return `
    <div class="road-popup">
      <div class="road-popup__name">${renderRoadBadgeHtml(item.road)}</div>
      <div class="road-popup__sub">
        <span class="risk-badge risk-badge--${calc.level}">${info.label} risk</span>
        <span class="road-popup__meta">${escapeHtml(item.road.type.replace('_', ' '))} · ${item.road.lanes} ln · ${formatDistanceMi(calc.lengthMiles, units)}${escapeHtml(elevText)}</span>
      </div>
      <ul class="road-popup__reasons">
        ${calc.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
      </ul>
      <div class="road-popup__calc">
        ${footerHtml}
      </div>
    </div>`;
}
