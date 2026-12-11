#!/usr/bin/env node
// Mapterhorn heights for a square level on MapNG's level lattice, as a raw Float32 file (rows from the north) for
// scripts/streaming/syntheticChunked.mjs --heights. Needs the desktop runner's canvas (desktop/node_modules).
//   node scripts/streaming/fetchHeights.mjs <lat> <lng> <px> <mpp> <out.f32>
import fs from 'node:fs';
const [lat, lng, px, mpp, out] = process.argv.slice(2);
if (!out) { console.error('usage: fetchHeights.mjs <lat> <lng> <px> <mpp> <out.f32>'); process.exit(2); }
const { installBrowserShims } = await import('../../desktop/runner/browserShims.mjs');
installBrowserShims({ assetsDir: new URL('../../public', import.meta.url).pathname });
const { fetchMapterhornRaw, loadMapterhornTile, MAPTERHORN_CACHE_URL, MAPTERHORN_TILE_URL } = await import('../../services/mapterhorn.js');
const { resampleToMeterGrid } = await import('../../services/terrainResampler.js');
const { levelLattice } = await import('../../services/chunkLayout.js');
const base = globalThis.fetch;
globalThis.fetch = (url, init = {}) => {
  const u = String(url?.url || url);
  const headers = new Headers(init.headers || {});
  if (!headers.has('User-Agent')) headers.set('User-Agent', 'MapNG-test/1.0 (local test tool)');
  return base(u.startsWith(MAPTERHORN_CACHE_URL) ? MAPTERHORN_TILE_URL + u.slice(MAPTERHORN_CACHE_URL.length) : url, { ...init, headers });
};
const center = { lat: +lat, lng: +lng }; const n = +px; const m = +mpp;
const bounds = levelLattice(center, m, n, n).chunkBounds({ x0: 0, y0: 0, size: n });
const mh = await fetchMapterhornRaw(bounds, { metersPerPixel: m });
let hm; let note;
if (mh?.tiles?.length) {
  const res = await resampleToMeterGrid({ type: 'grid', data: { tiles: mh.tiles } }, center, n, n, 'bilinear', mh.metersPerPixel > 4, true, bounds, true);
  hm = res.heightMap; note = `Mapterhorn lidar zoom ${mh.zoom}`;
} else {
  // (no lidar here: Mapterhorn's z12, everywhere, sampled bilinearly on the level's lattice)
  const z = 12; const T = 512; const N2 = 2 ** z;
  const tx = (lo) => ((lo + 180) / 360) * N2;
  const ty = (la) => { const r = (la * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N2; };
  const tiles = new Map();
  for (let y = Math.floor(ty(bounds.north)); y <= Math.floor(ty(bounds.south)); y++) for (let x = Math.floor(tx(bounds.west)); x <= Math.floor(tx(bounds.east)); x++) tiles.set(`${x}_${y}`, await loadMapterhornTile(z, x, y));
  const L = levelLattice(center, m, n, n);
  const at = (fx, fy) => { const x = Math.floor(fx); const y = Math.floor(fy); const t = tiles.get(`${x}_${y}`); if (!t) return NaN; const px = Math.min(T - 1, Math.floor((fx - x) * T)); const py = Math.min(T - 1, Math.floor((fy - y) * T)); return t[py * T + px]; };
  hm = new Float32Array(n * n);
  for (let gy = 0; gy < n; gy++) {
    const fy = ty(L.latOf(gy + 0.5));
    for (let gx = 0; gx < n; gx++) {
      const fx = tx(L.lngOf(gx + 0.5));
      // bilinear between the tile pixels' centres
      const ux = fx * T - 0.5; const uy = fy * T - 0.5; const x0 = Math.floor(ux); const y0 = Math.floor(uy); const ax = ux - x0; const ay = uy - y0;
      const s = (X, Y) => at((X + 0.5) / T, (Y + 0.5) / T);
      const v = s(x0, y0) * (1 - ax) * (1 - ay) + s(x0 + 1, y0) * ax * (1 - ay) + s(x0, y0 + 1) * (1 - ax) * ay + s(x0 + 1, y0 + 1) * ax * ay;
      hm[gy * n + gx] = Number.isFinite(v) ? Math.max(v, 0) : 0;
    }
  }
  note = `Mapterhorn z12 (no lidar here; ~${(40075016 * Math.cos(center.lat * Math.PI / 180) / N2 / T).toFixed(1)} m/px source)`;
}
fs.writeFileSync(out, Buffer.from(hm.buffer, hm.byteOffset, hm.byteLength));
let lo = Infinity; let hi = -Infinity; for (const v of hm) { if (v < lo) lo = v; if (v > hi) hi = v; }
console.log(`${out}: ${n} x ${n} at ${m} m from ${note}, heights ${lo.toFixed(1)} to ${hi.toFixed(1)} m`);
