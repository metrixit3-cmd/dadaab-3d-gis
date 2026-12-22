// Close-up 3D house shapes (display only). Reads the footprints already on screen; writes nothing.
// From zoom 16 it replaces the flat extrusions; further out the extrusions stay (level of detail).
import * as THREE from 'three';
import * as maplibregl from 'maplibre-gl';

const NEAR_ZOOM = 16;
const MAX = 5000;
const M_LAT = 110574;

interface House { x: number; y: number; z: number; len: number; wid: number; ang: number; type: 'hut' | 'local' | 'stone'; tint?: string; seed: number }

/** Unit shapes: footprint 1 x 1 centred on the origin, standing from z = 0 to z = 1. */
const box = () => new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
const round = (sides: number) => new THREE.CylinderGeometry(0.5, 0.5, 1, sides).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const cone = () => new THREE.ConeGeometry(0.5, 1, 9).rotateX(Math.PI / 2).translate(0, 0, 0.5);
function gable() {
  const a = [-0.5, -0.5, 0], b = [0.5, -0.5, 0], c = [0.5, 0.5, 0], d = [-0.5, 0.5, 0], e = [-0.5, 0, 1], f = [0.5, 0, 1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([a, b, f, a, f, e, c, d, e, c, e, f, b, c, f, d, a, e].flat(), 3));
  g.computeVertexNormals();
  return g;
}

const ROOF_IRON = ['#b9c0c4', '#98a1a8', '#a4552f', '#c7cbc6'];
const WALL_MUD = ['#a9774e', '#b98a5c', '#8f6a48', '#9c5f3c'];

export class ArchetypeLayer implements maplibregl.CustomLayerInterface {
  id = 'house-archetypes';
  type = 'custom' as const;
  renderingMode = '3d' as const;
  private map?: maplibregl.Map;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private sun = new THREE.DirectionalLight('#ffffff', 2.4);
  private hemi = new THREE.HemisphereLight('#cfe0ff', '#7a6a48', 1.2);
  private meshes: Record<string, THREE.InstancedMesh> = {};
  private origin = maplibregl.MercatorCoordinate.fromLngLat([40.31, 0.07], 0);
  private lng0 = 40.31;
  private lat0 = 0.07;
  on = true;
  private active = false;
  private timer = 0;

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.add(this.sun, this.sun.target, this.hemi);
    const make = (name: string, geo: THREE.BufferGeometry, max = MAX) => {
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), max);
      mesh.frustumCulled = false; mesh.count = 0;
      this.meshes[name] = mesh; this.scene.add(mesh);
    };
    make('hutWall', round(9)); make('thatch', cone()); make('wall', box()); make('iron', gable());
    make('stone', box()); make('slab', box()); make('tank', round(10)); make('fence', box(), MAX * 4);
    map.on('moveend', this.schedule);
    map.on('idle', this.onIdle);
    this.schedule();
  }

  onRemove() {
    clearTimeout(this.timer);
    this.map?.off('moveend', this.schedule);
    this.map?.off('idle', this.onIdle);
    for (const m of Object.values(this.meshes)) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }
    this.renderer?.dispose();
    this.map = undefined;
  }

  setOn(on: boolean) { this.on = on; this.active = false; this.schedule(); }

  /** Same sun as the trees, plus darker, richer materials after the rains. */
  setLight(azDeg: number, altDeg: number, night: number, wet: number) {
    const az = (azDeg * Math.PI) / 180, al = (Math.max(altDeg, 2) * Math.PI) / 180;
    this.sun.position.set(Math.sin(az) * Math.cos(al), Math.cos(az) * Math.cos(al), Math.sin(al)).multiplyScalar(300);
    this.sun.color.set('#ffffff').lerp(new THREE.Color('#ff9a4a'), THREE.MathUtils.clamp(1 - altDeg / 35, 0, 1)).lerp(new THREE.Color('#7f9be0'), night);
    this.sun.intensity = THREE.MathUtils.lerp(2.4, 0.35, night);
    this.hemi.intensity = THREE.MathUtils.lerp(1.2, 0.35, night);
    for (const m of Object.values(this.meshes)) (m.material as THREE.MeshLambertMaterial).color.set('#ffffff').lerp(new THREE.Color('#9fb0b4'), wet);
    this.map?.triggerRepaint();
  }

  private onIdle = () => { if (!this.active) this.schedule(); };
  private schedule = () => { clearTimeout(this.timer); this.timer = window.setTimeout(() => this.rebuild(), 120); };

  private showExtrusions(show: boolean) {
    const m = this.map!;
    // opacity 0 (not "none") keeps the footprints clickable and queryable
    if (m.getLayer('buildings-3d')) m.setPaintProperty('buildings-3d', 'fill-extrusion-opacity', show ? 0.96 : 0);
  }

  private rebuild() {
    const m = this.map;
    if (!m || !m.getLayer('buildings-3d')) return;
    let houses: House[] = [];
    if (this.on && m.getZoom() >= NEAR_ZOOM) houses = this.collect();
    this.active = houses.length > 0;
    for (const mesh of Object.values(this.meshes)) mesh.count = 0;
    for (const h of houses) this.place(h);
    for (const mesh of Object.values(this.meshes)) { mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }
    this.showExtrusions(!this.active);
    m.triggerRepaint();
  }

  /** Footprints in view, as centre + length + width + direction of the longest wall. Empty if too many to draw. */
  private collect(): House[] {
    const m = this.map!;
    const feats = m.queryRenderedFeatures({ layers: ['buildings-3d'] });
    const c = m.getCenter();
    this.lng0 = c.lng; this.lat0 = c.lat;
    this.origin = maplibregl.MercatorCoordinate.fromLngLat(c, 0);
    const kx = 111320 * Math.cos((c.lat * Math.PI) / 180);
    const seen = new Set<string>(), out: House[] = [];
    for (const f of feats) {
      const g = f.geometry;
      const ring = g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0][0] : null;
      if (!ring || ring.length < 4) continue;
      const pts = ring.map(([lng, lat]) => [(lng - this.lng0) * kx, (lat - this.lat0) * M_LAT]);
      let best = 0, ang = 0;
      for (let i = 1; i < pts.length; i++) { const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], d = dx * dx + dy * dy; if (d > best) { best = d; ang = Math.atan2(dy, dx); } }
      const cs = Math.cos(ang), sn = Math.sin(ang);
      let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
      for (const [x, y] of pts) { const u = x * cs + y * sn, v = y * cs - x * sn; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const u = (u0 + u1) / 2, v = (v0 + v1) / 2, x = u * cs - v * sn, y = u * sn + v * cs;
      const key = `${Math.round(x / 2)},${Math.round(y / 2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const z = m.queryTerrainElevation([this.lng0 + x / kx, this.lat0 + y / M_LAT]);
      if (z == null) continue;
      const p = f.properties ?? {};
      const type = p.k && p.k !== 's' ? 'stone' : p.c === 'm' ? 'hut' : p.c === 'p' ? 'stone' : 'local';
      const tint = p.k === 'h' ? '#7fd8c9' : p.k === 'c' ? '#9db4f0' : undefined;
      out.push({ x, y, z, len: Math.max(2, u1 - u0), wid: Math.max(2, v1 - v0), ang, type, tint, seed: Math.abs(Math.round(x * 7 + y * 13)) });
      if (out.length > MAX) return []; // too wide a view: keep the simple extrusions
    }
    return out;
  }

  private add(name: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, ang: number, color: string) {
    const mesh = this.meshes[name];
    if (mesh.count >= mesh.instanceMatrix.count) return;
    const mat = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), ang), new THREE.Vector3(sx, sy, sz));
    mesh.setMatrixAt(mesh.count, mat);
    mesh.setColorAt(mesh.count, new THREE.Color(color));
    mesh.count++;
  }

  private place(h: House) {
    const { x, y, ang, len, wid, seed } = h;
    const z = h.z - 0.3; // sunk a little so nothing floats on uneven ground
    if (h.type === 'hut') {
      const d = Math.min(7, (len + wid) / 2);
      this.add('hutWall', x, y, z, d, d, 2.4, ang, WALL_MUD[seed % WALL_MUD.length]);
      this.add('thatch', x, y, z + 2.3, d * 1.3, d * 1.3, 2.6, ang, seed % 2 ? '#b99a4f' : '#a8863d');
    } else if (h.type === 'local') {
      this.add('wall', x, y, z, len, wid, 3, ang, WALL_MUD[seed % WALL_MUD.length]);
      this.add('iron', x, y, z + 3, len * 1.08, wid * 1.15, Math.min(1.8, wid * 0.22), ang, ROOF_IRON[seed % ROOF_IRON.length]);
    } else {
      const wallH = 4.2;
      this.add('stone', x, y, z, len, wid, wallH, ang, h.tint ?? (seed % 3 ? '#e9e2d0' : '#d9c9a8'));
      this.add('slab', x, y, z + wallH, len + 0.6, wid + 0.6, 0.45, ang, '#8d9296');
      const area = len * wid;
      if (area < 120) return;
      const cs = Math.cos(ang), sn = Math.sin(ang);
      const at = (u: number, v: number) => [x + u * cs - v * sn, y + u * sn + v * cs] as const;
      const [tx, ty] = at(len / 2 + 1.8, wid / 2 - 1);
      this.add('tank', tx, ty, z, 2.4, 2.4, 2.8, 0, seed % 2 ? '#2f2f33' : '#2d6a4f');
      if (area < 260) return;
      const L = len + 9, W = wid + 9;
      for (const [u, v, sx, sy] of [[0, W / 2, L, 0.35], [0, -W / 2, L, 0.35], [L / 2, 0, 0.35, W], [-L / 2, 0, 0.35, W]] as const) {
        const [fx, fy] = at(u, v);
        this.add('fence', fx, fy, z, sx, sy, 1.9, ang, '#c9b79a');
      }
    }
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: any) {
    if (!this.renderer || !this.active || !this.map) return;
    const mat: ArrayLike<number> = args?.modelViewProjectionMatrix ?? args?.defaultProjectionData?.mainMatrix ?? args;
    // same convention as ThreeTreesLayer: world-pixel x/y, z in metres
    const ws = 512 * Math.pow(2, this.map.getZoom()), unit = this.origin.meterInMercatorCoordinateUnits();
    const local = new THREE.Matrix4().makeTranslation(this.origin.x * ws, this.origin.y * ws, 0).scale(new THREE.Vector3(unit * ws, -unit * ws, 1));
    this.camera.projectionMatrix = new THREE.Matrix4().fromArray(Array.from(mat)).multiply(local);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
}
