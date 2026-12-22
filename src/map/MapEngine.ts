import * as maplibregl from 'maplibre-gl';
import * as turf from '@turf/turf';
import type { DadaabData, RouteResult, PickedPlace } from '../lib/types';
import { generateTrees, ThreeTreesLayer } from './ThreeTreesLayer';
import { CameraTour } from './CameraTour';
import { ArchetypeLayer } from './ArchetypeLayer';
import { addWater, applyWater, boreholePopupHtml } from './waterLayers';
import { DEFAULT_WATER, type Borehole, type WaterState } from '../lib/water';
import { addContours, addRelief, addStraightRunway, lightVisuals, setContourLayers, setReliefVisible, setRunwayOverlay } from './visualLayers';

maplibregl.setWorkerUrl(new URL(import.meta.env.BASE_URL + 'maplibre-gl-worker.mjs', window.location.href).href);
const MAPTILER = (import.meta.env.VITE_MAPTILER_KEY as string | undefined)?.trim();
const EXAG = 1.6;
export const HOME = { center: [40.3, 0.07] as [number, number], zoom: 10.6, pitch: 67.5, bearing: 25 };

const KIND_NAME: Record<string, string> = { s: 'shelter', c: 'school', h: 'health', a: 'admin', m: 'market', w: 'worship' };
/** Building palette: terracotta / sand / cream / teal for homes, saturated colours for public facilities. */
export const KIND_COLORS: Record<string, string> = {
  shelter: '#c8643c', market: '#f0a830', health: '#25c2b0', school: '#3a63d8', admin: '#5a55d0', worship: '#e8e3cf',
};
/** Building types. ESTIMATED from footprint size/shape (no roof or wall material exists in any open dataset for Dadaab). */
export const BUILDING_CLASSES: { id: 'm' | 'l' | 'p'; label: string; hint: string; color: string }[] = [
  { id: 'm', label: 'Makuti / thatched hut', hint: 'very small or round footprint', color: '#e0c13a' },
  { id: 'l', label: 'Local build (mud, timber, iron sheet)', hint: 'typical house or shelter', color: '#b85a3a' },
  { id: 'p', label: 'Permanent (masonry / large compound)', hint: 'large footprint', color: '#ebe6d8' },
];
const PIN_COLORS: Record<string, string> = { health: '#e5484d', school: '#4c7ef3', worship: '#2faa76', market: '#e8912d', admin: '#8e6ad8', place: '#d9a441', other: '#7d8a92' };
function pinImage(color: string, cross = false): ImageData {
  const c = document.createElement('canvas'); c.width = 40; c.height = 54;
  const g = c.getContext('2d')!;
  g.beginPath(); g.moveTo(20, 52); g.bezierCurveTo(12, 38, 3, 30, 3, 19); g.arc(20, 19, 17, Math.PI, 0); g.bezierCurveTo(37, 30, 28, 38, 20, 52); g.closePath();
  g.fillStyle = color; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
  g.fillStyle = '#fff';
  if (cross) { g.fillRect(16.5, 9, 7, 20); g.fillRect(10, 15.5, 20, 7); }
  else { g.beginPath(); g.arc(20, 19, 6.5, 0, Math.PI * 2); g.fill(); }
  return g.getImageData(0, 0, 40, 54);
}

export type Basemap = 'esri' | 'streets';
export type VisualKey = 'relief' | 'runway' | 'houses';
export const SURVEY_LAYERS = ['survey-fill', 'survey-outline', 'survey-bldg', 'survey-boundary-casing', 'survey-boundary', 'survey-airstrip-reserve', 'survey-plot-labels', 'survey-landmark-dots', 'survey-landmarks', 'survey-selected'];

export interface EngineEvents {
  onPick: (lng: number, lat: number, feature?: { name?: string; kind?: string }) => void;
  onStreetMove?: (lng: number, lat: number, heading: number) => void;
  onTreesReady?: (n: number) => void;
  onError?: (m: string) => void;
  onStage?: (text: string, pct: number) => void;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Sun position near the equator: rises 06:00 (east), zenith at noon, sets 18:00. */
export function sunAt(hour: number) {
  const h = hour;
  const alt = h >= 6 && h <= 18 ? 74 * Math.sin((Math.PI * (h - 6)) / 12) : -32 * Math.sin((Math.PI * (((h - 18 + 24) % 24) )) / 12);
  const az = ((90 + (180 * (h - 6)) / 12) % 360 + 360) % 360;
  return { alt, az };
}

export class MapEngine {
  map: maplibregl.Map;
  trees?: ThreeTreesLayer;
  private houses?: ArchetypeLayer;
  private streets = false;
  private dem: Record<string, unknown> = {};
  tour: CameraTour;
  private tint: HTMLDivElement;
  private pin?: maplibregl.Marker;
  private routeMarkers: maplibregl.Marker[] = [];
  private drone?: maplibregl.Marker;
  private flyRaf = 0;
  private wet = 0;
  private water: WaterState = DEFAULT_WATER;
  private wells: Borehole[] = [];
  private well: string | null = null;
  private wetAnim = 0;
  private night = 0;
  private hour = 12;
  private dashT = 0;
  private dashRaf = 0;
  private lastFloodStyle = 0;
  loaded: Promise<void>;
  hasRoute = false;
  private treeTimer = 0;
  private bldTimer = 0;
  private treePts: any[] = [];
  private popup?: maplibregl.Popup;
  private surveyOn = true;
  private destroyed = false;

  // street mode
  street = { on: false, lng: 0, lat: 0, heading: 0, look: 86, speed: 6, keys: new Set<string>(), raf: 0, last: 0, lastEmit: 0 };
  private streetDrag: { x: number; y: number } | null = null;

  constructor(private container: HTMLElement, public data: DadaabData, private ev: EngineEvents) {
    const sat = MAPTILER
      ? { tiles: [`https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${MAPTILER}`], maxzoom: 20, attribution: '© MapTiler © OpenStreetMap contributors' }
      : { tiles: ['https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], maxzoom: 17, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' };
    const dem = MAPTILER
      ? { tiles: [`https://api.maptiler.com/tiles/terrain-rgb-v2/{z}/{x}/{y}.webp?key=${MAPTILER}`], encoding: 'mapbox' as const, maxzoom: 12 }
      : { tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium' as const, maxzoom: 15 };

    this.dem = dem;

    this.map = new maplibregl.Map({
      container,
      style: {
        version: 8,
        glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
        sources: {
          sat: { type: 'raster', tileSize: 256, ...sat },
          dem: { type: 'raster-dem', tileSize: 256, attribution: MAPTILER ? '' : 'Terrain: AWS Open Data (Terrarium)', ...dem },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#0d1511' } },
          { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 150 } },
        ],
        terrain: { source: 'dem', exaggeration: EXAG },
      } as any,
      center: HOME.center,
      zoom: HOME.zoom,
      pitch: HOME.pitch,
      bearing: HOME.bearing,
      maxPitch: 85,
      // NOTE: no maxBounds. A bounds box smaller than the viewport makes MapLibre silently raise the zoom and recentre the camera
      // (it snapped zoom 8-9 up to 9.7), which felt like the map zooming and scrolling by itself.
      minZoom: 9.3,
      canvasContextAttributes: { antialias: false, powerPreference: 'high-performance' },
      pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
      attributionControl: { compact: true },
    } as any);
    if (import.meta.env.DEV) (window as any).__dd = this; // dev-only handle for debugging
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    // GPU context loss: keep the canvas restorable and re-add the custom three.js layer afterwards
    const cv = this.map.getCanvas();
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); console.warn('[dadaab] WebGL context lost - waiting for restore'); });
    this.map.on('webglcontextrestored', () => {
      console.warn('[dadaab] WebGL context restored');
      window.setTimeout(() => {
        // MapLibre cannot restore custom layers itself: rebuild the house shapes, then the trees
        if (!this.destroyed && this.houses) {
          try {
            if (this.map.getLayer(this.houses.id)) this.map.removeLayer(this.houses.id);
            const on = this.houses.on;
            this.houses = new ArchetypeLayer();
            this.houses.on = on;
            this.map.addLayer(this.houses, this.map.getLayer('lights-glow') ? 'lights-glow' : undefined);
            this.lightLayers();
          } catch (err) { console.error('house layer restore failed', err); }
        }
        if (this.destroyed || !this.treePts.length) return;
        try {
          if (this.map.getLayer('trees-3d')) this.map.removeLayer('trees-3d');
          this.trees = new ThreeTreesLayer(this.treePts as any);
          this.map.addLayer(this.trees as any, this.map.getLayer('roads-glow') ? 'roads-glow' : undefined);
          this.setTime(this.hour);
        } catch (err) { console.error('trees restore failed', err); }
      }, 200);
    });

    this.tint = document.createElement('div');
    this.tint.style.cssText = 'position:absolute;inset:0;pointer-events:none;mix-blend-mode:multiply;transition:background .3s;z-index:1';
    container.appendChild(this.tint);

    this.tour = new CameraTour(this.map, data.zones, () => this.clearCallouts());
    this.loaded = new Promise((res) => this.map.once('load', () => { this.setup(); res(); }));
    this.map.on('error', (e) => { const m = String((e as any)?.error?.message ?? ''); if (m && !/Failed to fetch|AJAXError|404|aborted|Failed to load/i.test(m)) console.error('map:', m); });

    this.map.on('click', (e) => {
      if (this.street.on) return;
      const hitWell = this.map.getLayer('borehole-points') ? this.map.queryRenderedFeatures(e.point, { layers: ['borehole-points'] })[0] : undefined;
      const well = this.wells.find((b) => b.id === hitWell?.properties?.id);
      if (this.well !== (well?.id ?? null)) { this.well = well?.id ?? null; applyWater(this.map, this.wells, this.water, this.well); }
      if (well) {
        this.popup?.remove();
        this.popup = new maplibregl.Popup({ closeButton: true, maxWidth: '300px', className: 'dd-popup', offset: 10 }).setLngLat([well.lng, well.lat]).setHTML(boreholePopupHtml(well)).addTo(this.map);
        this.ev.onPick(well.lng, well.lat, { name: well.name, kind: 'borehole' }); this.highlightBuilding(null); return;
      }
      const sv = this.surveyOn ? this.map.queryRenderedFeatures(e.point, { layers: ['survey-landmark-dots', 'survey-bldg', 'survey-boundary', 'survey-fill'].filter((l) => this.map.getLayer(l)) })[0] : undefined;
      const hits = this.map.queryRenderedFeatures(e.point, { layers: ['health-pins', 'poi-labels', 'buildings-3d'].filter((l) => this.map.getLayer(l)) });
      const f = hits[0];
      if (sv) { this.showSurveyPopup(sv, e.lngLat); this.ev.onPick(e.lngLat.lng, e.lngLat.lat, { name: String(sv.properties?.name ?? 'Survey feature'), kind: 'survey' }); this.highlightBuilding(null); return; }
      this.popup?.remove();
      const kind = f ? (f.properties?.kind ?? KIND_NAME[f.properties?.k ?? 's']) : undefined;
      this.ev.onPick(e.lngLat.lng, e.lngLat.lat, f ? { name: f.properties?.name, kind } : undefined);
      if (f?.properties?.id) this.highlightBuilding(String(f.properties.id));
      else this.highlightBuilding(null);
    });
    this.map.on('mousemove', (e) => {
      if (this.street.on) return;
      const hit = this.map.queryRenderedFeatures(e.point, { layers: ['borehole-points', 'health-pins', 'poi-labels', 'buildings-3d', 'survey-fill', 'survey-landmark-dots'].filter((l) => this.map.getLayer(l)) }).length > 0;
      this.map.getCanvas().style.cursor = hit ? 'pointer' : '';
    });
    this.setupStreetInput();
  }

  /* ----------------------------------------------------------------- layers */
  private setup() {
    const m = this.map, d = this.data;
    m.setSky({ 'sky-color': '#7fb4e6', 'sky-horizon-blend': 0.5, 'horizon-color': '#f2d9a8', 'horizon-fog-blend': 0.6, 'fog-color': '#e8d9b8', 'fog-ground-blend': 0.25, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 12, 0] } as any);

    // Sources are given as URLs so the worker fetches/parses them (keeps the main thread free)
    const B = new URL(import.meta.env.BASE_URL + 'data/', window.location.href).href; // absolute: sources are fetched inside the worker
    const addSrc = (id: string, file: string, extra: object = {}) => m.addSource(id, { type: 'geojson', data: B + file, ...extra } as any);
    addSrc('contours', 'contours.geojson');
    addSrc('roads', 'roads.geojson', { maxzoom: 15 }); addSrc('waterways', 'waterways.geojson'); addSrc('airstrip', 'airstrip.geojson');
    addSrc('flood-extent', 'flood-zones.geojson'); addSrc('flood-corr', 'flood-corridor.geojson'); addSrc('pois', 'places.geojson');
    addSrc('survey', 'dadaab-survey.geojson', { maxzoom: 17, tolerance: 0.4 });
    m.addSource('zones', { type: 'geojson', data: { type: 'FeatureCollection', features: d.zones.map((z, i) => ({ type: 'Feature', properties: { name: z.name, id: z.id, prio: /town/i.test(z.name) ? 0 : /dera/i.test(z.name) ? 3 : 1 + i * 0.1 }, geometry: { type: 'Point', coordinates: [z.lng, z.lat] } })) } });
    m.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('route-corridor', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    addSrc('lights', 'lights.geojson', { maxzoom: 14 });

    // alternative base maps (switched from the panel); 'sat' stays the default Esri imagery
    m.addSource('streets', { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' });
    m.addLayer({ id: 'streets', type: 'raster', source: 'streets', layout: { visibility: 'none' } });

    // Dadaab airstrip (ICAO HKDA): runway + aerodrome outline traced from imagery in OpenStreetMap
    const aeroF = (t: string): any => ['==', ['get', 'aeroway'], t];
    m.addLayer({ id: 'airstrip-runway', type: 'fill', source: 'airstrip', filter: aeroF('runway'), paint: { 'fill-color': '#2d3338', 'fill-opacity': 0.45 } });
    m.addLayer({ id: 'airstrip-runway-line', type: 'line', source: 'airstrip', filter: aeroF('runway'), paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 17, 2.2], 'line-opacity': 0.9 } });

    addRelief(m, this.dem); // terrain tint + hillshade, under every vector layer

    // water bodies & waterways
    m.addLayer({ id: 'water-poly', type: 'fill', source: 'waterways', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#2f7fa5', 'fill-opacity': 0.55 } });
    m.addLayer({ id: 'waterway-line', type: 'line', source: 'waterways', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#4fa6d1', 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 16, 5] } });

    // flood (3d water)
    const floodPaint = (c: string) => ({ 'fill-extrusion-color': c, 'fill-extrusion-base': 0, 'fill-extrusion-height': 0.01, 'fill-extrusion-opacity': 0, 'fill-extrusion-vertical-gradient': false });
    m.addLayer({ id: 'flood-corr-3d', type: 'fill-extrusion', source: 'flood-corr', paint: floodPaint('#3d9bc9') });
    m.addLayer({ id: 'flood-extent-3d', type: 'fill-extrusion', source: 'flood-extent', paint: floodPaint('#2b86b8') });
    m.addLayer({ id: 'flood-outline', type: 'line', source: 'flood-extent', layout: { visibility: 'none' }, paint: { 'line-color': '#9be0ff', 'line-width': 1.4, 'line-opacity': 0.9, 'line-dasharray': [2, 1.5] } });

    // roads: casing glow + body + labels
    const majorF: any = ['in', ['get', 'highway'], ['literal', ['motorway', 'trunk', 'primary', 'motorway_link', 'trunk_link', 'primary_link']]];
    const midF: any = ['in', ['get', 'highway'], ['literal', ['secondary', 'tertiary', 'secondary_link', 'tertiary_link', 'unclassified']]];
    const widthExpr = (k: number): any => ['interpolate', ['linear'], ['zoom'], ...[[9, 0.4], [13, 1.6], [16, 5], [19, 14]].flatMap(([z, w]) => [z, ['case', majorF, w * 1.9 * k, midF, w * 1.3 * k, w * 0.8 * k]])];
    m.addLayer({ id: 'roads-glow', type: 'line', source: 'roads', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffae3a', 'line-width': widthExpr(3.2), 'line-blur': 6, 'line-opacity': 0.08 } });
    // survey parcels sit under the road casing so the road network always reads on top
    this.addSurveyUnderlay();
    const minorFade = (hi: number): any => ['interpolate', ['linear'], ['zoom'], 11.5, ['case', ['any', majorF, midF], hi, 0], 14, hi];
    m.addLayer({ id: 'roads-casing', type: 'line', source: 'roads', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1a1208', 'line-width': widthExpr(1.55), 'line-opacity': minorFade(0.88) } });
    m.addLayer({ id: 'roads-line', type: 'line', source: 'roads', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', majorF, '#ffb627', midF, '#ffe08a', '#ffffff'], 'line-width': widthExpr(1), 'line-opacity': minorFade(0.95) } });
    m.addLayer({ id: 'roads-label', type: 'symbol', source: 'roads', minzoom: 13, filter: ['has', 'name'], layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Open Sans Semibold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 18, 14], 'text-letter-spacing': 0.06, 'text-max-angle': 35 }, paint: { 'text-color': '#fff6dd', 'text-halo-color': 'rgba(10,14,12,.9)', 'text-halo-width': 1.6 } });

    // buildings are added lazily (see addBuildings) so the first paint never waits for the 22 MB footprint file

    // night lights
    m.addLayer({ id: 'lights-glow', type: 'circle', source: 'lights', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3, 16, 14, 19, 40], 'circle-color': ['match', ['get', 'kind'], 'health', '#8ffff0', 'school', '#a9c1ff', 'market', '#ffc060', '#ffd89a'], 'circle-blur': 1, 'circle-opacity': 0 } });

    // route: dark casing, wide cyan glow, elevated 3D corridor, bright core, moving gold flow, direction chevrons
    const rl = { 'line-cap': 'round', 'line-join': 'round' } as any, ls: any = ['==', ['geometry-type'], 'LineString'];
    m.addLayer({ id: 'route-glow', type: 'line', source: 'route', filter: ls, layout: rl, paint: { 'line-color': '#00e5ff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 14, 16, 38], 'line-blur': 12, 'line-opacity': 0.6 } });
    m.addLayer({ id: 'route-casing', type: 'line', source: 'route', filter: ls, layout: rl, paint: { 'line-color': '#04222b', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 8, 16, 22], 'line-opacity': 0.95 } });
    m.addLayer({ id: 'route-3d', type: 'fill-extrusion', source: 'route-corridor', minzoom: 12.5, paint: { 'fill-extrusion-color': '#19d3ee', 'fill-extrusion-base': 5, 'fill-extrusion-height': 8, 'fill-extrusion-opacity': 0.82, 'fill-extrusion-vertical-gradient': false } });
    m.addLayer({ id: 'route-core', type: 'line', source: 'route', filter: ls, layout: rl, paint: { 'line-color': '#e9fdff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 4, 16, 11] } });
    m.addLayer({ id: 'route-flow', type: 'line', source: 'route', filter: ls, layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#ffc83d', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3, 16, 8], 'line-dasharray': [0, 4, 3] } });
    m.addLayer({ id: 'route-arrows', type: 'symbol', source: 'route', filter: ls, minzoom: 11, layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'text-field': '>', 'text-font': ['Open Sans Semibold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 14, 17, 26], 'text-keep-upright': false, 'text-allow-overlap': true, 'text-ignore-placement': true, 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map' }, paint: { 'text-color': '#ffc83d', 'text-halo-color': '#04222b', 'text-halo-width': 2 } });

    // labels
    for (const [kind, color] of Object.entries(PIN_COLORS)) if (!m.hasImage('pin-' + kind)) m.addImage('pin-' + kind, pinImage(color), { pixelRatio: 2 });
    // every pin is always drawn; its name appears as soon as there is room beside it
    m.addLayer({ id: 'poi-labels', type: 'symbol', source: 'pois', minzoom: 12, filter: ['!=', ['get', 'kind'], 'health'], layout: { 'icon-image': ['concat', 'pin-', ['match', ['get', 'kind'], Object.keys(PIN_COLORS), ['get', 'kind'], 'other']], 'icon-anchor': 'bottom', 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.65, 16, 1], 'icon-allow-overlap': true, 'text-field': ['get', 'name'], 'text-font': ['Open Sans Semibold'], 'text-size': 12, 'text-max-width': 11, 'text-variable-anchor': ['top', 'left', 'right'], 'text-radial-offset': 0.5, 'text-justify': 'auto', 'text-optional': true }, paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(8,12,10,.95)', 'text-halo-width': 1.8 } });
    // hospitals and clinics: own layer so the sidebar can switch it, filled by setHealth()
    if (!m.hasImage('pin-hospital')) m.addImage('pin-hospital', pinImage('#d7262b', true), { pixelRatio: 2 });
    m.addSource('health', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addLayer({ id: 'health-pins', type: 'symbol', source: 'health', layout: { 'icon-image': 'pin-hospital', 'icon-anchor': 'bottom', 'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.7, 16, 1.15], 'icon-allow-overlap': true, 'text-field': ['get', 'name'], 'text-font': ['Open Sans Semibold'], 'text-size': 12, 'text-max-width': 11, 'text-variable-anchor': ['top', 'left', 'right'], 'text-radial-offset': 0.5, 'text-justify': 'auto', 'text-optional': true }, paint: { 'text-color': '#ffd5d5', 'text-halo-color': 'rgba(40,4,4,.95)', 'text-halo-width': 1.8 } });
    m.addLayer({ id: 'zone-dots', type: 'circle', source: 'zones', paint: { 'circle-radius': 5, 'circle-color': '#ffd27a', 'circle-stroke-color': '#1b1405', 'circle-stroke-width': 2, 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 13, 1, 15, 0] } });
    m.addLayer({ id: 'zone-labels', type: 'symbol', source: 'zones', layout: { 'symbol-sort-key': ['get', 'prio'], 'text-field': ['get', 'name'], 'text-font': ['Open Sans Semibold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 11, 13, 14, 18], 'text-letter-spacing': 0.06, 'text-variable-anchor': ['top', 'bottom', 'right', 'left'], 'text-radial-offset': 0.9, 'text-justify': 'auto', 'text-padding': 6, 'text-allow-overlap': false, 'text-optional': false }, paint: { 'text-color': '#fff1c9', 'text-halo-color': 'rgba(10,14,12,.95)', 'text-halo-width': 2, 'text-opacity': ['interpolate', ['linear'], ['zoom'], 14, 1, 16.5, 0] } });

    this.addSurveyOverlay();
    addContours(m);
    addWater(m);
    applyWater(m, this.wells, this.water, this.well);
    addStraightRunway(m, B + 'airstrip.geojson').catch((e) => console.warn('runway overlay', e));

    // procedural 3D trees (instanced, three.js)
    this.ev.onStage?.('Map layers ready', 45);
    this.treeTimer = window.setTimeout(() => {
      if (this.destroyed) return;
      try {
        const pts = generateTrees(d, 4200);
        this.treePts = pts;
        this.trees = new ThreeTreesLayer(pts);
        m.addLayer(this.trees as any, 'roads-glow');
        this.setTime(this.hour);
        this.trees.setWetness(this.wet);
        this.ev.onTreesReady?.(pts.length);
        this.ev.onStage?.('Acacia trees planted', 75);
      } catch (e: any) { this.ev.onError?.('Trees layer failed: ' + e?.message); console.error(e); }
    }, 60);
    // buildings: load in the worker shortly after first paint, or immediately when the user zooms in
    const onZoom = () => { if (m.getZoom() >= 11.8) this.addBuildings(); };
    m.on('zoom', onZoom);
    this.bldTimer = window.setTimeout(() => this.addBuildings(), 1800);

    this.setTime(this.hour);
    if (this.pendingRainy !== null) this.setRainy(this.pendingRainy);
  }

  /* ----------------------------------------------------------- 3D buildings */
  private buildingsAdded = false;
  private addBuildings() {
    if (this.buildingsAdded || this.destroyed) return;
    const m = this.map;
    if (!m.getLayer('lights-glow')) return;
    this.buildingsAdded = true;
    m.addSource('buildings', { type: 'geojson', data: new URL(import.meta.env.BASE_URL + 'data/buildings.geojson', window.location.href).href, maxzoom: 15, buffer: 4, tolerance: 2 } as any);
    const [mk, lc, pm] = BUILDING_CLASSES;
    const home: any = ['match', ['coalesce', ['get', 'c'], 'l'], 'm', mk.color, 'p', pm.color, lc.color];
    const color: any = ['match', ['coalesce', ['get', 'k'], 's'], 'c', KIND_COLORS.school, 'h', KIND_COLORS.health, 'a', KIND_COLORS.admin, 'm', KIND_COLORS.market, 'w', KIND_COLORS.worship, home];
    const height: any = ['coalesce', ['get', 'height'], 10];
    m.addLayer({ id: 'buildings-3d', type: 'fill-extrusion', source: 'buildings', minzoom: 13.5, paint: { 'fill-extrusion-color': color, 'fill-extrusion-height': height, 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.96, 'fill-extrusion-vertical-gradient': true } }, 'lights-glow');
    m.addLayer({ id: 'building-highlight', type: 'fill-extrusion', source: 'buildings', minzoom: 13.5, filter: ['==', ['get', 'id'], '__none__'], paint: { 'fill-extrusion-color': '#ffffff', 'fill-extrusion-height': ['+', height, 3], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.92 } }, 'lights-glow');
    this.houses = new ArchetypeLayer();
    m.addLayer(this.houses, 'lights-glow');
    this.lightLayers();
    this.ev.onStage?.('3D buildings loaded', 100);
  }

  /* ------------------------------------------------------------ survey layer */
  private addSurveyUnderlay() {
    const m = this.map, P: any = ['==', ['get', 'kind'], 'parcel'];
    m.addLayer({ id: 'survey-fill', type: 'fill', source: 'survey', minzoom: 12, filter: P, paint: { 'fill-color': '#ffd27a', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.2, 15, 0.32, 18, 0.38], 'fill-antialias': true } }, 'roads-glow');
    m.addLayer({ id: 'survey-outline', type: 'line', source: 'survey', minzoom: 12, filter: P, paint: { 'line-color': '#ffe39a', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 1.6, 19, 2.8], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 16, 1] } }, 'roads-glow');
    m.addLayer({ id: 'survey-selected', type: 'line', source: 'survey', filter: ['==', ['get', 'name'], '__none__'], paint: { 'line-color': '#00e5ff', 'line-width': 3, 'line-opacity': 0.95 } }, 'roads-glow');
  }

  private addSurveyOverlay() {
    const m = this.map;
    m.addLayer({ id: 'survey-bldg', type: 'line', source: 'survey', minzoom: 15, filter: ['==', ['get', 'kind'], 'building'], paint: { 'line-color': '#ff8a5b', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.6, 19, 1.8], 'line-opacity': 0.9 } });
    const bnd: any = ['all', ['==', ['get', 'kind'], 'boundary'], ['!=', ['get', 'layer'], 'Airstrip']];
    m.addLayer({ id: 'survey-boundary-casing', type: 'line', source: 'survey', filter: bnd, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1a0f05', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.2, 16, 5], 'line-opacity': 0.7 } });
    m.addLayer({ id: 'survey-boundary', type: 'line', source: 'survey', filter: bnd, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'layer'], 'KU_BOUND', '#ffb04d', '#ff4d6d'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 16, 2.6] } });
    // the plan's airstrip reserve, straightened by scripts/convert-survey.mjs
    m.addLayer({ id: 'survey-airstrip-reserve', type: 'line', source: 'survey', minzoom: 12, filter: ['==', ['get', 'layer'], 'Airstrip'], paint: { 'line-color': '#ffd27a', 'line-width': 2, 'line-dasharray': [4, 3], 'line-opacity': 1 } });
    m.addLayer({ id: 'survey-plot-labels', type: 'symbol', source: 'survey', minzoom: 16.6, filter: ['all', ['==', ['get', 'kind'], 'parcel'], ['!=', ['get', 'plot_no'], ''], ['<', ['get', 'area_m2'], 40000]], layout: { 'text-field': ['get', 'plot_no'], 'text-font': ['Open Sans Semibold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16.6, 10, 19, 14], 'text-padding': 2 }, paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(20,12,0,.9)', 'text-halo-width': 1.5 } });
    m.addLayer({ id: 'survey-landmark-dots', type: 'circle', source: 'survey', minzoom: 14.5, filter: ['==', ['get', 'kind'], 'landmark'], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14.5, 3, 17, 6], 'circle-color': ['match', ['get', 'status'], 'proposed', '#ffb04d', '#00e5ff'], 'circle-stroke-color': '#04222b', 'circle-stroke-width': 1.5 } });
    m.addLayer({ id: 'survey-landmarks', type: 'symbol', source: 'survey', minzoom: 16, filter: ['all', ['==', ['get', 'kind'], 'landmark'], ['!', ['in', 'HOSPITAL', ['get', 'name']]]], layout: { 'text-field': ['get', 'name'], 'text-font': ['Open Sans Semibold'], 'text-size': 10.5, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-max-width': 7, 'text-optional': true }, paint: { 'text-color': ['match', ['get', 'status'], 'proposed', '#ffe2b8', '#c9f7ff'], 'text-halo-color': 'rgba(4,34,43,.95)', 'text-halo-width': 1.6 } });
  }

  /** Switch the base imagery (Esri satellite or OpenStreetMap streets). */
  async setBasemap(kind: Basemap): Promise<string | null> {
    await this.loaded;
    const m = this.map;
    const vis = (id: string, on: boolean) => { if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
    vis('sat', kind === 'esri'); vis('streets', kind === 'streets');
    this.streets = kind === 'streets';
    this.lightLayers();
    return null;
  }

  /** Show/hide the 5 m elevation contours. */
  setContours(on: boolean) { setContourLayers(this.map, on); }

  setVisual(key: VisualKey, on: boolean) {
    if (key === 'relief') setReliefVisible(this.map, on);
    else if (key === 'runway') setRunwayOverlay(this.map, on);
    else this.houses?.setOn(on);
  }

  private lightLayers() {
    const { alt, az } = sunAt(this.hour);
    lightVisuals(this.map, az, this.night, this.wet, this.streets);
    this.houses?.setLight(az, alt, this.night, this.wet);
  }

  /** Rough slope (%) and downhill direction from the elevation model, over 120 m. */
  slopeAt(lng: number, lat: number): { percent: number; facing: string } | undefined {
    const d = 60, dLat = d / 110574, dLng = d / (111320 * Math.cos((lat * Math.PI) / 180));
    const h = [[lng + dLng, lat], [lng - dLng, lat], [lng, lat + dLat], [lng, lat - dLat]].map((p) => this.map.queryTerrainElevation(p as [number, number]));
    if (h.some((v) => v == null)) return undefined;
    const [e, w, n, s] = (h as number[]).map((v) => v / EXAG);
    const gx = (e - w) / (2 * d), gy = (n - s) / (2 * d);
    const bearing = (Math.atan2(-gx, -gy) * 180) / Math.PI;
    return { percent: Math.round(Math.hypot(gx, gy) * 1000) / 10, facing: ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round((bearing + 360) / 45) % 8] };
  }

  /** Ground height above sea level in metres (the map exaggerates terrain by EXAG, so undo that). */
  elevationAt(lng: number, lat: number): number | undefined {
    const v = this.map.queryTerrainElevation([lng, lat]);
    return v == null || !Number.isFinite(v) ? undefined : Math.round(v / EXAG);
  }

  async setHealth(list: { name: string; camp: string; lng?: number; lat?: number }[], on: boolean) {
    await this.loaded;
    const features = list.filter((f) => f.lng != null).map((f) => ({ type: 'Feature' as const, properties: { name: f.name, kind: `Health facility · ${f.camp}` }, geometry: { type: 'Point' as const, coordinates: [f.lng!, f.lat!] } }));
    (this.map.getSource('health') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
    if (this.map.getLayer('health-pins')) this.map.setLayoutProperty('health-pins', 'visibility', on ? 'visible' : 'none');
  }

  setSurveyVisible(on: boolean) {
    this.surveyOn = on;
    if (!on) { this.popup?.remove(); this.map.setFilter('survey-selected', ['==', ['get', 'name'], '__none__']); }
    for (const id of SURVEY_LAYERS) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  zoomToSurvey() {
    this.stopFly(); this.tour.stop();
    this.setSurveyVisible(true);
    const f = this.data.survey?.features ?? [];
    if (!f.length) return;
    const bb = turf.bbox({ type: 'FeatureCollection', features: f } as any);
    this.map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: 70, pitch: 48, bearing: 0, duration: 2400, maxZoom: 14.5 });
  }

  private showSurveyPopup(f: maplibregl.MapGeoJSONFeature, at: maplibregl.LngLat) {
    const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
    const p = f.properties ?? {};
    const title = p.kind === 'parcel' ? (p.plot_no ? `Plot ${p.plot_no}` : 'Survey parcel') : (p.name ?? 'Survey feature');
    const rows = Object.entries(p).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `<tr><td>${esc(k.replace(/_/g, ' '))}</td><td>${esc(v)}</td></tr>`).join('');
    this.popup?.remove();
    this.popup = new maplibregl.Popup({ closeButton: true, maxWidth: '300px', className: 'dd-popup', offset: 10 })
      .setLngLat(at).setHTML(`<div class="dd-pop-title">${esc(title)}</div><table class="dd-pop-table">${rows}</table>`).addTo(this.map);
    if (p.kind === 'parcel' && this.map.getLayer('survey-selected')) this.map.setFilter('survey-selected', ['all', ['==', ['get', 'kind'], 'parcel'], ['==', ['get', 'name'], p.name], ['==', ['get', 'plot_no'], p.plot_no ?? '']]);
    this.popup.on('close', () => { if (this.map.getLayer('survey-selected')) this.map.setFilter('survey-selected', ['==', ['get', 'name'], '__none__']); });
  }

  /** Snapshot of the current view for printing. The WebGL drawing buffer is only valid inside a render frame, so grab it there. */
  capture(): Promise<MapCapture> {
    const m = this.map;
    return new Promise((resolve, reject) => {
      let settled = false;
      const grab = () => {
        if (settled) return;
        settled = true;
        try {
          const c = m.getCanvas();
          const ctr = m.getCenter();
          const w = c.clientWidth, h = c.clientHeight;
          const mpp = (40075016.686 * Math.cos((ctr.lat * Math.PI) / 180)) / (512 * Math.pow(2, m.getZoom()));
          const b = m.getBounds();
          resolve({
            dataUrl: c.toDataURL('image/jpeg', 0.93), w, h,
            lng: ctr.lng, lat: ctr.lat, zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch(),
            metersPerPx: mpp, bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
          });
        } catch (e) { reject(e); }
      };
      const frame = () => { m.once('render', grab); m.triggerRepaint(); };
      if (m.loaded()) frame(); else { m.once('idle', frame); setTimeout(() => { if (!settled) frame(); }, 4000); }
      setTimeout(() => { if (!settled) reject(new Error('Map capture timed out')); }, 9000);
    });
  }

  private clearCallouts() { /* callouts are owned by the tour */ }

  /* ------------------------------------------------------------ time of day */
  setTime(hour: number) {
    this.hour = hour;
    const { alt, az } = sunAt(hour);
    this.night = clamp((6 - alt) / 12, 0, 1); // 0 above +6°, 1 below −6°
    const night = this.night, low = clamp(1 - alt / 30, 0, 1) * (1 - night);
    const m = this.map;
    if (!m.getLayer('sat') || !m.getLayer('roads-glow') || !m.getLayer('lights-glow') || !m.getLayer('roads-line')) return;
    const day = 1 - night;
    m.setPaintProperty('sat', 'raster-brightness-max', lerp(0.2, 1, day));
    m.setPaintProperty('sat', 'raster-saturation', lerp(-0.45, 0.1 + this.wet * 0.15, day));
    m.setPaintProperty('sat', 'raster-contrast', lerp(0.1, 0.12, day));
    m.setPaintProperty('sat', 'raster-hue-rotate', lerp(-10, 0, day));
    // warm/cool grade as multiply tint
    const warm = [255, 255 - low * 70, 255 - low * 150], cool = [150, 170, 235];
    const rgb = warm.map((w, i) => Math.round(lerp(w, cool[i], night)));
    this.tint.style.background = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    const sky = night > 0.5 ? ['#0b1330', '#1b2748', '#0e1530'] : low > 0.4 ? ['#6f9fd0', '#ffb877', '#f2b98b'] : ['#7fb4e6', '#f2d9a8', '#e8d9b8'];
    m.setSky({ 'sky-color': sky[0], 'horizon-color': sky[1], 'fog-color': sky[2] } as any);
    try { (m as any).setLight({ anchor: 'map', position: [1.4, az, clamp(90 - Math.max(alt, 4), 5, 88)], color: night > 0.5 ? '#8fa6e8' : low > 0.4 ? '#ffc58a' : '#ffffff', intensity: lerp(0.78, 0.22, night) }); } catch { /* light api */ }
    m.setPaintProperty('roads-glow', 'line-opacity', lerp(0.08, 0.85, night));
    m.setPaintProperty('lights-glow', 'circle-opacity', night * 0.95);
    m.setPaintProperty('roads-line', 'line-opacity', lerp(0.8, 1, night));
    this.trees?.setSun(az, alt, night);
    this.lightLayers();
  }

  /* ----------------------------------------------------------------- water */
  setWater(state: WaterState, wells: Borehole[]) {
    this.water = state; this.wells = wells;
    applyWater(this.map, wells, state, this.well);
  }

  /* ----------------------------------------------------------------- season */
  private pendingRainy: boolean | null = null;
  setRainy(on: boolean) {
    if (!this.map.getLayer('flood-outline') || !this.map.getLayer('flood-extent-3d')) { this.pendingRainy = on; return; }
    this.pendingRainy = null;
    cancelAnimationFrame(this.wetAnim);
    const from = this.wet, to = on ? 1 : 0, t0 = performance.now(), dur = 2600;
    {
      const step = (now: number) => {
        const t = clamp((now - t0) / dur, 0, 1), e = t * t * (3 - 2 * t);
        this.applyWet(lerp(from, to, e), now);
        if (t < 1) this.wetAnim = requestAnimationFrame(step);
      };
      this.wetAnim = requestAnimationFrame(step);
    }
    this.map.setLayoutProperty('flood-outline', 'visibility', on ? 'visible' : 'none');
  }

  private applyWet(w: number, now: number) {
    this.wet = w;
    const m = this.map;
    const shimmer = 0.5 + 0.5 * Math.sin(now / 700);
    const c1 = `rgb(${Math.round(36 + shimmer * 16)},${Math.round(128 + shimmer * 14)},${Math.round(182 + shimmer * 20)})`;
    m.setPaintProperty('flood-extent-3d', 'fill-extrusion-height', Math.max(0.01, w * 2.4));
    m.setPaintProperty('flood-extent-3d', 'fill-extrusion-opacity', w * 0.78);
    m.setPaintProperty('flood-extent-3d', 'fill-extrusion-color', c1);
    m.setPaintProperty('flood-corr-3d', 'fill-extrusion-height', Math.max(0.01, w * 1.5));
    m.setPaintProperty('flood-corr-3d', 'fill-extrusion-opacity', w * 0.6);
    m.setPaintProperty('flood-corr-3d', 'fill-extrusion-color', c1);
    m.setPaintProperty('waterway-line', 'line-opacity', 0.5 + w * 0.4);
    m.setPaintProperty('sat', 'raster-saturation', lerp(-0.45, 0.1 + w * 0.2, 1 - this.night));
    this.trees?.setWetness(w);
    this.lightLayers();
  }

  /* ------------------------------------------------------------ interactions */
  highlightBuilding(id: string | null) {
    if (this.map.getLayer('building-highlight')) this.map.setFilter('building-highlight', ['==', ['get', 'id'], id ?? '__none__']);
  }

  setPin(p: { lng: number; lat: number } | null) {
    this.pin?.remove();
    this.pin = undefined;
    if (!p) return;
    const el = document.createElement('div');
    el.innerHTML = '<div style="width:18px;height:18px;border-radius:50%;background:#ffd27a;border:3px solid #fff;box-shadow:0 0 0 0 rgba(255,210,122,.8);animation:pinpulse 1.6s infinite"></div>';
    this.pin = new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(this.map);
  }

  flyTo(lng: number, lat: number, opts: { zoom?: number; pitch?: number; bearing?: number; duration?: number } = {}) {
    this.stopFly(); this.tour.stop();
    this.map.flyTo({ center: [lng, lat], zoom: opts.zoom ?? 16.4, pitch: opts.pitch ?? 66, bearing: opts.bearing ?? this.map.getBearing(), duration: opts.duration ?? 2600, essential: true, curve: 1.5 });
  }

  home() { this.stopFly(); this.tour.stop(); this.map.flyTo({ ...HOME, duration: 2600, essential: true }); }

  /* ------------------------------------------------------------------ route */
  showRoute(r: RouteResult | null) {
    const src = this.map.getSource('route') as maplibregl.GeoJSONSource;
    this.routeMarkers.forEach((x) => x.remove());
    this.routeMarkers = [];
    this.stopFly();
    this.hasRoute = !!r;
    const corr = this.map.getSource('route-corridor') as maplibregl.GeoJSONSource;
    if (!r) { src.setData({ type: 'FeatureCollection', features: [] }); corr.setData({ type: 'FeatureCollection', features: [] }); cancelAnimationFrame(this.dashRaf); return; }
    const line = { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: r.coords } };
    src.setData({ type: 'FeatureCollection', features: [line] });
    try { const simp = turf.simplify(line, { tolerance: 0.00002, highQuality: false }); corr.setData({ type: 'FeatureCollection', features: [turf.buffer(simp, 0.005, { units: 'kilometers', steps: 2 })!] }); } catch { /* corridor is cosmetic */ }
    this.startDash();
    const mk = (p: { lng: number; lat: number }, color: string, label: string) => {
      const el = document.createElement('div');
      el.innerHTML = `<div style="background:${color};color:#08110e;font:700 11px Inter,sans-serif;padding:3px 8px;border-radius:8px;box-shadow:0 0 16px ${color}">${label}</div>`;
      this.routeMarkers.push(new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(this.map));
    };
    mk(r.from, '#7dffb0', 'START'); mk(r.to, '#ffd27a', 'END');
    const bb = turf.bbox(turf.lineString(r.coords));
    this.map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: 120, pitch: 55, bearing: this.map.getBearing(), duration: 2000, maxZoom: 15.5 });
  }

  private startDash() {
    cancelAnimationFrame(this.dashRaf);
    const seq: number[][] = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
    const tick = (now: number) => {
      if (!this.hasRoute || this.destroyed) return;
      const i = Math.floor(now / 90) % seq.length;
      if (i !== this.dashT && this.map.getLayer('route-flow')) { this.dashT = i; try { this.map.setPaintProperty('route-flow', 'line-dasharray', seq[i]); } catch { /* style reloading */ } }
      this.dashRaf = requestAnimationFrame(tick);
    };
    this.dashRaf = requestAnimationFrame(tick);
  }

  /** Drone flyover along the route geometry. */
  flyRoute(r: RouteResult, onDone?: () => void, onProgress?: (p: number) => void) {
    this.stopFly(); this.tour.stop();
    const line = turf.lineString(r.coords);
    const total = turf.length(line, { units: 'meters' });
    const duration = clamp(total / 95, 12, 60) * 1000;
    const el = document.createElement('div');
    el.innerHTML = '<div style="width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 0 0 6px rgba(0,229,255,.45),0 0 30px 10px rgba(0,229,255,.7)"></div>';
    this.drone = new maplibregl.Marker({ element: el }).setLngLat(r.coords[0]).addTo(this.map);
    const t0 = performance.now();
    let bearing = this.map.getBearing();
    const frame = (now: number) => {
      const p = clamp((now - t0) / duration, 0, 1);
      const e = p < 0.06 ? (p / 0.06) * 0.06 * 0.5 + 0 : p;
      const pos = turf.along(line, total * e, { units: 'meters' }).geometry.coordinates as [number, number];
      const ahead = turf.along(line, Math.min(total, total * e + 160), { units: 'meters' }).geometry.coordinates;
      const target = turf.bearing(pos, ahead);
      let diff = ((target - bearing + 540) % 360) - 180;
      bearing += diff * 0.045;
      this.drone?.setLngLat(pos);
      this.map.jumpTo({ center: pos, bearing, pitch: 68, zoom: 16.6 });
      onProgress?.(p);
      if (p < 1) this.flyRaf = requestAnimationFrame(frame);
      else { this.stopFly(); onDone?.(); }
    };
    this.flyRaf = requestAnimationFrame(frame);
  }

  stopFly() {
    cancelAnimationFrame(this.flyRaf);
    this.flyRaf = 0;
    this.drone?.remove();
    this.drone = undefined;
  }

  /* ----------------------------------------------------------- street mode */
  private eyeAlt(lng: number, lat: number) { return (this.map.queryTerrainElevation([lng, lat]) ?? 0) + 2; }

  enterStreet(lng: number, lat: number, heading?: number) {
    this.stopFly(); this.tour.stop();
    const s = this.street;
    s.on = true; s.lng = lng; s.lat = lat; s.heading = heading ?? this.map.getBearing(); s.look = 86;
    const m = this.map;
    // swoop in first, then take over the free camera
    m.flyTo({ center: [lng, lat], zoom: 19, pitch: 80, bearing: s.heading, duration: 1800, essential: true });
    m.once('moveend', () => {
      if (!s.on) return;
      m.dragPan.disable(); m.dragRotate.disable(); m.scrollZoom.disable(); m.touchZoomRotate.disable(); m.doubleClickZoom.disable(); m.keyboard.disable();
      s.last = performance.now();
      this.applyStreetCamera();
      s.raf = requestAnimationFrame(this.streetTick);
    });
  }

  exitStreet() {
    const s = this.street, m = this.map;
    if (!s.on) return;
    s.on = false;
    cancelAnimationFrame(s.raf);
    s.keys.clear();
    m.dragPan.enable(); m.dragRotate.enable(); m.scrollZoom.enable(); m.touchZoomRotate.enable(); m.doubleClickZoom.enable(); m.keyboard.enable();
    m.flyTo({ center: [s.lng, s.lat], zoom: 16.3, pitch: 65, bearing: s.heading, duration: 2200, essential: true });
  }

  setDrive(drive: boolean) { this.street.speed = drive ? 24 : 6; }

  private applyStreetCamera() {
    const s = this.street, m = this.map;
    const alt = this.eyeAlt(s.lng, s.lat);
    const h = (s.heading * Math.PI) / 180, d = 40;
    const to = new maplibregl.LngLat(s.lng + (Math.sin(h) * d) / (111320 * Math.cos((s.lat * Math.PI) / 180)), s.lat + (Math.cos(h) * d) / 110574);
    const drop = d * Math.tan(((90 - s.look) * Math.PI) / 180);
    const cam = m.calculateCameraOptionsFromTo(new maplibregl.LngLat(s.lng, s.lat), alt, to, alt - drop);
    m.jumpTo(cam);
  }

  private streetTick = (now: number) => {
    const s = this.street;
    if (!s.on) return;
    const dt = Math.min(0.06, (now - s.last) / 1000);
    s.last = now;
    const k = s.keys, run = k.has('shift') ? 2.2 : 1;
    let fwd = 0, side = 0, turn = 0;
    if (k.has('w') || k.has('arrowup')) fwd += 1;
    if (k.has('s') || k.has('arrowdown')) fwd -= 1;
    if (k.has('d')) side += 1;
    if (k.has('a')) side -= 1;
    if (k.has('arrowright') || k.has('e')) turn += 1;
    if (k.has('arrowleft') || k.has('q')) turn -= 1;
    s.heading = (s.heading + turn * 70 * dt + 360) % 360;
    if (fwd || side) {
      const h = (s.heading * Math.PI) / 180, v = s.speed * run * dt;
      const dx = (Math.sin(h) * fwd + Math.cos(h) * side) * v, dy = (Math.cos(h) * fwd - Math.sin(h) * side) * v;
      s.lng += dx / (111320 * Math.cos((s.lat * Math.PI) / 180));
      s.lat += dy / 110574;
    }
    this.applyStreetCamera();
    if (now - s.lastEmit > 800) { s.lastEmit = now; this.ev.onStreetMove?.(s.lng, s.lat, s.heading); }
    s.raf = requestAnimationFrame(this.streetTick);
  };

  private setupStreetInput() {
    const down = (e: KeyboardEvent) => {
      if (!this.street.on) return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const key = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) { this.street.keys.add(key); e.preventDefault(); }
    };
    const up = (e: KeyboardEvent) => this.street.keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', () => this.street.keys.clear());
    const c = this.container;
    c.addEventListener('pointerdown', (e) => { if (this.street.on) this.streetDrag = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('pointerup', () => (this.streetDrag = null));
    window.addEventListener('pointermove', (e) => {
      if (!this.street.on || !this.streetDrag) return;
      const dx = e.clientX - this.streetDrag.x, dy = e.clientY - this.streetDrag.y;
      this.streetDrag = { x: e.clientX, y: e.clientY };
      this.street.heading = (this.street.heading + dx * 0.25 + 360) % 360;
      this.street.look = clamp(this.street.look - dy * 0.12, 70, 89);
    });
  }

  destroy() {
    this.destroyed = true; clearTimeout(this.treeTimer); clearTimeout(this.bldTimer);
    this.popup?.remove();
    try { if (this.map.getLayer('trees-3d')) this.map.removeLayer('trees-3d'); } catch { /* already gone */ }
    cancelAnimationFrame(this.dashRaf); cancelAnimationFrame(this.flyRaf); cancelAnimationFrame(this.street.raf);
    this.tour.stop();
    this.map.remove();
  }
}

export interface MapCapture {
  dataUrl: string; w: number; h: number;
  lng: number; lat: number; zoom: number; bearing: number; pitch: number;
  metersPerPx: number; bounds: [number, number, number, number];
}
export type { PickedPlace };
