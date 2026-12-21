import * as turf from '@turf/turf';
import type { DadaabData, PickedPlace, Zone } from './types';

export function nearestZone(data: DadaabData, lng: number, lat: number): { zone: Zone | null; km: number } {
  let best: Zone | null = null, bd = Infinity;
  for (const z of data.zones) {
    const d = turf.distance([lng, lat], [z.lng, z.lat], { units: 'kilometers' });
    if (d < bd) { bd = d; best = z; }
  }
  return { zone: best, km: bd };
}

export function floodStatus(data: DadaabData, lng: number, lat: number): Pick<PickedPlace, 'flood' | 'floodLevel'> {
  // the satellite analysis only covers the Dagahaley area: elsewhere we simply have no data, which is not the same as "no flood risk"
  const bb = data.meta.analysisBbox;
  const pad = 0.005; // ~500 m, matches the "near" test below
  if (bb && (lng < bb[0] - pad || lng > bb[2] + pad || lat < bb[1] - pad || lat > bb[3] + pad)) return { flood: 'Not covered by flood analysis', floodLevel: 'unknown' };
  const pt = turf.point([lng, lat]);
  const near = turf.buffer(pt, 0.5, { units: 'kilometers', steps: 8 })!;
  let nearHit = false;
  for (const f of data.flood.features) {
    if (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon') continue;
    if (turf.booleanPointInPolygon(pt, f as any)) return { flood: 'In mapped flood extent', floodLevel: 'high' };
    if (!nearHit && turf.booleanIntersects(near, f as any)) nearHit = true;
  }
  if (nearHit) return { flood: 'Near flood extent (<500 m)', floodLevel: 'elevated' };
  return { flood: 'Outside mapped flood extent', floodLevel: 'low' };
}

export function describePlace(data: DadaabData, lng: number, lat: number, name?: string, sub?: string): PickedPlace {
  const { zone, km } = nearestZone(data, lng, lat);
  const zn = zone ? (km <= zone.radiusKm ? zone.name : `${zone.name} (${km.toFixed(1)} km away)`) : 'Dadaab';
  return { lng, lat, name: name || `${lat.toFixed(5)}°, ${lng.toFixed(5)}°`, zone: zn, sub, ...floodStatus(data, lng, lat) };
}

export const fmtKm = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
export const fmtMin = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`);
