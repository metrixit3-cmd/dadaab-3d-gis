// Builds public/data/contours.geojson (10 m contour lines) from the AWS Terrarium DEM (the same terrain the map drapes imagery over).
// Terrarium height = R*256 + G + B/256 - 32768 (metres above sea level). Run: node scripts/make-contours.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { contours } from 'd3-contour';
import * as turf from '@turf/turf';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'data-raw', 'dem'); fs.mkdirSync(CACHE, { recursive: true });
const Z = 12, BBOX = [40.18, -0.15, 40.42, 0.22]; // W,S,E,N (same as prepare-dadaab-data)
const T = 256, n = 2 ** Z;
const tx = (lon) => Math.floor(((lon + 180) / 360) * n);
const ty = (lat) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const x0 = tx(BBOX[0]), x1 = tx(BBOX[2]), y0 = ty(BBOX[3]), y1 = ty(BBOX[1]);
const W = (x1 - x0 + 1) * T, H = (y1 - y0 + 1) * T;
const grid = new Float32Array(W * H);
for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
  const f = path.join(CACHE, `t${Z}-${x}-${y}.png`);
  let buf;
  if (fs.existsSync(f)) buf = fs.readFileSync(f);
  else { const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`); if (!r.ok) throw new Error('tile ' + x + ',' + y + ' ' + r.status); buf = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(f, buf); }
  const p = PNG.sync.read(buf);
  for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) { const k = (j * T + i) * 4; grid[((y - y0) * T + j) * W + (x - x0) * T + i] = p.data[k] * 256 + p.data[k + 1] + p.data[k + 2] / 256 - 32768; }
}
console.log('grid', W, 'x', H);
// the DEM is quantised to ~1 m steps and slightly noisy on flat ground: smooth it so 10 m lines read as clean curves
let a = grid, b = new Float32Array(W * H);
for (let pass = 0; pass < 3; pass++) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, c = 0;
    for (let dy = -2; dy <= 2; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) continue; for (let dx = -2; dx <= 2; dx++) { const xx = x + dx; if (xx < 0 || xx >= W) continue; s += a[yy * W + xx]; c++; } }
    b[y * W + x] = s / c;
  }
  [a, b] = [b, a];
}
let lo = 1e9, hi = -1e9; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
console.log('smoothed range', lo.toFixed(1), hi.toFixed(1));
const toLL = (px, py) => { const X = (x0 * T + px) / (n * T), Y = (y0 * T + py) / (n * T); return [+(X * 360 - 180).toFixed(5), +(((Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180) / Math.PI)).toFixed(5)]; };
const thresholds = []; for (let h = Math.ceil(lo / 10) * 10; h <= hi; h += 10) thresholds.push(h);
const feats = [];
const onBorder = (p) => p[0] <= 0.5 || p[0] >= W - 0.5 || p[1] <= 0.5 || p[1] >= H - 0.5;
for (const m of contours().size([W, H]).thresholds(thresholds)(a)) {
  for (const poly of m.coordinates) for (const ring of poly) {
    // polygon rings of "height >= level": their edges are the contour; split where the ring runs along the grid border
    let cur = [];
    const flush = () => { if (cur.length > 3) feats.push(turf.simplify(turf.lineString(cur.map((p) => toLL(p[0], p[1]))), { tolerance: 0.00008, highQuality: false }, ) ); if (cur.length > 3) feats[feats.length - 1].properties = { elev: m.value }; cur = []; };
    for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[i + 1]; if (q && onBorder(p) && onBorder(q) && (p[0] === q[0] || p[1] === q[1])) { cur.push(p); flush(); } else cur.push(p); }
    flush();
  }
}
const out = path.join(ROOT, 'public', 'data', 'contours.geojson');
fs.writeFileSync(out, JSON.stringify({ type: 'FeatureCollection', features: feats }));
const lv = {}; for (const f of feats) lv[f.properties.elev] = (lv[f.properties.elev] || 0) + 1;
console.log('wrote', out, feats.length, 'lines', (fs.statSync(out).size / 1024).toFixed(0), 'KB', lv);
