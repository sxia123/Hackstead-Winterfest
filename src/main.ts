// Entry point: sets up the map and the "Check this area" button.
// Weather and the risk model will be added in their own files under src/.

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import { fetchRoads } from './roads';
import type { BoundingBox, Road } from './roads';

// Starting view: Ithaca, NY (a hilly upstate town) as a placeholder for our
// demo case study. Change these if we pick a different town.
const START_CENTER: L.LatLngTuple = [42.443, -76.502];
const START_ZOOM = 14;

// Below this zoom level the visible area is bigger than about one town,
// which would mean too many roads and API calls. We block analysis there.
export const MIN_ANALYSIS_ZOOM = 13;

const map = L.map('map').setView(START_CENTER, START_ZOOM);

// OpenStreetMap tiles. The attribution text is required by OSM's terms.
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

// All drawn roads go in one layer group so we can clear them in one call.
const roadLayer = L.layerGroup().addTo(map);

const zoomMessage = getElement('zoom-message', HTMLDivElement);
const checkButton = getElement('check-area', HTMLButtonElement);
const statusLine = getElement('status', HTMLParagraphElement);

// When zoomed out too far: show the message and disable the button.
function updateZoomState(): void {
  const tooFar = map.getZoom() < MIN_ANALYSIS_ZOOM;
  zoomMessage.hidden = !tooFar;
  checkButton.disabled = tooFar;
}
map.on('zoomend', updateZoomState);
updateZoomState();

checkButton.addEventListener('click', loadRoadsForView);

async function loadRoadsForView(): Promise<void> {
  const b = map.getBounds();
  const box: BoundingBox = {
    south: b.getSouth(),
    west: b.getWest(),
    north: b.getNorth(),
    east: b.getEast(),
  };

  checkButton.disabled = true;
  statusLine.textContent = 'Loading roads…';

  try {
    const roads = await fetchRoads(box);
    drawRoads(roads);
    const bridges = roads.filter((r) => r.isBridge).length;
    statusLine.textContent =
      `${roads.length} road segment${roads.length === 1 ? '' : 's'}, ` +
      `${bridges} bridge${bridges === 1 ? '' : 's'}`;
  } catch (err) {
    console.error(err);
    statusLine.textContent =
      'Could not load roads (the map data server may be busy). Try again in a minute.';
  } finally {
    updateZoomState(); // re-enables the button if still zoomed in
  }
}

function drawRoads(roads: Road[]): void {
  roadLayer.clearLayers();

  for (const road of roads) {
    // Placeholder colors until the risk model exists:
    // bridges in purple so we can see them, everything else in blue.
    const line = L.polyline(road.points, {
      color: road.isBridge ? '#7b1fa2' : '#1565c0',
      weight: road.isBridge ? 6 : 4,
      opacity: 0.8,
    });

    line.bindPopup(
      `<strong>${escapeHtml(road.name)}</strong><br>` +
        `Type: ${road.type.replace('_', ' ')}<br>` +
        `Lanes: ${road.lanes}<br>` +
        `Bridge: ${road.isBridge ? 'yes' : 'no'}`
    );
    line.addTo(roadLayer);
  }
}

// Road names come from OpenStreetMap (anyone can edit it), so escape them
// before putting them into HTML.
function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Find an element in index.html by id and check it's the kind we expect.
// Fails loudly at startup if someone renames an id in the HTML, instead of
// breaking later with a confusing "cannot read property of null".
function getElement<T extends HTMLElement>(
  id: string,
  kind: { new (): T }
): T {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) {
    throw new Error(`index.html is missing <${kind.name}> with id="${id}"`);
  }
  return el;
}
