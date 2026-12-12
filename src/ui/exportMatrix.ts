// Exports the priority-sorted road treatment matrix as an RFC-4180 CSV file
// for route dispatchers, spreadsheets (Excel / Google Sheets), and GIS tools.

import type { AreaSaltSummary, RoadCalculation } from '../map/roadsLayer';
import { RISK_LEVELS } from '../weather/risk';

const HEADERS = [
  'Priority',
  'Road Name',
  'Route Ref',
  'Exit',
  'Destination',
  'Road Class',
  'Jurisdiction',
  'Risk Level',
  'Bridge',
  'Steep Grade',
  'Slope (%)',
  'Elevation (ft)',
  'Lanes',
  'Length (mi)',
  'Length (km)',
  'Lane-Miles',
  'Lane-Km',
  'Air Temp (F)',
  'Est Pavement Temp (F)',
  'DOT Agency',
  'State',
  'Treatment Method',
  'Temp Bracket',
  'Rate (lb/lane-mi)',
  'Rate (kg/lane-km)',
  'Est Salt (lb)',
  'Est Salt (kg)',
  'Est Salt (tons)',
  'Treatment Action',
  'Conditions / Notes',
  'Area',
  'Forecast Time (ISO)',
  'Center Lat',
  'Center Lon',
  'OSM Way ID',
];

/** Build and download the route & dispatch matrix CSV for the current area. */
export function exportDispatchMatrixCsv(
  summary: AreaSaltSummary,
  areaLabel: string
): void {
  const isoTime = summary.forecastTime.toISOString();
  const methodLabel = summary.method === 'prewet' ? 'Pre-wetted' : 'Dry';

  const lines = [HEADERS.map(csvText).join(',')];

  summary.items.forEach((item, index) => {
    lines.push(
      toRow(item, index + 1, summary, methodLabel, areaLabel, isoTime).join(',')
    );
  });

  // UTF-8 BOM ensures Excel reads degree signs and accents cleanly.
  const csv = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = buildFilename(summary.procedure.code, areaLabel, summary.forecastTime);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toRow(
  item: RoadCalculation,
  priority: number,
  summary: AreaSaltSummary,
  methodLabel: string,
  areaLabel: string,
  isoTime: string
): string[] {
  const action =
    item.salt.status === 'treat'
      ? 'Treat'
      : item.salt.status === 'blend_only'
        ? 'Blends or Sand Only'
        : 'Monitor / No Salt';

  const dest = [item.road.destinationRef, item.road.destination?.split(';')[0]]
    .filter(Boolean)
    .join(' ');

  return [
    String(priority),
    csvText(item.road.name),
    csvText(item.road.ref ?? ''),
    csvText(item.road.junctionRef ?? ''),
    csvText(dest),
    csvText(item.road.type),
    csvText(
      item.road.jurisdiction === 'county'
        ? 'County'
        : item.road.jurisdiction === 'state_federal'
          ? 'State/Federal'
          : 'Local'
    ),
    csvText(RISK_LEVELS[item.level].label),
    item.road.isBridge ? 'Yes' : 'No',
    item.isSteep ? 'Yes' : 'No',
    item.gradePct.toFixed(1),
    item.elevationFt !== null ? String(item.elevationFt) : '',
    String(item.road.lanes),
    item.lengthMiles.toFixed(3),
    item.lengthKm.toFixed(3),
    item.laneMiles.toFixed(3),
    item.laneKm.toFixed(3),
    item.adjustedTempF.toFixed(1),
    item.surfaceTempF.toFixed(1),
    csvText(summary.procedure.agency),
    csvText(summary.procedure.code),
    csvText(methodLabel),
    csvText(item.salt.bracketLabel),
    String(item.salt.lbPerLaneMile),
    String(item.salt.kgPerLaneKm),
    String(item.totalSaltLb),
    String(item.totalSaltKg),
    (item.totalSaltLb / 2000).toFixed(3),
    csvText(action),
    csvText(item.reasons.join('; ')),
    csvText(areaLabel),
    csvText(isoTime),
    item.midLat.toFixed(6),
    item.midLon.toFixed(6),
    String(item.road.id),
  ];
}

// Escape quotes and guard against spreadsheet formula injection (=, +, -, @).
function csvText(raw: string): string {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function buildFilename(stateCode: string, areaLabel: string, when: Date): string {
  const slug = areaLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const stamp = when.toISOString().slice(0, 16).replace(/:/g, '-');
  return `salt-matrix-${stateCode}-${slug || 'area'}-${stamp}.csv`;
}
