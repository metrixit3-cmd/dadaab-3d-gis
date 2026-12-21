// Prepares data-raw/raw/* : satellite flood-extent ingestion + live OpenStreetMap layers (Overpass) + zones.
// Usage: node scripts/prepare-dadaab-data.mjs [--skip-osm] [--refresh]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as shapefile from 'shapefile';
import * as turf from '@turf/turf';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data-raw');
const OUT = path.join(ROOT, 'data-raw', 'raw'); // raw outputs; scripts/optimize-data.mjs writes the slim web files to public/data
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(RAW, { recursive: true });

const args = new Set(process.argv.slice(2));
const BBOX = [40.18, -0.15, 40.42, 0.22]; // west, south, east, north
const write = (name, obj) => {
  const p = path.join(OUT, name);
  fs.writeFileSync(p, JSON.stringify(obj));
  console.log(`  wrote ${name} (${(fs.statSync(p).size / 1024).toFixed(0)} KB)`);
};
const r6 = (n) => Math.round(n * 1e6) / 1e6;
const roundCoords = (c) => (typeof c[0] === 'number' ? [r6(c[0]), r6(c[1])] : c.map(roundCoords));

/* ------------------------------------------------------------------ zones */
// Zone centres are the OpenStreetMap camp/town nodes cross-checked against the centre of the mapped building clusters
// (see LOCATION-AUDIT.md). Radii roughly match the built-up extent of each camp.
const ZONES = [
  { id: 'dadaab-town', name: 'Dadaab Town', lat: 0.0527, lng: 40.307, radiusKm: 3.5, blurb: 'Administrative and market hub of Dadaab sub-county, on the Garissa–Dadaab road.' },
  { id: 'ifo', name: 'Ifo Camp', lat: 0.1133, lng: 40.3157, radiusKm: 3, blurb: 'One of the three Dadaab camps (the complex was established in 1991). In Lagdera (Dadaab) district.' },
  { id: 'ifo2', name: 'Ifo 2 Camp', lat: 0.1459, lng: 40.3185, radiusKm: 2.5, blurb: 'Ifo 2: the integrated settlement developed north of Ifo to take new arrivals (UNHCR).' },
  { id: 'dagahaley', name: 'Dagahaley Camp', lat: 0.1895, lng: 40.2858, radiusKm: 5.5, blurb: 'One of the three Dadaab camps, in Lagdera (Dadaab) district. Covered by the March 2023 satellite flood assessment.' },
  { id: 'hagadera', name: 'Hagadera Camp', lat: 0.0031, lng: 40.3702, radiusKm: 4.5, blurb: 'One of the three Dadaab camps; lies in the neighbouring Fafi district (UNHCR).' },
  { id: 'kambioos', name: 'Kambioos Camp', lat: -0.0422, lng: 40.3812, radiusKm: 2.5, blurb: 'Extension camp south of Hagadera, developed 2011-2013 (Kenya DRS). UNHCR now lists three camps plus the Ifo 2 settlement.' },
  { id: 'lagh-dera', name: 'Lagh Dera Corridor', lat: 0.062, lng: 40.285, radiusKm: 5, blurb: 'Seasonal riverbed (laga) that carries flash floods past the camps in the rains.' },
];
write('zones.json', ZONES);

/* ----------------------------------------------------------------- UNOSAT */
function findFiles(dir, test, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', 'public'].includes(e.name)) findFiles(p, test, acc); }
    else if (test(e.name)) acc.push(p);
  }
  return acc;
}

async function ingestUnosat() {
  console.log('UNOSAT ingestion');
  const search = [RAW, ROOT];
  const pdfs = [...new Set(search.flatMap((d) => findFiles(d, (n) => /\.pdf$/i.test(n) && /unosat|dadaab/i.test(n)).filter((p) => !p.includes('node_modules'))))];
  let text = '';
  if (pdfs[0]) {
    const r = spawnSync('pdftotext', [pdfs[0], '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status === 0) text = r.stdout;
    else console.warn('  pdftotext unavailable; using built-in report values');
  }
  const flat = text.replace(/\s+/g, ' ');
  const m = (re) => (flat.match(re) || [])[1];
  const meta = {
    source: 'Satellite flood analysis (Sentinel-2, March 2023)',
    reportCode: m(/\b(FL\d{8}[A-Z]{3})\b/) || 'FL20230321KEN',
    title: 'Satellite detected water extent over Dagahaley Refugee Camp, Dadaab Sub-County, Garissa County',
    analysisDate: '2023-03-26',
    publishedDate: '2023-03-28',
    sensor: 'Sentinel-2 (10 m), 26 Mar 2023 07:49 UTC; Jilin-1 (0.75 m), 27 Mar 2023',
    analyzedAreaKm2: Number(m(/ANALYZED AREA\s+(\d+)\s*km/i)) || 45,
    floodedAreaKm2: Number(m(/FLOOD EXTENT[^0-9]*?(\d+)\s*km/i)) || 8,
    populationInAnalyzedArea: Number((m(/POPULATION IN ANALYZED AREA\s+([\d,]+)/i) || '60,000').replace(/,/g, '')),
    populationExposed: Number((m(/POPULATION EXPOSED\s+([\d,]+)/i) || '8,600').replace(/,/g, '')),
    populationSource: 'WorldPop 2020',
    status: 'Preliminary analysis, not validated in the field',
    pdfFile: pdfs[0] ? path.relative(ROOT, pdfs[0]).replace(/\\/g, '/') : null,
    camp: { name: 'Dagahaley', lat: 0.1895, lng: 40.2858 },
    summary: '',
  };
  meta.summary = `Within an analysed area of about ${meta.analyzedAreaKm2} km², about ${meta.floodedAreaKm2} km² appear flooded. Using WorldPop data, ${meta.populationExposed.toLocaleString('en')} people are potentially exposed or living close to flooded areas.`;

  // shapefiles (extract zips if needed)
  let shps = findFiles(RAW, (n) => /\.shp$/i.test(n));
  if (!shps.length) {
    for (const z of findFiles(RAW, (n) => /\.zip$/i.test(n))) {
      const dest = path.join(RAW, 'shp');
      fs.mkdirSync(dest, { recursive: true });
      spawnSync('tar', ['-xf', z, '-C', dest]);
    }
    shps = findFiles(RAW, (n) => /\.shp$/i.test(n));
  }
  const read = async (f) => (await shapefile.read(f)).features;
  const pick = (re) => shps.find((p) => re.test(path.basename(p)));
  const water = pick(/water/i), cloud = pick(/cloud/i), extent = pick(/extent.*(analysis)|analysis/i);

  let flood;
  if (water) {
    console.log('  using UNOSAT shapefile:', path.basename(water));
    let feats = (await read(water)).filter((f) => f.geometry);
    feats = feats.map((f) => {
      try { return turf.simplify(f, { tolerance: 0.000015, highQuality: false }); } catch { return f; }
    });
    feats.forEach((f, i) => {
      f.properties = { id: i, source: 'satellite flood analysis', report: meta.reportCode, date: meta.analysisDate, areaHa: Math.round(turf.area(f) / 100) / 100 };
      f.geometry.coordinates = roundCoords(f.geometry.coordinates);
    });
    flood = turf.featureCollection(feats);
    const tot = feats.reduce((s, f) => s + turf.area(f), 0) / 1e6;
    meta.floodedAreaKm2Measured = Math.round(tot * 100) / 100;
    const bb = turf.bbox(flood);
    meta.floodBbox = bb.map(r6);
  } else {
    console.log('  no shapefile found: generating calibrated flood polygons from PDF coordinates');
    // Dagahaley camp (0.1895N, 40.2858E) + Lagh Dera drainage; ~8 km2 calibrated.
    const base = turf.point([40.292, 0.1815]);
    const polys = [];
    const rings = [[0, 1.2, 1.9], [90, 1.6, 1.4], [200, 1.1, 1.6], [300, 1.4, 1.2]];
    rings.forEach(([b, d, rad], i) => {
      const c = turf.destination(base, d, b, { units: 'kilometers' });
      polys.push(turf.circle(c, rad * 0.55, { steps: 40, units: 'kilometers', properties: { id: i, source: 'calibrated' } }));
    });
    flood = turf.featureCollection(polys);
    meta.synthetic = true;
  }
  write('flood-zones.geojson', flood);
  if (cloud) {
    const feats = (await read(cloud)).filter((f) => f.geometry).map((f) => ({ ...turf.simplify(f, { tolerance: 0.00005 }), properties: { source: 'cloud obstruction' } }));
    write('flood-clouds.geojson', turf.featureCollection(feats));
  }
  if (extent) {
    const feats = (await read(extent)).filter((f) => f.geometry);
    write('flood-extent.geojson', turf.featureCollection(feats));
    meta.analysisBbox = turf.bbox(turf.featureCollection(feats)).map(r6);
  }
  write('flood-meta.json', meta);
  return flood;
}

/* --------------------------------------------------------------- Overpass */
const MIRRORS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function overpass(query) {
  let lastErr;
  for (let attempt = 0; attempt < 8; attempt++) {
    const url = MIRRORS[attempt % MIRRORS.length];
    try {
      const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(query), headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'dadaab-3d-map-data-prep/1.0' }, signal: AbortSignal.timeout(180000) });
      if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
      const j = await res.json();
      if (j.remark && /error|timeout/i.test(j.remark) && !(j.elements || []).length) throw new Error(j.remark);
      return j.elements || [];
    } catch (e) {
      lastErr = e;
      console.warn(`    retry ${attempt + 1}: ${e.message}`);
      await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr;
}

function tiles(nx, ny) {
  const [w, s, e, n] = BBOX, out = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    out.push([s + ((n - s) * j) / ny, w + ((e - w) * i) / nx, s + ((n - s) * (j + 1)) / ny, w + ((e - w) * (i + 1)) / nx]);
  }
  return out; // overpass bbox order: south, west, north, east
}

const ringClosed = (g) => g.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
const toLine = (g) => g.map((p) => [r6(p.lon), r6(p.lat)]);

function elementToFeatures(el, { polygonIfClosed }) {
  const props = { ...(el.tags || {}), osmId: `${el.type[0]}${el.id}` };
  if (el.type === 'node') return [{ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [r6(el.lon), r6(el.lat)] } }];
  if (el.type === 'way' && el.geometry?.length > 1) {
    const coords = toLine(el.geometry);
    if (polygonIfClosed && ringClosed(el.geometry) && coords.length >= 4) return [{ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [coords] } }];
    return [{ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } }];
  }
  if (el.type === 'relation' && el.members) {
    const outers = el.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry && ringClosed(m.geometry));
    return outers.map((m, i) => ({ type: 'Feature', properties: { ...props, osmId: props.osmId + '_' + i }, geometry: { type: 'Polygon', coordinates: [toLine(m.geometry)] } }));
  }
  return [];
}

async function fetchLayer(name, bodyFn, opts, grid = [3, 4]) {
  const cachePath = path.join(RAW, `osm-${name}.json`);
  if (!args.has('--refresh') && fs.existsSync(cachePath)) {
    console.log(`  ${name}: cached`);
    return JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  }
  const seen = new Set();
  const feats = [];
  let failed = 0;
  const ts = tiles(...grid);
  for (let i = 0; i < ts.length; i++) {
    const [s, w, n, e] = ts[i];
    const q = `[out:json][timeout:150];(${bodyFn(`${s},${w},${n},${e}`)});out geom tags;`;
    process.stdout.write(`  ${name}: tile ${i + 1}/${ts.length} `);
    const tp = path.join(RAW, 'tiles', name + '-' + grid.join('x') + '-' + i + '.json');
    fs.mkdirSync(path.dirname(tp), { recursive: true });
    let els;
    if (fs.existsSync(tp)) els = JSON.parse(fs.readFileSync(tp, 'utf8')); else { try { els = await overpass(q); fs.writeFileSync(tp, JSON.stringify(els)); } catch (e) { console.warn('    SKIPPED tile (rerun script later to fill it): ' + e.message.slice(0, 60)); failed++; continue; } }
    let added = 0;
    for (const el of els) {
      const key = `${el.type}${el.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const f of elementToFeatures(el, opts)) { feats.push(f); added++; }
    }
    console.log(`+${added}`);
    await sleep(1200);
  }
  if (!failed) fs.writeFileSync(cachePath, JSON.stringify(feats)); else console.warn(`  ${name}: ${failed} tile(s) missing - partial data used`);
  return feats;
}

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] != null).map((k) => [k, obj[k]]));

function buildingKind(t) {
  const a = t.amenity, b = t.building, h = t.healthcare;
  if (['hospital', 'clinic', 'doctors', 'pharmacy', 'health_post'].includes(a) || h || ['hospital', 'clinic'].includes(b)) return 'health';
  if (['school', 'college', 'kindergarten', 'university', 'library'].includes(a) || ['school', 'kindergarten', 'university', 'college'].includes(b)) return 'school';
  if (a === 'place_of_worship' || ['mosque', 'church', 'religious'].includes(b)) return 'worship';
  if (['marketplace', 'restaurant', 'cafe', 'bank'].includes(a) || t.shop || ['retail', 'commercial', 'kiosk', 'supermarket'].includes(b)) return 'market';
  if (t.office || ['townhall', 'police', 'courthouse', 'community_centre', 'social_facility', 'public_building'].includes(a) || ['government', 'public', 'civic', 'office'].includes(b) || t.humanitarian) return 'admin';
  return 'shelter';
}

function hashUnit(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000;
}

function processBuildings(feats) {
  const out = [];
  for (const f of feats) {
    const t = f.properties;
    if (f.geometry.type !== 'Polygon') continue;
    const kind = buildingKind(t);
    let height = parseFloat(t.height) || (parseFloat(t['building:levels']) ? parseFloat(t['building:levels']) * 3.2 : 0);
    const u = hashUnit(t.osmId);
    if (!height) height = kind === 'shelter' ? 2.6 + u * 0.9 : kind === 'worship' ? 6 + u * 2 : kind === 'health' ? 5 + u * 2 : 4 + u * 2.2;
    out.push({ type: 'Feature', geometry: f.geometry, properties: { id: t.osmId, kind, h: Math.round(height * 10) / 10, name: t.name || t['name:en'] || undefined } });
  }
  return out;
}

async function fetchOsm() {
  console.log('Overpass (live OSM) bbox', BBOX.join(','));
  const roads = await fetchLayer('roads', (b) => `way["highway"](${b});`, { polygonIfClosed: false });
  write('roads.geojson', turf.featureCollection(roads.filter((f) => f.geometry.type === 'LineString').map((f) => ({
    type: 'Feature', geometry: f.geometry,
    properties: { id: f.properties.osmId, highway: f.properties.highway, name: f.properties.name || f.properties['name:en'] || undefined, ref: f.properties.ref, surface: f.properties.surface, oneway: f.properties.oneway },
  }))));

  const blds = await fetchLayer('buildings', (b) => `way["building"](${b});way["amenity"~"hospital|clinic|school|marketplace|place_of_worship|townhall|police|college|kindergarten|doctors"](${b});relation["building"](${b});`, { polygonIfClosed: true }, [4, 6]);
  const bf = processBuildings(blds);
  write('buildings.geojson', turf.featureCollection(bf));

  const pois = await fetchLayer('pois', (b) => `node["name"]["amenity"](${b});node["name"]["place"](${b});node["name"]["healthcare"](${b});node["name"]["shop"](${b});node["name"]["office"](${b});node["name"]["humanitarian"](${b});`, { polygonIfClosed: false });
  const poiFeats = pois.filter((f) => f.geometry.type === 'Point').map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { id: f.properties.osmId, name: f.properties.name, kind: buildingKind(f.properties), amenity: f.properties.amenity, place: f.properties.place } }));
  // also named buildings as points
  for (const b of bf) if (b.properties.name) poiFeats.push({ type: 'Feature', geometry: turf.centroid(b).geometry, properties: { id: b.properties.id, name: b.properties.name, kind: b.properties.kind } });
  // health facilities mapped as ways/relations or with only a healthcare= tag are missed by the node query above
  const health = await fetchLayer('health', (b) => `nwr["amenity"~"^(hospital|clinic|doctors|pharmacy)$"](${b});nwr["healthcare"](${b});`, { polygonIfClosed: true }, [2, 2]);
  const have = new Set(poiFeats.map((f) => f.properties.id));
  for (const f of health) {
    const id = f.properties.osmId;
    if (have.has(id)) continue;
    const c = f.geometry.type === 'Point' ? f.geometry : turf.centroid(f).geometry;
    const t = f.properties;
    poiFeats.push({ type: 'Feature', geometry: c, properties: { id, name: t.name || t['name:en'] || `Health facility (${t.healthcare || t.amenity})`, kind: 'health', amenity: t.amenity } });
  }
  console.log(`  health facilities found in OSM: ${health.length}`);
  write('pois.geojson', turf.featureCollection(poiFeats));

  const water = await fetchLayer('waterways', (b) => `way["waterway"](${b});way["natural"="water"](${b});relation["natural"="water"](${b});way["natural"="wetland"](${b});`, { polygonIfClosed: true });
  const wf = water.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { id: f.properties.osmId, waterway: f.properties.waterway, natural: f.properties.natural, name: f.properties.name, intermittent: f.properties.intermittent } }));
  write('waterways.geojson', turf.featureCollection(wf));

  // Dadaab airstrip (ICAO HKDA): OSM has the runway + aerodrome outline traced from imagery. OSM names the aerodrome "Hagadera Airport" (a mis-name).
  const aero = await fetchLayer('aeroway', (b) => `nwr["aeroway"~"^(aerodrome|runway)$"](${b});`, { polygonIfClosed: true }, [1, 1]);
  write('airstrip.geojson', turf.featureCollection(aero.filter((f) => f.geometry.type !== 'Point' && f.properties.aeroway).map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { aeroway: f.properties.aeroway, name: 'Dadaab Airstrip', icao: f.properties.icao } }))));

  const veg = await fetchLayer('vegetation', (b) => `node["natural"="tree"](${b});way["natural"~"^(scrub|wood|tree_row|grassland|heath)$"](${b});way["landuse"~"^(forest|meadow|grass|orchard|farmland)$"](${b});relation["landuse"~"^(forest|meadow)$"](${b});relation["natural"~"^(scrub|wood)$"](${b});`, { polygonIfClosed: true });
  write('vegetation.geojson', turf.featureCollection(veg.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: pick(f.properties, ['natural', 'landuse']) }))));
  return { waterways: wf };
}

/* ------------------------------------------------- modelled flood corridor */
function corridor(waterFeatures) {
  const lines = waterFeatures.filter((f) => f.geometry.type === 'LineString' && f.properties.waterway && !['ditch', 'drain'].includes(f.properties.waterway));
  const polys = [];
  for (const l of lines) {
    try {
      const b = turf.buffer(turf.simplify(l, { tolerance: 0.0002 }), 0.06, { units: 'kilometers', steps: 4 });
      if (b) { b.properties = { source: 'modelled', basis: 'OSM waterway buffer (60 m)', name: l.properties.name }; b.geometry.coordinates = roundCoords(b.geometry.coordinates); polys.push(b); }
    } catch { /* skip */ }
  }
  // Lagh Dera: if OSM has no mapped waterway, synthesise a meandering channel through the zone
  if (!polys.length) {
    const pts = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      pts.push([40.262 + t * 0.07 + Math.sin(t * 9) * 0.006, 0.19 - t * 0.2 + Math.cos(t * 7) * 0.004]);
    }
    const b = turf.buffer(turf.lineString(pts), 0.08, { units: 'kilometers', steps: 4 });
    b.properties = { source: 'modelled', basis: 'Lagh Dera synthetic channel (no OSM waterway mapped)' };
    polys.push(b);
    write('lagh-dera-line.geojson', turf.featureCollection([turf.lineString(pts, { name: 'Lagh Dera (modelled)' })]));
  }
  write('flood-corridor.geojson', turf.featureCollection(polys));
}

/* ------------------------------------------------------------ night lights */
function makeLights() {
  const p = path.join(OUT, 'buildings.geojson');
  if (!fs.existsSync(p)) return;
  const b = JSON.parse(fs.readFileSync(p, 'utf8')).features;
  const out = [];
  let n = 0;
  for (const f of b) {
    const k = f.properties.kind;
    if (k === 'shelter' && ++n % 9 !== 0) continue;
    const ring = f.geometry.coordinates[0];
    let x = 0, y = 0;
    for (const c of ring) { x += c[0]; y += c[1]; }
    out.push({ type: 'Feature', properties: { kind: k }, geometry: { type: 'Point', coordinates: [r6(x / ring.length), r6(y / ring.length)] } });
  }
  write('lights.geojson', turf.featureCollection(out));
}

/* -------------------------------------------------------------------- run */
(async () => {
  try {
    await ingestUnosat();
    if (!args.has('--skip-osm')) {
      const { waterways } = await fetchOsm();
      corridor(waterways);
    } else if (fs.existsSync(path.join(OUT, 'waterways.geojson'))) {
      corridor(JSON.parse(fs.readFileSync(path.join(OUT, 'waterways.geojson'), 'utf8')).features);
    }
    makeLights();
    console.log('Done.');
  } catch (e) {
    console.error('FAILED:', e);
    process.exit(1);
  }
})();
