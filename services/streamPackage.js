// A streamed level (docs/streaming/design.md): a chunked level whose content the game loads and unloads round the
// car (the streamer mod, beamng/mapng_streamer) instead of all at once. Built by the chunk merge
// (services/chunkMerge.js, option `stream`) from the same chunks as a merged level; only where the content goes differs:
//
// - ground physics: the chunks' final heights and terrain materials in GROUND_CELL_PX cells
//   (levels/<L>/stream/ground/g_<i>_<j>.bin, format below), which the streamer composes into one hidden TerrainBlock
//   round the car and swaps in (BeamNG.Earth's terrain.lua:589-631: a .ter swap, no collision rebuild);
// - objects (TSStatic tiles, DecalRoads, lights, water, ...): one JSON line each, in level coordinates, with its bounds
//   (`__b`) and kind (`__k`), in OBJECT_CELL_M cells by the middle of its bounds (stream/objects/o_<i>_<j>.ndjson);
// - forest items: by position, in the same cells (stream/forest/f_<i>_<j>.ndjson);
// - stream/manifest.json: the frame, the cells, the height encoding, the radii.
// The level's own MissionGroup keeps the level-wide objects (sky, sun, water plane, spawn, the TerrainBlock, which in
// a streamed level is the physics block over the spawn: art/terrains/terrain.ter is that block's heights).
//
// Level frame (services/chunkLayout.js levelLattice and beamngStageTerrain.js chunkZAdjust): global pixel (gx, gy), gx
// east and gy south from the level's NW corner, is the height sample at x = (gx - W/2) mpp, y = (H/2 - 1 - gy) mpp;
// heights are z = h - ref, ref the first chunk's lowest height (the merge's own reference, chunkMerge.js).

import { bakeMarkings, markingGround, markingDecks } from './streamMarkings.js';

export const STREAM_FORMAT = 'mapng-stream';
export const STREAM_VERSION = 1;
export const GROUND_CELL_PX = 256;     // divides the chunks' core (1792 = 7 x 256), so a cell is in one chunk's core
export const OBJECT_CELL_M = 512;
export const GRASS_CELL_M = 128;     // (grass is loaded within ~150 m: a finer grid)
export const GROUND_CELL_MAGIC = 'MNGC';
export const GROUND_CELL_HEADER = 16;
export const HOLE = 255;               // a terrain layer value: no ground (exportTer.js, Terrain-Files.md)
export const STREAM_DIR = 'stream';

// How far from the car each kind of object is loaded (m), and within which it collides (null: never; the ground's
// collision is the TerrainBlock). The streamer reads these from the manifest; its settings can override them.
export const STREAM_RADII = {
  ground: { load: 3000, collide: null },
  building: { load: 1800, collide: 350 },
  // Projected roads can miss a deck first created without its collision mesh.
  bridge: { load: 800, collide: 800 },
  road: { load: 1500, collide: null },
  sidewalk: { load: 800, collide: 350 },
  rail: { load: 1200, collide: 350 },
  tunnel: { load: 1200, collide: 600 },
  water: { load: 3000, collide: null },
  wire: { load: 800, collide: null },
  light: { load: 450, collide: null },
  prop: { load: 600, collide: 250 },
  forest: { load: 900, collide: 250 },
  // (MapNG's grass clumps, Forest items too, culled on screen at ~100 m by their own sizes: beamngStageObjects.js. In
  // a real 2.6 km test level 97 % of the forest items, 1.1 million; within the trees' 900 m that was a million live)
  grass: { load: 150, collide: null },
  other: { load: 1000, collide: 350 },
};

/**
 * The ground cell's size for a chunk stride (size - overlap): the largest power of two up to GROUND_CELL_PX that
 * divides it, so every cell lies in one chunk's core (1792 -> 256).
 */
export function groundCellPxFor(stride) {
  let px = GROUND_CELL_PX;
  while (px > 8 && stride % px) px /= 2;
  return px;
}

/**
 * The streamed block's size in samples: 1024 (2 km at 2 m, 1 km at 1 m), 2048 only below 1 m. A swap's cost grows
 * with the block's samples (BeamNG.Earth terrain.lua:589: ~11 ms for 512²); BeamNG.Earth itself runs 1024 samples at
 * 1 m (lattice.lua:26-27, since 2026-11-01). The streamer moves a smaller block more often (its distances scale with
 * the block's width).
 */
export function streamBlockPx(mpp) {
  return (Number(mpp) || 1) < 1 ? 2048 : 1024;
}

/** What kind of object a level line is (radius and collision rules): by class, then by its name. */
export function objectKind(o) {
  const c = o?.class;
  if (c === 'DecalRoad') return 'road';
  if (c === 'MeshRoad') return 'road';
  if (c === 'WaterBlock' || c === 'River' || c === 'WaterPlane') return 'water';
  if (c === 'SpotLight' || c === 'PointLight') return 'light';
  if (c === 'Zone' || c === 'Portal' || c === 'SFXSpace') return 'tunnel';
  const n = String(o?.name || '');
  if (n.startsWith('ground_')) return 'ground';
  if (/^(buildings_|building_|osm_objects|garage_|carport_|substation_)/.test(n)) return 'building';
  if (n.startsWith('bridge_')) return 'bridge';
  if (n.startsWith('sidewalks_')) return 'sidewalk';
  if (n.startsWith('railway_')) return 'rail';
  if (n.startsWith('tunnel')) return 'tunnel';
  if (n.startsWith('power_wires_')) return 'wire';
  if (/^(lamp_glow_|flood_glow_)/.test(n)) return 'light';
  if (/^(sea_|lake_)/.test(n)) return 'water';
  if (c === 'TSStatic') return 'prop';
  return 'other';
}

/**
 * A DAE's bounds [x0, y0, z0, x1, y1, z1] from its position arrays (every <float_array> whose id says "position",
 * the visible meshes and the Colmesh), or null. MapNG's models are Z-up with identity node matrices
 * (beamngModelFiles.js), so the arrays are the model's own coordinates.
 */
export function daeBounds(text) {
  const s = String(text || '');
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const re = /<float_array[^>]*id="[^"]*position[^"]*"[^>]*>([^<]*)<\/float_array>/gi;
  let m; let any = false;
  while ((m = re.exec(s))) {
    const v = m[1].trim().split(/\s+/);
    for (let i = 0; i + 2 < v.length; i += 3) {
      const x = +v[i]; const y = +v[i + 1]; const z = +v[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      any = true;
      if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (z < b[2]) b[2] = z;
      if (x > b[3]) b[3] = x; if (y > b[4]) b[4] = y; if (z > b[5]) b[5] = z;
    }
  }
  return any ? b : null;
}

const round2 = (v) => Math.round(v * 100) / 100;

/**
 * An object's bounds in level coordinates: a line object's nodes (half their widths out), a shape's DAE bounds moved
 * by its position (scale applied; rotation ignored: MapNG's tiles are not turned), else its position padded by its
 * scale (WaterBlock: scale is its size) or `pad` m.
 */
export function objectBounds(o, shapeBounds = null, pad = 5) {
  if (Array.isArray(o?.nodes) && o.nodes.length) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const n of o.nodes) {
      const w = (Number(n[3]) || 0) / 2;
      b[0] = Math.min(b[0], n[0] - w); b[1] = Math.min(b[1], n[1] - w); b[2] = Math.min(b[2], n[2]);
      b[3] = Math.max(b[3], n[0] + w); b[4] = Math.max(b[4], n[1] + w); b[5] = Math.max(b[5], n[2]);
    }
    return b.map(round2);
  }
  const p = Array.isArray(o?.position) ? o.position : [0, 0, 0];
  const sc = Array.isArray(o?.scale) ? o.scale : [1, 1, 1];
  const shape = typeof o?.shapeName === 'string' ? o.shapeName : null;
  const sb = shape && shapeBounds ? shapeBounds.get(shape.replace(/^\/+/, '').toLowerCase()) : null;
  if (sb) {
    const rotated = Array.isArray(o.rotationMatrix) && o.rotationMatrix.some((v, i) => Math.abs(v - [1, 0, 0, 0, 1, 0, 0, 0, 1][i]) > 1e-6);
    if (!rotated) {
      return [p[0] + sb[0] * sc[0], p[1] + sb[1] * sc[1], (p[2] || 0) + sb[2] * sc[2], p[0] + sb[3] * sc[0], p[1] + sb[4] * sc[1], (p[2] || 0) + sb[5] * sc[2]].map(round2);
    }
    // turned: the box's farthest corner from the origin in any direction
    const r = Math.max(...[0, 1, 3, 4].map((i) => Math.abs(sb[i]))) * Math.SQRT2 * Math.max(Math.abs(sc[0]), Math.abs(sc[1]));
    return [p[0] - r, p[1] - r, (p[2] || 0) + sb[2] * sc[2], p[0] + r, p[1] + r, (p[2] || 0) + sb[5] * sc[2]].map(round2);
  }
  const ex = o?.class === 'WaterBlock' ? Math.max(Math.abs(sc[0]), Math.abs(sc[1])) : pad * Math.max(1, Math.abs(sc[0] || 1), Math.abs(sc[1] || 1));
  return [p[0] - ex, p[1] - ex, (p[2] || 0) - pad, p[0] + ex, p[1] + ex, (p[2] || 0) + pad].map(round2);
}

/** A grass clump (beamngStageObjects.js grass clumps: item types mapng_grass_<kind>_<n>), not a tree or a prop. */
export const isGrassItem = (item) => /^mapng_grass_/.test(String(item?.type || ''));

/** The level's frame for the stream: W x H px at mpp; level x of global column gx, y of global row gy. */
export function streamFrame(W, H, mpp) {
  return {
    W, H, mpp,
    xOf: (gx) => (gx - W / 2) * mpp,
    yOf: (gy) => (H / 2 - 1 - gy) * mpp,
    // object cells: from the level's south-west corner, OBJECT_CELL_M square
    objX0: -(W / 2) * mpp, objY0: -(H / 2) * mpp,
  };
}

export function objectCellOf(frame, x, y) {
  return [Math.floor((x - frame.objX0) / OBJECT_CELL_M), Math.floor((y - frame.objY0) / OBJECT_CELL_M)];
}

/**
 * One ground cell's file: 'MNGC', u16 version, u16 px, f32 zMin, f32 zStep, then u16 heights (px x px, rows from the
 * SOUTH, as a .ter), then u8 terrain layers (rows from the south, HOLE = no ground). Height = zMin + q zStep (level z).
 * heights: Float32Array px x px rows from the south (NaN: no ground, written as a hole).
 */
export function encodeGroundCell(heights, layers, px = GROUND_CELL_PX) {
  let lo = Infinity; let hi = -Infinity;
  for (let k = 0; k < px * px; k++) { const h = heights[k]; if (Number.isFinite(h)) { if (h < lo) lo = h; if (h > hi) hi = h; } }
  if (!Number.isFinite(lo)) { lo = 0; hi = 0; }
  const step = Math.max((hi - lo) / 65535, 1e-5);
  const out = new Uint8Array(GROUND_CELL_HEADER + 3 * px * px);
  const v = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = GROUND_CELL_MAGIC.charCodeAt(i);
  v.setUint16(4, STREAM_VERSION, true); v.setUint16(6, px, true);
  v.setFloat32(8, lo, true); v.setFloat32(12, step, true);
  // (zMin as stored: the quantisation must start from the float32 the reader sees)
  const lo32 = v.getFloat32(8, true); const step32 = v.getFloat32(12, true);
  const L = GROUND_CELL_HEADER + 2 * px * px;
  for (let k = 0; k < px * px; k++) {
    const h = heights[k];
    const q = Number.isFinite(h) ? Math.max(0, Math.min(65535, Math.round((h - lo32) / step32))) : 0;
    v.setUint16(GROUND_CELL_HEADER + 2 * k, q, true);
    out[L + k] = Number.isFinite(h) ? (layers ? layers[k] : 0) : HOLE;
  }
  return { bytes: out, zMin: lo, zMax: hi };
}

export function decodeGroundCell(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const magic = String.fromCharCode(u[0], u[1], u[2], u[3]);
  if (magic !== GROUND_CELL_MAGIC) throw new Error(`not a ground cell (${magic})`);
  const px = v.getUint16(6, true);
  const zMin = v.getFloat32(8, true); const zStep = v.getFloat32(12, true);
  if (u.byteLength !== GROUND_CELL_HEADER + 3 * px * px) throw new Error(`ground cell of ${u.byteLength} bytes, ${GROUND_CELL_HEADER + 3 * px * px} expected`);
  const q = new Uint16Array(px * px); const layers = u.slice(GROUND_CELL_HEADER + 2 * px * px);
  for (let k = 0; k < px * px; k++) q[k] = v.getUint16(GROUND_CELL_HEADER + 2 * k, true);
  return { px, zMin, zStep, q, layers, heightAt: (k) => zMin + q[k] * zStep };
}

/**
 * A chunk's ground cells: for every GROUND_CELL_PX cell of the global grid in the chunk's core, its heights (level z:
 * h + dz) and terrain layers. heights: Float32Array size x size, rows from the NORTH (the export's heightMap);
 * layers: Uint8Array size x size, rows from the SOUTH (the export's layer map), or null; chunk: { x0, y0, size, core }.
 * inShape(gx, gy): false where the level has no ground (outside its footprint): a hole there.
 */
export function groundCellsOfChunk({ heights, layers = null, chunk, dz = 0, W, H, inShape = null, px = GROUND_CELL_PX }) {
  const { x0, y0, size, core } = chunk;
  const out = [];
  const [cx0, cy0, cx1, cy1] = core;
  for (let cj = Math.floor(cy0 / px); cj * px < cy1; cj++) {
    for (let ci = Math.floor(cx0 / px); ci * px < cx1; ci++) {
      const h = new Float32Array(px * px).fill(NaN); const l = new Uint8Array(px * px).fill(HOLE);
      let any = false;
      for (let r = 0; r < px; r++) {
        const gy = cj * px + (px - 1 - r);          // cell row r from the south
        if (gy < cy0 || gy >= cy1 || gy >= H) continue;
        const ly = gy - y0;                         // chunk row from the north
        if (ly < 0 || ly >= size) continue;
        for (let c = 0; c < px; c++) {
          const gx = ci * px + c;
          if (gx < cx0 || gx >= cx1 || gx >= W) continue;
          const lx = gx - x0; if (lx < 0 || lx >= size) continue;
          if (inShape && !inShape(gx, gy)) continue;
          const v = heights[ly * size + lx];
          if (!Number.isFinite(v)) continue;
          const lay = layers ? layers[(size - 1 - ly) * size + lx] : 0;
          if (lay === HOLE) continue;
          h[r * px + c] = v + dz; l[r * px + c] = lay; any = true;
        }
      }
      if (!any) continue;
      const { bytes, zMin, zMax } = encodeGroundCell(h, l, px);
      out.push({ ci, cj, key: `${ci}_${cj}`, bytes, zMin, zMax });
    }
  }
  return out;
}

/**
 * The block's height encoding for the whole level (one, so the same height has the same stored value in every block:
 * BeamNG.Earth lattice.lua:12-14): stored q = (z - zBase) 65536 / maxHeight, maxHeight a whole number of metres.
 */
export function blockEncoding(zMin, zMax) {
  const zBase = Math.floor((Number.isFinite(zMin) ? zMin : 0) - 2);
  const maxHeight = Math.max(16, Math.ceil((Number.isFinite(zMax) ? zMax : 0) + 2 - zBase));
  return { zBase, maxHeight };
}

/**
 * A block of `n` samples composed from ground cells (the reference for the streamer's Lua, which does the same):
 * block SW-most sample at global (gx0, gy0 + n - 1), i.e. its north row gy0; cellAt(ci, cj) -> decoded cell or null.
 * Returns { q: Uint16Array n x n rows from the south, layers: Uint8Array rows from the south }.
 */
export function composeBlock({ n, gx0, gy0, px = GROUND_CELL_PX, cellAt, zBase, maxHeight }) {
  const q = new Uint16Array(n * n); const layers = new Uint8Array(n * n).fill(HOLE);
  const k = 65536 / maxHeight; const cells = n / px;
  const ci0 = gx0 / px; const cj0 = gy0 / px;
  for (let dj = 0; dj < cells; dj++) {
    for (let di = 0; di < cells; di++) {
      const cell = cellAt(ci0 + di, cj0 + dj);
      if (!cell) continue;
      const rowBase = (cells - 1 - dj) * px;       // the cell's south row in the block (rows from the south)
      for (let r = 0; r < px; r++) {
        for (let c = 0; c < px; c++) {
          const s = r * px + c; const d = (rowBase + r) * n + di * px + c;
          const z = cell.zMin + cell.q[s] * cell.zStep;
          q[d] = Math.max(0, Math.min(65535, Math.floor((z - zBase) * k + 0.5)));
          layers[d] = cell.layers[s];
        }
      }
    }
  }
  return { q, layers };
}

/** A .ter (version 9, exportTer.js's layout) from stored heights and layers, both rows from the south. */
export function terBytes(n, q, layers, materials) {
  const enc = new TextEncoder(); const names = materials.map((m) => enc.encode(m));
  const namesBytes = names.reduce((a, b) => a + (b.length < 255 ? 1 : 3) + b.length, 0);
  const out = new Uint8Array(5 + 3 * n * n + 4 + namesBytes);
  const v = new DataView(out.buffer);
  v.setUint8(0, 9); v.setUint32(1, n, true);
  let o = 5;
  for (let k = 0; k < n * n; k++, o += 2) v.setUint16(o, q[k], true);
  out.set(layers.subarray(0, n * n), o); o += n * n;
  v.setUint32(o, materials.length, true); o += 4;
  for (const b of names) {
    if (b.length < 255) { v.setUint8(o, b.length); o += 1; } else { v.setUint8(o, 255); v.setUint16(o + 1, b.length, true); o += 3; }
    out.set(b, o); o += b.length;
  }
  return out;
}

/** The block (its global corner gx0, gy0, both multiples of px) centred as near as can be on level point (x, y). */
export function blockCornerFor(frame, x, y, n, px = GROUND_CELL_PX) {
  const gx = x / frame.mpp + frame.W / 2; const gy = frame.H / 2 - 1 - y / frame.mpp;
  const gx0 = Math.round((gx - n / 2) / px) * px; const gy0 = Math.round((gy - n / 2) / px) * px;
  return { gx0, gy0 };
}

/** Where the block's TerrainBlock stands: its SW sample's level position. */
export function blockPosition(frame, gx0, gy0, n, zBase) {
  return [frame.xOf(gx0), frame.yOf(gy0 + n - 1), zBase];
}

/**
 * The stream package's writer, fed by the chunk merge: { addGround, addObject, addForest, addShapeBounds,
 * holdTerrainBlock, finish }. put(path, bytes|string) writes a level file; scratch (desktop: services on disk) holds
 * the objects until their shapes' bounds are known, else memory does.
 */
export function createStreamPackager({ put, levelName, W, H, mpp, scratch = null, log = () => {}, materials = null, cellPx = GROUND_CELL_PX, manifestName = 'manifest.json' }) {
  let mats = materials ? materials.slice(0, 254) : null;
  const frame = streamFrame(W, H, mpp);
  const base = `levels/${levelName}/${STREAM_DIR}`;
  const n = streamBlockPx(mpp);
  const shapeBounds = new Map();
  const shapeParts = new Map();
  const decks = markingDecks();
  const paintGround = markingGround({ W, H, mpp, cellPx, scratch, decode: decodeGroundCell });
  const groundCells = new Map();      // key -> { zMin, zMax } (the bytes are written at once)
  const kept = new Map();             // the start block's cells, decoded, until finish
  let wantStart = null;               // the start block's corner, once the spawn is known
  let zLo = Infinity; let zHi = -Infinity;
  const pendingMem = [];
  const forestMem = new Map();
  const counts = { objects: 0, forest: 0, grass: 0, ground: 0, kinds: {} };
  let terrainBlock = null; let spawn = null; let blockMemo = null; const groundCovers = [];
  const cellsIndex = new Map();       // "i_j" -> { o, f, ext }
  const grassIndex = new Map();       // "i_j" (GRASS_CELL_M cells) -> clumps

  // (lines to the scratch in batches: one append per object was a write per object)
  const batches = new Map(); let buffered = 0;
  function flush(key) { const b = batches.get(key); if (b?.lines.length) { scratch.appendLines(key, b.lines); buffered -= b.chars; } batches.delete(key); }
  function stage(key, line) {
    let b = batches.get(key); if (!b) { b = { lines: [], chars: 0 }; batches.set(key, b); }
    b.lines.push(line); b.chars += line.length; buffered += line.length;
    if (b.chars >= 256 * 1024) flush(key);
    if (buffered >= 64 * 1024 * 1024) for (const k of [...batches.keys()]) flush(k);
  }
  function cellIndex(key) { let c = cellsIndex.get(key); if (!c) { c = { o: 0, f: 0, ext: 0 }; cellsIndex.set(key, c); } return c; }
  function startWanted(ci, cj) {
    if (!wantStart) return false;
    const { gx0, gy0 } = wantStart;
    return ci * cellPx >= gx0 && ci * cellPx < gx0 + n && cj * cellPx >= gy0 && cj * cellPx < gy0 + n;
  }

  return {
    frame, blockPx: n, cellPx, shapeBounds, shapeParts, decks,
    /** A shape file's bounds (its level path, as TSStatic shapeName names it). */
    addShapeBounds(path, text) {
      const b = daeBounds(text);
      if (b) shapeBounds.set(String(path).replace(/^\/+/, '').toLowerCase(), b);
      return b;
    },
    /** The level's spawn (level coordinates): the start block is centred on it. */
    setSpawn(p) {
      if (spawn || !Array.isArray(p)) return;
      spawn = p; wantStart = blockCornerFor(frame, p[0], p[1], n, cellPx);
      log(`stream: spawn at (${p.map((v) => v.toFixed(1)).join(', ')}); the start block (${n} x ${n} samples, ${(n * mpp).toFixed(0)} m) has its NW sample at global (${wantStart.gx0}, ${wantStart.gy0})`);
    },
    holdTerrainBlock(o) { terrainBlock = o; },
    /** A GroundCover of the level (it stays in the scene): its definition in the manifest, for the streamer's rebuild. */
    addGroundCover(o) { groundCovers.push(o); },
    async addGround(args) {
      if (!mats && Array.isArray(args.materials) && args.materials.length) mats = args.materials.slice(0, 254);
      const cells = groundCellsOfChunk({ ...args, W, H, px: cellPx });
      for (const c of cells) {
        await put(`${base}/ground/g_${c.key}.bin`, c.bytes);
        paintGround.add(c.key, c.bytes);
        groundCells.set(c.key, { zMin: c.zMin, zMax: c.zMax });
        if (c.zMin < zLo) zLo = c.zMin; if (c.zMax > zHi) zHi = c.zMax;
        if (startWanted(c.ci, c.cj)) kept.set(c.key, decodeGroundCell(c.bytes));
      }
      counts.ground += cells.length;
      log(`stream: chunk ${args.chunk.key}: ${cells.length} ground cell(s) of ${cellPx} px written (heights ${cells.length ? `${Math.min(...cells.map((c) => c.zMin)).toFixed(2)} to ${Math.max(...cells.map((c) => c.zMax)).toFixed(2)} m` : 'none'})${cells.some((c) => startWanted(c.ci, c.cj)) ? '; some kept for the start block' : ''}`);
      return cells.length;
    },
    /** One object (level coordinates), its bounds resolved at finish. */
    addObject(o) {
      if (o.class === 'TSStatic' && o.shapeName?.endsWith('_deck.dae')) decks.place(o);
      const line = JSON.stringify(o);
      if (scratch) stage('stream objects', line); else pendingMem.push(line);
      counts.objects++;
    },
    addForest(item) {
      // (grass clumps a layer of their own, on a finer grid, loaded only near the car: isGrassItem)
      const grass = isGrassItem(item);
      const [i, j] = grass
        ? [Math.floor((item.pos[0] - frame.objX0) / GRASS_CELL_M), Math.floor((item.pos[1] - frame.objY0) / GRASS_CELL_M)]
        : objectCellOf(frame, item.pos[0], item.pos[1]);
      const key = `${i}_${j}`;
      const line = JSON.stringify(item);
      const layer = grass ? 'grass' : 'forest';
      if (scratch) stage(`stream ${layer} ${key}`, line);
      else { const k2 = `${layer} ${key}`; const l = forestMem.get(k2) || []; l.push(line); forestMem.set(k2, l); }
      if (grass) { grassIndex.set(key, (grassIndex.get(key) || 0) + 1); counts.grass++; } else { cellIndex(key).f++; counts.forest++; }
    },
    async finish({ putStream = null } = {}) {
      // objects: bounds, kind, cell
      if (scratch) flush('stream objects');
      const buckets = scratch ? null : new Map();
      const lines = scratch ? scratch.lines('stream objects') : pendingMem;
      let unknownShapes = 0; let terrainRoads = 0; let objectRoads = 0;
      counts.objects = 0;
      decks.index();
      const records = bakeMarkings(lines, { ground: paintGround, decks, mpp, base, put, log, scratch, stage, flush });
      // Resolve once all chunk files are present. Each part uses the source
      // transform, with its own bounds, cell membership and collision radius.
      async function* expanded() {
        for await (const record of records) {
          const parts = record.class === 'TSStatic' && record.shapeName &&
            shapeParts.get(record.shapeName.replace(/^\/+/, '').toLowerCase());
          if (!parts) { yield record; continue; }
          for (const [i, shapeName] of parts.entries()) {
            yield { ...record, shapeName, name: record.name + '_part' + i, persistentId: undefined, __b: undefined };
          }
        }
      }
      for await (const o of expanded()) {
        counts.objects++;
        // Scene records may precede their assets. Switch only after a successful binary write.
        if (o.class === 'TSStatic' && o.shapeName?.endsWith('.dae')) {
          const binary = o.shapeName.slice(0, -4) + '.cdae';
          if (shapeBounds.has(binary.replace(/^\/+/, '').toLowerCase())) o.shapeName = binary;
        }
        const b = o.__b || objectBounds(o, shapeBounds);
        if (!o.__b && o.class === 'TSStatic' && o.shapeName && !shapeBounds.has(String(o.shapeName).replace(/^\/+/, '').toLowerCase())) unknownShapes++;
        const kind = o.__k || objectKind(o);
        if (o.class === 'DecalRoad') {
          // Never spawn invisible join fragments either. Only positive
          // drivability contributes edges in streamcore.
          if (o.material === 'road_invisible') o.__navOnly = true;
          if (o.__navOnly) counts.navOnly = (counts.navOnly || 0) + 1;
          else if (o.overObjects) objectRoads++;
          else terrainRoads++;
        }
        const [i, j] = objectCellOf(frame, (b[0] + b[3]) / 2, (b[1] + b[4]) / 2);
        const key = `${i}_${j}`;
        const out = JSON.stringify({ ...o, __k: kind, __b: b });
        const ci = cellIndex(key); ci.o++;
        // (how far past its cell an object reaches: the streamer looks this much further for cells)
        const cx0 = frame.objX0 + i * OBJECT_CELL_M; const cy0 = frame.objY0 + j * OBJECT_CELL_M;
        ci.ext = Math.max(ci.ext, Math.ceil(Math.max(cx0 - b[0], cy0 - b[1], b[3] - cx0 - OBJECT_CELL_M, b[4] - cy0 - OBJECT_CELL_M, 0)));
        counts.kinds[kind] = (counts.kinds[kind] || 0) + 1;
        if (scratch) stage(`stream cell ${key}`, out);
        else { const l = buckets.get(key) || []; l.push(out); buckets.set(key, l); }
      }
      if (scratch) { scratch.remove('stream objects'); for (const k of [...batches.keys()]) flush(k); }
      const writeLines = async (path, key) => {
        if (scratch && putStream) {
          await putStream(path, (async function* () { for await (const l of scratch.lines(key)) yield `${l}\n`; })());
          scratch.remove(key);
        } else if (scratch) {
          const all = []; for await (const l of scratch.lines(key)) all.push(l);
          await put(path, `${all.join('\n')}\n`); scratch.remove(key);
        }
      };
      for (const [key, c] of cellsIndex) {
        if (c.o) { if (buckets) await put(`${base}/objects/o_${key}.ndjson`, `${buckets.get(key).join('\n')}\n`); else await writeLines(`${base}/objects/o_${key}.ndjson`, `stream cell ${key}`); }
        if (c.f) { if (!scratch) await put(`${base}/forest/f_${key}.ndjson`, `${forestMem.get(`forest ${key}`).join('\n')}\n`); else await writeLines(`${base}/forest/f_${key}.ndjson`, `stream forest ${key}`); }
      }
      for (const key of grassIndex.keys()) {
        if (!scratch) await put(`${base}/grass/r_${key}.ndjson`, `${forestMem.get(`grass ${key}`).join('\n')}\n`);
        else await writeLines(`${base}/grass/r_${key}.ndjson`, `stream grass ${key}`);
      }
      const { enc, gx0, gy0, ter, position, fromCells } = this.block();
      const manifest = {
        format: STREAM_FORMAT, version: STREAM_VERSION, level: levelName,
        frame: { W, H, mpp, x0: frame.xOf(0), yTop: frame.yOf(0), note: 'global pixel (gx, gy): x = x0 + gx mpp, y = yTop - gy mpp; z = level z' },
        ground: {
          cellPx, dir: `/${base}/ground/`, pattern: 'g_%d_%d.bin', cells: [...groundCells.keys()].sort(),
          zMin: zLo, zMax: zHi, blockPx: n, squareSize: mpp, zBase: enc.zBase, maxHeight: enc.maxHeight, materials: mats || ['DefaultMaterial'],
          start: { gx0, gy0, position, file: `/levels/${levelName}/art/terrains/terrain.ter` },
        },
        objects: {
          cellM: OBJECT_CELL_M, x0: frame.objX0, y0: frame.objY0, dir: `/${base}/objects/`, forestDir: `/${base}/forest/`,
          cells: Object.fromEntries([...cellsIndex].sort().map(([k, c]) => [k, c])),
        },
        grass: { cellM: GRASS_CELL_M, x0: frame.objX0, y0: frame.objY0, dir: `/${base}/grass/`, cells: Object.fromEntries([...grassIndex].sort()) },
        // (the level's GroundCover, as in its scene: the streamer makes them again after a rebase)
        groundCover: groundCovers,
        radii: STREAM_RADII,
        spawn,
        counts,
      };
      await put(`${base}/${manifestName}`, JSON.stringify(manifest, null, 1));
      log(`stream: ${terrainRoads} DecalRoad(s) on terrain, ${objectRoads} projected over objects, ${counts.navOnly || 0} navigation only`);
      log(`stream: bridge load ${STREAM_RADII.bridge.load} m, collision ${STREAM_RADII.bridge.collide} m so decks are solid before road projection`);
      log(`stream: ${counts.objects} object(s) in ${[...cellsIndex.values()].filter((c) => c.o).length} cell(s) of ${OBJECT_CELL_M} m (${Object.entries(counts.kinds).map(([k, v]) => `${k} ${v}`).join(', ')}); ${counts.forest} tree and prop item(s), ${counts.grass} grass clump(s) (a layer of its own, loaded within ${STREAM_RADII.grass.load} m), ${groundCovers.length} GroundCover object(s) on the hidden TerrainBlock (${groundCovers.map((g) => g.name).join(", ") || "none"}); ${counts.ground} ground cell(s); ${unknownShapes ? `${unknownShapes} shape(s) with no bounds read (their position, padded, stands for them)` : 'every shape\'s bounds read'}; height encoding zBase ${enc.zBase} m, maxHeight ${enc.maxHeight} m (${(enc.maxHeight / 65536 * 1000).toFixed(2)} mm a step); the start block at (${position.map((v) => v.toFixed(1)).join(', ')}) from ${fromCells} cell(s)`);
      return { manifest, ter };
    },
    /**
     * The start block, once every chunk's ground is in: its encoding, corner, .ter bytes and position, and the level's
     * TerrainBlock line made into that block (null when the level had none).
     */
    block() {
      if (blockMemo) return blockMemo;
      const enc = blockEncoding(zLo, zHi);
      if (!wantStart) this.setSpawn([0, 0, 0]);
      const { gx0, gy0 } = wantStart;
      const composed = composeBlock({ n, gx0, gy0, px: cellPx, cellAt: (ci, cj) => kept.get(`${ci}_${cj}`) || null, ...enc });
      const ter = terBytes(n, composed.q, composed.layers, mats || ['DefaultMaterial']);
      const fromCells = kept.size; kept.clear();
      const position = blockPosition(frame, gx0, gy0, n, enc.zBase);
      const tb = terrainBlock ? { ...terrainBlock, position, squareSize: mpp, maxHeight: enc.maxHeight, baseTexSize: Math.min(2048, n) } : null;
      blockMemo = { enc, gx0, gy0, ter, position, terrainBlock: tb, materials: mats || ['DefaultMaterial'], fromCells };
      return blockMemo;
    },
  };
}
