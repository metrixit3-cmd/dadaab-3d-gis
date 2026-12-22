import type { FeatureCollection, Geometry } from 'geojson';

export interface Zone { id: string; name: string; lat: number; lng: number; radiusKm: number; blurb: string }
export interface FloodMeta {
  title: string; analysisDate: string; publishedDate: string; sensor: string;
  analyzedAreaKm2: number; floodedAreaKm2: number; floodedAreaKm2Measured?: number;
  populationInAnalyzedArea: number; populationExposed: number; populationSource: string;
  status: string; summary: string; synthetic?: boolean;
  /** [west, south, east, north] of the area the satellite flood analysis actually covered */
  analysisBbox?: [number, number, number, number];
}
export type Fc = FeatureCollection<Geometry, Record<string, any>>;
export interface BuildingMask { cell: number; c: number[] }
export interface DadaabData {
  zones: Zone[]; meta: FloodMeta; roads: Fc; waterways: Fc; vegetation: Fc;
  flood: Fc; corridor: Fc; pois: Fc; survey: Fc; buildingMask?: BuildingMask;
}
export interface SearchHit { label: string; sub?: string; lng: number; lat: number; kind: 'zone' | 'road' | 'place' | 'geocoder' | 'parcel' | 'landmark' | 'health'; zoom?: number; alias?: string; query?: string /* Google Maps query */ }
export interface RouteResult {
  coords: [number, number][]; distanceM: number; durationS: number;
  steps: { text: string; distanceM: number }[];
  from: { lng: number; lat: number; name: string }; to: { lng: number; lat: number; name: string };
}
export interface PickedPlace { lng: number; lat: number; name: string; zone: string; flood: 'In mapped flood extent' | 'Near flood extent (<500 m)' | 'Outside mapped flood extent' | 'Not covered by flood analysis'; floodLevel: 'high' | 'elevated' | 'low' | 'unknown'; sub?: string; elevation?: number; slope?: { percent: number; facing: string }; borehole?: { name: string; status: string; meters: number } }
