// Converts the Dadaab town planning survey (AutoCAD DWG, UTM zone 37N / EPSG:32637, metres)
// into public/data/dadaab-survey.geojson (WGS84).  Usage: node scripts/convert-survey.mjs [file.dwg]
// Also accepts a survey shapefile (.shp) placed in data-raw/survey/ (reprojected if it is in UTM 37N/37S).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import proj4 from 'proj4';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data-raw', 'survey');
const OUT = path.join(ROOT, 'public', 'data', 'dadaab-survey.geojson');
proj4.defs('EPSG:32637', '+proj=utm +zone=37 +datum=WGS84 +units=m +no_defs');
// The DWG is drawn on the Kenyan survey datum, Arc 1960 / UTM 37N (EPSG:21097). Reading it as WGS84 put the whole plan ~320 m off:
// with this shift 134 of 163 surveyed buildings fall within 7 m (+/- grid step) of a mapped footprint, against 46 without it.
proj4.defs('EPSG:21097', '+proj=utm +zone=37 +ellps=clrk80 +towgs84=-160,-6,-302 +units=m +no_defs');
proj4.defs('EPSG:32737', '+proj=utm +zone=37 +south +datum=WGS84 +units=m +no_defs');
const FINE = [8, 4]; // metres east, north: residual after the datum shift (building-footprint match)
const toLL = (x, y, crs = 'EPSG:21097') => proj4(crs, 'WGS84', crs === 'EPSG:21097' ? [x + FINE[0], y + FINE[1]] : [x, y]).map((v) => +v.toFixed(6));
const SOURCE = 'Dadaab Plans 2A (town planning survey)';

const features = [];
const ringArea = (r) => { let a = 0; for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return Math.abs(a / 2); };
const cleanText = (t) => String(t ?? '').replace(/\\[A-Za-z][^;]*;/g, '').replace(/\\P/g, ' ').replace(/[{}]/g, '').replace(/\\~/g, ' ').trim();

async function fromDwg(file) {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const lib = await LibreDwg.create();
  const buf = fs.readFileSync(file);
  const data = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), Dwg_File_Type.DWG);
  const E = lib.convert(data).entities;
  const real = (p) => p && Math.abs(p.x) > 1000 && Math.abs(p.y) > -1; // drop stray 0,0 geometry

  // parcels + buildings (closed polylines)
  const polys = [];
  const lines = [];
  for (const e of E) {
    if (e.type !== 'LWPOLYLINE' || !e.vertices || e.vertices.length < 3) continue;
    const v = e.vertices.filter(real);
    if (v.length < 3) continue;
    const closed = (e.flag & 512) || (e.flag & 1) || Math.hypot(v[0].x - v.at(-1).x, v[0].y - v.at(-1).y) < 0.5;
    if (e.layer === 'Parcels' && closed) polys.push({ kind: 'parcel', layer: e.layer, v });
    else if (e.layer === 'BUILDINGS' && closed) polys.push({ kind: 'building', layer: e.layer, v });
  }
  for (const e of E) {
    if (e.type !== 'LINE') continue;
    if (!['Boundary', 'KU_BOUND', 'Airstrip', 'RD', 'RD0', 'cemetery', 'cemetery0', 'cemetery1', 'fc'].includes(e.layer)) continue;
    if (!real(e.startPoint) || !real(e.endPoint)) continue;
    lines.push({ layer: e.layer, a: e.startPoint, b: e.endPoint });
  }

  // plot-number labels (MTEXT on C-PROP-TEXT) -> assign to the parcel that contains them
  const labels = E.filter((e) => e.type === 'MTEXT' && e.layer === 'C-PROP-TEXT' && real(e.insertionPoint)).map((e) => ({ x: e.insertionPoint.x, y: e.insertionPoint.y, t: cleanText(e.text) })).filter((l) => l.t);
  const CELL = 200, grid = new Map();
  const bb = polys.map((p, i) => { let x0 = 1e99, y0 = 1e99, x1 = -1e99, y1 = -1e99; for (const q of p.v) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) { const k = cx + ',' + cy; (grid.get(k) || grid.set(k, []).get(k)).push(i); } return [x0, y0, x1, y1]; });
  const inside = (pt, v) => { let c = false; for (let i = 0, j = v.length - 1; i < v.length; j = i++) { if ((v[i].y > pt.y) !== (v[j].y > pt.y) && pt.x < ((v[j].x - v[i].x) * (pt.y - v[i].y)) / (v[j].y - v[i].y) + v[i].x) c = !c; } return c; };
  let labelled = 0;
  for (const l of labels) {
    for (const i of grid.get(Math.floor(l.x / CELL) + ',' + Math.floor(l.y / CELL)) || []) {
      const p = polys[i], b = bb[i];
      if (p.kind !== 'parcel' || p.plot) continue;
      if (l.x < b[0] || l.x > b[2] || l.y < b[1] || l.y > b[3]) continue;
      if (inside(l, p.v)) { p.plot = l.t; labelled++; break; }
    }
  }
  for (const p of polys) {
    const ring = p.v.map((q) => [q.x, q.y]); ring.push(ring[0]);
    const area = ringArea(ring);
    // a single 281 ha polygon encloses the whole planned area: it is an outline, not a plot (it would swallow clicks and tint everything)
    const props = p.kind === 'parcel' && area > 1e6
      ? { kind: 'block', name: 'Survey block outline', area_m2: Math.round(area), area_ha: +(area / 10000).toFixed(1), layer: p.layer, source: SOURCE }
      : p.kind === 'parcel'
      ? { kind: 'parcel', name: p.plot ? 'Plot ' + p.plot : 'Parcel', plot_no: p.plot || '', area_m2: Math.round(area), area_ha: +(area / 10000).toFixed(3), layer: p.layer, source: SOURCE }
      : { kind: 'building', name: 'Surveyed building', area_m2: Math.round(area), layer: p.layer, source: SOURCE };
    features.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring.map(([x, y]) => toLL(x, y))] } });
  }
  // boundary-type linework, merged per layer into MultiLineString
  const byLayer = {};
  for (const l of lines) (byLayer[l.layer] ||= []).push([toLL(l.a.x, l.a.y), toLL(l.b.x, l.b.y)]);
  const pretty = { Boundary: 'Survey boundary', KU_BOUND: 'Planned area boundary', Airstrip: 'Airstrip reserve (per survey plan)', RD: 'Road reserve', RD0: 'Road reserve', cemetery: 'Cemetery', cemetery0: 'Cemetery', cemetery1: 'Cemetery', fc: 'Fenced compound' };
  // the drawing's airstrip outline has turning bays and kinks: draw it as a straight strip that keeps the direction and
  // width of its two long sides and its full length
  const strip = lines.filter((l) => l.layer === 'Airstrip');
  if (strip.length > 2) {
    const len = (l) => Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
    const [s1, s2] = [...strip].sort((a, b) => len(b) - len(a));
    const o = s1.a, ux = (s1.b.x - o.x) / len(s1), uy = (s1.b.y - o.y) / len(s1);
    const along = (p) => (p.x - o.x) * ux + (p.y - o.y) * uy, across = (p) => (p.y - o.y) * ux - (p.x - o.x) * uy;
    const t = strip.flatMap((l) => [along(l.a), along(l.b)]), side = (across(s2.a) + across(s2.b)) / 2;
    const at = (a, c) => toLL(o.x + ux * a - uy * c, o.y + uy * a + ux * c);
    const [t0, t1] = [Math.min(...t), Math.max(...t)];
    byLayer.Airstrip = [[at(t0, 0), at(t1, 0)], [at(t1, 0), at(t1, side)], [at(t1, side), at(t0, side)], [at(t0, side), at(t0, 0)]];
    console.log('airstrip strip', Math.round(t1 - t0), 'x', Math.round(Math.abs(side)), 'm');
  }
  for (const [layer, coordinates] of Object.entries(byLayer))
    features.push({ type: 'Feature', properties: { kind: 'boundary', name: pretty[layer] || layer, layer, length_m: 0, source: SOURCE }, geometry: { type: 'MultiLineString', coordinates } });

  // landmarks: big TEXT labels on Plots layer, stacked lines merged (e.g. "UNHCR HQ", "PRIMARY / SCHOOL")
  const texts = E.filter((e) => e.type === 'TEXT' && e.layer === 'Plots' && real(e.startPoint) && (e.textHeight || 0) >= 19 && !/^\d+\s*M$/i.test(cleanText(e.text?.text ?? e.text))).map((e) => ({ x: e.startPoint.x, y: e.startPoint.y, h: e.textHeight, t: cleanText(typeof e.text === 'string' ? e.text : e.text?.text) })).filter((t) => t.t);
  texts.sort((a, b) => b.y - a.y);
  const used = new Set();
  for (let i = 0; i < texts.length; i++) {
    if (used.has(i)) continue;
    const grp = [texts[i]]; used.add(i);
    let last = texts[i];
    for (let j = i + 1; j < texts.length; j++) {
      if (used.has(j)) continue;
      const c = texts[j];
      if (Math.abs(c.x - last.x) < 8 && last.y - c.y > 0 && last.y - c.y < last.h * 2.2) { grp.push(c); used.add(j); last = c; }
    }
    const name = grp.map((g) => g.t).join(' ');
    const x = grp.reduce((s, g) => s + g.x, 0) / grp.length, y = grp.reduce((s, g) => s + g.y, 0) / grp.length;
    features.push({ type: 'Feature', properties: { kind: 'landmark', name, source: SOURCE }, geometry: { type: 'Point', coordinates: toLL(x, y) } });
  }
  // the two hospital labels are drawn small, so the size filter above skips them
  for (const e of E) {
    if (e.type !== 'TEXT' || e.layer !== 'Plots' || !real(e.startPoint)) continue;
    const t = cleanText(typeof e.text === 'string' ? e.text : e.text?.text);
    const name = t === 'HOSPITAL' ? 'EXISTING DADAAB HOSPITAL' : t === 'EXISTING LEVEL IV HOSPITAL' ? t : null;
    if (name) features.push({ type: 'Feature', properties: { kind: 'landmark', name, source: SOURCE }, geometry: { type: 'Point', coordinates: toLL(e.startPoint.x, e.startPoint.y) } });
  }
  // ---- landmark tidy-up: fix source typos, flag planned vs existing, drop road labels, make names unique
  const FIXES = [[/DEF+E?RR?ED/g, 'DEFERRED'], [/DEFFERED/g, 'DEFERRED']];
  const lms = features.filter((f) => f.properties.kind === 'landmark');
  for (const f of lms) {
    let n = f.properties.name.replace(/\s+/g, ' ').trim();
    for (const [r, t] of FIXES) n = n.replace(r, t);
    f.properties.name = n;
  }
  for (const f of lms) {
    const n = f.properties.name;
    if (/\broad$/i.test(n)) { f.properties.kind = 'drop'; continue; } // "Agtalehel Road" is a road label, not a landmark
    if (/^PROPOSED$/i.test(n)) f.properties.name = 'PROPOSED (use not labelled on plan)';
    f.properties.status = /^(PROPOSED|FUTURE|DEFERRED|DEFERED)\b/i.test(f.properties.name) ? 'proposed' : 'existing';
  }
  const seenName = {};
  for (const f of lms.filter((f) => f.properties.kind === 'landmark')) (seenName[f.properties.name] ||= []).push(f);
  for (const [n, arr] of Object.entries(seenName)) if (arr.length > 1) arr.forEach((f, i) => { f.properties.name = `${n} (${i + 1})`; });
  for (let i = features.length - 1; i >= 0; i--) if (features[i].properties.kind === 'drop') features.splice(i, 1);
  console.log(`DWG: parcels=${polys.filter((p) => p.kind === 'parcel').length} (labelled ${labelled}), buildings=${polys.filter((p) => p.kind === 'building').length}, boundary layers=${Object.keys(byLayer).length}, landmarks=${features.filter((f) => f.properties.kind === 'landmark').length}`);
}

async function fromShp(file) {
  const shapefile = await import('shapefile');
  const prj = fs.existsSync(file.replace(/\.shp$/i, '.prj')) ? fs.readFileSync(file.replace(/\.shp$/i, '.prj'), 'utf8') : '';
  const crs = /UTM.*37S|zone_37S|37S/i.test(prj) ? 'EPSG:32737' : /UTM|Transverse_Mercator/i.test(prj) && !/GCS_WGS_1984"?,DATUM/.test(prj.slice(0, 12)) && /PROJCS/.test(prj) ? 'EPSG:32637' : null;
  const src = await shapefile.open(file);
  const tr = (c) => (typeof c[0] === 'number' ? (crs ? toLL(c[0], c[1], crs) : [+c[0].toFixed(6), +c[1].toFixed(6)]) : c.map(tr));
  for (let r = await src.read(); !r.done; r = await src.read()) {
    const f = r.value; if (!f.geometry) continue;
    features.push({ type: 'Feature', properties: { kind: 'parcel', name: f.properties?.NAME || f.properties?.PLOT_NO || 'Survey feature', ...f.properties, source: path.basename(file) }, geometry: { type: f.geometry.type, coordinates: tr(f.geometry.coordinates) } });
  }
}

const arg = process.argv[2];
const files = arg ? [arg] : fs.readdirSync(SRC_DIR).map((f) => path.join(SRC_DIR, f));
for (const f of files) {
  if (/\.dwg$/i.test(f)) await fromDwg(f);
  else if (/\.shp$/i.test(f) && !/FL20230321/i.test(f)) await fromShp(f);
}
if (!features.length) { console.error('No survey features found'); process.exit(1); }
fs.writeFileSync(OUT, JSON.stringify({ type: 'FeatureCollection', features }));
console.log('wrote', OUT, features.length, 'features', (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB');
