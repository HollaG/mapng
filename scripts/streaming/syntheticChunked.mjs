#!/usr/bin/env node
// A small synthetic chunked level, built headless with the real exporter (services/chunkedExport.js): hills, a road
// grid, houses and trees on a W x H grid at `mpp`, cut into chunks of `size` px. No network: the heights are made up
// (or read from a raw Float32 file with --heights, e.g. a Mapterhorn patch), the map data is made up.
//
//   node scripts/streaming/syntheticChunked.mjs [--out dir] [--px 1024] [--mpp 2] [--chunk 512] [--overlap 64]
//          [--stream] [--heights file.f32] [--name level]
//
// Writes <out>/<name>.zip (the level) and <out>/<name>.files.txt (its file list). --stream asks for the streamed
// level package (services/streamPackage.js).
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { installCanvasPolyfill } from '../sweep/polyfill.mjs';
import { exportChunked } from '../../services/chunkedExport.js';
import { exportBeamNGLevel } from '../../services/exportBeamNGLevel.js';
import { levelLattice } from '../../services/chunkLayout.js';
import { createZipStreamWriter } from '../../services/zipStreamWriter.js';
import { createChunkScratch } from '../../desktop/runner/chunkScratch.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const out = path.resolve(opt('--out', 'scratch/streaming'));
const PX = Number(opt('--px', 1024)); const mpp = Number(opt('--mpp', 2));
const size = Number(opt('--chunk', 512)); const overlap = Number(opt('--overlap', 64));
const name = opt('--name', 'mapng_stream_test');
const stream = args.includes('--stream');
const heightsFile = opt('--heights', null);
// (--scratch: the desktop runner's way: scene data staged on disk, the zip streamed to its file)
const useScratch = args.includes('--scratch');
fs.mkdirSync(out, { recursive: true });

const center = { lat: 1.30, lng: 103.80 };
const L = levelLattice(center, mpp, PX, PX);
// the level's heights (rows from the north): a file, or hills
let levelHeights;
if (heightsFile) {
  const buf = fs.readFileSync(heightsFile);
  levelHeights = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  if (levelHeights.length !== PX * PX) throw new Error(`${heightsFile}: ${levelHeights.length} heights, not ${PX} x ${PX}`);
} else {
  levelHeights = new Float32Array(PX * PX);
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
    levelHeights[y * PX + x] = 20 + 12 * Math.sin(x / 90) * Math.cos(y / 70) + 6 * Math.sin((x + 2 * y) / 37);
  }
}
const latOf = (gy) => L.latOf(gy); const lngOf = (gx) => L.lngOf(gx);
// map data in level pixels: a road grid every 160 px, a house every 40 px along each road, trees between
const features = [];
let id = 0;
for (let g = 80; g < PX; g += 160) {
  features.push({ id: `road_h${g}`, type: 'road', tags: { highway: g % 320 === 80 ? 'primary' : 'residential', name: `H ${g}` }, geometry: [{ lat: latOf(g), lng: lngOf(4) }, { lat: latOf(g), lng: lngOf(PX / 2) }, { lat: latOf(g), lng: lngOf(PX - 4) }] });
  features.push({ id: `road_v${g}`, type: 'road', tags: { highway: 'residential', name: `V ${g}` }, geometry: [{ lat: latOf(4), lng: lngOf(g) }, { lat: latOf(PX / 2), lng: lngOf(g) }, { lat: latOf(PX - 4), lng: lngOf(g) }] });
  for (let s = 20; s < PX - 20; s += 40) {
    const bx = s; const by = g + 14; const d = 8;
    features.push({ id: `b${id++}`, type: 'building', tags: { building: 'house', 'building:levels': String(1 + (s % 3)) }, geometry: [{ lat: latOf(by), lng: lngOf(bx) }, { lat: latOf(by), lng: lngOf(bx + d) }, { lat: latOf(by + d), lng: lngOf(bx + d) }, { lat: latOf(by + d), lng: lngOf(bx) }, { lat: latOf(by), lng: lngOf(bx) }] });
    features.push({ id: `t${id++}`, type: 'vegetation', tags: { natural: 'tree' }, geometry: [{ lat: latOf(g - 30), lng: lngOf(s + 10) }] });
  }
}
console.log(`${features.length} map features over ${PX} x ${PX} px at ${mpp} m/px (${(PX * mpp / 1000).toFixed(2)} km), chunks of ${size} px`);

const restore = installCanvasPolyfill();
const t0 = Date.now();
try {
  let scratch = null; let writer = null; let fd = null;
  if (useScratch) {
    const dir = path.join(out, `${name}.staging`); fs.rmSync(dir, { recursive: true, force: true });
    scratch = createChunkScratch(dir);
    fd = fs.openSync(path.join(out, `${name}.zip`), 'w');
    writer = createZipStreamWriter({ write: (b) => { fs.writeSync(fd, b); } });
  }
  const { zip, report } = await exportChunked({
    JSZip, scratch,
    sink: writer ? { put: (p, d) => writer.add(p, d), has: (p) => writer.has(p), putStream: (p, parts) => scratch.writeEntry(writer, p, parts) } : null, center, W: PX, H: PX, mpp, size, overlap, footprint: [[0, 0, PX, PX]], levelName: name,
    generateChunk: async (c, { bounds }) => {
      const hm = new Float32Array(c.size * c.size);
      let lo = Infinity; let hi = -Infinity;
      for (let y = 0; y < c.size; y++) for (let x = 0; x < c.size; x++) {
        const gx = Math.min(PX - 1, Math.max(0, c.x0 + x)); const gy = Math.min(PX - 1, Math.max(0, c.y0 + y));
        const h = levelHeights[gy * PX + gx]; hm[y * c.size + x] = h; if (h < lo) lo = h; if (h > hi) hi = h;
      }
      return { width: c.size, height: c.size, heightMap: hm, minHeight: lo, maxHeight: hi, bounds, osmFeatures: features };
    },
    options: {
      returnLevelEntries: true, roadType: 'decal', baseTexture: 'none', pbrSource: 'osm', levelName: name,
      includeBuildings: true, includeBackdrop: false, includeWater: false, includeTrees: true, includeRocks: false,
      streamPackage: stream,
    },
    exportChunk: (terrain, cc, options) => exportBeamNGLevel(terrain, cc, options),
    log: (m) => console.log(`[chunked] ${m}`),
  });
  if (writer) {
    const w = await writer.finish(); fs.closeSync(fd); scratch.cleanup();
    fs.writeFileSync(path.join(out, `${name}.report.md`), report);
    console.log(`wrote ${path.join(out, `${name}.zip`)}: ${w.files} files, ${(w.bytes / 1e6).toFixed(1)} MB (streamed, scene staged on disk), ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    process.exit(0);
  }
  const files = Object.keys(zip.files).filter((f) => !zip.files[f].dir).sort();
  fs.writeFileSync(path.join(out, `${name}.files.txt`), files.join('\n') + '\n');
  fs.writeFileSync(path.join(out, `${name}.report.md`), report);
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  fs.writeFileSync(path.join(out, `${name}.zip`), bytes);
  console.log(`wrote ${path.join(out, `${name}.zip`)}: ${files.length} files, ${(bytes.length / 1e6).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
} finally {
  restore();
}
