// A one-page sheet a dispatcher can print and hand to a crew: which roads to treat,
// in what order, and how much salt each one takes. It uses the same numbers as the
// panel, but joins the many short map pieces of a road into one line.

import type { AreaSaltSummary, RoadCalculation } from '../map/roadsLayer';
import type { Road } from '../roads';
import { RISK_LEVELS } from '../weather/risk';
import { getElement } from './dom';
import { formatLaneDistance, formatSaltLoad, formatSaltTotal } from './units';
import type { UnitSystem } from './units';

const MAX_ROWS = 25; // about what fits on one page
const TONS_PER_TRUCK = 10; // standard 10-ton municipal tandem salt truck

const sheet = getElement('crew-sheet', HTMLElement);

/** How many 10-ton truckloads this much salt fills. */
export function truckloads(saltLb: number): number {
  return Math.max(1, Math.ceil(saltLb / 2000 / TONS_PER_TRUCK));
}

interface SheetRow {
  name: string;
  high: boolean;
  bridge: boolean;
  steep: boolean;
  blend: boolean; // too cold for plain salt on part of it
  laneMiles: number;
  laneKm: number;
  saltLb: number;
  saltKg: number;
}

/** "MN 23 · Grand Avenue". All ramps of a highway share one line, "I 35 / US 2 ramps". */
function roadLabel({ name, ref, type }: Road): string {
  const tidy = (raw: string): string => raw.replace(/\s*;\s*/g, ' / ').replace(/\b([A-Z]+)-(\d)/g, '$1 $2');
  const route = ref ? tidy(ref) : '';
  const street = tidy(name);
  if (type.endsWith('_link')) return `${route || street.replace(/ (Ramp|·).*$/, '')} ramps`;
  return !route || street.includes(route) ? street : `${route} · ${street}`;
}

/** Items arrive most urgent first, so a road's place in line is its most urgent piece. */
function groupByRoad(items: RoadCalculation[]): SheetRow[] {
  const rows = new Map<string, SheetRow>();
  for (const item of items) {
    if (item.salt.status === 'none') continue;
    const label = roadLabel(item.road);
    let row = rows.get(label);
    if (!row) {
      row = {
        name: label, high: false, bridge: false, steep: false, blend: false,
        laneMiles: 0, laneKm: 0, saltLb: 0, saltKg: 0,
      };
      rows.set(label, row);
    }
    row.high ||= item.level === 'high';
    row.bridge ||= item.road.isBridge;
    row.steep ||= item.isSteep;
    row.blend ||= item.salt.status === 'blend_only';
    row.laneMiles += item.laneMiles;
    row.laneKm += item.laneKm;
    row.saltLb += item.totalSaltLb;
    row.saltKg += item.totalSaltKg;
  }
  return [...rows.values()];
}

/** Fill in the sheet and open the browser's print window (which can also save a PDF). */
export function printCrewSheet(
  summary: AreaSaltSummary,
  areaLabel: string,
  units: UnitSystem,
  replayName: string | null
): void {
  const rows = groupByRoad(summary.items);
  const shown = rows.slice(0, MAX_ROWS);
  const { procedure } = summary;
  // The full date, because paper gets kept.
  const when = summary.forecastTime.toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric',
  });

  const children: HTMLElement[] = [];
  if (replayName) children.push(text('p', 'crew-sheet__replay', `PAST STORM, NOT TODAY: ${replayName}`));
  children.push(
    text('h1', '', `Salt route sheet: ${areaLabel}`),
    text(
      'p',
      '',
      `Forecast for ${when} · ${procedure.agency} rates · ` +
        (summary.method === 'prewet' ? 'pre-wetted salt' : 'dry rock salt')
    )
  );

  if (rows.length === 0) {
    children.push(text('p', 'crew-sheet__total', 'No roads need treatment at this hour.'));
  } else {
    const loads = truckloads(summary.totalSaltLb);
    children.push(
      text(
        'p',
        'crew-sheet__total',
        summary.totalSaltLb > 0
          ? `Load ${formatSaltTotal(summary.totalSaltLb, summary.totalSaltKg, units)} of salt for all ${rows.length.toLocaleString('en-US')} roads ` +
              `(about ${loads} ten-ton truckload${loads === 1 ? '' : 's'}).`
          : 'Too cold for plain salt. Use a salt blend or sand.'
      ),
      buildTable(shown, units)
    );
    if (rows.length > shown.length) {
      children.push(
        text(
          'p',
          '',
          `Showing the ${shown.length} most urgent of ${rows.length.toLocaleString('en-US')} roads. ` +
            'The CSV export has all of them.'
        )
      );
    }
  }
  children.push(
    text(
      'p',
      'crew-sheet__note',
      `Planning estimate from WARP, not an exact ice forecast. Check conditions on the road and follow your ` +
        `supervisor. Salt rates: ${procedure.sourceName}. Roads © OpenStreetMap contributors. Weather: Open-Meteo.`
    )
  );
  sheet.replaceChildren(...children);
  window.print();
}

function buildTable(rows: SheetRow[], units: UnitSystem): HTMLTableElement {
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const label of ['#', 'Road', 'Risk', 'Watch for', 'Lane length', 'Salt', 'Done']) {
    head.append(text('th', '', label));
  }
  const body = table.createTBody();
  rows.forEach((row, i) => {
    const watch = [row.bridge && 'Bridge', row.steep && 'Steep hill'].filter(Boolean).join(', ');
    const salt = row.saltLb > 0 ? formatSaltLoad(row.saltLb, row.saltKg, units) : '';
    const cells = [
      String(i + 1),
      row.name,
      RISK_LEVELS[row.high ? 'high' : 'medium'].label,
      watch,
      formatLaneDistance(row.laneMiles, row.laneKm, units),
      row.blend ? [salt, 'blend or sand'].filter(Boolean).join(' + ') : salt,
      '☐',
    ];
    body.insertRow().append(...cells.map((c) => text('td', '', c)));
  });
  return table;
}

function text(tag: string, className: string, content: string): HTMLElement {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = content;
  return el;
}
