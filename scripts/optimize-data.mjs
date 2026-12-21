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
    // ---- building type (ESTIMATED: no roof/wall material exists for Dadaab, so it comes from footprint size, shape and use)
    //  m = makuti / small thatched hut (tiny or round footprint)   l = local build (mud / timber / iron-sheet shelter)
    //  p = permanent (masonry / large compound, and every public facility)
    let areaM2 = 0, perim = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = ring[i][0] * 111320 * Math.cos(ring[i][1] * Math.PI / 180), ay = ring[i][1] * 110574, bx = ring[i + 1][0] * 111320 * Math.cos(ring[i][1] * Math.PI / 180), by = ring[i + 1][1] * 110574;
      areaM2 += ax * by - bx * ay; perim += Math.hypot(bx - ax, by - ay);
    }
    areaM2 = Math.abs(areaM2) / 2;
    const compact = (4 * Math.PI * areaM2) / (perim * perim || 1);
    const round = (compact >= 0.82 && areaM2 < 60) || (ring.length - 1 >= 8 && compact >= 0.78 && areaM2 < 45);
    const cls = k !== 's' ? 'p' : areaM2 >= 48 ? 'p' : (areaM2 < 21 || round) ? 'm' : 'l';
    let height;
    if (k === 's') height = cls === 'm' ? 8 + r * 1.5 : cls === 'l' ? 9 + r * 2.5 : 11 + r * 3;   // makuti 8-9.5, local 9-11.5, permanent 11-14 m
    else if (k === 'm' || k === 'w') height = 12 + r * 3; // 12-15 m
    else height = 14 + r * 4;                      // schools, clinics, admin 14-18 m
    const props = { height: +height.toFixed(1), t: Math.floor(hash('t' + (f.properties.id || ring[0])) * 4), c: cls };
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
// the map is locked to these bounds (MapEngine maxBounds): anything outside can never be seen, so clip it away
const MAX_BOUNDS = [39.9, -0.45, 40.75, 0.5];
const clipToBounds = (g) => {
  try {
    const c = turf.bboxClip({ type: 'Feature', properties: {}, geometry: g }, MAX_BOUNDS).geometry;
    const n = JSON.stringify(c.coordinates).split('],[').length;
    return n < 2 || !c.coordinates.length ? null : c;
  } catch { return g; }
};
const slimPoly = (name, outName, keep, tol, clip = false) => {
  const fc = rd(name, { features: [] });
  const out = [];
  for (const f of fc.features) {
    if (!f.geometry) continue;
    let geom = f.geometry;
    if (clip) { geom = clipToBounds(geom); if (!geom) continue; }
    const g = tol ? simp({ type: 'Feature', properties: {}, geometry: geom }, tol).geometry : geom;
    const props = {}; for (const k of keep) if (f.properties?.[k] !== undefined) props[k] = f.properties[k];
    out.push({ type: 'Feature', properties: props, geometry: { type: g.type, coordinates: rnd(g.coordinates) } });
  }
  wr(outName, { type: 'FeatureCollection', features: out });
};
slimPoly('waterways.geojson', 'waterways.geojson', ['natural', 'waterway', 'intermittent', 'name'], 0.00003);
slimPoly('airstrip.geojson', 'airstrip.geojson', ['aeroway', 'name', 'icao'], 0);
slimPoly('vegetation.geojson', 'vegetation.geojson', ['natural', 'landuse'], 0.00005);
/* POIs: drop junk, fix spelling + kind, keep the original OSM spelling as a searchable alias */
{
  const JUNK = /^(qq|rayan enterprises ltd|j ?6|j ?7 ?& ?8)$/i;
  const SPELL = [[/Dagahley/g, 'Dagahaley'], [/Despensary/g, 'Dispensary'], [/Orphange/g, 'Orphanage']];
  const kindOf = (n, k, props) => {
    if (props.place || /refugee camp$/i.test(n) || /^(dadaab|dagahaley|dagahley)$/i.test(n)) return 'place';
    if (/school|madrasa|madrassa|college|university/i.test(n)) return 'school';
    if (/dispensary|health|clinic|hospital/i.test(n)) return 'health';
    if (/mosque|masjid|church/i.test(n)) return 'worship';
    if (/police|compound|AP camp|post office|orphanage/i.test(n)) return 'admin';
    return k;
  };
  const fc = rd('pois.geojson', { features: [] });
  const out = [];
  for (const f of fc.features) {
    const raw = f.properties?.name;
    if (!raw || f.geometry?.type !== 'Point' || JUNK.test(raw.trim())) continue;
    let name = raw.trim();
    for (const [r, t] of SPELL) name = name.replace(r, t);
    const props = { id: f.properties.id, name, kind: kindOf(name, f.properties.kind, f.properties) };
    if (name !== raw.trim()) props.alias = raw.trim();
    out.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: rnd(f.geometry.coordinates) } });
  }
  // OSM tags the Dadaab airstrip (survey: "Airstrip") as "Hagadera Airport", 20 km from Hagadera
  out.push({ type: 'Feature', properties: { id: 'airstrip', name: 'Dadaab Airstrip', kind: 'admin', alias: 'Hagadera Airport' }, geometry: { type: 'Point', coordinates: [40.31737, 0.05873] } }); // centre of the OSM runway
  wr('pois.geojson', { type: 'FeatureCollection', features: out });
}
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
