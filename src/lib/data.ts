import type { BuildingMask, DadaabData, Fc } from './types';

const base = import.meta.env.BASE_URL + 'data/';
const empty: Fc = { type: 'FeatureCollection', features: [] };
async function j<T>(name: string, fallback: T): Promise<T> {
  try {
    const r = await fetch(base + name);
    if (!r.ok) return fallback;
    return (await r.json()) as T;
  } catch { return fallback; }
}

/** Small files only (a few hundred KB). The big building layer is streamed by the map worker, on demand. */
export async function loadData(onProgress?: (done: number, total: number) => void): Promise<DadaabData> {
  const jobs: Promise<unknown>[] = [];
  let done = 0;
  const track = <T,>(p: Promise<T>) => { const q = p.then((v) => { onProgress?.(++done, jobs.length); return v; }); jobs.push(q); return q; };
  const [zones, meta, roads, waterways, vegetation, flood, corridor, pois, survey, buildingMask] = await Promise.all([
    track(j('zones.json', [])), track(j('flood-meta.json', {} as any)), track(j('roads.geojson', empty)),
    track(j('waterways.geojson', empty)), track(j('vegetation.geojson', empty)), track(j('flood-zones.geojson', empty)),
    track(j('flood-corridor.geojson', empty)), track(j('places.geojson', empty)), track(j('dadaab-survey.geojson', empty)),
    track(j<BuildingMask | undefined>('buildings-mask.json', undefined)),
  ]);
  return { zones, meta, roads, waterways, vegetation, flood, corridor, pois, survey, buildingMask };
}
