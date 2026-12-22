import type { DadaabData } from './types';
import { nearestZone } from './geo';

/** A health facility. lng/lat are only set when open data records the real position; we never guess one. */
export interface Facility { name: string; camp: string; lng?: number; lat?: number; query: string; alias?: string }

// Bundled fallback. Positions: OpenStreetMap (© contributors, ODbL). The hospitals without a position are confirmed by
// MSF / WHO / UN-Habitat / news sources, but no open dataset says where they stand, so Google Maps is asked instead.
const LOCATED = [
  { name: 'Dagahaley Dispensary', lng: 40.31551, lat: 0.21469 },
  { name: 'Health Post 4 (Kenya Red Cross)', lng: 40.28331, lat: 0.19499 },
];
const UNLOCATED: Facility[] = [
  { name: 'MSF Hospital Dagahaley', camp: 'Dagahaley Camp', query: 'MSF Hospital Dagahaley, Dadaab, Kenya', alias: 'medecins sans frontieres doctors without borders' },
  { name: 'Ifo Hospital', camp: 'Ifo Camp', query: 'Ifo Hospital, Dadaab, Kenya' },
  { name: 'IRC Hagadera Hospital', camp: 'Hagadera Camp', query: 'IRC Hospital Hagadera, Dadaab, Kenya', alias: 'international rescue committee' },
];

export const mapsSearchUrl = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

function facility(data: DadaabData, name: string, lng: number, lat: number): Facility {
  return { name, lng, lat, camp: nearestZone(data, lng, lat).zone?.name ?? 'Dadaab', query: `${lat},${lng}` };
}

// Hospitals marked on the Dadaab town planning survey (DWG), shifted to WGS84 by scripts/convert-survey.mjs
function planHospitals(data: DadaabData): Facility[] {
  const names: Record<string, [string, string]> = {
    'EXISTING DADAAB HOSPITAL': ['Old Dadaab Hospital', 'existing sub county government district'],
    'EXISTING LEVEL IV HOSPITAL': ['Dadaab Level IV Hospital (town plan site)', 'level 4 iv vi 5 government'],
  };
  return data.survey.features.flatMap((f) => {
    const n = names[String(f.properties.name)];
    if (!n || f.geometry.type !== 'Point') return [];
    const [lng, lat] = f.geometry.coordinates;
    return [{ ...facility(data, n[0], lng, lat), alias: n[1] }];
  });
}

export const cachedFacilities = (data: DadaabData) => [...planHospitals(data), ...LOCATED.map((f) => facility(data, f.name, f.lng, f.lat)), ...UNLOCATED];

/** Live OpenStreetMap health facilities; falls back to the bundled list when Overpass fails or returns nothing. */
export async function loadFacilities(data: DadaabData): Promise<{ list: Facility[]; cached: boolean }> {
  const bbox = '-0.15,40.18,0.23,40.42';
  const q = `[out:json][timeout:20];(nwr["amenity"~"^(hospital|clinic|doctors|pharmacy)$"](${bbox});nwr["healthcare"](${bbox}););out center tags;`;
  for (const url of ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']) {
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal: AbortSignal.timeout(20000) });
      if (!r.ok) continue;
      const found: Facility[] = ((await r.json()).elements ?? []).flatMap((e: any) => {
        const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
        const name = (e.tags?.['name:en'] ?? e.tags?.name)?.replace(/Dagahley/g, 'Dagahaley').replace(/Despensary/g, 'Dispensary');
        return name && lat != null ? [facility(data, name, lng, lat)] : [];
      });
      if (!found.length) continue;
      const has = new Set(found.map((f) => f.name.toLowerCase()));
      return { list: [...planHospitals(data), ...found, ...UNLOCATED.filter((u) => !has.has(u.name.toLowerCase()))], cached: false };
    } catch { /* try the next mirror */ }
  }
  return { list: cachedFacilities(data), cached: true };
}
