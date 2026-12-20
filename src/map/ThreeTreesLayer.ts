import * as THREE from 'three';
import * as maplibregl from 'maplibre-gl';
import * as turf from '@turf/turf';
import type { DadaabData } from '../lib/types';

/* ------------------------------------------------------------------ helpers */
const M_LAT = 110574;
export function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface TreePoint { lng: number; lat: number; kind: 'acacia' | 'scrub'; scale: number; rot: number }

/** Rasterised exclusion mask (roads + building cells + already placed trees) on a local metre grid. */
class Mask {
  cells = new Set<number>();
  private kx: number;
  constructor(private lng0: number, private lat0: number, private cell = 4) { this.kx = 111320 * Math.cos((lat0 * Math.PI) / 180); }
  xy(lng: number, lat: number): [number, number] { return [(lng - this.lng0) * this.kx, (lat - this.lat0) * M_LAT]; }
  key(ix: number, iy: number) { return (ix + 20000) * 100000 + (iy + 20000); }
  mark(x: number, y: number, pad = 0) {
    const ix = Math.floor(x / this.cell), iy = Math.floor(y / this.cell);
    for (let a = -pad; a <= pad; a++) for (let b = -pad; b <= pad; b++) this.cells.add(this.key(ix + a, iy + b));
  }
  blocked(lng: number, lat: number) {
    const [x, y] = this.xy(lng, lat);
    return this.cells.has(this.key(Math.floor(x / this.cell), Math.floor(y / this.cell)));
  }
  addLine(coords: number[][], pad: number) {
    for (let i = 1; i < coords.length; i++) {
      const [x0, y0] = this.xy(coords[i - 1][0], coords[i - 1][1]);
      const [x1, y1] = this.xy(coords[i][0], coords[i][1]);
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (this.cell * 0.7)));
      for (let k = 0; k <= n; k++) this.mark(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, pad);
    }
  }
}

const ROAD_OK = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'track']);

/**
 * Builds a small set (default ~4,200) of large umbrella acacias + a few shrubs, placed around Dadaab Town,
 * the three camps, along roads and along the Lagh Dera corridor / waterways. Never on roads or buildings.
 */
export function generateTrees(data: DadaabData, target = 4200): TreePoint[] {
  const rng = makeRng(20231);
  const zones = data.zones;
  const center = zones.length ? zones.reduce((a, z) => [a[0] + z.lng / zones.length, a[1] + z.lat / zones.length], [0, 0]) : [40.31, 0.07];
  const mask = new Mask(center[0], center[1], 4);

  // exclusions: every road (±4 m) and every building cell (~±10 m)
  for (const f of data.roads.features) if (f.geometry.type === 'LineString') mask.addLine(f.geometry.coordinates, 1);
  const bm = data.buildingMask;
  if (bm) for (let i = 0; i < bm.c.length; i += 2) { const [x, y] = mask.xy((bm.c[i] + 0.5) * bm.cell, (bm.c[i + 1] + 0.5) * bm.cell); mask.mark(x, y, 2); }

  const out: TreePoint[] = [];
  // canopies are 10-15 m wide: keep them from overlapping by blocking a ±8 m neighbourhood around each tree
  const push = (lng: number, lat: number, kind?: 'acacia' | 'scrub') => {
    if (out.length >= target || mask.blocked(lng, lat)) return false;
    const k = kind ?? (rng() < 0.9 ? 'acacia' : 'scrub');
    const [x, y] = mask.xy(lng, lat);
    mask.mark(x, y, k === 'acacia' ? 2 : 1);
    out.push({ lng, lat, kind: k, scale: k === 'acacia' ? 0.8 + rng() * 0.4 : 1.2 + rng() * 1.0, rot: rng() * Math.PI * 2 });
    return true;
  };
  const nearZone = (lng: number, lat: number, km: number) => zones.some((z) => Math.hypot((lng - z.lng) * 111.32, (lat - z.lat) * 110.57) < km);

  // 1) mapped vegetation polygons (small share)
  const budgetVeg = Math.round(target * 0.1);
  for (const f of data.vegetation.features) {
    if (out.length > budgetVeg) break;
    if (f.geometry.type !== 'Polygon') continue;
    const bb = turf.bbox(f);
    if (!nearZone((bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2, 9)) continue;
    const n = Math.min(60, Math.floor((turf.area(f as any) / 1e4) * 1.5));
    for (let tries = 0, added = 0; added < n && tries < n * 6; tries++) {
      const lng = bb[0] + rng() * (bb[2] - bb[0]), lat = bb[1] + rng() * (bb[3] - bb[1]);
      if (turf.booleanPointInPolygon([lng, lat], f as any) && push(lng, lat)) added++;
    }
  }

  // 2) Lagh Dera corridor + waterways (riparian belt)
  const water = [
    ...data.waterways.features.filter((f) => f.geometry.type === 'LineString').map((f) => (f.geometry as any).coordinates as number[][]),
    ...data.corridor.features.map((f) => (((f.geometry as any).coordinates?.[0]) ?? []) as number[][]),
  ];
  const budgetRip = out.length + Math.round(target * 0.3);
  for (const co of water) {
    if (co.length < 2) continue;
    for (let i = 1; i < co.length && out.length < budgetRip; i++) {
      const a = co[i - 1], b = co[i];
      if (!nearZone(a[0], a[1], 10)) continue;
      const kx = 111320 * Math.cos((a[1] * Math.PI) / 180);
      const n = Math.ceil(Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * M_LAT) / 30);
      for (let k = 0; k < n && out.length < budgetRip; k++) {
        const t = k / n, off = (22 + rng() * 40) * (rng() < 0.5 ? -1 : 1), ang = rng() * Math.PI * 2;
        push(a[0] + (b[0] - a[0]) * t + (Math.cos(ang) * 6 + off) / kx, a[1] + (b[1] - a[1]) * t + (Math.sin(ang) * 6 + off * 0.3) / M_LAT, 'acacia');
      }
    }
  }

  // 3) roadsides (set back from the carriageway, only roads close to the settlements)
  const budgetRoad = out.length + Math.round(target * 0.28);
  const roads = data.roads.features.filter((f) => f.geometry.type === 'LineString' && ROAD_OK.has(f.properties.highway));
  for (let ri = 0; ri < roads.length && out.length < budgetRoad; ri++) {
    const co = (roads[ri].geometry as any).coordinates as number[][];
    if (!nearZone(co[0][0], co[0][1], 3.2)) continue;
    for (let i = 1; i < co.length && out.length < budgetRoad; i++) {
      const a = co[i - 1], b = co[i];
      const kx = 111320 * Math.cos((a[1] * Math.PI) / 180);
      const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * M_LAT, len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const nx = -dy / len, ny = dx / len;
      for (let d = 0; d < len; d += 45 + rng() * 60) {
        const off = (rng() < 0.5 ? -1 : 1) * (12 + rng() * 8);
        push(a[0] + ((dx * d) / len + nx * off) / kx, a[1] + ((dy * d) / len + ny * off) / M_LAT, 'acacia');
      }
    }
  }

  // 4) savanna around Dadaab Town and the camps until the target is reached (denser near the settlements)
  const W = zones.map((z) => (/town/i.test(z.name) ? 3 : /dera/i.test(z.name) ? 1.5 : 2));
  const sumW = W.reduce((a, b) => a + b, 0) || 1;
  for (let guard = 0; out.length < target && guard < target * 60; guard++) {
    let pick = rng() * sumW, zi = 0;
    while (zi < W.length - 1 && (pick -= W[zi]) > 0) zi++;
    const z = zones[zi] ?? { lng: center[0], lat: center[1] };
    const r = 120 + Math.pow(rng(), 1.4) * 2600, ang = rng() * Math.PI * 2;
    const kx = 111320 * Math.cos((z.lat * Math.PI) / 180);
    push(z.lng + (Math.cos(ang) * r) / kx, z.lat + (Math.sin(ang) * r) / M_LAT);
  }
  return out;
}

/* --------------------------------------------------------------- geometries
 * Units are metres for a nominal 16 m acacia with a 12.6 m umbrella canopy (instance scale 0.8-1.2 => 12.8-19.2 m tall,
 * 10-15 m wide). Y-up here, rotated to Z-up at the end. Triangle budget: trunk 8 + canopy 24 = 32 (< 40).
 */
const TRUNK_H = 13, CANOPY_R = 6.3;
function acaciaTrunk() {
  const g = new THREE.CylinderGeometry(0.55, 1.0, TRUNK_H, 4, 1, true).translate(0, TRUNK_H / 2, 0);
  return g.rotateX(Math.PI / 2);
}
function acaciaCanopy() {
  const g = new THREE.SphereGeometry(1, 8, 2, 0, Math.PI * 2, 0, Math.PI * 0.5);
  g.scale(CANOPY_R, 3.1, CANOPY_R * 0.95).translate(0, TRUNK_H - 0.2, 0);
  return g.rotateX(Math.PI / 2);
}
function scrubGeom() {
  const g = new THREE.IcosahedronGeometry(1, 0); // 20 triangles
  g.scale(2.4, 1.6, 2.4).translate(0, 1.0, 0);
  return g.rotateX(Math.PI / 2);
}

/* -------------------------------------------------------------------- layer */
export class ThreeTreesLayer implements maplibregl.CustomLayerInterface {
  id = 'trees-3d';
  type = 'custom' as const;
  renderingMode = '3d' as const;

  private map?: maplibregl.Map;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private sun = new THREE.DirectionalLight(0xffffff, 2);
  private hemi = new THREE.HemisphereLight(0xcfe0ff, 0x6a5a3c, 0.8);
  private origin!: maplibregl.MercatorCoordinate;
  private unit = 1;
  private lng0: number;
  private lat0: number;
  private kx: number;

  private trunk!: THREE.InstancedMesh;
  private canopy!: THREE.InstancedMesh;
  private scrub!: THREE.InstancedMesh;
  private shadow!: THREE.InstancedMesh;
  private disposables: { dispose(): void }[] = [];
  private zElev: Float32Array;
  private cursor = 0;
  private pumpTimer = 0;
  private resampleTries = 0;
  private dirty = true;
  private sunAz = 90;
  private sunAlt = 60;
  private wet = 0;
  private removed = false;
  private dryCol = new THREE.Color('#7f8f3c'); // natural olive
  private wetCol = new THREE.Color('#1f9d57'); // emerald
  private _m = new THREE.Matrix4();
  private _q = new THREE.Quaternion();
  private _s = new THREE.Vector3();
  private _p = new THREE.Vector3();
  private _e = new THREE.Euler();
  private _hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  private shadowVisible = true;
  private onIdle = () => { if (this.resampleTries < 12 && this.unknown() > 0) { this.resampleTries++; this.resample(); } };
  private onTerrain = () => { this.resampleTries = 0; this.resample(); };
  private onMoveEnd = () => { if (this.unknown() > 0) { this.resampleTries = 0; this.resample(); } };

  constructor(public trees: TreePoint[]) {
    const c = trees.length ? [trees.reduce((a, t) => a + t.lng, 0) / trees.length, trees.reduce((a, t) => a + t.lat, 0) / trees.length] : [40.31, 0.07];
    this.lng0 = c[0];
    this.lat0 = c[1];
    this.kx = 111320 * Math.cos((this.lat0 * Math.PI) / 180);
    this.zElev = new Float32Array(trees.length).fill(NaN);
  }

  get count() { return this.trees.length; }
  private unknown() { let n = 0; for (let i = 0; i < this.zElev.length; i++) if (!Number.isFinite(this.zElev[i])) n++; return n; }

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.removed = false;
    this.map = map;
    this.origin = maplibregl.MercatorCoordinate.fromLngLat([this.lng0, this.lat0], 0);
    this.unit = this.origin.meterInMercatorCoordinateUnits();
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.add(this.sun, this.sun.target, this.hemi);

    const ac = this.trees.filter((t) => t.kind === 'acacia').length;
    const sc = this.trees.length - ac;
    const trunkMat = new THREE.MeshLambertMaterial({ color: '#4a3b2a' });
    const canopyMat = new THREE.MeshLambertMaterial({ color: this.dryCol, side: THREE.DoubleSide });
    const scrubMat = new THREE.MeshLambertMaterial({ color: this.dryCol.clone().multiplyScalar(0.9) });
    const shMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const gTrunk = acaciaTrunk(), gCanopy = acaciaCanopy(), gScrub = scrubGeom(), gShadow = new THREE.CircleGeometry(1, 8);
    this.trunk = new THREE.InstancedMesh(gTrunk, trunkMat, ac);
    this.canopy = new THREE.InstancedMesh(gCanopy, canopyMat, ac);
    this.scrub = new THREE.InstancedMesh(gScrub, scrubMat, Math.max(sc, 1));
    this.shadow = new THREE.InstancedMesh(gShadow, shMat, this.trees.length);
    this.disposables.push(gTrunk, gCanopy, gScrub, gShadow, trunkMat, canopyMat, scrubMat, shMat);

    const rnd = makeRng(99), col = new THREE.Color();
    const tint = (m: THREE.InstancedMesh, n: number) => {
      for (let i = 0; i < n; i++) { const v = 0.82 + rnd() * 0.36; col.setRGB(v * (0.95 + rnd() * 0.1), v, v * (0.9 + rnd() * 0.2)); m.setColorAt(i, col); }
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    };
    tint(this.canopy, ac);
    tint(this.scrub, sc);
    for (const m of [this.trunk, this.canopy, this.scrub, this.shadow]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(m);
    }
    this.hideAll();
    this.setSun(this.sunAz, this.sunAlt, 0);
    this.setWetness(this.wet);
    map.on('idle', this.onIdle);
    map.on('terrain', this.onTerrain);
    map.on('moveend', this.onMoveEnd);
    this.resample();
  }

  private hideAll() {
    for (let i = 0; i < this.trunk.count; i++) { this.trunk.setMatrixAt(i, this._hidden); this.canopy.setMatrixAt(i, this._hidden); }
    for (let i = 0; i < this.scrub.count; i++) this.scrub.setMatrixAt(i, this._hidden);
    for (let i = 0; i < this.trees.length; i++) this.shadow.setMatrixAt(i, this._hidden);
  }

  /** Re-query terrain elevation (already includes terrain exaggeration) for all trees, in small chunks. */
  resample() { this.cursor = 0; this.pump(); }
  private pump = () => {
    if (this.removed || !this.map) return;
    if (!this.map.getTerrain?.()) { this.pumpTimer = window.setTimeout(this.pump, 500); return; }
    const N = this.trees.length, end = Math.min(N, this.cursor + 800);
    let changed = false;
    for (let i = this.cursor; i < end; i++) {
      const t = this.trees[i];
      let e: number | null | undefined;
      try { e = this.map.queryTerrainElevation([t.lng, t.lat]); } catch { e = undefined; }
      // queryTerrainElevation yields 0 for DEM tiles that are not loaded yet; Dadaab is ~200 m a.s.l., so <= 1 means 'unknown'
      if (e != null && Number.isFinite(e) && e > 1 && (Number.isNaN(this.zElev[i]) || Math.abs(e - this.zElev[i]) > 0.05)) { this.zElev[i] = e; changed = true; }
    }
    this.cursor = end;
    if (changed) { this.dirty = true; this.map.triggerRepaint(); }
    if (this.cursor < N) this.pumpTimer = window.setTimeout(this.pump, 16);
  };

  private rebuild() {
    const { sunAz, sunAlt } = this;
    const ca = (sunAz * Math.PI) / 180;
    const shLen = sunAlt > 3 ? Math.min(5, Math.max(0.4, 1 / Math.tan((sunAlt * Math.PI) / 180))) : 0;
    this.shadowVisible = shLen > 0;
    let a = 0, s = 0;
    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i], z = this.zElev[i];
      const isAc = t.kind === 'acacia';
      if (!Number.isFinite(z)) {
        if (isAc) { this.trunk.setMatrixAt(a, this._hidden); this.canopy.setMatrixAt(a, this._hidden); a++; } else this.scrub.setMatrixAt(s++, this._hidden);
        this.shadow.setMatrixAt(i, this._hidden);
        continue;
      }
      const x = (t.lng - this.lng0) * this.kx, y = (t.lat - this.lat0) * M_LAT, sc = t.scale;
      this._e.set(0, 0, t.rot);
      this._q.setFromEuler(this._e);
      this._p.set(x, y, z - 0.4); // sink the trunk base slightly into the DEM so it is never floating
      this._s.set(sc, sc, sc);
      this._m.compose(this._p, this._q, this._s);
      if (isAc) { this.trunk.setMatrixAt(a, this._m); this.canopy.setMatrixAt(a, this._m); a++; } else this.scrub.setMatrixAt(s++, this._m);
      if (shLen > 0) {
        const r = (isAc ? CANOPY_R * 0.9 : 2.2) * sc;
        const off = (isAc ? TRUNK_H : 1.5) * sc / Math.tan((Math.max(sunAlt, 8) * Math.PI) / 180);
        this._p.set(x - Math.sin(ca) * off * 0.6, y - Math.cos(ca) * off * 0.6, z + 0.3);
        this._s.set(r * (0.9 + shLen * 0.45), r, 1);
        this._e.set(0, 0, Math.PI / 2 - ca + Math.PI);
        this._q.setFromEuler(this._e);
        this._m.compose(this._p, this._q, this._s);
        this.shadow.setMatrixAt(i, this._m);
      } else this.shadow.setMatrixAt(i, this._hidden);
    }
    for (const m of [this.trunk, this.canopy, this.scrub, this.shadow]) m.instanceMatrix.needsUpdate = true;
    this.shadow.visible = this.shadowVisible;
    this.dirty = false;
  }

  /** altitude/azimuth in degrees, nightFactor 0..1 */
  setSun(azDeg: number, altDeg: number, nightFactor: number) {
    this.sunAz = azDeg;
    this.sunAlt = altDeg;
    const az = (azDeg * Math.PI) / 180, al = (Math.max(altDeg, 2) * Math.PI) / 180;
    this.sun.position.set(Math.sin(az) * Math.cos(al), Math.cos(az) * Math.cos(al), Math.sin(al)).multiplyScalar(300);
    const low = THREE.MathUtils.clamp(1 - altDeg / 35, 0, 1);
    const warm = new THREE.Color('#ffffff').lerp(new THREE.Color('#ff9a4a'), low);
    this.sun.color.copy(warm).lerp(new THREE.Color('#7f9be0'), nightFactor);
    this.sun.intensity = THREE.MathUtils.lerp(2.6, 0.35, nightFactor);
    this.hemi.intensity = THREE.MathUtils.lerp(1.1, 0.35, nightFactor);
    this.hemi.color.set('#cfe0ff').lerp(new THREE.Color('#34456e'), nightFactor);
    this.hemi.groundColor.set('#7a6a48').lerp(new THREE.Color('#1c1b22'), nightFactor);
    this.dirty = true;
    this.map?.triggerRepaint();
  }

  /** 0 = dry olive, 1 = lush emerald after the rains */
  setWetness(w: number) {
    this.wet = w;
    if (!this.canopy) return;
    const c = this.dryCol.clone().lerp(this.wetCol, w);
    (this.canopy.material as THREE.MeshLambertMaterial).color.copy(c);
    (this.scrub.material as THREE.MeshLambertMaterial).color.copy(c).multiplyScalar(0.92);
    this.map?.triggerRepaint();
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: any) {
    if (!this.renderer) return;
    if (this.dirty) this.rebuild();
    const mat: ArrayLike<number> = args?.modelViewProjectionMatrix ?? args?.defaultProjectionData?.mainMatrix ?? args;
    const m = new THREE.Matrix4().fromArray(Array.from(mat));
    // MapLibre 6 hands custom layers a matrix for world-pixel x/y (mercator 0..1 x 512*2^zoom) but z in plain metres,
    // already including terrain exaggeration - so queryTerrainElevation() can be used for z unchanged.
    const ws = 512 * Math.pow(2, this.map!.getZoom());
    const l = new THREE.Matrix4().makeTranslation(this.origin.x * ws, this.origin.y * ws, 0).scale(new THREE.Vector3(this.unit * ws, -this.unit * ws, 1));
    this.camera.projectionMatrix = m.multiply(l);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  /** Free every GPU/CPU resource and listener (map removal, layer removal or WebGL context loss). */
  onRemove() {
    this.removed = true;
    clearTimeout(this.pumpTimer);
    this.map?.off('idle', this.onIdle);
    this.map?.off('terrain', this.onTerrain);
    this.map?.off('moveend', this.onMoveEnd);
    for (const m of [this.trunk, this.canopy, this.scrub, this.shadow]) { m?.dispose(); if (m) this.scene.remove(m); }
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.renderer?.dispose();
    this.renderer = undefined;
    this.map = undefined;
  }
}
