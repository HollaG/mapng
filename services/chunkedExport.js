// A chunked level, start to end (refs/output/chunked-pipeline-plan.md): the footprint's chunks generated and exported
// one at a time (memory: one chunk), each keeping its core, each blending its ground toward its finished neighbours
// along their shared edges (the seams meet exactly: the export's whole-road steps differ by up to ~0.8 m between two
// chunks' views of the same overlap), then merged into one level (services/chunkMerge.js).
import { chunkLayout, levelLattice, CHUNK_PX, OVERLAP_PX } from './chunkLayout.js';
import { createChunkMerger } from './chunkMerge.js';
import { seamRoadLookup, seamRoadsForFuture } from './chunkSeamRoads.js';
import { revokeTerrainTextureUrls } from './textureOnDemand.js';
import { GRASS_CLUMP_MAX_INSTANCES } from './grassClumps.js';
import { groundCellPxFor } from './streamPackage.js';

export const SEAM_EASE_PX = 64;

/** Row runs [[y, x0, x1]...] as spans per row. */
function runsByRow(runs, size) {
  const rows = new Array(size);
  for (const [y, p, q] of runs) (rows[y] ||= []).push([p, q]);
  return rows;
}   // a chunk's ground eases from a finished neighbour's heights to its own over this

/**
 * A chunk's seam blend: { target, weight } (Float32Array size x size, rows from the north) from its finished
 * neighbours, or null when none touches it. A pixel's weight is 1 inside a neighbour's core and falls to 0 at
 * SEAM_EASE_PX from it; its target is the neighbours' final heights there, the nearer a neighbour's core the more
 * it counts (at its core's edge it alone).
 */
export function seamBlendFor(chunk, finished, ease = SEAM_EASE_PX) {
  const N = chunk.size; const near = [];
  for (const f of finished) {
    const ox0 = Math.max(chunk.x0, f.x0); const ox1 = Math.min(chunk.x0 + N, f.x0 + f.size);
    const oy0 = Math.max(chunk.y0, f.y0); const oy1 = Math.min(chunk.y0 + N, f.y0 + f.size);
    if (ox1 > ox0 && oy1 > oy0) near.push(f);
  }
  if (!near.length) return null;
  const target = new Float32Array(N * N).fill(NaN); const weight = new Float32Array(N * N);
  // Only one row's accumulators are live. Visit neighbours in the original order
  // so overlapping corners use the same floating-point sums.
  const sum = new Float64Array(N); const wsum = new Float64Array(N);
  const neighbours = near.map((f) => ({
    f, rows: f.runs ? runsByRow(f.runs, f.size) : null,
    x0: Math.max(0, f.x0 - chunk.x0), x1: Math.min(N, f.x0 + f.size - chunk.x0),
  }));
  for (let r = 0; r < N; r++) {
    const gy = chunk.y0 + r;
    sum.fill(0); wsum.fill(0);
    let first = N; let last = 0;
    for (const { f, rows, x0, x1 } of neighbours) {
      const ly = gy - f.y0;
      if (ly < 0 || ly >= f.size) continue;
      const spans = rows ? rows[ly] : [[0, f.size]];
      if (!spans) continue;
      const [cx0, cy0, cx1, cy1] = f.core;
      for (const [p, q] of spans) {
        const start = Math.max(x0, p + f.x0 - chunk.x0);
        const end = Math.min(x1, q + f.x0 - chunk.x0);
        first = Math.min(first, start); last = Math.max(last, end);
        for (let c = start; c < end; c++) {
          const gx = chunk.x0 + c;
          const d = Math.max(cx0 - gx, gx - (cx1 - 1), cy0 - gy, gy - (cy1 - 1), 0);
          const w = Math.max(0, 1 - Math.max(0, d - 1) / ease);
          if (!(w > 0)) continue;
          const lx = gx - f.x0;
          const h = f.heightAt ? f.heightAt(lx, ly) : f.heights[ly * f.size + lx];
          if (!Number.isFinite(h)) continue;
          const share = w / (1 - w + 1e-4);
          sum[c] += h * share; wsum[c] += share;
          const k = r * N + c;
          if (w > weight[k]) weight[k] = w;
        }
      }
    }
    for (let c = first; c < last; c++) if (wsum[c] > 0) target[r * N + c] = sum[c] / wsum[c];
  }
  return { target, weight };
}

function seamHeightReader(heights, size, overlap) {
  const stride = size - overlap;
  const east = new Float32Array(stride * overlap);
  for (let y = 0; y < stride; y++) east.set(heights.subarray(y * size + stride, (y + 1) * size), y * overlap);
  const south = heights.slice(stride * size);
  return (x, y) => y >= stride ? south[(y - stride) * size + x] : x >= stride ? east[y * overlap + x - stride] : NaN;
}

// One line of a chunk's report for the level's own: its heights, time and any warning it gave.
export function chunkReportLine(text) {
  const pick = (re) => (String(text).match(re) || [])[1]?.trim();
  const parts = [];
  const range = pick(/^- Height range min\/max: (.+)$/m); if (range) parts.push(`heights ${range}`);
  const time = pick(/^- Processing time before ZIP compression: (.+)$/m); if (time) parts.push(time);
  const warn = pick(/^- Terrain sample warning: (.+)$/m); if (warn && warn !== 'none') parts.push(`warning: ${warn}`);
  return parts.join(', ') || 'report kept';
}

/**
 * The chunked level: { zip (JSZip), chunks: [{ key, ms }], log }. footprint: rects or { runs } on the level's W x H
 * grid around `center` at `mpp`; generateChunk(chunk, { bounds, center }) -> terrainData (the chunk's square, from the
 * cache: the export never downloads); exportChunk(terrainData, center, options) -> the export's result (blob,
 * finalHeights, finalMinHeight); options: the export's options for every chunk.
 */
export async function exportChunked({ JSZip, footprint, W, H, center, mpp, levelName, generateChunk, exportChunk, options = {}, size = CHUNK_PX, overlap = OVERLAP_PX, levelInfo = null, onProgress = () => {}, log = () => {}, signal = null, sink = null, scratch = null, onMemoryStage = () => {} }) {
  const L = levelLattice(center, mpp, W, H);
  const chunks = chunkLayout(footprint, W, H, { size, overlap, deferRuns: true });
  log(`${chunks.length} chunk(s) of ${size} px (overlap ${overlap}) over a ${W} x ${H} footprint grid`);
  // (the level's grass cap, services/grassClumps.js GRASS_CLUMP_MAX_INSTANCES, is for the whole level: each chunk
  // applying it again planted 1.5 million clumps a chunk, 204 million by chunk 137 of a 49 km level, 38 GB of
  // staged scene data that filled the disk (2026-12-09). Spread over the level's area as a density every chunk keeps)
  const levelAreaM2 = chunks.reduce((a, c) => a + Math.max(0, c.core[2] - c.core[0]) * Math.max(0, c.core[3] - c.core[1]), 0) * mpp * mpp;
  // (a streamed level has no grass clumps: its grass is the game's GroundCover on the hidden TerrainBlock)
  if (options.grassClumpMaxPerM2 == null && levelAreaM2 > 0 && !options.streamPackage) {
    options = { ...options, grassClumpMaxPerM2: GRASS_CLUMP_MAX_INSTANCES / levelAreaM2 };
    log(`Grass clumps: the level's cap of ${GRASS_CLUMP_MAX_INSTANCES} over ${(levelAreaM2 / 1e6).toFixed(1)} km²: at most ${options.grassClumpMaxPerM2.toFixed(4)} a square metre in every chunk.`);
  }
  const order = new Map(chunks.map((c, index) => [c.key, index]));
  const reach = Math.ceil(size / (size - overlap)) - 1;
  function lastHeightUse(c, index) {
    let last = index;
    for (let b = c.b; b <= c.b + reach; b++) {
      for (let a = c.a - reach; a <= c.a + reach; a++) {
        last = Math.max(last, order.get(`${a}_${b}`) ?? index);
      }
    }
    return last;
  }
  const finished = []; const times = []; const reports = []; const lines = [];
  const say = (m) => { lines.push(m); log(m); };
  // (each chunk goes into the level as soon as it is exported, and its zip is let go: services/chunkMerge.js
  // createChunkMerger. The sink is the caller's streamed zip (services/zipStreamWriter.js, ZIP64 when needed) or,
  // without one, a JSZip returned as before)
  const own = sink ? null : new JSZip();
  const out = sink || { put: (p, d) => { own.file(p, d); }, has: (p) => !!own.file(p) };
  const bounds = { north: L.latOf(0), south: L.latOf(H), west: L.lngOf(0), east: L.lngOf(W) };
  // (options.streamPackage: a streamed level, services/streamPackage.js: the merge writes the stream package)
  const streamed = !!options.streamPackage;
  // (the export works on a power-of-two grid: a chunk of another size is resampled, and its ground cells would not be
  // the level's samples)
  if (streamed && (size & (size - 1))) throw new Error(`A streamed level needs chunks of a power of two pixels, not ${size}.`);
  if (streamed) say(`streamed level: the chunks' objects, roads and forest go to the stream package in cells, their ground to height cells; the game's streamer (beamng/mapng_streamer) loads them round the car`);
  const merger = createChunkMerger(out, levelName, { log: say, bounds, levelInfo, sizeM: [W * mpp, H * mpp], scratch, stream: streamed ? { W, H, mpp, cellPx: groundCellPxFor(size - overlap) } : null });
  // (a failure says which chunk it was in, and at which step: one of many, each minutes long)
  const inChunk = async (c, k, what, run) => {
    try { return await run(); } catch (e) {
      signal?.throwIfAborted?.();
      if (e?.name === 'AbortError') throw e;
      const err = new Error(`Chunk ${c.key} (${k + 1} of ${chunks.length}), ${what}: ${e?.message || e}`); err.cause = e; err.chunk = c.key; throw err;
    }
  };
  for (let k = 0; k < chunks.length; k++) {
    const c = { ...chunks[k] }; const t0 = Date.now();
    signal?.throwIfAborted?.();
    const stage = (step) => onMemoryStage({ chunk: k + 1, of: chunks.length, step });
    stage('generate-start');
    onProgress({ chunk: k + 1, of: chunks.length, step: 'generate' });
    const off = L.chunkOffsetM(c);
    const chunkLevel = `${levelName}_c${c.key}`;
    let blended = false;
    let res;
    {
      const td = await inChunk(c, k, 'generating it from the cache', () => generateChunk(c, { bounds: L.chunkBounds(c), center: L.chunkCenter(c) }));
      stage('generate-end');
      try {
        const seamBlend = seamBlendFor(c, finished.filter((f) => f.heightAt));
        blended = !!seamBlend;
        // (the finished chunks' solved road heights, in this chunk's own metres: held in the seam's band)
        const seamRoads = seamBlend && options.seamRoadPins !== false ? seamRoadLookup(finished.filter((f) => f.roads?.length).map((f) => ({ key: f.key, roads: f.roads, owns: (x, y) => { const gx = c.x0 + c.size / 2 + x / mpp; const gy = c.y0 + c.size / 2 - y / mpp; return gx >= f.core[0] && gx <= f.core[2] && gy >= f.core[1] && gy <= f.core[3]; }, dx: f.off.x - off.x, dy: f.off.y - off.y })), undefined, c.size * mpp / 2) : null;
        signal?.throwIfAborted?.();
        stage('export-start');
        onProgress({ chunk: k + 1, of: chunks.length, step: 'export' });
        res = await inChunk(c, k, 'exporting it', () => exportChunk(td, L.chunkCenter(c), {
          ...options, levelName: chunkLevel, previewTitle: options.levelName || levelName, groundAsModels: true,
          groundShape: { size: c.size, runs: c.runs },
          chunkCore: [c.core[0] - c.x0, c.core[1] - c.y0, c.core[2] - c.x0, c.core[3] - c.y0],
          seamBlend, seamRoads, keepFinalHeights: true, keepFinalLayers: streamed,
          // (streamed: the grass is the game's GroundCover on the hidden TerrainBlock, as BeamNG.Earth's)
          ...(streamed ? { groundCoverOnTerrain: true } : {}),
        }));
      } finally {
        revokeTerrainTextureUrls(td);
      }
    }
    stage('export-end');
    // (the merge sets every chunk at its own height from this: without it a chunk would sit hundreds of metres off)
    if (!Number.isFinite(Number(res?.finalMinHeight))) throw new Error(`Chunk ${c.key} (${k + 1} of ${chunks.length}): the export gave no lowest height for it; the chunks cannot be set at their heights.`);
    // (each chunk's report into the level as it is done, under reports/, and only a line of it kept: holding every
    // chunk's report for one file at the end made 70 MB for 442 chunks, report MR-VYQGBY)
    if (typeof res.report === 'string' && res.report) {
      await out.put(`levels/${levelName}/reports/chunk_${c.key}.md`, res.report);
      reports.push({ key: c.key, line: chunkReportLine(res.report) });
    }
    const last = lastHeightUse(c, k);
    if (last > k || res.finalRoads?.length) {
      finished.push({
        key: c.key, x0: c.x0, y0: c.y0, size: c.size, core: c.core, off, last,
        runs: last > k ? c.runs : null,
        heightAt: last > k ? seamHeightReader(res.finalHeights, c.size, overlap) : null,
        roads: seamRoadsForFuture(res.finalRoads || [], c.size, overlap, mpp),
      });
    }
    for (let i = finished.length - 1; i >= 0; i--) {
      const f = finished[i];
      if (f.last <= k) { f.heightAt = null; f.runs = null; }
      if ((!f.heightAt && !f.roads.length) || f.y0 + f.size < c.y0 - overlap) finished.splice(i, 1);
    }
    // (a Blob in the browser; JSZip in Node reads its bytes)
    let zip = res.entries;
    if (!zip) {
      const bytes = typeof res.blob?.arrayBuffer === 'function' ? await res.blob.arrayBuffer() : res.blob;
      zip = await JSZip.loadAsync(bytes);
    }
    // (streamed: the chunk's final heights and terrain layers for the ground cells; its footprint makes holes)
    let ground = null;
    if (streamed) {
      const rows = new Map();
      for (const [y, p, q] of c.runs || []) { const l = rows.get(y) || []; l.push([p, q]); rows.set(y, l); }
      const full = !c.runs;
      ground = {
        heights: res.finalHeights, layers: res.finalLayerMap || null, materials: res.finalMaterialNames || null,
        chunk: { key: c.key, x0: c.x0, y0: c.y0, size: c.size, core: c.core },
        inShape: full ? null : (gx, gy) => { const l = rows.get(gy - c.y0); if (!l) return false; const x = gx - c.x0; return l.some(([p, q]) => x >= p && x < q); },
      };
    }
    // (the core in the chunk's own metres, x east and y north of its middle: roads are cut at its edge)
    const coreM = [(c.core[0] - c.x0 - c.size / 2) * mpp, (c.size / 2 - (c.core[3] - c.y0)) * mpp, (c.core[2] - c.x0 - c.size / 2) * mpp, (c.size / 2 - (c.core[1] - c.y0)) * mpp];
    await merger.add({ zip, key: c.key, levelName: chunkLevel, offsetM: L.chunkOffsetM(c), minHeight: res.finalMinHeight, coreM, ground });
    stage('merge-chunk-end');
    times.push({ key: c.key, ms: Date.now() - t0 });
    say(`chunk ${c.key} (${k + 1}/${chunks.length}): ${((Date.now() - t0) / 1000).toFixed(1)} s${blended ? ', seam blended toward finished neighbours' : ''}`);
  }
  signal?.throwIfAborted?.();
  onProgress({ step: 'merge' });
  onMemoryStage({ step: 'merge-start' });
  await merger.finish();
  onMemoryStage({ step: 'merge-end' });
  // The level's own report: what the level is, how it was put together (the lines above), then every chunk's report.
  // (The merged zip used to hold the first chunk's report as if it were the level's.)
  const report = [
    `# MapNG export report: ${levelName} (built in ${chunks.length} chunks)`,
    '',
    `A level of ${W} x ${H} squares at ${mpp} m, built as ${chunks.length} chunks of ${size} squares (${overlap} shared with each neighbour) and merged. Each chunk's own report is in the level's reports folder (reports/chunk_<key>.md), one line of each below; the map data bundled in this level (mapng_source) is the first chunk's.`,
    '',
    '## How the chunks were put together',
    '',
    ...lines.map((l) => `- ${l}`),
    '',
    '## The chunks',
    '',
    ...reports.map((r) => `- ${r.key}: ${r.line} (reports/chunk_${r.key}.md)`),
    '',
  ].join('\n');
  await out.put(`levels/${levelName}/export_report.md`, report);
  return { zip: own, chunks: times, report };
}
