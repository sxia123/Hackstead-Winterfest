// Renders highway route shields (Interstate, US Route, State Route) and
// highway exit sign logos for road titles in popups and the Ice Calculator.

import type { Road } from '../roads';

export function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

/**
 * Render a road's display title with Interstate/highway shields and Exit signs.
 * Safe to inject as HTML: all OSM-sourced values are escaped via escapeHtml().
 */
export function renderRoadBadgeHtml(road: Road): string {
  const refs = parseRefs(road.ref);
  const shieldsHtml = refs.map(renderShield).join('');
  const isLink = road.type.endsWith('_link');

  if (isLink) {
    const exitHtml = road.junctionRef ? renderExitLogo(road.junctionRef) : '';
    const destText = formatDestination(road.destinationRef, road.destination);

    if (road.junctionRef) {
      const label = `Exit ${road.junctionRef}`;
      const suffix = destText ? ` <span class="road-dest">→ ${escapeHtml(destText)}</span>` : '';
      return `<span class="road-title-badges">${shieldsHtml}${exitHtml}<span class="road-title-text">${escapeHtml(label)}${suffix}</span></span>`;
    }

    if (refs.length > 0) {
      const primaryRef = formatRefLabel(refs[0]);
      const kindWord = road.type === 'motorway_link' || road.type === 'trunk_link' ? 'Ramp' : 'Link';
      const label = destText ? `${primaryRef} → ${destText}` : `${primaryRef} ${kindWord}`;
      return `<span class="road-title-badges">${shieldsHtml}<span class="road-title-text">${escapeHtml(label)}</span></span>`;
    }
  }

  if (refs.length > 0) {
    const primaryLabel = formatRefLabel(refs[0]);
    const cleanName = road.name.trim();
    const isRedundant =
      !cleanName ||
      cleanName.toLowerCase() === primaryLabel.toLowerCase() ||
      cleanName.toLowerCase() === (road.ref ?? '').trim().toLowerCase() ||
      /^interstate\s+\d+/i.test(cleanName);

    const text = isRedundant ? primaryLabel : `${primaryLabel} · ${cleanName}`;
    return `<span class="road-title-badges">${shieldsHtml}<span class="road-title-text">${escapeHtml(text)}</span></span>`;
  }

  return `<span class="road-title-text">${escapeHtml(road.name)}</span>`;
}

function parseRefs(ref: string | undefined): string[] {
  if (!ref) return [];
  return ref
    .split(';')
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 2);
}

function formatRefLabel(raw: string): string {
  const interstate = /^(?:I|Interstate)[-\s]?(\d+[A-Z]?)$/i.exec(raw);
  if (interstate) return `I-${interstate[1].toUpperCase()}`;
  const us = /^US[-\s]?(\d+[A-Z]?)$/i.exec(raw);
  if (us) return `US ${us[1].toUpperCase()}`;
  return raw;
}

function formatDestination(destRef: string | undefined, dest: string | undefined): string {
  const parts: string[] = [];
  if (destRef) parts.push(destRef.split(';')[0].trim());
  if (dest) {
    const place = dest.split(';')[0].trim();
    if (place && !parts.includes(place)) parts.push(place);
  }
  return parts.join(' ');
}

function renderShield(rawRef: string): string {
  const interstate = /^(?:I|Interstate)[-\s]?(\d+[A-Z]?)$/i.exec(rawRef);
  if (interstate) return renderInterstateShield(interstate[1].toUpperCase());

  const us = /^US[-\s]?(\d+[A-Z]?)$/i.exec(rawRef);
  if (us) return renderUsRouteShield(us[1].toUpperCase());

  return `<span class="route-sign" title="${escapeHtml(rawRef)}">${escapeHtml(rawRef)}</span>`;
}

/** Classic red-and-blue US Interstate shield SVG with the route number inside. */
function renderInterstateShield(num: string): string {
  const width = num.length >= 3 ? 34 : 28;
  const fontSize = num.length >= 3 ? 11.5 : 13.5;
  return `<svg class="route-shield route-shield--interstate" viewBox="0 0 32 30" width="${width}" height="24" role="img" aria-label="Interstate ${escapeHtml(num)}">
    <path d="M3 3.5C8 2 13.5 2 16 4c2.5-2 8-2 13-0.5.6 5.5.4 13.2-3.4 18.4C22.8 25.8 19.3 27.6 16 28.6c-3.3-1-6.8-2.8-9.6-6.7C2.6 16.7 2.4 9 3 3.5z" fill="#1d4ed8" stroke="#ffffff" stroke-width="2"/>
    <path d="M3.2 4.2C8.1 2.7 13.4 2.7 16 4.6c2.6-1.9 7.9-1.9 12.8-.4.2 2 .3 4.1.1 5.6H3.1c-.2-1.5-.1-3.6.1-5.6z" fill="#c81e2b"/>
    <path d="M3.1 9.8H28.9" stroke="#ffffff" stroke-width="1.3"/>
    <text x="16" y="22.2" text-anchor="middle" fill="#ffffff" font-family="Arial,Helvetica,sans-serif" font-weight="800" font-size="${fontSize}">${escapeHtml(num)}</text>
  </svg>`;
}

/** Classic US Route shield SVG with the route number inside. */
function renderUsRouteShield(num: string): string {
  const width = num.length >= 3 ? 32 : 26;
  const fontSize = num.length >= 3 ? 11.5 : 13.5;
  return `<svg class="route-shield route-shield--us" viewBox="0 0 32 30" width="${width}" height="24" role="img" aria-label="US Route ${escapeHtml(num)}">
    <path d="M4 4.5h24c-.5 5 .5 8 .5 11.5 0 6.8-5.6 10.6-12.5 12.2C9.1 26.6 3.5 22.8 3.5 16c0-3.5 1-6.5.5-11.5z" fill="#f8fafc" stroke="#0f172a" stroke-width="2"/>
    <path d="M4.2 9.2h23.6" stroke="#0f172a" stroke-width="1.2"/>
    <text x="16" y="21.8" text-anchor="middle" fill="#0f172a" font-family="Arial,Helvetica,sans-serif" font-weight="800" font-size="${fontSize}">${escapeHtml(num)}</text>
  </svg>`;
}

/** Classic green highway EXIT sign badge with the exit number inside. */
function renderExitLogo(exitNum: string): string {
  return `<span class="exit-sign" aria-label="Exit ${escapeHtml(exitNum)}"><span class="exit-sign__label">EXIT</span><span class="exit-sign__num">${escapeHtml(exitNum)}</span></span>`;
}
