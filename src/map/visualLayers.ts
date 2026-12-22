// Display-only layers: contour styling, terrain tint + hillshade, straight airstrip overlay.
// Reads coordinates in memory; never writes survey, DWG or export data.
import * as maplibregl from 'maplibre-gl';
import * as turf from '@turf/turf';

const INDEX: any = ['==', ['%', ['get', 'elev'], 25], 0];
const every = (step: number): any => ['==', ['%', ['get', 'elev'], step], 0];

const CONTOUR_LAYERS = ['contour-casing', 'contour-lines', 'contour-labels', 'contour-labels-minor'];
export const RELIEF_LAYERS = ['relief-tint', 'relief-shade'];
const RUNWAY_OLD = ['airstrip-runway', 'airstrip-runway-line'];
const RUNWAY_NEW = ['runway-strip', 'runway-edge', 'runway-centre', 'runway-label'];

/** Contour lines sit above roads (so roads never hide them) and below pins and names. */
export function addContours(m: maplibregl.Map) {
  const w = (idx: number, other: number): any => ['interpolate', ['linear'], ['zoom'], 9.5, ['case', INDEX, idx * 0.7, other * 0.6], 14, ['case', INDEX, idx, other], 18, ['case', INDEX, idx * 1.3, other * 1.3]];
  const layout: any = { 'line-join': 'round', 'line-cap': 'round' };
  m.addLayer({ id: 'contour-casing', type: 'line', source: 'contours', minzoom: 9.5, filter: every(5), layout, paint: { 'line-color': '#1b1000', 'line-width': w(4.6, 2.8), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 9.5, 0.45, 13, 0.7] } }, 'roads-label');
  m.addLayer({ id: 'contour-lines', type: 'line', source: 'contours', minzoom: 9.5, filter: every(5), layout, paint: { 'line-color': ['case', INDEX, '#00e8ff', '#a6f4ff'], 'line-width': w(2.4, 1.2), 'line-opacity': 1 } }, 'roads-label');
  const label = (id: string, minzoom: number, filter: any) => m.addLayer({
    id, type: 'symbol', source: 'contours', minzoom, filter,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': ['concat', ['to-string', ['get', 'elev']], ' m'], 'text-font': ['Open Sans Semibold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10, 16, 13], 'text-max-angle': 40, 'text-padding': 14 },
    paint: { 'text-color': ['case', INDEX, '#7ff4ff', '#d8fbff'], 'text-halo-color': 'rgba(24,14,0,.92)', 'text-halo-width': 2 },
  }, 'poi-labels');
  label('contour-labels-minor', 13.5, ['all', every(5), ['!', INDEX]]);
  label('contour-labels', 10, ['all', every(5), INDEX]);
}

export function setContourLayers(m: maplibregl.Map, on: boolean, step: number) {
  const f: Record<string, any> = { 'contour-casing': every(step), 'contour-lines': every(step), 'contour-labels': ['all', every(step), INDEX], 'contour-labels-minor': ['all', every(step), ['!', INDEX]] };
  for (const id of CONTOUR_LAYERS) if (m.getLayer(id)) { m.setFilter(id, f[id]); m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }
}

/** Hypsometric tint + hillshade from their own copy of the elevation tiles (real metres, not exaggerated). */
export function addRelief(m: maplibregl.Map, dem: Record<string, unknown>) {
  m.addSource('dem-relief', { type: 'raster-dem', tileSize: 256, ...dem } as any);
  m.addLayer({ id: 'relief-tint', type: 'color-relief', source: 'dem-relief', paint: { 'color-relief-opacity': 0.22, 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 110, '#1f7a5a', 120, '#6fae4e', 130, '#e3cf62', 140, '#d98a3d', 150, '#a9562f', 165, '#efe6dc'] } } as any);
  m.addLayer({ id: 'relief-shade', type: 'hillshade', source: 'dem-relief', paint: { 'hillshade-exaggeration': 0.55, 'hillshade-illumination-anchor': 'map' } } as any);
}

export function setReliefVisible(m: maplibregl.Map, on: boolean) {
  for (const id of RELIEF_LAYERS) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
}

/** Season and time of day: sun direction for the shading, a touch cooler and greener after rain. */
export function lightVisuals(m: maplibregl.Map, azimuth: number, night: number, wet: number, streets: boolean) {
  if (m.getLayer('relief-shade')) {
    m.setPaintProperty('relief-shade', 'hillshade-illumination-direction', Math.round(azimuth) % 360);
    m.setPaintProperty('relief-shade', 'hillshade-shadow-color', wet > 0.5 ? '#10303a' : '#3d1f08');
    m.setPaintProperty('relief-shade', 'hillshade-highlight-color', night > 0.5 ? '#6f86c4' : '#fff3d6');
  }
  if (m.getLayer('relief-tint')) m.setPaintProperty('relief-tint', 'color-relief-opacity', (0.22 + wet * 0.08) * (1 - night * 0.6));
  if (!m.getLayer('contour-lines')) return;
  // bright cyan reads on satellite imagery; the pale street map needs a deep blue with a white rim instead
  const [index, other] = streets ? ['#00485f', '#0b7390'] : wet > 0.5 ? ['#3dffd0', '#c8ffee'] : ['#00e8ff', '#a6f4ff'];
  m.setPaintProperty('contour-lines', 'line-color', ['case', INDEX, index, other]);
  m.setPaintProperty('contour-casing', 'line-color', streets ? '#ffffff' : '#1b1000');
}

/** A straight runway strip built from the two end midpoints of the mapped runway outline. */
export async function addStraightRunway(m: maplibregl.Map, url: string) {
  const data = await (await fetch(url)).json();
  const ring: number[][] | undefined = data.features.find((f: any) => f.properties.aeroway === 'runway')?.geometry.coordinates[0].slice(0, -1);
  if (!ring || ring.length < 4 || m.getSource('runway-fix')) return;
  const edges = ring.map((a, i) => { const b = ring[(i + 1) % ring.length]; return { d: turf.distance(a, b, { units: 'meters' }), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; }).sort((x, y) => x.d - y.d);
  const width = (edges[0].d + edges[1].d) / 2;
  const [a, b] = [edges[0].mid, edges[1].mid].sort((p, q) => p[0] - q[0]); // west end first
  const length = turf.distance(a, b, { units: 'meters' }), bearing = turf.bearing(a, b);
  const centre = Array.from({ length: 41 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / 40, a[1] + ((b[1] - a[1]) * i) / 40]);
  const side = (s: number) => centre.map((p) => turf.destination(p, (width / 2) * s, bearing + 90, { units: 'meters' }).geometry.coordinates);
  const outline = [...side(1), ...side(-1).reverse()]; outline.push(outline[0]);
  const deg = (v: number) => Math.round((v + 360) % 360);
  m.addSource('runway-fix', { type: 'geojson', data: { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { part: 'strip' }, geometry: { type: 'Polygon', coordinates: [outline] } },
    { type: 'Feature', properties: { part: 'centre', label: `Dadaab Airstrip · ${Math.round(length / 10) * 10} m · ${deg(bearing)}° / ${deg(bearing + 180)}° true` }, geometry: { type: 'LineString', coordinates: centre } },
  ] } } as any);
  const part = (p: string): any => ['==', ['get', 'part'], p];
  m.addLayer({ id: 'runway-strip', type: 'fill', source: 'runway-fix', filter: part('strip'), paint: { 'fill-color': '#2b3035', 'fill-opacity': 0.8 } }, 'contour-casing');
  m.addLayer({ id: 'runway-edge', type: 'line', source: 'runway-fix', filter: part('strip'), paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 17, 2.2] } }, 'contour-casing');
  m.addLayer({ id: 'runway-centre', type: 'line', source: 'runway-fix', filter: part('centre'), paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 17, 2], 'line-dasharray': [6, 5] } }, 'contour-casing');
  m.addLayer({ id: 'runway-label', type: 'symbol', source: 'runway-fix', filter: part('centre'), minzoom: 13.5, layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'label'], 'text-font': ['Open Sans Semibold'], 'text-size': 12, 'text-offset': [0, -1.4] }, paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(10,14,12,.95)', 'text-halo-width': 2 } }, 'poi-labels');
  setRunwayOverlay(m, true);
}

export function setRunwayOverlay(m: maplibregl.Map, on: boolean) {
  if (!m.getLayer('runway-strip')) return;
  for (const id of RUNWAY_NEW) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  for (const id of RUNWAY_OLD) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
}
