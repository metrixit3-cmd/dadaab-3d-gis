// Boreholes, seasons, rainfall and coverage maths. Read-only: nothing here writes survey or plan data.

export type BoreholeStatus = 'functional' | 'non-functional' | 'estimated';
export interface Borehole { id: string; name: string; status: BoreholeStatus; source: string; reported: string | null; note: string; yield: string | null; lng: number; lat: number }

export const STATUS_META: Record<BoreholeStatus, { label: string; color: string }> = {
  functional: { label: 'Working', color: '#34d399' },
  estimated: { label: 'Estimated', color: '#fbbf24' },
  'non-functional': { label: 'Not working', color: '#f87171' },
};

export type SeasonWindow = 'jfm' | 'am' | 'jjas' | 'ond';
export const SEASONS: { id: SeasonWindow; months: string; label: string; idx: number[]; wet: boolean }[] = [
  { id: 'jfm', months: 'Jan–Mar', label: 'hot/dry', idx: [0, 1, 2], wet: false },
  { id: 'am', months: 'Apr–May', label: 'Long Rains / Gu', idx: [3, 4], wet: true },
  { id: 'jjas', months: 'Jun–Sep', label: 'dry/transition', idx: [5, 6, 7, 8], wet: false },
  { id: 'ond', months: 'Oct–Dec', label: 'Short Rains / Deyr', idx: [9, 10, 11], wet: true },
];
export const season = (w: SeasonWindow) => SEASONS.find((s) => s.id === w)!;

/** Modelled average monthly rainfall, mm, Jan–Dec. ERA5 reanalysis 1991–2020 near Dadaab Town, via Open-Meteo.com (CC BY 4.0). */
export const RAIN_MM = [11.5, 2.3, 19.2, 42.2, 17.1, 3.8, 3.3, 2.9, 4.5, 21.3, 70.8, 30.9];
/** 0..1: how strongly the flood zones are emphasised; only windows with a rainfall spike (a month of 30 mm or more). */
export function rainBoost(w: SeasonWindow) {
  const peak = Math.max(...season(w).idx.map((i) => RAIN_MM[i]));
  return peak < 30 ? 0 : peak / Math.max(...RAIN_MM);
}

export interface WaterState { boreholes: boolean; show: Record<BoreholeStatus, boolean>; rings: boolean; rain: boolean; window: SeasonWindow }
export const DEFAULT_WATER: WaterState = { boreholes: false, show: { functional: true, estimated: true, 'non-functional': true }, rings: false, rain: false, window: 'jfm' };

export async function loadBoreholes(): Promise<Borehole[]> {
  const r = await fetch(`${import.meta.env.BASE_URL}data/boreholes.geojson`);
  if (!r.ok) throw new Error(`boreholes.geojson ${r.status}`);
  const j = await r.json();
  return j.features.map((f: any) => ({ ...f.properties, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
}

export const metres = (aLng: number, aLat: number, bLng: number, bLat: number) => Math.hypot((aLng - bLng) * 111320, (aLat - bLat) * 110574);

/** Boreholes that count for coverage: everything not recorded as out of service. */
export const serving = (list: Borehole[]) => list.filter((b) => b.status !== 'non-functional');

export function nearestBorehole(list: Borehole[], lng: number, lat: number) {
  let best: { name: string; status: BoreholeStatus; meters: number } | undefined;
  for (const b of serving(list)) {
    const d = Math.round(metres(lng, lat, b.lng, b.lat));
    if (!best || d < best.meters) best = { name: b.name, status: b.status, meters: d };
  }
  return best;
}

interface Zone { id: string; name: string; lng: number; lat: number; radiusKm: number }
const zoneOf = (zones: Zone[], lng: number, lat: number) => {
  let id = '', best = Infinity;
  for (const z of zones) { const q = metres(lng, lat, z.lng, z.lat) / (z.radiusKm * 1000); if (q <= 1 && q < best) { best = q; id = z.id; } }
  return id;
};

export const CSV_HEADER = 'camp_or_zone,total_plots,plots_within_1km,plots_outside_1km,pct_outside_1km,active_boreholes,estimated_boreholes,season_mode,timeline_window,data_confidence,generated_at_utc';

/** Camp-by-camp plot coverage from the survey parcels, read in memory only. */
export function coverageCsv(survey: { features: any[] }, zones: Zone[], list: Borehole[], rainy: boolean, win: SeasonWindow, now = new Date()) {
  const rows = [...zones.map((z) => ({ id: z.id, name: z.name, total: 0, within: 0 })), { id: '', name: 'Outside named zones', total: 0, within: 0 }];
  const wells = serving(list);
  for (const f of survey.features) {
    if (f.properties?.kind !== 'parcel') continue;
    const ring: number[][] = f.geometry.coordinates[0].slice(0, -1);
    const lng = ring.reduce((s, p) => s + p[0], 0) / ring.length, lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const row = rows.find((r) => r.id === zoneOf(zones, lng, lat))!;
    row.total++;
    if (wells.some((b) => metres(lng, lat, b.lng, b.lat) <= 1000)) row.within++;
  }
  const w = season(win), cell = (v: unknown) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = rows.filter((r) => r.id || r.total).map((r) => {
    const here = list.filter((b) => zoneOf(zones, b.lng, b.lat) === r.id);
    const out = r.total - r.within;
    return [r.name, r.total, r.within, out, r.total ? ((out / r.total) * 100).toFixed(1) : '',
      here.filter((b) => b.status === 'functional').length, here.filter((b) => b.status === 'estimated').length,
      rainy ? 'rainy' : 'dry', `${w.months.replace('–', '-')} ${w.label}`, !r.total ? 'no_survey_plots' : here.length ? 'low' : 'very_low_no_borehole_records_in_zone', now.toISOString()].map(cell).join(',');
  });
  return [CSV_HEADER, ...lines].join('\r\n') + '\r\n';
}
