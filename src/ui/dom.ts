// Small helpers shared by the UI files.

/**
 * Find an element in index.html by id and check it's the kind we expect.
 * Fails loudly at startup if someone renames an id in the HTML, instead of
 * breaking later with a confusing "cannot read property of null".
 */
export function getElement<T extends HTMLElement>(id: string, kind: { new (): T }): T {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) {
    throw new Error(`index.html is missing <${kind.name}> with id="${id}"`);
  }
  return el;
}

let replaying = false;
/** During a storm replay, times show their date and never say "Now". */
export function setReplayTimes(on: boolean): void {
  replaying = on;
}

/** "Sat 3 PM" in the viewer's own time zone. During a replay, "Apr 5, 3 PM". */
export function formatHour(date: Date): string {
  if (replaying) {
    return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' });
  }
  return date.toLocaleString(undefined, { weekday: 'short', hour: 'numeric' });
}

/** "Now", "In 1 hour", "In 5 hours". */
export function hoursFromNow(hourIndex: number): string {
  const h = Math.round(hourIndex);
  if (replaying) return `Hour ${h + 1}`;
  if (h === 0) return 'Now';
  return `In ${h} hour${h === 1 ? '' : 's'}`;
}

/** Compass words for a direction in degrees: 0 = "north". */
export function compassName(degrees: number): string {
  const names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return names[Math.round(degrees / 45) % 8];
}
