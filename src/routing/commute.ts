// A-to-B commute route risk analyzer for everyday drivers.
// Uses free public OSRM routing (with alternative routes & step road names),
// Open-Meteo high-res local forecast, arrival-time weather progression, and terrain elevation.

import type { BoundingBox } from '../roads';
import { analyzeDrivingWindow } from '../ui/mode';
import type { DrivingWindowSummary } from '../ui/mode';
import { STEEP_GRADE_PCT, adjustTempForElevation, distanceMeters } from '../weather/elevation';
import { pointReport, pointSeries } from '../weather/forecast';
import type { Forecast } from '../weather/forecast';
import {
  coversPoint,
  fetchLocalForecast,
  localPointSeries,
  sampleLocalReport,
} from '../weather/localForecast';
import type { LocalForecast } from '../weather/localForecast';
import { assessRoadRisk } from '../weather/risk';
import type { RiskLevel } from '../weather/risk';

const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';
const ELEVATION_API = 'https://api.open-meteo.com/v1/elevation';
const TIMEOUT_MS = 12000;
const METERS_PER_MILE = 1609.344;
const TARGET_SEGMENTS = 28;
const MAX_ROUTES = 3;

export interface RouteEndpoint {
  name: string;
  lat: number;
  lon: number;
}

export interface RouteSegmentData {
  index: number;
  points: [number, number][];
  midLat: number;
  midLon: number;
  roadName: string;
  startMile: number;
  endMile: number;
  lengthMiles: number;
  elapsedMin: number;
  elevM: number | null;
  gradePct: number;
  isSteep: boolean;
}

export interface RouteCandidate {
  index: number;
  via: string;
  bounds: BoundingBox;
  distanceMiles: number;
  durationMin: number;
  segments: RouteSegmentData[];
}

export interface LoadedCommute {
  from: RouteEndpoint;
  to: RouteEndpoint;
  bounds: BoundingBox;
  routes: RouteCandidate[];
  selectedIndex: number;
  localForecast: LocalForecast | null;
}

export interface EvaluatedSegment {
  segment: RouteSegmentData;
  level: RiskLevel;
  surfaceTempF: number;
  adjustedTempF: number;
  evalHour: number;
  reasons: string[];
}

export interface RouteOptionSummary {
  index: number;
  via: string;
  distanceMiles: number;
  durationMin: number;
  overallLevel: RiskLevel;
}

export interface CommuteReport {
  fromName: string;
  toName: string;
  selectedIndex: number;
  routes: RouteOptionSummary[];
  via: string;
  distanceMiles: number;
  durationMin: number;
  overallLevel: RiskLevel;
  highCount: number;
  mediumCount: number;
  steepCount: number;
  minSurfaceTempF: number;
  maxSurfaceTempF: number;
  weatherSource: 'local' | 'coarse';
  verdict: string;
  drivingWindow: DrivingWindowSummary;
  segments: EvaluatedSegment[];
  hotspots: EvaluatedSegment[];
}

interface OsrmStep {
  distance: number;
  duration: number;
  name?: string;
  ref?: string;
  maneuver?: { location?: [number, number] };
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  legs?: { steps?: OsrmStep[] }[];
}

interface OsrmResponse {
  code?: string;
  routes?: OsrmRoute[];
}

/** Fetch up to 3 driving route alternatives, local high-res weather, and terrain elevations. */
export async function fetchCommuteRoute(
  from: RouteEndpoint,
  to: RouteEndpoint
): Promise<LoadedCommute> {
  const url = `${OSRM_BASE}/${from.lon.toFixed(5)},${from.lat.toFixed(5)};${to.lon.toFixed(5)},${to.lat.toFixed(5)}?overview=full&geometries=geojson&steps=true&alternatives=true`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Routing service returned ${res.status}`);
  const json: OsrmResponse = await res.json();
  const osrmRoutes = (json.routes ?? []).filter((r) => r.geometry?.coordinates?.length).slice(0, MAX_ROUTES);
  if (osrmRoutes.length === 0) {
    throw new Error('No drivable route found between those two places.');
  }

  const parsed = osrmRoutes.map((route, rIdx) => {
    const latLngs: [number, number][] = route.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
    const bounds = computeRouteBounds(latLngs);
    const rawSegments = splitRouteIntoSegments(latLngs, TARGET_SEGMENTS);
    const steps = route.legs?.flatMap((l) => l.steps ?? []) ?? [];
    const topRoads = extractTopRoads(steps);
    const via = topRoads[0] ? `via ${topRoads[0]}` : 'Direct route';
    const stepBuckets = assignStepsToSegments(rawSegments, steps, route.distance, route.duration);
    return {
      index: rIdx,
      via,
      topRoads,
      bounds,
      distanceMiles: route.distance / METERS_PER_MILE,
      durationMin: Math.max(1, Math.round(route.duration / 60)),
      rawSegments,
      stepBuckets,
    };
  });

  // Differentiate routes that share the same #1 highway by appending their #2 road.
  const viaCounts = new Map<string, number>();
  for (const r of parsed) viaCounts.set(r.via, (viaCounts.get(r.via) ?? 0) + 1);
  for (const r of parsed) {
    if ((viaCounts.get(r.via) ?? 0) > 1 && r.topRoads[1]) {
      r.via = `via ${r.topRoads[0]} & ${r.topRoads[1]}`;
    }
  }

  const unionBounds = mergeBounds(parsed.map((p) => p.bounds));
  const allSamplePoints: [number, number][] = [];
  const routeOffsets: number[] = [];

  for (const r of parsed) {
    routeOffsets.push(allSamplePoints.length);
    if (r.rawSegments.length > 0) {
      allSamplePoints.push(r.rawSegments[0][0]);
      for (const seg of r.rawSegments) {
        allSamplePoints.push(seg[seg.length - 1]);
      }
    }
  }

  // Fetch local 3x3 forecast & all route boundary elevations in parallel.
  const [localForecast, elevations] = await Promise.all([
    fetchLocalForecast(unionBounds),
    fetchBatchElevations(allSamplePoints),
  ]);

  const routes: RouteCandidate[] = parsed.map((r, rIdx) => {
    const offset = routeOffsets[rIdx];
    const segments: RouteSegmentData[] = r.rawSegments.map((pts, i) => {
      const start = pts[0];
      const end = pts[pts.length - 1];
      const mid = pts[Math.floor(pts.length / 2)];
      const eStart = elevations[offset + i] ?? null;
      const eEnd = elevations[offset + i + 1] ?? null;
      const elevM = eStart !== null && eEnd !== null ? (eStart + eEnd) / 2 : (eStart ?? eEnd);

      const straightM = distanceMeters(start[0], start[1], end[0], end[1]);
      const gradePct =
        eStart !== null && eEnd !== null && straightM >= 60
          ? (Math.abs(eEnd - eStart) / straightM) * 100
          : 0;

      const meta = r.stepBuckets[i];
      return {
        index: i,
        points: pts,
        midLat: mid[0],
        midLon: mid[1],
        roadName: meta.roadName,
        startMile: meta.startMile,
        endMile: meta.endMile,
        lengthMiles: meta.lengthMiles,
        elapsedMin: meta.elapsedMin,
        elevM,
        gradePct,
        isSteep: gradePct >= STEEP_GRADE_PCT,
      };
    });

    return {
      index: r.index,
      via: r.via,
      bounds: r.bounds,
      distanceMiles: r.distanceMiles,
      durationMin: r.durationMin,
      segments,
    };
  });

  return {
    from,
    to,
    bounds: unionBounds,
    routes,
    selectedIndex: 0,
    localForecast,
  };
}

/**
 * Evaluate the selected commute route (plus compact summaries for alternatives)
 * at departure hour `hour`, advancing each stretch by estimated travel time.
 */
export function evaluateCommute(
  commute: LoadedCommute,
  coarseFc: Forecast,
  hour: number,
  routeIndex = commute.selectedIndex
): CommuteReport {
  const safeIndex = Math.max(0, Math.min(routeIndex, commute.routes.length - 1));
  const local = commute.localForecast;

  const evalAll = commute.routes.map((candidate) => evaluateSingleRoute(candidate, coarseFc, local, hour));
  const chosen = evalAll[safeIndex];
  const candidate = commute.routes[safeIndex];

  const routeSummaries: RouteOptionSummary[] = commute.routes.map((c, idx) => ({
    index: c.index,
    via: c.via,
    distanceMiles: c.distanceMiles,
    durationMin: c.durationMin,
    overallLevel: evalAll[idx].overallLevel,
  }));

  const midLat = (candidate.bounds.south + candidate.bounds.north) / 2;
  const midLon = (candidate.bounds.west + candidate.bounds.east) / 2;
  const series =
    local && coversPoint(local, midLat, midLon)
      ? localPointSeries(local, midLat, midLon)
      : pointSeries(coarseFc, midLat, midLon);
  const drivingWindow = analyzeDrivingWindow(series);

  let verdict = 'Roads along this route look clear and passable.';
  if (chosen.overallLevel === 'high') {
    verdict = `High ice risk on ${chosen.highCount} stretch${chosen.highCount === 1 ? '' : 'es'} of this drive. Delay travel if possible.`;
  } else if (chosen.overallLevel === 'medium') {
    verdict = `Slick spots possible on ${chosen.mediumCount} stretch${chosen.mediumCount === 1 ? '' : 'es'}${chosen.steepCount > 0 ? ` including ${chosen.steepCount} steep hill${chosen.steepCount === 1 ? '' : 's'}` : ''}. Allow extra time.`;
  } else if (chosen.steepCount > 0) {
    verdict = `Low ice risk now. Route crosses ${chosen.steepCount} steep grade${chosen.steepCount === 1 ? '' : 's'} — watch for shade or sudden squalls.`;
  }

  // Rank notable stretches (high risk -> medium risk -> steep hill), or fall back
  // to the coldest stretches on the route so drivers can inspect road temps anywhere.
  const notable = [...chosen.segments]
    .filter((s) => s.level !== 'low' || s.segment.isSteep)
    .sort((a, b) => {
      const rank = (s: EvaluatedSegment) =>
        (s.level === 'high' ? 300 : s.level === 'medium' ? 200 : 100) + s.segment.gradePct;
      return rank(b) - rank(a);
    })
    .slice(0, 5);

  const hotspots =
    notable.length > 0
      ? notable
      : [...chosen.segments]
          .sort((a, b) => a.surfaceTempF - b.surfaceTempF)
          .slice(0, 3);

  return {
    fromName: commute.from.name,
    toName: commute.to.name,
    selectedIndex: safeIndex,
    routes: routeSummaries,
    via: candidate.via,
    distanceMiles: candidate.distanceMiles,
    durationMin: candidate.durationMin,
    overallLevel: chosen.overallLevel,
    highCount: chosen.highCount,
    mediumCount: chosen.mediumCount,
    steepCount: chosen.steepCount,
    minSurfaceTempF: chosen.minSurfaceTempF,
    maxSurfaceTempF: chosen.maxSurfaceTempF,
    weatherSource: chosen.usedLocal ? 'local' : 'coarse',
    verdict,
    drivingWindow,
    segments: chosen.segments,
    hotspots,
  };
}

function evaluateSingleRoute(
  candidate: RouteCandidate,
  coarseFc: Forecast,
  local: LocalForecast | null,
  departureHour: number
): {
  overallLevel: RiskLevel;
  highCount: number;
  mediumCount: number;
  steepCount: number;
  minSurfaceTempF: number;
  maxSurfaceTempF: number;
  usedLocal: boolean;
  segments: EvaluatedSegment[];
} {
  let highCount = 0;
  let mediumCount = 0;
  let steepCount = 0;
  let minSurfaceTempF = Infinity;
  let maxSurfaceTempF = -Infinity;
  let usedLocal = false;

  const segments: EvaluatedSegment[] = candidate.segments.map((seg) => {
    const evalHour = Math.max(0, Math.min(47, departureHour + seg.elapsedMin / 60));
    const useLocal = local !== null && coversPoint(local, seg.midLat, seg.midLon);
    if (useLocal) usedLocal = true;
    const report = useLocal
      ? sampleLocalReport(local, evalHour, seg.midLat, seg.midLon)
      : pointReport(coarseFc, evalHour, seg.midLat, seg.midLon);

    const { tempF: adjustedTempF } = adjustTempForElevation(
      report.tempF,
      seg.elevM,
      report.modelElevationM ?? null
    );
    const assess = assessRoadRisk({
      tempF: adjustedTempF,
      dewPointF: report.dewPointF,
      windMph: report.windMph,
      recentPrecipIn: report.recentPrecipIn,
      freezingRain: report.freezingRain,
      snowDepthIn: report.snowDepthIn,
      shortwaveRadiationWm2: report.shortwaveRadiationWm2,
      soilTempF: report.soilTempF,
      isSteep: seg.isSteep,
    });

    if (assess.level === 'high') highCount++;
    else if (assess.level === 'medium') mediumCount++;
    if (seg.isSteep) steepCount++;
    if (Number.isFinite(assess.surfaceTempF)) {
      if (assess.surfaceTempF < minSurfaceTempF) minSurfaceTempF = assess.surfaceTempF;
      if (assess.surfaceTempF > maxSurfaceTempF) maxSurfaceTempF = assess.surfaceTempF;
    }

    return {
      segment: seg,
      level: assess.level,
      surfaceTempF: assess.surfaceTempF,
      adjustedTempF,
      evalHour,
      reasons: summarizeSegmentReasons(assess, report, seg),
    };
  });

  const overallLevel: RiskLevel =
    highCount > 0 ? 'high' : mediumCount > 0 ? 'medium' : 'low';

  return {
    overallLevel,
    highCount,
    mediumCount,
    steepCount,
    minSurfaceTempF: Number.isFinite(minSurfaceTempF) ? minSurfaceTempF : 32,
    maxSurfaceTempF: Number.isFinite(maxSurfaceTempF) ? maxSurfaceTempF : 32,
    usedLocal,
    segments,
  };
}

function summarizeSegmentReasons(
  assess: ReturnType<typeof assessRoadRisk>,
  report: ReturnType<typeof pointReport>,
  seg: RouteSegmentData
): string[] {
  const reasons: string[] = [];
  if (report.freezingRain) {
    reasons.push('Freezing rain / glaze forecast along this stretch');
  } else if (report.recentPrecipIn >= 0.02) {
    reasons.push('Wet pavement from recent rain or snow');
  } else if (report.snowDepthIn >= 0.5) {
    reasons.push('Snowpack on ground may melt and refreeze');
  }

  if (assess.frostRisk) reasons.push('High humidity near freezing (frost / black ice risk)');
  if (assess.groundOffsetF <= -2) reasons.push('Cold-soaked ground cooling road surface faster');
  if (assess.solarWarmingF >= 2.5) reasons.push('Direct sun helping warm bare pavement');
  if (assess.steepAmplified) {
    reasons.push(`Steep hill (${seg.gradePct.toFixed(0)}% grade) worsens slick traction`);
  } else if (seg.isSteep) {
    reasons.push(`Steep grade (${seg.gradePct.toFixed(0)}% slope)`);
  }
  if (assess.dryCold) reasons.push('Cold air, but dry pavement limits ice buildup');
  if (reasons.length === 0) reasons.push('Normal road surface traction expected');
  return reasons;
}

function extractTopRoads(steps: OsrmStep[]): string[] {
  const byRoad = new Map<string, number>();
  for (const s of steps) {
    const label = (s.ref?.split(';')[0] || s.name || '').trim();
    if (!label) continue;
    byRoad.set(label, (byRoad.get(label) ?? 0) + (s.distance || 0));
  }
  return [...byRoad.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([label]) => label);
}

function assignStepsToSegments(
  segments: [number, number][][],
  steps: OsrmStep[],
  totalMeters: number,
  totalSeconds: number
): { roadName: string; startMile: number; endMile: number; lengthMiles: number; elapsedMin: number }[] {
  // Compute cumulative mileposts along OSRM steps for quick lookup per segment.
  const stepTimeline: { endMeters: number; label: string }[] = [];
  let accMeters = 0;
  for (const s of steps) {
    accMeters += s.distance || 0;
    const label = (s.ref?.split(';')[0] || s.name || '').trim();
    stepTimeline.push({ endMeters: accMeters, label });
  }

  let runningMeters = 0;
  const totalLen = Math.max(1, totalMeters);
  return segments.map((pts, idx) => {
    let segMeters = 0;
    for (let k = 1; k < pts.length; k++) {
      segMeters += distanceMeters(pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1]);
    }
    const startMile = runningMeters / METERS_PER_MILE;
    const midMeters = runningMeters + segMeters / 2;
    runningMeters += segMeters;
    const endMile = runningMeters / METERS_PER_MILE;
    const elapsedMin = ((midMeters / totalLen) * totalSeconds) / 60;

    let roadName = `Segment ${idx + 1}`;
    for (const st of stepTimeline) {
      if (st.endMeters >= midMeters && st.label) {
        roadName = st.label;
        break;
      }
    }

    return {
      roadName,
      startMile,
      endMile,
      lengthMiles: segMeters / METERS_PER_MILE,
      elapsedMin,
    };
  });
}

function splitRouteIntoSegments(
  coords: [number, number][],
  targetCount: number
): [number, number][][] {
  if (coords.length <= 2) return [coords];
  const n = Math.min(targetCount, coords.length - 1);
  const step = (coords.length - 1) / n;
  const segments: [number, number][][] = [];
  for (let i = 0; i < n; i++) {
    const startIdx = Math.floor(i * step);
    const endIdx = i === n - 1 ? coords.length - 1 : Math.max(startIdx + 1, Math.floor((i + 1) * step));
    segments.push(coords.slice(startIdx, endIdx + 1));
  }
  return segments;
}

function computeRouteBounds(coords: [number, number][]): BoundingBox {
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const [lat, lon] of coords) {
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lon < west) west = lon;
    if (lon > east) east = lon;
  }
  return { south, north, west, east };
}

function mergeBounds(list: BoundingBox[]): BoundingBox {
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const b of list) {
    if (b.south < south) south = b.south;
    if (b.north > north) north = b.north;
    if (b.west < west) west = b.west;
    if (b.east > east) east = b.east;
  }
  return { south, north, west, east };
}

async function fetchBatchElevations(points: [number, number][]): Promise<(number | null)[]> {
  if (points.length === 0) return [];
  const results: (number | null)[] = new Array(points.length).fill(null);
  const CHUNK = 90;

  for (let start = 0; start < points.length; start += CHUNK) {
    const slice = points.slice(start, start + CHUNK);
    try {
      const lats = slice.map((p) => p[0].toFixed(4)).join(',');
      const lons = slice.map((p) => p[1].toFixed(4)).join(',');
      const res = await fetch(`${ELEVATION_API}?latitude=${lats}&longitude=${lons}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const json: { elevation?: number[] } = await res.json();
      if (!Array.isArray(json.elevation)) continue;
      for (let i = 0; i < slice.length; i++) {
        const v = json.elevation[i];
        if (typeof v === 'number' && Number.isFinite(v)) {
          results[start + i] = v;
        }
      }
    } catch {
      // Partial elevations stay null without failing the route check.
    }
  }
  return results;
}
