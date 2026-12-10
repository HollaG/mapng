// One chunk exported; its ground model's vertices against its own final heights (frame check for the stream package).
import JSZip from 'jszip';
import { installCanvasPolyfill } from '../sweep/polyfill.mjs';
import { exportBeamNGLevel } from '../../services/exportBeamNGLevel.js';
import { levelLattice } from '../../services/chunkLayout.js';
const N = 512; const mpp = 2;
const hm = new Float32Array(N * N);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) hm[y * N + x] = 20 + 0.05 * x + 0.02 * y + 3 * Math.sin(x / 9);   // (rows from the north: y = row)
let lo = Infinity, hi = -Infinity; for (const v of hm) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
const restore = installCanvasPolyfill();
const res = await exportBeamNGLevel({ width: N, height: N, heightMap: hm, minHeight: lo, maxHeight: hi, bounds: levelLattice({ lat: 1.305, lng: 103.805 }, mpp, N, N).chunkBounds({ x0: 0, y0: 0, size: N }), osmFeatures: [] }, { lat: 1.305, lng: 103.805 }, {
  returnLevelEntries: true, roadType: 'decal', baseTexture: 'none', pbrSource: 'osm', levelName: 'dg', groundAsModels: true,
  includeBuildings: false, includeBackdrop: false, includeWater: false, includeTrees: false, keepFinalHeights: true, keepFinalLayers: true,
  chunkCore: [32, 32, 480, 480], groundShape: { size: N, runs: Array.from({ length: N }, (_, y) => [y, 0, N]) },
});
restore();
const z = res.entries; const fh = res.finalHeights; const min = res.finalMinHeight;
console.log('final heights same as input?', fh.length, 'max |fh-hm|', Math.max(...Array.from({ length: 2000 }, (_, i) => Math.abs(fh[i * 97] - hm[i * 97]))).toFixed(3), 'min', min, lo);
for (const f of Object.keys(z.files).filter((f) => /ground_.*\.dae$/.test(f))) {
  const t = await z.file(f).async('string');
  const v = /<float_array[^>]*id="Mesh1-position-array"[^>]*>([^<]*)</.exec(t)[1].trim().split(/\s+/).map(Number);
  let s = 0, n = 0, mx = 0; const ex = [];
  let xr = [Infinity, -Infinity], yr = [Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], zz = v[i + 2];
    xr = [Math.min(xr[0], x), Math.max(xr[1], x)]; yr = [Math.min(yr[0], y), Math.max(yr[1], y)];
    const c = x / mpp + N / 2, r = N / 2 - 1 - y / mpp;
    if (c < 0 || r < 0 || c >= N || r >= N) continue;
    const h = fh[Math.round(r) * N + Math.round(c)] - min; const d = Math.abs(h - zz); s += d; n++; mx = Math.max(mx, d);
    if (d > 0.5 && ex.length < 4) ex.push({ x, y, zz: zz.toFixed(2), h: h.toFixed(2) });
  }
  console.log(f, 'x', xr, 'y', yr, 'mean', (s / n).toFixed(3), 'max', mx.toFixed(3), ex);
}
