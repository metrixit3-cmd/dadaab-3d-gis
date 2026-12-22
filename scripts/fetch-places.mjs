// Every named place in the Dadaab area from OpenStreetMap -> public/data/places.geojson (© OpenStreetMap contributors, ODbL).
// Usage: node scripts/fetch-places.mjs
import fs from 'node:fs';

const BBOX = '-0.15,40.18,0.22,40.42'; // south,west,north,east
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
// roads and waterways are labelled by their own layers, so "highway" ways and "waterway" are left out
const q = `[out:json][timeout:120];(nwr["name"]["amenity"](${BBOX});nwr["name"]["shop"](${BBOX});nwr["name"]["office"](${BBOX});nwr["name"]["healthcare"](${BBOX});nwr["name"]["tourism"](${BBOX});nwr["name"]["leisure"](${BBOX});nwr["name"]["building"](${BBOX});nwr["name"]["man_made"](${BBOX});nwr["name"]["aeroway"](${BBOX});nwr["name"]["place"](${BBOX});nwr["name"]["landuse"](${BBOX});node["name"]["highway"="bus_stop"](${BBOX}););out center tags;`;

async function overpass() {
  for (let i = 0; i < 8; i++) {
    const url = MIRRORS[i % MIRRORS.length];
    try {
      const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'dadaab-3d-map-data-prep/1.0' }, signal: AbortSignal.timeout(150000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      if (!j.elements?.length) throw new Error(j.remark || 'empty');
      return j.elements;
    } catch (e) { console.warn(`${url}: ${e.message}`); await new Promise((r) => setTimeout(r, 2000 * (i + 1))); }
  }
  throw new Error('all Overpass mirrors failed');
}

function kindOf(t) {
  const a = t.amenity, h = t.healthcare;
  if (/hospital|clinic|doctors|pharmacy|dentist/.test(a || '') || h) return 'health';
  if (/school|college|university|kindergarten|library/.test(a || '') || t.building === 'school') return 'school';
  if (a === 'place_of_worship') return 'worship';
  if (t.shop || /marketplace|restaurant|cafe|fuel|bank|atm/.test(a || '')) return 'market';
  if (t.office || /police|post_office|townhall|courthouse|fire_station|community_centre/.test(a || '')) return 'admin';
  if (t.place) return 'place';
  return 'other';
}

// start from the audited list (pois.geojson); OSM only adds what that list does not already have
const features = JSON.parse(fs.readFileSync('public/data/pois.geojson', 'utf8')).features;
const norm = (s) => s.toLowerCase().replace(/dagahley/g, 'dagahaley').replace(/[^a-z0-9]/g, '');
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.003; // ~330 m
const fix = (s) => s.replace(/Dagahley/g, 'Dagahaley').replace(/Despensary/g, 'Dispensary').replace(/Orphange/g, 'Orphanage');
for (const el of await overpass()) {
  const t = el.tags, lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
  if (!t?.name || lat == null || t.highway && t.highway !== 'bus_stop') continue;
  const name = fix((t['name:en'] || t.name).trim());
  // skip test entries, and camp / town names that the zone labels already show
  if (name.length < 3 || /refugee camp$|^dadaab$|^dagahaley$/i.test(name)) continue;
  if (features.some((f) => norm(f.properties.name) === norm(name) && near(f.geometry.coordinates, [lon, lat]))) continue;
  features.push({ type: 'Feature', properties: { name, kind: kindOf(t), osmId: `${el.type[0]}${el.id}` }, geometry: { type: 'Point', coordinates: [+lon.toFixed(6), +lat.toFixed(6)] } });
}
// Overture Maps places (release 2026-12-16, CDLA-Permissive-2.0), hand-picked: entries stacked on a default town point,
// duplicates, social-media groups and low-confidence rows were left out
for (const [name, kind, lon, lat] of [
  ['UNHCR Dadaab Sub Office', 'admin', 40.310909, 0.048269],
  ['Dadaab Mobile Court', 'admin', 40.309514, 0.057555],
  ['Administration Police Post Dadaab', 'admin', 40.307727, 0.056691],
  ['Hagadera Police Station', 'admin', 40.367305, 0.008342],
  ['Bushra Primary and Secondary Schools', 'school', 40.312529, 0.061905],
  ['Hanshi Palace Lodge', 'other', 40.308977, 0.051193],
]) features.push({ type: 'Feature', properties: { name, kind, source: 'Overture Maps' }, geometry: { type: 'Point', coordinates: [lon, lat] } });

// keep the map clean: camps/town have zone labels; block codes (DAG-D8, J 6) are not place names; OSM's "Hagadera Airport"
// points sit in Dadaab town, 9 km from Hagadera, where the airstrip is already listed
const skip = /refugee camp$|^dadaab$|^dagahaley$|^DAG-|^J \d|^Hagadera Airport$/i;
const inArea = ([x, y]) => x >= 40.18 && x <= 40.42 && y >= -0.15 && y <= 0.23;
const out = features.filter((f) => !skip.test(f.properties.name) && inArea(f.geometry.coordinates));
fs.writeFileSync('public/data/places.geojson', JSON.stringify({ type: 'FeatureCollection', features: out }));
console.log(out.length, 'places');
