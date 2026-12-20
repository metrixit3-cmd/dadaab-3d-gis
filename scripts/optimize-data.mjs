// Slims data-raw/raw/* into compact web files in public/data/*.
//  - rounds coordinates, drops unused attributes, simplifies lines/polygons (turf.simplify, tolerance 0.00005 deg where appropriate)
//  - gives every building a visible 3D height (8-18 m) + colour tone
//  - writes a tiny building "mask" (grid centres) so the main thread never has to parse the 90k-building file
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as turf from '@turf/turf';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data-raw', 'raw');
const OUT = path.join(ROOT, 'public', 'data');
fs.mkdirSync(OUT, { recursive: true });
const rd = (n, fb) => (fs.existsSync(path.join(RAW, n)) ? JSON.parse(fs.readFileSync(path.join(RAW, n), 'utf8')) : fb);
const wr = (n, o) => { const p = path.join(OUT, n); fs.writeFileSync(p, JSON.stringify(o)); console.log(n.padEnd(26), (fs.statSync(p).size / 1024).toFixed(0).padStart(7), 'KB', Array.isArray(o.features) ? o.features.length + ' features' : ''); };
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const rnd = (c) => (typeof c[0] === 'number' ? [r5(c[0]), r5(c[1])] : c.map(rnd));
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };
const dedupeRing = (r) => { const o = [r[0]]; for (let i = 1; i < r.length; i++) if (r[i][0] !== o.at(-1)[0] || r[i][1] !== o.at(-1)[1]) o.push(r[i]); return o; };
const simp = (f, tol) => { try { return turf.simplify(f, { tolerance: tol, highQuality: false, mutate: false }); } catch { return f; } };

/* ---------------------------------------------------------------- buildings */
{
  const src = rd('buildings.geojson', { features: [] }).features;
  const KMAP = { shelter: 's', school: 'c', health: 'h', admin: 'a', market: 'm', worship: 'w' };
  const out = [];
  const mask = new Set();
  const CELL = 0.00014; // ~15 m
  for (const f of src) {
    if (f.geometry?.type !== 'Polygon') continue;
    const ring = dedupeRing(rnd(f.geometry.coordinates[0]));
    if (ring.length < 4) continue;
    let x0 = 999, y0 = 999, x1 = -999, y1 = -999;
    for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const wM = (x1 - x0) * 111320, hM = (y1 - y0) * 110574;
    if (wM * hM < 14) continue; // sheds / slivers
    const kind = f.properties.kind || 'shelter', k = KMAP[kind] || 's';
    const r = hash(String(f.properties.id || ring[0]));
    let height;
    if (k === 's') height = 8 + r * 3;            // houses / shelters 8-11 m
    else if (k === 'm' || k === 'w') height = 12 + r * 3; // 12-15 m
    else height = 14 + r * 4;                      // schools, clinics, admin 14-18 m
    const props = { height: +height.toFixed(1), t: Math.floor(hash('t' + (f.properties.id || ring[0])) * 4) };
    if (k !== 's') props.k = k;
    if (k !== 's') { props.id = f.properties.id; if (f.properties.name) props.name = f.properties.name; }
    out.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring] } });
    mask.add(Math.floor((x0 + x1) / 2 / CELL) + ',' + Math.floor((y0 + y1) / 2 / CELL));
  }
  wr('buildings.geojson', { type: 'FeatureCollection', features: out });
  const flat = [];
  for (const k of mask) { const [a, b] = k.split(',').map(Number); flat.push(a, b); }
  fs.writeFileSync(path.join(OUT, 'buildings-mask.json'), JSON.stringify({ cell: CELL, c: flat }));
  console.log('buildings-mask.json'.padEnd(26), (fs.statSync(path.join(OUT, 'buildings-mask.json')).size / 1024).toFixed(0).padStart(7), 'KB', mask.size / 1 + ' cells');
}

/* -------------------------------------------------------------------- roads */
{
  const src = rd('roads.geojson', { features: [] }).features;
  const out = [];
  for (const f of src) {
    if (!f.geometry || !/LineString/.test(f.geometry.type)) continue;
    let g = simp({ type: 'Feature', properties: {}, geometry: f.geometry }, 0.00003);
    const props = { highway: f.properties.highway };
    if (f.properties.name) props.name = f.properties.name;
    if (f.properties.ref) props.ref = f.properties.ref;
    out.push({ type: 'Feature', properties: props, geometry: { type: g.geometry.type, coordinates: rnd(g.geometry.coordinates) } });
  }
  wr('roads.geojson', { type: 'FeatureCollection', features: out });
}

/* ---------------------------------------------------- small / polygon layers */
const slimPoly = (name, outName, keep, tol) => {
  const fc = rd(name, { features: [] });
  const out = fc.features.filter((f) => f.geometry).map((f) => {
    const g = tol ? simp({ type: 'Feature', properties: {}, geometry: f.geometry }, tol).geometry : f.geometry;
    const props = {}; for (const k of keep) if (f.properties?.[k] !== undefined) props[k] = f.properties[k];
    return { type: 'Feature', properties: props, geometry: { type: g.type, coordinates: rnd(g.coordinates) } };
  });
  wr(outName, { type: 'FeatureCollection', features: out });
};
slimPoly('waterways.geojson', 'waterways.geojson', ['natural', 'waterway', 'intermittent', 'name'], 0.00003);
slimPoly('vegetation.geojson', 'vegetation.geojson', ['natural', 'landuse'], 0.00005);
slimPoly('pois.geojson', 'pois.geojson', ['id', 'name', 'kind', 'place', 'amenity'], 0);
slimPoly('flood-corridor.geojson', 'flood-corridor.geojson', [], 0.00005);
slimPoly('flood-zones.geojson', 'flood-zones.geojson', ['areaHa'], 0.00005);

/* ------------------------------------------------------------------- lights */
{
  const src = rd('lights.geojson', { features: [] }).features;
  const out = src.filter((_, i) => i % 2 === 0 || src[i].properties.kind !== 'shelter').map((f) => ({ type: 'Feature', properties: { kind: f.properties.kind }, geometry: { type: 'Point', coordinates: rnd(f.geometry.coordinates) } }));
  wr('lights.geojson', { type: 'FeatureCollection', features: out });
}

/* --------------------------------------------------- zones + flood metadata */
fs.writeFileSync(path.join(OUT, 'zones.json'), JSON.stringify(rd('zones.json', [])));
{
  const m = rd('flood-meta.json', {});
  const meta = {
    title: 'Satellite-detected water extent, Dagahaley area, Dadaab Sub-County',
    analysisDate: m.analysisDate, publishedDate: m.publishedDate,
    sensor: 'Sentinel-2 (10 m), 26 Mar 2023',
    analyzedAreaKm2: m.analyzedAreaKm2, floodedAreaKm2: m.floodedAreaKm2,
    populationInAnalyzedArea: m.populationInAnalyzedArea, populationExposed: m.populationExposed, populationSource: m.populationSource,
    status: 'Preliminary analysis, not validated in the field',
    camp: m.camp, summary: String(m.summary || '').replace(/UNOSAT/gi, 'The analysis'),
    floodBbox: m.floodBbox, analysisBbox: m.analysisBbox,
  };
  fs.writeFileSync(path.join(OUT, 'flood-meta.json'), JSON.stringify(meta));
  console.log('flood-meta.json written');
}
// the survey is produced by convert-survey.mjs
if (!fs.existsSync(path.join(OUT, 'dadaab-survey.geojson'))) console.warn('! dadaab-survey.geojson missing - run npm run data:survey');

let total = 0; const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : (total += fs.statSync(p).size); } }; walk(OUT);
console.log('TOTAL public/data:', (total / 1048576).toFixed(2), 'MB');
