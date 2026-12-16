import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { STREAMER_MANIFEST, STREAMER_FILES } from '../services/streamerModFiles.generated.js';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  encodeGroundCell, decodeGroundCell, groundCellsOfChunk, composeBlock, terBytes, daeBounds, objectBounds, objectKind,
  streamBlockPx, groundCellPxFor, blockEncoding, blockCornerFor, blockPosition, streamFrame, objectCellOf,
  createStreamPackager, HOLE, GROUND_CELL_HEADER, OBJECT_CELL_M,
} from '../services/streamPackage.js';
import { createChunkMerger } from '../services/chunkMerge.js';

test('a streaming request cannot silently export an ordinary level from cached terrain', async () => {
  const { exportBeamNGLevel } = await import('../services/exportBeamNGLevel.js');
  await assert.rejects(exportBeamNGLevel({ width: 4096, height: 4096 }, {}, { streamPackage: true }),
    /Streaming requires chunked terrain/);
});

test('a signal head across a seam follows its stop line while the pole stays local', async () => {
  const { toNDJSON } = await import('../services/beamngLevelFiles.js');
  const { exportState } = await import('../services/beamngExportState.js');
  const saved = exportState.chunkOwns;
  const head = { class: 'TSStatic', position: [3, 0, 1], signalInstance: 'lamp' };
  const pole = { class: 'TSStatic', position: [3, 0, 1], name: 'pole' };
  try {
    exportState.chunkOwns = x => x < 0;
    assert.equal(JSON.parse(toNDJSON([head, pole], new Set(['lamp']))).signalInstance, 'lamp');
    exportState.chunkOwns = x => x >= 0;
    assert.equal(JSON.parse(toNDJSON([head, pole], new Set())).name, 'pole');
  } finally { exportState.chunkOwns = saved; }
});

test('terrain roads leave deck projection intact and do not join to decks at seams', async () => {
  const { exportState } = await import('../services/beamngExportState.js');
  const { toNDJSON } = await import('../services/beamngLevelFiles.js');
  const { joinSeamRoads } = await import('../services/chunkMerge.js');
  const saved = { ...exportState };
  try {
    const road = { class: 'DecalRoad', material: 'm', nodes: [[0, 0, 0, 6], [10, 0, 0, 6]] };
    const deck = { ...road, overObjects: true, nodes: [[10, 0, 0, 6], [20, 0, 0, 6]] };
    const ground = { class: 'TSStatic', name: 'ground_1', decalType: 'Collision Mesh' };
    Object.assign(exportState, { chunkOwns: null, groundAsModels: true, streamTerrainRoads: true });
    const [a, b, tile] = toNDJSON([road, deck, ground]).trim().split('\n').map(JSON.parse);
    assert.equal(a.overObjects, false);
    assert.equal(b.overObjects, true);
    assert.equal(tile.decalType, 'None');
    assert.equal(joinSeamRoads([{ o: a, chunk: 'a' }, { o: b, chunk: 'b' }]).joins, 0);
    exportState.streamTerrainRoads = false;
    assert.equal(JSON.parse(toNDJSON([road])).overObjects, true);
    assert.equal(JSON.parse(toNDJSON([ground])).decalType, 'Collision Mesh');
  } finally { Object.assign(exportState, saved); }
});

test('a ground cell round-trips its heights within one step and keeps holes', () => {
  const px = 4; const h = new Float32Array(16); const l = new Uint8Array(16);
  for (let k = 0; k < 16; k++) { h[k] = 10 + k * 0.731; l[k] = k % 3; }
  h[5] = NaN;
  const { bytes, zMin, zMax } = encodeGroundCell(h, l, px);
  assert.equal(bytes.length, GROUND_CELL_HEADER + 3 * 16);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MNGC');
  const c = decodeGroundCell(bytes);
  assert.equal(c.px, 4);
  assert.ok(Math.abs(zMin - 10) < 1e-6 && Math.abs(zMax - (10 + 15 * 0.731)) < 1e-5);
  for (let k = 0; k < 16; k++) {
    if (k === 5) { assert.equal(c.layers[k], HOLE); continue; }
    assert.ok(Math.abs(c.heightAt(k) - h[k]) <= c.zStep, `sample ${k}`);
    assert.equal(c.layers[k], l[k]);
  }
});

test('a chunk is cut into cells on the global grid, rows from the south, layers taken from south-first rows', () => {
  // a chunk of 8 x 8 with its core [2, 2, 6, 6] at x0 = y0 = 0: one 4 px cell (0, 0)? no: core spans cells (0..1)
  const size = 8; const heights = new Float32Array(64); const layers = new Uint8Array(64);
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) heights[r * 8 + c] = r * 100 + c;      // rows from the north
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) layers[r * 8 + c] = r;                 // rows from the south
  const cells = groundCellsOfChunk({ heights, layers, chunk: { key: 'k', x0: 0, y0: 0, size, core: [4, 4, 8, 8] }, dz: -1, W: 8, H: 8, px: 4 });
  assert.equal(cells.length, 1);
  const c = decodeGroundCell(cells[0].bytes);
  assert.equal(cells[0].key, '1_1');
  // cell row 0 (south) is global row 7, column 0 is global column 4
  assert.ok(Math.abs(c.heightAt(0) - (7 * 100 + 4 - 1)) < 1e-3);
  assert.ok(Math.abs(c.heightAt(3 * 4 + 3) - (4 * 100 + 7 - 1)) < 1e-3);
  // the layer of global row 7 from the north is the chunk's south row 0
  assert.equal(c.layers[0], 0);
  assert.equal(c.layers[12], 3);
});

test('outside the footprint a cell is a hole', () => {
  const heights = new Float32Array(64).fill(5);
  const cells = groundCellsOfChunk({ heights, chunk: { key: 'k', x0: 0, y0: 0, size: 8, core: [0, 0, 8, 8] }, W: 8, H: 8, px: 4, inShape: (gx) => gx < 2 });
  assert.equal(cells.length, 2);       // the cells with no ground at all are left out
  const c = decodeGroundCell(cells[0].bytes);
  assert.equal(c.layers[0], 0); assert.equal(c.layers[2], HOLE);
});

test('a block is composed from its cells: the north-west cell lands top-left, rows from the south', () => {
  const px = 2; const enc = { zBase: 0, maxHeight: 64 };
  const cellOf = (z) => decodeGroundCell(encodeGroundCell(new Float32Array(4).fill(z), new Uint8Array(4).fill(z), px).bytes);
  const cells = { '0_0': cellOf(1), '1_0': cellOf(2), '0_1': cellOf(3), '1_1': cellOf(4) };
  const { q, layers } = composeBlock({ n: 4, gx0: 0, gy0: 0, px, cellAt: (i, j) => cells[`${i}_${j}`], ...enc });
  const zAt = (i, j) => (q[j * 4 + i] * 64) / 65536;
  // row j = 0 is the south: cells (0, 1) and (1, 1)
  assert.ok(Math.abs(zAt(0, 0) - 3) < 1e-3 && Math.abs(zAt(3, 0) - 4) < 1e-3);
  assert.ok(Math.abs(zAt(0, 3) - 1) < 1e-3 && Math.abs(zAt(3, 3) - 2) < 1e-3);
  assert.equal(layers[0], 3); assert.equal(layers[15], 2);
  // a missing cell is a hole
  const missing = composeBlock({ n: 4, gx0: 0, gy0: 0, px, cellAt: () => null, ...enc });
  assert.equal(missing.layers[5], HOLE);
});

test('a .ter is version 9 with south-first heights, the layers and the material list', () => {
  const q = new Uint16Array([1, 2, 3, 4]); const layers = new Uint8Array([0, 1, 2, 255]);
  const b = terBytes(2, q, layers, ['DefaultMaterial', 'Grass']);
  const v = new DataView(b.buffer);
  assert.equal(v.getUint8(0), 9); assert.equal(v.getUint32(1, true), 2);
  assert.deepEqual([0, 1, 2, 3].map((k) => v.getUint16(5 + 2 * k, true)), [1, 2, 3, 4]);
  assert.deepEqual([...b.slice(13, 17)], [0, 1, 2, 255]);
  assert.equal(v.getUint32(17, true), 2);
  assert.equal(new TextDecoder().decode(b.slice(22, 22 + 15)), 'DefaultMaterial');
});

test('sizes: a 1024-sample block (2048 below 1 m), cells that divide the chunks\' core, one height encoding', () => {
  assert.equal(streamBlockPx(2), 1024);
  assert.equal(streamBlockPx(1), 1024);
  assert.equal(streamBlockPx(0.5), 2048);
  assert.equal(groundCellPxFor(1792), 256);
  assert.equal(groundCellPxFor(448), 64);
  const e = blockEncoding(-3.2, 160.4);
  assert.ok(e.zBase <= -3.2 && e.zBase + e.maxHeight >= 160.4 && Number.isInteger(e.maxHeight));
});

test('the block corner sits on the cell grid near the point; its position is its south-west sample', () => {
  const f = streamFrame(1024, 1024, 2);
  const { gx0, gy0 } = blockCornerFor(f, 0, 0, 512, 256);
  assert.equal(gx0 % 256, 0); assert.equal(gy0 % 256, 0);
  assert.deepEqual([gx0, gy0], [256, 256]);
  assert.deepEqual(blockPosition(f, gx0, gy0, 512, -4), [(256 - 512) * 2, (512 - 1 - (256 + 511)) * 2, -4]);
  assert.deepEqual(objectCellOf(f, f.objX0 + 1, f.objY0 + OBJECT_CELL_M + 1), [0, 1]);
});

test('DAE bounds come from its position arrays; objects take shape bounds, nodes or a padded position', () => {
  const dae = '<float_array id="Mesh1-position-array" count="6">0 0 0 10 20 5</float_array><float_array id="Mesh1-normal-array" count="3">99 99 99</float_array><float_array id="Colmesh-1-mesh-position-array" count="3">-1 2 3</float_array>';
  assert.deepEqual(daeBounds(dae), [-1, 0, 0, 10, 20, 5]);
  const shapes = new Map([['levels/x/a.dae', [-1, 0, 0, 10, 20, 5]]]);
  assert.deepEqual(objectBounds({ class: 'TSStatic', shapeName: '/levels/x/a.dae', position: [100, 200, 1] }, shapes), [99, 200, 1, 110, 220, 6]);
  assert.deepEqual(objectBounds({ class: 'DecalRoad', nodes: [[0, 0, 1, 4], [10, 0, 2, 4]] }), [-2, -2, 1, 12, 2, 2]);
  assert.deepEqual(objectBounds({ class: 'PointLight', position: [5, 5, 5] }, null, 5), [0, 0, 0, 10, 10, 10]);
});

test('objects are sorted into kinds for their radii', () => {
  assert.equal(objectKind({ class: 'DecalRoad' }), 'road');
  assert.equal(objectKind({ class: 'TSStatic', name: 'ground_0_0_c1_2' }), 'ground');
  assert.equal(objectKind({ class: 'TSStatic', name: 'buildings_3_4_c1_2' }), 'building');
  assert.equal(objectKind({ class: 'TSStatic', name: 'bridge_12_deck_c0_0' }), 'bridge');
  assert.equal(objectKind({ class: 'TSStatic', name: 'bench_4' }), 'prop');
  assert.equal(objectKind({ class: 'WaterBlock', name: 'lake_1' }), 'water');
});

test('the packager writes cells, objects by their bounds, forest by position, the start block and a manifest', async () => {
  const files = new Map();
  const put = (p, d) => { files.set(p, d); };
  const pk = createStreamPackager({ put, levelName: 'lv', W: 8, H: 8, mpp: 2, cellPx: 4, materials: ['DefaultMaterial', 'Grass'] });
  pk.setSpawn([0, 0, 0]);
  pk.addShapeBounds('/levels/lv/chunks/0_0/g.dae', '<float_array id="Mesh1-position-array">-8 -8 0 8 8 1</float_array>');
  const heights = new Float32Array(64).fill(7);
  await pk.addGround({ heights, layers: new Uint8Array(64).fill(1), chunk: { key: '0_0', x0: 0, y0: 0, size: 8, core: [0, 0, 8, 8] }, dz: -2 });
  pk.addObject({ class: 'TSStatic', name: 'ground_0_0_c0_0', shapeName: '/levels/lv/chunks/0_0/g.dae', position: [0, 0, 0] });
  pk.addObject({ class: 'DecalRoad', name: 'r', material: 'road_invisible', overObjects: true, drivability: 1, nodes: [[1, 1, 5, 6], [3, 1, 5, 6]] });
  pk.addForest({ type: 't', pos: [1, 1, 5], rotationMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1 });
  pk.holdTerrainBlock({ class: 'TerrainBlock', name: 'theTerrain', __parent: 'level_objects', squareSize: 0.1, maxHeight: 1 });
  pk.addGroundCover({ class: 'GroundCover', name: 'mapng_grass_cover', maxElements: 5000, Types: [{ layer: 'Grass' }] });
  const blk = pk.block();
  assert.equal(blk.terrainBlock.squareSize, 2);
  assert.equal(blk.terrainBlock.position[2], blk.enc.zBase);
  const { manifest } = await pk.finish();
  assert.equal(manifest.ground.cells.length, 4);
  assert.deepEqual(manifest.groundCover.map((g) => g.name), ['mapng_grass_cover']);
  assert.ok(files.has('levels/lv/stream/ground/g_1_1.bin'));
  assert.equal(manifest.ground.blockPx, 1024);
  const key = Object.keys(manifest.objects.cells).find((k) => manifest.objects.cells[k].o);
  const lines = files.get(`levels/lv/stream/objects/o_${key}.ndjson`).trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((o) => o.__k).sort(), ['ground', 'road']);
  const nav = lines.find(o => o.name === 'r');
  assert.equal(nav.__navOnly, true);
  assert.equal(nav.drivability, 1);
  assert.equal(nav.nodes.length, 2);
  assert.deepEqual(lines.find((o) => o.__k === 'ground').__b, [-8, -8, 0, 8, 8, 1]);
  assert.ok([...files.keys()].some((p) => /stream\/forest\/f_.*\.ndjson$/.test(p)));
  // the start block's heights decode to the cells' (7 - 2 = 5 m)
  const v = new DataView(blk.ter.buffer); const n = v.getUint32(1, true);
  const gx = 0 - blk.gx0; const j = blk.gy0 + n - 1 - 7;     // global (0, 7): the level's SW sample
  const q = v.getUint16(5 + 2 * (j * n + gx), true);
  assert.ok(Math.abs(blk.enc.zBase + (q * blk.enc.maxHeight) / 65536 - 5) < 0.01);
});

test('a streamed merge keeps the level-wide objects in the scene and sends the rest to the stream', async () => {
  const chunk = async (key, objects, spawn) => {
    const z = new JSZip();
    const L = `lv_c${key}`;
    z.file(`levels/${L}/main/MissionGroup/level_objects/items.level.json`, objects.map((o) => JSON.stringify(o)).join('\n'));
    z.file(`levels/${L}/signals.json`, JSON.stringify({ instances: [{ name: 'head', id: 3, controllerId: 2, pos: [0,0,0] }], controllers: [{ id: 2, name: 'go' }] }));
    if (spawn) z.file(`levels/${L}/main/MissionGroup/PlayerDropPoints/items.level.json`, JSON.stringify({ class: 'SpawnSphere', name: 'spawn', position: [0, 0, 1] }));
    z.file(`levels/${L}/forest/t.forest4.json`, JSON.stringify({ type: 't', pos: [1, 2, 3], rotationMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1 }));
    z.file(`levels/${L}/art/terrains/terrain.ter`, new Uint8Array([9]));
    z.file(`levels/${L}/map_assets/custom_assets/ground/ground_0_0.dae`, '<float_array id="Mesh1-position-array">-4 -4 0 4 4 1</float_array>');
    return z;
  };
  const out = new JSZip();
  const merger = createChunkMerger({ put: (p, d) => { out.file(p, d); }, has: (p) => !!out.file(p) }, 'lv', { stream: { W: 8, H: 8, mpp: 1, cellPx: 4 } });
  const tb = { class: 'TerrainBlock', name: 'theTerrain', __parent: 'level_objects', squareSize: 0.1, maxHeight: 1, terrainFile: '/levels/lv/art/terrains/terrain.ter' };
  const ground = { class: 'TSStatic', name: 'ground_0_0', __parent: 'level_objects', shapeName: '/levels/lv_c0_0/map_assets/custom_assets/ground/ground_0_0.dae', position: [0, 0, 0] };
  const road = { class: 'DecalRoad', name: 'r', __parent: 'level_objects', material: 'm', nodes: [[0, 0, 0, 4], [3, 0, 0, 4]] };
  const cover = { class: 'GroundCover', name: 'mapng_grass_cover', __parent: 'level_objects', maxElements: 9000, Types: [{ layer: 'Grass' }] };
  await merger.add({ zip: await chunk('0_0', [tb, ground, road, cover], true), key: '0_0', levelName: 'lv_c0_0', offsetM: { x: 0, y: 0 }, minHeight: 0,
    ground: { heights: new Float32Array(64).fill(2), layers: null, materials: ['DefaultMaterial'], chunk: { key: '0_0', x0: 0, y0: 0, size: 8, core: [0, 0, 8, 8] } } });
  await merger.finish();
  const items = (p) => (out.file(p) ? out.file(p).async('string') : '');
  assert.equal(out.file('levels/lv/signals.json'), null);
  const signals = JSON.parse(await items('levels/lv/stream/signals.json'));
  assert.equal(signals.instances[0].name, 'head_c0_0');
  const scene = await items('levels/lv/main/MissionGroup/level_objects/items.level.json');
  const classes = scene.split('\n').filter(Boolean).map((l) => JSON.parse(l).class);
  assert.deepEqual(classes.sort(), ['GroundCover', 'TerrainBlock']);
  const gc = scene.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((o) => o.class === 'GroundCover');
  assert.equal(gc.useNewPlacementGpu, '0');
  const t = scene.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((o) => o.class === 'TerrainBlock');
  assert.equal(t.squareSize, 1); assert.ok(t.maxHeight >= 16);
  const man = JSON.parse(await out.file('levels/lv/stream/' + STREAMER_MANIFEST).async('string'));
  assert.deepEqual(man.radii.bridge, { load: 800, collide: 800 });
  assert.equal(man.counts.objects, 2); assert.equal(man.counts.forest, 1);
  assert.deepEqual(man.spawn, [0, 0, 1]);
  assert.deepEqual(man.groundCover.map((g) => g.name), ['mapng_grass_cover']);
  assert.equal(out.file('levels/lv/forest/t.forest4.json'), null);
  const ter = await out.file('levels/lv/art/terrains/terrain.ter').async('uint8array');
  assert.equal(new DataView(ter.buffer).getUint32(1, true), man.ground.blockPx);
  assert.equal(out.file('levels/lv/stream/manifest.json'), null, 'legacy streamers must ignore this level');
  for (const [name, source] of Object.entries(STREAMER_FILES)) assert.equal(await items(name), source);
});

test('the streamer files a streamed level carries are what beamng/mapng_streamer holds', async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/streaming/buildStreamerMod.mjs', import.meta.url)), '--check'], { stdio: 'pipe' });
  const { bundledStreamer, streamerSources } = await import('../scripts/streaming/buildStreamerMod.mjs');
  const files = streamerSources();
  const other = bundledStreamer(files.map((f) => f.path.endsWith('/streamcore.lua') ? { ...f, text: f.text + '\n' } : f));
  assert.notEqual(STREAMER_MANIFEST, other.manifest);
  const id = STREAMER_MANIFEST.match(/^manifest-([a-f0-9]{12})\.json$/)[1];
  const name = 'mapng' + id;
  const src = STREAMER_FILES['lua/ge/extensions/' + name + '/streamer.lua'];
  assert.ok(src.includes('/stream/' + STREAMER_MANIFEST));
  assert.ok(!src.includes('/stream/manifest.json'));
  for (const mod of ['gcpace', 'streamcore']) {
    assert.ok(src.includes("require('" + name + '/' + mod + "')"));
    assert.ok(STREAMER_FILES['lua/ge/extensions/' + name + '/' + mod + '.lua']);
  }
  assert.ok(STREAMER_FILES['scripts/' + name + '_streamer/modScript.lua'].includes("setExtensionUnloadMode('" + name + "_streamer', 'manual')"));
  for (const path of Object.keys(STREAMER_FILES)) assert.ok(!other.files[path]);
});
