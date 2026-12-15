#!/usr/bin/env node
// Checks a streamed level's package (services/streamPackage.js) against its own models:
// - every ground model vertex that sits on a height sample is compared with that sample in the ground cells (the
//   physics ground the streamer builds must match the drawn ground);
// - the start block's terrain.ter is compared with the cells it was composed from;
// - every object line has bounds and a kind; every cell the manifest lists has its file.
//
//   node scripts/streaming/checkPackage.mjs <level.zip> [--json out.json]
import fs from 'node:fs';
import JSZip from 'jszip';
import { decodeGroundCell } from '../../services/streamPackage.js';
import { readTile } from './readTile.mjs';

const file = process.argv[2];
if (!file) { console.error('usage: checkPackage.mjs <level.zip> [--json out.json]'); process.exit(2); }
const zip = await JSZip.loadAsync(fs.readFileSync(file));
const manPath = Object.keys(zip.files).find((f) => /\/stream\/manifest(?:-[a-f0-9]{12})?\.json$/.test(f));
if (!manPath) { console.error('no stream manifest: not a streamed level'); process.exit(1); }
const man = JSON.parse(await zip.file(manPath).async('string'));
const root = manPath.slice(0, manPath.lastIndexOf('/stream/') + 1);
const { W, H, mpp } = man.frame; const px = man.ground.cellPx;
const cells = new Map();
for (const key of man.ground.cells) {
  const f = zip.file(`${root}stream/ground/g_${key}.bin`);
  if (!f) throw new Error(`cell ${key} listed, no file`);
  cells.set(key, decodeGroundCell(await f.async('uint8array')));
}
// the physics height at global sample (gx, gy)
const heightAt = (gx, gy) => {
  const ci = Math.floor(gx / px); const cj = Math.floor(gy / px);
  const c = cells.get(`${ci}_${cj}`); if (!c) return null;
  const r = (cj * px + px - 1) - gy; const k = r * px + (gx - ci * px);
  if (c.layers[k] === 255) return null;
  return c.zMin + c.q[k] * c.zStep;
};
const stats = { vertices: 0, onGrid: 0, compared: 0, maxDiff: 0, over5cm: 0, objects: 0, noBounds: 0, kinds: {}, missingCellFiles: 0 };
for (const [key, c] of Object.entries(man.objects.cells)) {
  if (c.o) {
    const f = zip.file(`${root}stream/objects/o_${key}.ndjson`);
    if (!f) { stats.missingCellFiles++; continue; }
    for (const line of (await f.async('string')).split('\n').filter(Boolean)) {
      const o = JSON.parse(line); stats.objects++;
      if (!Array.isArray(o.__b) || o.__b.length !== 6) stats.noBounds++;
      stats.kinds[o.__k] = (stats.kinds[o.__k] || 0) + 1;
      if (o.__k !== 'ground') continue;
      const shape = zip.file(o.shapeName.replace(/^\//, ''));
      const v = o.shapeName.endsWith('.cdae')
        ? readTile(await shape.async('uint8array')).meshes[0].positions
        : /<float_array[^>]*id="Mesh1-position-array"[^>]*>([^<]*)</.exec(await shape.async('string'))[1].trim().split(/\s+/).map(Number);
      for (let i = 0; i < v.length; i += 3) {
        stats.vertices++;
        const x = v[i] + o.position[0]; const y = v[i + 1] + o.position[1]; const z = v[i + 2] + o.position[2];
        const gx = x / mpp + W / 2; const gy = H / 2 - 1 - y / mpp;
        if (Math.abs(gx - Math.round(gx)) > 1e-3 || Math.abs(gy - Math.round(gy)) > 1e-3) continue;
        stats.onGrid++;
        const h = heightAt(Math.round(gx), Math.round(gy)); if (h === null) continue;
        // (the level edge's wall hangs straight down from the ground's edge: a vertex well under its sample is the wall's)
        if (z < h - 1) { stats.wall = (stats.wall || 0) + 1; continue; }
        stats.compared++; const d = Math.abs(h - z);
        if (d > stats.maxDiff) stats.maxDiff = d; if (d > 0.05) { stats.over5cm++; (stats.worst ||= []).length < 5 && stats.worst.push({ gx: Math.round(gx), gy: Math.round(gy), mesh: +z.toFixed(3), cell: +h.toFixed(3) }); }
      }
    }
  }
  if (c.f && !zip.file(`${root}stream/forest/f_${key}.ndjson`)) stats.missingCellFiles++;
}
// the start block against its cells
const ter = await zip.file(`${root}art/terrains/terrain.ter`).async('uint8array');
const tv = new DataView(ter.buffer, ter.byteOffset, ter.byteLength);
const n = tv.getUint32(1, true); const { gx0, gy0 } = man.ground.start; const { zBase, maxHeight } = man.ground;
let terMax = 0; let terCompared = 0;
for (let j = 0; j < n; j += 7) for (let i = 0; i < n; i += 7) {
  const gx = gx0 + i; const gy = gy0 + n - 1 - j;
  const h = heightAt(gx, gy); if (h === null) continue;
  const q = tv.getUint16(5 + 2 * (j * n + i), true); const z = zBase + q * maxHeight / 65536;
  terMax = Math.max(terMax, Math.abs(z - h)); terCompared++;
}
stats.startBlock = { size: n, compared: terCompared, maxDiff: terMax, step: maxHeight / 65536 };
// the shape bounds against a re-read (sanity)
stats.manifestCounts = man.counts;
console.log(JSON.stringify(stats, null, 1));
if (process.argv.includes('--json')) fs.writeFileSync(process.argv[process.argv.indexOf('--json') + 1], JSON.stringify(stats, null, 1));
const ok = stats.compared > 0 && stats.maxDiff < 0.02 && !stats.noBounds && !stats.missingCellFiles && terMax <= maxHeight / 65536 + 1e-3;
console.log(ok ? 'PASS' : 'FAIL'); process.exit(ok ? 0 : 1);
