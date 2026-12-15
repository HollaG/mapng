// The level map stage (docs/levelmap/design.md): the in-game map's pictures, roads, routing graph and places, and the
// map mod that opens it on M. A level made whole gets the finished files; a chunk of a level built in pieces gets its
// part (part.json and its pictures), which services/chunkMerge.js joins with the other chunks' into the level's files.
import { BEAMNG_EXPORT_SERVICE_LOG } from './beamngExportBase.js';
import { buildLevelMapPart, finishLevelMap, levelFrame, decalHeightLookup, LEVEL_MAP_DIR } from './levelMapData.js';
import { buildMapTiles, canTileInThisEnvironment } from './levelMapTiles.js';
import { terrainGroundAt } from './terrainLookup.js';
import { LEVEL_MAP_MOD_FILES, LEVEL_MAP_MOD_ID } from './levelMapModFiles.generated.js';

const LOG = (m) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Level map: ${m}`);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

/** The level map is on unless the export asks for it off (options.levelMap === false). */
export const levelMapWanted = (options = {}) => options.levelMap !== false;

/** The attribution the map shows: the pictures' and the map data's sources. */
export function levelMapAttribution(baseTexture) {
  const out = ['Map data © OpenStreetMap contributors (ODbL)', 'Map page after BeamNG.Earth (MIT, TecnaGamer)'];
  if (baseTexture && !/osm|procedural|none/i.test(String(baseTexture))) out.unshift('Imagery: as the level\'s ground texture (see the export report)');
  return out;
}

/** The map mod's files (Lua and UI) into the zip's root: put(path, text). */
export async function putLevelMapMod(put) {
  for (const [p, text] of Object.entries(LEVEL_MAP_MOD_FILES)) await put(p, text);
  return Object.keys(LEVEL_MAP_MOD_FILES).length;
}

export async function exportLevelMap(ex) {
  const { zip, base, options, levelName, worldSize, exportTerrainData, terrainData, decalRoads, squareSize, yield_, beginStep } = ex;
  if (!levelMapWanted(options)) { LOG('off (levelMap: false): the game\'s own map stays on M.'); return; }
  beginStep?.('levelmap', 'Preparing the level map (pictures, roads, routing graph, places)…');
  const t0 = performance.now();
  const td = exportTerrainData || terrainData;
  if (!td?.bounds || !(worldSize > 0)) { LOG(`not made: the level has no bounds or size (${worldSize}).`); return; }
  const half = worldSize / 2;
  // the box this export owns: a chunk's core, else the whole level
  const chunkCore = Array.isArray(options.chunkCore) && options.chunkCore.length === 4 ? options.chunkCore : null;
  let core = [-half, -half, half, half];
  if (chunkCore) {
    const N = Number(terrainData?.width) || 0;
    const sq = Number(terrainData?.processingMetersPerPixel) > 0 ? Number(terrainData.processingMetersPerPixel) : 1;
    core = [(chunkCore[0] - N / 2) * sq, (N / 2 - chunkCore[3]) * sq, (chunkCore[2] - N / 2) * sq, (N / 2 - chunkCore[1]) * sq];
  }
  const frame = levelFrame(td.bounds, worldSize);
  const ground = td.heightMap ? terrainGroundAt(td, squareSize) : () => 0;
  // (the ground's height in the scene's frame, as the roads are laid on it: terrainLookup.terrainGroundAt. Only
  // used where no drivable DecalRoad is near a route point: a pin's height, which the game's planner snaps anyway)
  const groundAt = (x, y) => ground(x, y);
  const heightAt = decalHeightLookup(decalRoads, groundAt);
  const part = buildLevelMapPart(td.osmFeatures || [], frame, core, { heightAt, groundAt });
  const s = part.stats;
  LOG(`${chunkCore ? `chunk core ${core.map((v) => v.toFixed(0)).join(', ')} m` : `whole level, ${worldSize.toFixed(0)} m across`}: ${s.roads} OSM road/railway way(s) looked at, ${s.drawn} drawn (${s.cut} cut at the box's edge, ${s.outside} outside it), ${s.routed} routable by car; places: ${Object.entries(s.places).map(([k, n]) => `${n} ${k}`).join(', ') || 'none'}.`);
  // the pictures: the base texture over the core box
  let image = null;
  if (ex.texBlob && canTileInThisEnvironment()) {
    try {
      const bmpSize = ex.terrainBaseTexSize || null;
      const texPx = Number(bmpSize) || null;
      // (the texture covers the level's square, north up: the core box in its pixels)
      const crop = texPx ? [((core[0] + half) / worldSize) * texPx, ((half - core[3]) / worldSize) * texPx, ((core[2] - core[0]) / worldSize) * texPx, ((core[3] - core[1]) / worldSize) * texPx] : null;
      const dir = `${base}/${LEVEL_MAP_DIR}/sat`;
      const tiles = await buildMapTiles(ex.texBlob, (rel, bytes) => zip.file(`${dir}/${rel}`, bytes), { crop, yield_ });
      if (tiles) {
        image = { dir: `${LEVEL_MAP_DIR}/sat`, box: core.map((v) => Math.round(v * 100) / 100), px: tiles.px, levels: tiles.levels.map((l) => l.px), ext: 'jpg' };
        LOG(`pictures: ${tiles.tiles} tile(s) of 256 px in ${tiles.levels.length} level(s) (${tiles.px} px at the finest, ${((core[2] - core[0]) / tiles.px).toFixed(2)} m a pixel), ${kb(tiles.bytes)} of JPEG.`);
      } else LOG('pictures: none (no picture to cut).');
    } catch (e) { LOG(`pictures: not made (${e?.message || e}); the map draws its roads on a plain ground.`); }
  } else LOG(`pictures: none (${ex.texBlob ? 'no canvas where this export runs' : 'the level has no base texture'}); the map draws its roads on a plain ground.`);
  const header = {
    level: levelName, mod: LEVEL_MAP_MOD_ID, box: [-half, -half, half, half], corners: frame.corners,
    streamed: !!options.streamPackage, attribution: levelMapAttribution(ex.baseTexture ?? options.baseTexture),
  };
  if (chunkCore) {
    // (a chunk: its part, joined with the others by services/chunkMerge.js)
    zip.file(`${base}/${LEVEL_MAP_DIR}/part.json`, JSON.stringify({ part, image, header }));
    LOG(`chunk part written (${part.roads.length} line(s), ${part.segs.length} routable run(s), ${part.places.length} place(s)); the level's map files are made when the chunks are merged. ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
    return;
  }
  const out = finishLevelMap([{ part }], { ...header, images: image ? [image] : [] });
  for (const l of out.log) LOG(l);
  await writeLevelMapFiles((p, d) => zip.file(p, d), base, out);
  const n = await putLevelMapMod((p, d) => zip.file(p, d));
  LOG(`the map mod (${LEVEL_MAP_MOD_ID}, ${n} files) put in the level's zip: M and the pause menu's Map open this map in this level. ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
}

/** The finished files (finishLevelMap's) into the level folder `base` (levels/<name>). */
export async function writeLevelMapFiles(put, base, out) {
  const dir = `${base}/${LEVEL_MAP_DIR}`;
  await put(`${dir}/map.json`, JSON.stringify(out.map, null, 1));
  await put(`${dir}/roads.json`, JSON.stringify(out.roads));
  await put(`${dir}/graph.json`, JSON.stringify(out.graph));
  await put(`${dir}/places.json`, JSON.stringify(out.places));
}
