#!/usr/bin/env node
// A streamed level the way the desktop app makes one: Generate (services/terrain.js fetchTerrainData, chunked) and
// Export (services/exportBeamNGLevel.js, streamPackage), headless, with the desktop runner's shims and an OSM file
// loaded in place of Overpass (as the app's "OSM file" option: services/osmFile.js).
//
//   node --max-old-space-size=12000 scripts/streaming/realChunked.mjs <file.osm> <lat> <lng> <px> <mpp> <out dir> <level>
//   (STREAM=0 makes the ordinary, non-streamed chunked level: everything loaded at once)
//
// Elevation: the app's default sources; Mapterhorn's tiles straight from tiles.mapterhorn.com (the app's
// /api/mapterhorn is a cache of the same tiles). Every other request is logged.
import fs from 'node:fs';
import path from 'node:path';
import { installBrowserShims } from '../../desktop/runner/browserShims.mjs';
import { createChunkScratch } from '../../desktop/runner/chunkScratch.mjs';

const [osmPath, lat, lng, px, mpp, outDir, level] = process.argv.slice(2);
if (!level) { console.error('usage: realChunked.mjs <file.osm> <lat> <lng> <px> <mpp> <out dir> <level>'); process.exit(2); }
installBrowserShims({ assetsDir: new URL('../../public', import.meta.url).pathname, apiOrigin: 'https://mapng.com' });
const { MAPTERHORN_CACHE_URL, MAPTERHORN_TILE_URL } = await import('../../services/mapterhorn.js');
const base = globalThis.fetch;
const seen = new Map();
globalThis.fetch = (url, init = {}) => {
  let u = String(url?.url || url);
  if (u.startsWith(MAPTERHORN_CACHE_URL)) u = MAPTERHORN_TILE_URL + u.slice(MAPTERHORN_CACHE_URL.length);
  else if (u.includes('mapng.com/api/mapterhorn')) u = MAPTERHORN_TILE_URL + u.slice(u.indexOf('/api/mapterhorn') + '/api/mapterhorn'.length);
  const host = (() => { try { return new URL(u, 'https://mapng.com').host; } catch { return u.slice(0, 40); } })();
  seen.set(host, (seen.get(host) || 0) + 1);
  const headers = new Headers(init.headers || {});
  if (!headers.has('User-Agent')) headers.set('User-Agent', 'MapNG-test/1.0 (local test tool)');
  return base(u, { ...init, headers });
};
const { loadOsmFileText } = await import('../../services/osmFile.js');
const { fetchTerrainData } = await import('../../services/terrain.js');
const { exportBeamNGLevel } = await import('../../services/exportBeamNGLevel.js');
const { createZipStreamWriter } = await import('../../services/zipStreamWriter.js');

loadOsmFileText(fs.readFileSync(osmPath, 'utf8'), path.basename(osmPath));
const center = { lat: +lat, lng: +lng }; const W = +px; const m = +mpp;
fs.mkdirSync(outDir, { recursive: true });
const t0 = Date.now();
const say = (s) => console.log(`[real ${((Date.now() - t0) / 1000).toFixed(0)} s] ${s}`);
let lastStatus = '';
const td = await fetchTerrainData(center, W, true, false, false, false, '', undefined, (p) => {
  const s = typeof p === 'string' ? p : p?.status; if (s && s !== lastStatus && /Chunk \d+ of|done|Done/.test(s)) { lastStatus = s; say(s); }
}, undefined, { chunked: { W, H: W, mpp: m }, footprint: [[0, 0, W, W]], processingMetersPerPixel: m });
say(`generated: chunked ${!!td?.chunked}, ${td?.chunked?.chunks} chunk(s), overview ${td?.width} px, ${td?.osmFeatures?.length} features`);
const scratchDir = path.join(outDir, `${level}.staging`); fs.rmSync(scratchDir, { recursive: true, force: true });
const scratch = createChunkScratch(scratchDir);
const fd = fs.openSync(path.join(outDir, `${level}.zip`), 'w');
let bytes = 0;
const res = await exportBeamNGLevel(td, center, {
  levelName: level, streamPackage: process.env.STREAM !== '0', chunkScratch: scratch, roadType: 'decal', includeBackdrop: false,
  zipSink: { write: (b) => { fs.writeSync(fd, b); bytes += b.length; } },
  onProgress: (p) => { if (p?.step && /Chunk \d+ of \d+: exporting|Merging/.test(p.step) && p.step !== lastStatus) { lastStatus = p.step; say(p.step); } },
});
fs.closeSync(fd); scratch.cleanup();
fs.writeFileSync(path.join(outDir, `${level}.report.md`), res.report || '');
say(`exported ${path.join(outDir, `${level}.zip`)}: ${(bytes / 1e6).toFixed(1)} MB`);
console.log('requests by host:', JSON.stringify(Object.fromEntries(seen)));
process.exit(0);
