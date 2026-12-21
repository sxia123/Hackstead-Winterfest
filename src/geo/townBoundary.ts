// Automatic town/city & county/region border lookup:
//   - US: US Census TIGERweb REST API (Places, County Subdivisions, Counties)
//   - Canada: Statistics Canada Cartographic Boundary Files (CSD municipalities,
//     CD counties / regional municipalities / MRCs / regional districts)
// Converts returned rings into Leaflet polygons and supports fast
// point-in-polygon filtering so road salt totals match official borders.

import { FULL_AREA_LIMITS } from '../roads';
import type { BoundingBox, Road } from '../roads';
import { isInCanada } from './usLand';

const TIGERWEB_IDENTIFY =
  'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer/identify';
const TIGERWEB_COUNTY_IDENTIFY =
  'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/identify';
const STATCAN_CSD_QUERY =
  'https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/9/query';
const STATCAN_CD_QUERY =
  'https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/4/query';
const TIMEOUT_MS = 10000;

interface StatCanFeature {
  attributes?: {
    CSDNAME?: string;
    CSDTYPE?: string;
    CDNAME?: string;
    CDTYPE?: string;
  };
  geometry?: {
    rings?: [number, number][][];
  };
}

const STATCAN_CSD_LABEL: Record<string, string> = {
  C: 'city',
  CY: 'city',
  T: 'town',
  VL: 'village',
  TP: 'township',
  MU: 'municipality',
  MD: 'district',
  DM: 'district municipality',
  RM: 'rural municipality',
  V: 'ville',
  M: 'municipalité',
  CT: 'canton',
  S: 'subdivision',
};

const STATCAN_CD_LABEL: Record<string, string> = {
  CTY: 'County',
  RM: 'Regional Municipality',
  MRC: 'MRC',
  RD: 'Regional District',
  DIS: 'District',
  CDR: 'Region',
  T: 'Territory',
  REG: 'Region',
};

interface RingBox {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

export interface TownBoundary {
  name: string; // e.g. "Montpelier city", "Stowe town", or "Tompkins County"
  kind: 'town' | 'county';
  bounds: BoundingBox;
  /** Rings in [lat, lon] order for Leaflet L.polygon. */
  latLngRings: [number, number][][];
  contains(lat: number, lon: number): boolean;
}

interface TigerResult {
  layerId: number;
  value?: string;
  attributes?: {
    NAME?: string;
    BASENAME?: string;
  };
  geometry?: {
    rings?: [number, number][][];
  };
}

const townCache: TownBoundary[] = [];
const countyCache: TownBoundary[] = [];

/** Look up the official municipal / town border polygon containing (lat, lon) in US or Canada. */
export async function fetchTownBoundary(lat: number, lon: number): Promise<TownBoundary | null> {
  const hit = townCache.find((t) => t.contains(lat, lon));
  if (hit) return hit;

  if (isInCanada(lat, lon)) {
    const boundary = await fetchStatCanBoundary(lat, lon, 'town');
    if (boundary) townCache.push(boundary);
    return boundary;
  }

  const params = new URLSearchParams({
    geometry: `${lon},${lat}`,
    geometryType: 'esriGeometryPoint',
    sr: '4326',
    layers: 'all:4,5,1',
    tolerance: '0',
    mapExtent: `${lon - 0.1},${lat - 0.1},${lon + 0.1},${lat + 0.1}`,
    imageDisplay: '400,400,96',
    returnGeometry: 'true',
    f: 'json',
  });

  const res = await fetch(`${TIGERWEB_IDENTIFY}?${params}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`TIGERweb returned ${res.status}`);

  const json: { results?: TigerResult[] } = await res.json();
  const candidates = (json.results ?? []).filter(
    (r) => Array.isArray(r.geometry?.rings) && r.geometry.rings.length > 0
  );
  if (candidates.length === 0) return null;

  const chosen = pickBestBoundary(candidates);
  const rings = chosen.geometry!.rings!;
  const boundary = buildTownBoundary(
    chosen.attributes?.NAME || chosen.value || 'Town',
    'town',
    rings
  );
  townCache.push(boundary);
  return boundary;
}

/** Look up the official County / Regional Municipality / Census Division border in US or Canada. */
export async function fetchCountyBoundary(lat: number, lon: number): Promise<TownBoundary | null> {
  const hit = countyCache.find((c) => c.contains(lat, lon));
  if (hit) return hit;

  if (isInCanada(lat, lon)) {
    const boundary = await fetchStatCanBoundary(lat, lon, 'county');
    if (boundary) countyCache.push(boundary);
    return boundary;
  }

  const params = new URLSearchParams({
    geometry: `${lon},${lat}`,
    geometryType: 'esriGeometryPoint',
    sr: '4326',
    layers: 'all:1',
    tolerance: '0',
    mapExtent: `${lon - 0.4},${lat - 0.4},${lon + 0.4},${lat + 0.4}`,
    imageDisplay: '400,400,96',
    returnGeometry: 'true',
    f: 'json',
  });

  const res = await fetch(`${TIGERWEB_COUNTY_IDENTIFY}?${params}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`TIGERweb county lookup returned ${res.status}`);

  const json: { results?: TigerResult[] } = await res.json();
  const county = (json.results ?? []).find(
    (r) => Array.isArray(r.geometry?.rings) && r.geometry.rings.length > 0
  );
  if (!county) return null;

  const boundary = buildTownBoundary(
    county.attributes?.NAME || county.value || 'County',
    'county',
    county.geometry!.rings!
  );
  countyCache.push(boundary);
  return boundary;
}

/**
 * Keep only roads that have at least one point inside the town polygon.
 */
export function filterRoadsInBoundary(roads: Road[], boundary: TownBoundary): Road[] {
  return roads.filter((road) => {
    if (road.points.length === 0) return false;
    const first = road.points[0];
    const mid = road.points[Math.floor(road.points.length / 2)];
    const last = road.points[road.points.length - 1];
    return (
      boundary.contains(mid[0], mid[1]) ||
      boundary.contains(first[0], first[1]) ||
      boundary.contains(last[0], last[1])
    );
  });
}

async function fetchStatCanBoundary(
  lat: number,
  lon: number,
  kind: 'town' | 'county'
): Promise<TownBoundary | null> {
  const url = kind === 'town' ? STATCAN_CSD_QUERY : STATCAN_CD_QUERY;
  const outFields = kind === 'town' ? 'CSDNAME,CSDTYPE' : 'CDNAME,CDTYPE';
  const params = new URLSearchParams({
    geometry: `${lon},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields,
    maxAllowableOffset: kind === 'town' ? '0.0005' : '0.001',
    returnGeometry: 'true',
    f: 'json',
  });

  const res = await fetch(`${url}?${params}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Statistics Canada returned ${res.status}`);

  const json: { features?: StatCanFeature[] } = await res.json();
  const feat = json.features?.find(
    (f) => Array.isArray(f.geometry?.rings) && f.geometry.rings.length > 0
  );
  if (!feat) return null;

  const attrs = feat.attributes ?? {};
  const name =
    kind === 'town'
      ? formatStatCanName(attrs.CSDNAME, attrs.CSDTYPE, STATCAN_CSD_LABEL, 'Municipality')
      : formatStatCanName(attrs.CDNAME, attrs.CDTYPE, STATCAN_CD_LABEL, 'Region');

  return buildTownBoundary(name, kind, feat.geometry!.rings!);
}

function formatStatCanName(
  rawName: string | undefined,
  rawType: string | undefined,
  labels: Record<string, string>,
  fallback: string
): string {
  const base = rawName?.trim() || fallback;
  if (!rawType) return base;
  const suffix = labels[rawType.trim().toUpperCase()];
  if (!suffix) return base;
  if (base.toLowerCase().includes(suffix.toLowerCase())) return base;
  return `${base} ${suffix}`;
}

function pickBestBoundary(candidates: TigerResult[]): TigerResult {
  // 1. Incorporated Place (city / town / village)
  const incorporated = candidates.find((c) => c.layerId === 4);
  if (incorporated) return incorporated;

  // 2. County Subdivision (New England / NY / PA / Midwest legal towns) if town-sized
  const subdivision = candidates.find((c) => c.layerId === 1);
  if (subdivision && subdivision.geometry?.rings) {
    const b = computeBounds(subdivision.geometry.rings);
    if (
      b.north - b.south <= FULL_AREA_LIMITS.maxLatSpan &&
      b.east - b.west <= FULL_AREA_LIMITS.maxLonSpan
    ) {
      return subdivision;
    }
  }

  // 3. Census Designated Place (rural town / hamlet center)
  const cdp = candidates.find((c) => c.layerId === 5);
  if (cdp) return cdp;

  return candidates[0];
}

export function buildTownBoundary(
  name: string,
  kind: 'town' | 'county',
  lonLatRings: [number, number][][]
): TownBoundary {
  const boxes = lonLatRings.map(computeRingBox);
  const bounds: BoundingBox = {
    south: Math.min(...boxes.map((b) => b.minLat)),
    north: Math.max(...boxes.map((b) => b.maxLat)),
    west: Math.min(...boxes.map((b) => b.minLon)),
    east: Math.max(...boxes.map((b) => b.maxLon)),
  };
  const latLngRings = lonLatRings.map((ring) =>
    ring.map(([lon, lat]) => [lat, lon] as [number, number])
  );

  return {
    name,
    kind,
    bounds,
    latLngRings,
    contains(lat: number, lon: number): boolean {
      if (lat < bounds.south || lat > bounds.north || lon < bounds.west || lon > bounds.east) {
        return false;
      }
      let inside = false;
      for (let r = 0; r < lonLatRings.length; r++) {
        const box = boxes[r];
        if (lat < box.minLat || lat > box.maxLat || lon < box.minLon || lon > box.maxLon) continue;
        const ring = lonLatRings[r];
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i];
          const [xj, yj] = ring[j];
          if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
            inside = !inside;
          }
        }
      }
      return inside;
    },
  };
}

function computeBounds(lonLatRings: [number, number][][]): BoundingBox {
  const boxes = lonLatRings.map(computeRingBox);
  return {
    south: Math.min(...boxes.map((b) => b.minLat)),
    north: Math.max(...boxes.map((b) => b.maxLat)),
    west: Math.min(...boxes.map((b) => b.minLon)),
    east: Math.max(...boxes.map((b) => b.maxLon)),
  };
}

function computeRingBox(ring: [number, number][]): RingBox {
  let minLon = Infinity,
    maxLon = -Infinity,
    minLat = Infinity,
    maxLat = -Infinity;
  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLon, maxLon, minLat, maxLat };
}
