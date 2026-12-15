// The level map of a level built in pieces (docs/levelmap/design.md "Chunked levels"): each chunk's part
// (mapng_map/part.json, services/beamngStageLevelMap.js) moved to its place in the level and joined into the level's
// map files; the chunks' pictures stay where the merge put them (chunks/<key>/mapng_map/sat), each listed with its
// box. Called by services/chunkMerge.js at finish.
import { finishLevelMap } from './levelMapData.js';
import { writeLevelMapFiles, putLevelMapMod } from './beamngStageLevelMap.js';
import { LEVEL_MAP_MOD_ID } from './levelMapModFiles.generated.js';

/**
 * Latitude / longitude as an affine function of level metres, from one frame's corners and box (nw, ne, sw): the
 * corners of another box in the same frame (a chunk's corners give the whole level's).
 */
export function cornersForBox(corners, box, out) {
  const [x0, y0, x1, y1] = box; const w = x1 - x0; const h = y1 - y0;
  const at = (x, y) => {
    const u = (x - x0) / w; const t = (y1 - y) / h;
    return [0, 1].map((k) => corners.nw[k] + (corners.ne[k] - corners.nw[k]) * u + (corners.sw[k] - corners.nw[k]) * t);
  };
  const r = (p) => p.map((v) => Math.round(v * 1e7) / 1e7);
  return { nw: r(at(out[0], out[3])), ne: r(at(out[2], out[3])), sw: r(at(out[0], out[1])), se: r(at(out[2], out[1])) };
}

/** parts: [{ part, image, header, key, dx, dy, dz }]; put(path, data) into the level's zip. */
export async function finishChunkedLevelMap(parts, { put, levelName, streamed = false, log = () => {} }) {
  const moved = parts.map((p) => ({ part: p.part, dx: p.dx, dy: p.dy, dz: p.dz }));
  // the level's box: every chunk's core, moved
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const c = p.part.core;
    box[0] = Math.min(box[0], c[0] + p.dx); box[1] = Math.min(box[1], c[1] + p.dy);
    box[2] = Math.max(box[2], c[2] + p.dx); box[3] = Math.max(box[3], c[3] + p.dy);
  }
  const h0 = parts[0].header;
  // (the first chunk's corners are for its own level box, in its own frame: moved by its offset into the level's)
  const firstBox = h0.box.map((v, i) => v + (i % 2 === 0 ? parts[0].dx : parts[0].dy));
  const corners = cornersForBox(h0.corners, firstBox, box);
  const images = parts.filter((p) => p.image).map((p) => ({
    ...p.image, dir: `chunks/${p.key}/${p.image.dir}`,
    box: p.image.box.map((v, i) => Math.round((v + (i % 2 === 0 ? p.dx : p.dy)) * 100) / 100),
  }));
  const header = { level: levelName, mod: LEVEL_MAP_MOD_ID, box: box.map((v) => Math.round(v * 100) / 100), corners, streamed, attribution: h0.attribution, images, chunks: parts.length };
  const out = finishLevelMap(moved, header);
  for (const l of out.log) log(`level map: ${l}`);
  log(`level map: ${parts.length} chunk part(s) joined; ${images.length} chunk picture set(s); level box ${header.box.map((v) => v.toFixed(0)).join(', ')} m`);
  await writeLevelMapFiles(put, `levels/${levelName}`, out);
  const n = await putLevelMapMod(put);
  log(`level map: the map mod (${LEVEL_MAP_MOD_ID}, ${n} files) put in the level's zip: M and the pause menu's Map open this map in this level`);
}
