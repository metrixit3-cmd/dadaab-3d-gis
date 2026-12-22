// Display-only overlays: boreholes, walking-distance rings and the rainfall emphasis on the Dagahaley flood extent.
import * as maplibregl from 'maplibre-gl';
import { STATUS_META, rainBoost, serving, type Borehole, type WaterState } from '../lib/water';

const point = (b: Borehole) => ({ type: 'Feature' as const, properties: { id: b.id, name: b.name, status: b.status }, geometry: { type: 'Point' as const, coordinates: [b.lng, b.lat] } });
const circle = (b: Borehole, r: number) => ({
  type: 'Feature' as const, properties: { r, estimated: b.status !== 'functional' },
  geometry: { type: 'Polygon' as const, coordinates: [Array.from({ length: 73 }, (_, i) => {
    const a = (i / 72) * Math.PI * 2;
    return [b.lng + (r * Math.cos(a)) / (111320 * Math.cos((b.lat * Math.PI) / 180)), b.lat + (r * Math.sin(a)) / 110574];
  })] },
});
const fc = (features: any[]) => ({ type: 'FeatureCollection' as const, features });
const color: any = ['match', ['get', 'status'], 'functional', STATUS_META.functional.color, 'non-functional', STATUS_META['non-functional'].color, STATUS_META.estimated.color];

export function addWater(m: maplibregl.Map) {
  m.addLayer({ id: 'rain-flood-fill', type: 'fill', source: 'flood-extent', paint: { 'fill-color': '#3fd2ff', 'fill-opacity': 0 } }, 'flood-outline');
  m.addLayer({ id: 'rain-flood-glow', type: 'line', source: 'flood-extent', paint: { 'line-color': '#7fe6ff', 'line-width': 9, 'line-blur': 6, 'line-opacity': 0 } }, 'flood-outline');
  m.addSource('borehole-rings', { type: 'geojson', data: fc([]) });
  m.addSource('boreholes', { type: 'geojson', data: fc([]) });
  m.addLayer({ id: 'ring-fill', type: 'fill', source: 'borehole-rings', paint: { 'fill-color': '#d946ef', 'fill-opacity': 0.05 } }, 'poi-labels');
  m.addLayer({ id: 'ring-casing', type: 'line', source: 'borehole-rings', paint: { 'line-color': '#2a0a33', 'line-width': 5, 'line-opacity': 0.55 } }, 'poi-labels');
  m.addLayer({ id: 'ring-line', type: 'line', source: 'borehole-rings', filter: ['!', ['get', 'estimated']], paint: { 'line-color': '#f5a9ff', 'line-width': ['match', ['get', 'r'], 500, 3, 2.2] } }, 'poi-labels');
  m.addLayer({ id: 'ring-line-est', type: 'line', source: 'borehole-rings', filter: ['get', 'estimated'], paint: { 'line-color': '#f5a9ff', 'line-width': ['match', ['get', 'r'], 500, 3, 2.2], 'line-dasharray': [3, 2] } }, 'poi-labels');
  m.addLayer({ id: 'borehole-points', type: 'circle', source: 'boreholes', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 4, 16, 9], 'circle-color': color, 'circle-stroke-color': '#06202b', 'circle-stroke-width': 2.5 } });
  m.addLayer({ id: 'borehole-labels', type: 'symbol', source: 'boreholes', minzoom: 13, layout: { 'text-field': ['get', 'name'], 'text-font': ['Open Sans Semibold'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': '#d5f3ff', 'text-halo-color': 'rgba(3,22,32,.95)', 'text-halo-width': 1.6 } });
}

export function applyWater(m: maplibregl.Map, list: Borehole[], s: WaterState, selected: string | null) {
  if (!m.getLayer('borehole-points')) return;
  const src = (id: string) => m.getSource(id) as maplibregl.GeoJSONSource;
  src('boreholes').setData(fc(s.boreholes ? list.filter((b) => s.show[b.status]).map(point) : []));
  const picked = list.find((b) => b.id === selected);
  const around = !s.rings ? [] : picked ? [picked] : serving(list).filter((b) => s.show[b.status]);
  src('borehole-rings').setData(fc(around.flatMap((b) => [circle(b, 1000), circle(b, 500)])));
  const boost = s.rain ? rainBoost(s.window) : 0;
  m.setPaintProperty('rain-flood-fill', 'fill-opacity', boost * 0.38);
  m.setPaintProperty('rain-flood-glow', 'line-opacity', boost * 0.95);
}

export function boreholePopupHtml(b: Borehole) {
  const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  const rows = [['status', STATUS_META[b.status].label], ['yield', b.yield ?? 'not recorded'], ['source', b.source], ['reported', b.reported ?? 'date not recorded'], ['note', b.note]];
  return `<div class="dd-pop-title">${esc(b.name)}</div><table class="dd-pop-table">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>`;
}
