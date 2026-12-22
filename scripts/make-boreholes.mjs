// Builds public/data/boreholes.geojson from open data only (WPdx+ and OpenStreetMap). No values are invented.
// Usage: node scripts/make-boreholes.mjs [saved-overpass-response.json]
import { readFileSync, writeFileSync } from 'node:fs';

const BBOX = { s: -0.25, w: 40.0, n: 0.45, e: 40.65 };
const CENTRE = [40.307, 0.09], MAX_KM = 30;
const km = (a, b) => Math.hypot((a[0] - b[0]) * 111.32, (a[1] - b[1]) * 110.57);

const where = `lat_deg between ${BBOX.s} and ${BBOX.n} AND lon_deg between ${BBOX.w} and ${BBOX.e} AND water_source_clean='Borehole/Tubewell'`;
const wpdx = await (await fetch(`https://data.waterpointdata.org/resource/eqje-vguj.json?$limit=2000&$where=${encodeURIComponent(where)}`)).json();

const q = `[out:json][timeout:60];nwr["man_made"~"^(water_well|borehole)$"](${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e});out center tags;`;
let osm = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')).elements.filter((e) => /^(water_well|borehole)$/.test(e.tags?.man_made ?? '')) : undefined;
if (!osm) for (const url of ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter']) {
  try { const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': 'map-build-script' } }); osm = JSON.parse(await r.text()).elements; break; } catch (e) { console.warn(url, e.message.slice(0, 80)); }
}
if (!osm) throw new Error('No Overpass mirror answered; boreholes.geojson left unchanged');

const feature = (lng, lat, properties) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [+lng.toFixed(6), +lat.toFixed(6)] } });
const out = wpdx.map((r) => feature(+r.lon_deg, +r.lat_deg, {
  id: r.wpdx_id, name: `UNHCR borehole ${r.wpdx_id.slice(-7)}`, status: 'estimated', yield: null,
  source: 'UNHCR records via WPdx+', reported: r.report_date?.slice(0, 7) ?? null,
  note: `Water available when visited: ${r.status_id}. The same record is categorised "${r.status_clean}". Not checked since.`,
}));
for (const e of osm) {
  const lng = e.lon ?? e.center.lon, lat = e.lat ?? e.center.lat, t = e.tags ?? {};
  const twin = out.find((f) => km(f.geometry.coordinates, [lng, lat]) < 0.08);
  if (twin) { if (t.name) twin.properties.name = t.name; continue; }
  const status = /abandon/i.test(t.name ?? '') || t.operational_status === 'closed' ? 'non-functional' : t.operational_status === 'operational' ? 'functional' : 'estimated';
  out.push(feature(lng, lat, {
    id: `osm-${e.id}`, name: t.name ?? 'Borehole (unnamed)', status, yield: null, source: 'OpenStreetMap', reported: null,
    note: status === 'estimated' ? 'No working status recorded.' : 'Status as tagged by OpenStreetMap contributors; visit date not recorded.',
  }));
}
const features = out.filter((f) => km(f.geometry.coordinates, CENTRE) <= MAX_KM);
writeFileSync(new URL('../public/data/boreholes.geojson', import.meta.url), JSON.stringify({ type: 'FeatureCollection', retrieved: new Date().toISOString().slice(0, 10), features }));
console.log(features.length, features.reduce((c, f) => ((c[f.properties.status] = (c[f.properties.status] ?? 0) + 1), c), {}));
