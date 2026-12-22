import type { DadaabData, SearchHit } from './types';
import type { Facility } from './health';

export interface LocalIndex { items: SearchHit[] }

export function buildIndex(data: DadaabData, health: Facility[] = []): LocalIndex {
  const items: SearchHit[] = [];
  // facilities without a known position have NaN coordinates: they open in Google Maps instead of being flown to
  for (const f of health) items.push({ label: f.name, sub: f.lng == null ? `${f.camp} · Google Maps` : `Health · ${f.camp}`, lng: f.lng ?? NaN, lat: f.lat ?? NaN, kind: 'health', alias: `hospital clinic health ${f.camp} ${f.alias ?? ''}`, query: f.query });
  for (const z of data.zones) items.push({ label: z.name, sub: 'Zone', lng: z.lng, lat: z.lat, kind: 'zone' });
  const seenRoad = new Set<string>();
  // a road is made of many OSM ways: anchor the result on the way nearest Dadaab Town, not on whichever way came first
  const hub = data.zones.find((z) => z.id === 'dadaab-town') ?? data.zones[0];
  const bestRoad = new Map<string, { d: number; c: [number, number]; hw: string }>();
  for (const f of data.roads.features) {
    const n = f.properties.name as string | undefined;
    if (!n || f.geometry.type !== 'LineString') continue;
    const cs = f.geometry.coordinates;
    const c = cs[Math.floor(cs.length / 2)] as [number, number];
    const d = (c[0] - hub.lng) ** 2 + (c[1] - hub.lat) ** 2;
    const cur = bestRoad.get(n);
    if (!cur || d < cur.d) bestRoad.set(n, { d, c, hw: String(f.properties.highway ?? '') });
  }
  for (const [n, r] of bestRoad) { seenRoad.add(n); items.push({ label: n, sub: `Road · ${r.hw}`, lng: r.c[0], lat: r.c[1], kind: 'road' }); }
  for (const f of data.pois.features) {
    if (f.geometry.type !== 'Point' || !f.properties.name || f.properties.kind === 'health') continue; // health comes from the facility list
    items.push({ label: f.properties.name, sub: String(f.properties.kind ?? f.properties.amenity ?? 'Place'), lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], kind: 'place', alias: f.properties.alias });
  }
  // survey parcels + landmarks (Dadaab town planning survey)
  const ctr = (g: any): [number, number] | null => {
    const ring = g.type === 'Polygon' ? g.coordinates[0] : g.type === 'Point' ? [g.coordinates] : null;
    if (!ring?.length) return null;
    let x = 0, y = 0; for (const p of ring) { x += p[0]; y += p[1]; }
    return [x / ring.length, y / ring.length];
  };
  for (const f of data.survey.features) {
    const p = f.properties, c = ctr(f.geometry);
    if (!c) continue;
    if (p.kind === 'landmark' && !/HOSPITAL/.test(String(p.name))) items.push({ label: String(p.name), sub: p.status === 'proposed' ? 'Proposed land use (planned, not built)' : 'Survey landmark', lng: c[0], lat: c[1], kind: 'landmark', zoom: 17 });
    else if (p.kind === 'parcel' && p.plot_no) items.push({ label: `Plot ${p.plot_no}`, sub: `Survey parcel · ${p.area_ha} ha`, lng: c[0], lat: c[1], kind: 'parcel', zoom: 18 });
  }
  return { items };
}

/** Spelling-tolerant key: OSM and the plans disagree on vowels ("Dagahaley" / "Dagahley", "Dispensary" / "Despensary"). */
const skeleton = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/[aeiouy]+/g, '').replace(/(.)\1+/g, '$1');

export function searchLocal(idx: LocalIndex, q: string, limit = 6): SearchHit[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const sk = skeleton(s);
  const scored: [number, SearchHit][] = [];
  for (const it of idx.items) {
    const l = it.label.toLowerCase();
    let p = l.indexOf(s);
    if (p < 0 && it.alias) { const a = it.alias.toLowerCase().indexOf(s); if (a >= 0) p = a + 2; }
    if (p >= 0) { scored.push([p + (it.kind === 'zone' ? -5 : 0) + l.length * 0.01, it]); continue; }
    // fuzzy fallback (only for queries long enough to be meaningful): same consonant skeleton
    if (sk.length >= 3 && (skeleton(it.label).includes(sk) || (it.alias && skeleton(it.alias).includes(sk)))) scored.push([50 + l.length * 0.01, it]);
  }
  // facilities we can actually fly to come first
  for (const x of scored) if (x[1].kind === 'health') x[0] = (Number.isNaN(x[1].lng) ? 1 : 0) + x[0] * 0.001;
  return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map((x) => x[1]);
}

// Photon (Komoot) - free OSM geocoder, scoped to Dadaab bbox
export async function searchPhoton(q: string, signal?: AbortSignal): Promise<SearchHit[]> {
  if (q.trim().length < 3) return [];
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5&lat=0.07&lon=40.31&bbox=40.18,-0.15,40.42,0.22`;
  try {
    const r = await fetch(url, { signal });
    if (!r.ok) return [];
    const j = await r.json();
    return (j.features ?? [])
      // OSM names the Dadaab airstrip "Hagadera Airport" (and also tags a stray residential node with it): relabel / drop
      .filter((f: any) => !(/hagadera airport/i.test(f.properties.name ?? '') && f.properties.osm_value !== 'aerodrome'))
      .map((f: any) => {
        const airstrip = /hagadera airport/i.test(f.properties.name ?? '');
        return {
          label: airstrip ? 'Dadaab Airstrip' : f.properties.name ?? f.properties.street ?? 'Unnamed',
          sub: airstrip ? 'aerodrome · listed in OSM as "Hagadera Airport"' : [f.properties.osm_value, f.properties.county ?? f.properties.state].filter(Boolean).join(' · '),
          lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], kind: 'geocoder' as const,
        };
      });
  } catch { return []; }
}
