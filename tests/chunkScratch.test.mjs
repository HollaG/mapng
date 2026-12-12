import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { createChunkScratch } from '../desktop/runner/chunkScratch.mjs';
import { createChunkMerger, mergeChunks } from '../services/chunkMerge.js';
import { createZipStreamWriter, memorySink } from '../services/zipStreamWriter.js';

function staging(t, signal) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mapng-chunk-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const dir = path.join(directory, 'scene');
  return { dir, scratch: createChunkScratch(dir, signal) };
}

function fixture() {
  return Array.from({ length: 3 }, (_, i) => {
    const key = `${i}_0`; const levelName = `level_c${key}`; const zip = new JSZip();
    const file = (name, text) => zip.file(`levels/${levelName}/${name}`, text);
    const road = (name, y, z, nodes, oneWay = false) => ({
      class: 'DecalRoad', name, material: 'asphalt', oneWay, position: [nodes[0], y, z],
      nodes: nodes.map((x) => [x, y, z, 6]),
    });
    const objects = [
      { class: 'SimGroup', name: 'roads' },
      road('street', 0, 0, [0, 5, 10], true),
      road('flyover', 0, 8, [10, 5, 0]),
      { class: 'TSStatic', name: 'building', position: [3, 4, 5], shapeName: `levels/${levelName}/models/house.dae` },
    ];
    file('main/MissionGroup/items.level.json', objects.map(JSON.stringify).join('\n'));
    file('forest/forest.forest4.json', JSON.stringify({ internalName: 'chêne', pos: [1, 2, 3] }) + '\n');
    file('main.decals.json', JSON.stringify({ header: { v: 1 }, instances: { road: [[0, 0, 0, 4, 5, 6]], empty: [] } }));
    file('city.sites.json', JSON.stringify({ zones: [{ name: 'city', vertices: [[0, 0, 0]] }], parkingSpots: Array.from({ length: 1001 }, (_, j) => ({ name: `spot${j}`, pos: [1, 2, 3] })) }));
    file('signals.json', JSON.stringify({ instances: [{ id: 1, controllerId: 2, pos: [1, 2, 3] }], controllers: [{ id: 2 }] }));
    file('mapng_probes.json', JSON.stringify({ probes: [{ x: 1, y: 2, z: 3 }], lines: [] }));
    file('models/materials.json', '{"model":{"name":"material"}}');
    file('models/house.dae', `<model>levels/${levelName}/models/house.dae</model>`);
    file('info.json', '{"title":"Level"}');
    return { zip, key, levelName, offsetM: { x: i * 10, y: 0 }, minHeight: 0 };
  });
}

test('disk-staged level matches the in-memory scene, including chained road joins and parking cap', async (t) => {
  const { scratch, dir } = staging(t);
  const chunks = fixture();
  const expected = await mergeChunks(JSZip, chunks, 'level');
  const memory = memorySink();
  const writer = createZipStreamWriter(memory);
  const merger = createChunkMerger({
    put: writer.add, has: writer.has,
    putStream: (p, parts) => scratch.writeEntry(writer, p, parts),
  }, 'level', { scratch });
  for (const chunk of chunks) await merger.add(chunk);
  await merger.finish();
  await writer.finish();
  const actual = await JSZip.loadAsync(await memory.blob().arrayBuffer(), { checkCRC32: true });
  const files = (zip) => Object.keys(zip.files).filter((p) => !zip.files[p].dir).sort();
  assert.deepEqual(files(actual), files(expected));
  for (const name of files(expected)) {
    const a = await actual.file(name).async('string');
    const b = await expected.file(name).async('string');
    if (name.endsWith('.json') && !/\.(level|forest4)\.json$/.test(name)) {
      assert.deepEqual(JSON.parse(a), JSON.parse(b), name);
    } else {
      assert.equal(a, b, name);
    }
  }
  assert.ok(scratch.stats().peakBytes > 64 * 1024);
  scratch.cleanup();
  assert.equal(fs.existsSync(dir), false);
});

test('aborting a staged entry stops compression and removes the temporary compressed file', async (t) => {
  const controller = new AbortController();
  const { scratch, dir } = staging(t, controller.signal);
  const writer = createZipStreamWriter(memorySink());
  async function* parts() {
    yield '𐍈'.repeat(128 * 1024);
    controller.abort();
    yield 'aborted';
  }
  await assert.rejects(scratch.writeEntry(writer, 'entry', parts()), { name: 'AbortError' });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a failed ZIP write discards the temporary compressed entry', async (t) => {
  const { scratch, dir } = staging(t);
  const error = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  const writer = createZipStreamWriter({ write() { throw error; } });
  await assert.rejects(scratch.writeEntry(writer, 'entry', ['some scene data']), { code: 'ENOSPC' });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('staged roads: only roads meeting another chunk\'s road end are opened for the join, even far from a seam', async (t) => {
  const { scratch } = staging(t);
  const chunks = fixture();
  for (const c of chunks) {
    const name = `levels/${c.levelName}/main/MissionGroup/items.level.json`;
    const text = await c.zip.file(name).async('string');
    // (an inner road of each chunk, meeting nothing; and chunk 0's road running 3 m into chunk 1's ground, where
    // chunk 1's own road begins: a road a chunk built past its core, 248 m in, seen in a 49 km level)
    const extra = [{ class: 'DecalRoad', name: 'lane', material: 'asphalt', position: [5, 20, 0], nodes: [[5, 20, 0, 4], [5.5, 20, 0, 4]] }];
    if (c.key === '0_0') extra.push({ class: 'DecalRoad', name: 'stray', material: 'gravel', position: [9, 40, 0], nodes: [[9, 40, 0, 3], [13, 40, 0, 3]] });
    if (c.key === '1_0') extra.push({ class: 'DecalRoad', name: 'stray', material: 'gravel', position: [3, 40, 0], nodes: [[3, 40, 0, 3], [8, 40, 0, 3]] });
    c.zip.file(name, `${text}\n${extra.map((o) => JSON.stringify(o)).join('\n')}`);
  }
  const expected = await mergeChunks(JSZip, chunks, 'level');
  const memory = memorySink();
  const writer = createZipStreamWriter(memory);
  const logs = [];
  const merger = createChunkMerger({
    put: writer.add, has: writer.has,
    putStream: (p, parts) => scratch.writeEntry(writer, p, parts),
  }, 'level', { scratch, log: (l) => logs.push(l) });
  for (const chunk of chunks) await merger.add(chunk);
  await merger.finish();
  await writer.finish();
  const actual = await JSZip.loadAsync(await memory.blob().arrayBuffer());
  const items = 'levels/level/main/MissionGroup/items.level.json';
  const lines = async (zip) => (await zip.file(items).async('string')).split('\n').filter(Boolean).map((l) => JSON.parse(l)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const got = await lines(actual);
  assert.deepEqual(got, await lines(expected));
  // (the stray pieces became one road: 9..13 then 13..18 in level metres)
  const strays = got.filter((o) => String(o.name).startsWith('stray'));
  assert.equal(strays.length, 1);
  assert.deepEqual([strays[0].nodes[0][0], strays[0].nodes.at(-1)[0]], [9, 18]);
  // (8 roads that meet another chunk's: the 6 cut streets and the 2 strays; the 3 inner lanes were never opened)
  assert.ok(logs.some((l) => /roads: 8 road piece\(s\) looked at \(those with an end at another chunk's road end, of 11 in all/.test(l)), logs.filter((l) => /roads:/.test(l)).join('\n'));
  scratch.cleanup();
});

test('a real chunked export: a road cut at the core edge by the chunk exporter\'s own test is joined back across the seam', async (t) => {
  const { exportChunked } = await import('../services/chunkedExport.js');
  const { levelLattice, chunkLayout } = await import('../services/chunkLayout.js');
  const { cutNodesTo } = await import('../services/beamngLevelFiles.js');
  const { scratch } = staging(t);
  const W = 12; const H = 6; const mpp = 2; const size = 8; const overlap = 2; const center = { lat: 1.35, lng: 103.8 };
  const L = levelLattice(center, mpp, W, H);
  const chunks = chunkLayout([[0, 0, W, H]], W, H, { size, overlap });
  const memory = memorySink();
  const writer = createZipStreamWriter(memory);
  const logs = [];
  let k = 0;
  await exportChunked({
    JSZip, footprint: [[0, 0, W, H]], W, H, center, mpp, size, overlap, levelName: 'seam',
    sink: { put: writer.add, has: writer.has, putStream: (p, parts) => scratch.writeEntry(writer, p, parts) }, scratch,
    log: (l) => logs.push(l),
    generateChunk: async (c) => ({ width: c.size, processingMetersPerPixel: mpp }),
    exportChunk: async (terrain, _center, opts) => {
      const c = chunks[k++];
      // (the chunk's own test, as services/beamngStageSetup.js builds it)
      const [a, b, cc, d] = opts.chunkCore; const N = terrain.width; const sq = terrain.processingMetersPerPixel;
      const owns = (x, y) => { const px = x / sq + N / 2; const py = N / 2 - y / sq; return px >= a && px < cc && py >= b && py < d; };
      // (one east-west street across the seam, ending well inside both chunks, in this chunk's own metres)
      const off = L.chunkOffsetM(c);
      const nodes = []; for (let x = -7; x <= 7; x += 0.5) nodes.push([x - off.x, 1 - off.y, 0, 6]);
      const pieces = cutNodesTo(nodes, owns);
      const zip = new JSZip();
      zip.file(`levels/${opts.levelName}/main/items.level.json`, pieces.map((n, i) => JSON.stringify({ class: 'DecalRoad', name: `street~${i}_c${c.key}`, material: 'asphalt', position: n[0].slice(0, 3), nodes: n })).join('\n'));
      return { entries: zip, finalMinHeight: 0, finalHeights: new Float32Array(c.size * c.size) };
    },
  });
  await writer.finish();
  assert.equal(chunks.length, 2);
  assert.ok(logs.some((l) => /roads: 2 road piece\(s\) looked at .*; 1 pair\(s\) cut at a seam joined back into one road/.test(l)), logs.filter((l) => /roads:/.test(l)).join('\n'));
  scratch.cleanup();
});

test('staged roads: offsets into the staged geometry past 4 GiB are kept whole (a 32-bit offset wraps and reads another road)', async (t) => {
  const { createChunkSceneStaging } = await import('../services/chunkSceneStaging.js');
  const { scratch } = staging(t);
  // (the geometry file as if 4 GiB were staged before these roads: every offset shifted past 2^32, and back on reading)
  const SHIFT = 2 ** 32 + 7;
  const far = {
    ...scratch,
    append: (key, text) => { const r = scratch.append(key, text); return key === 'road geometry' ? { ...r, offset: r.offset + SHIFT } : r; },
    read: (ref) => scratch.read(ref.offset >= SHIFT ? { ...ref, offset: ref.offset - SHIFT } : ref),
  };
  const out = new Map();
  const staged = createChunkSceneStaging(far, async (p, parts) => { let s = ''; for await (const x of parts) s += x; out.set(p, s); });
  const road = (name, x0, x1) => ({ class: 'DecalRoad', name, material: 'm', nodes: [[x0, 0, 0, 5], [x1, 0, 0, 5]] });
  staged.addItems('items.level.json', [road('a_c0_0', 0, 10), road('stray_c0_0', 50, 60)], true);
  staged.addItems('items.level.json', [road('a_c1_0', 10, 20)], true);
  const roads = staged.roads();
  assert.deepEqual(roads.map((r) => r.o.name).sort(), ['a_c0_0', 'a_c1_0']);
  const { joinSeamRoads } = await import('../services/chunkMerge.js');
  const { removed, joins } = joinSeamRoads(roads, undefined, undefined, staged.roadGeometry);
  assert.equal(joins, 1);
  await staged.writeScene('lvl', removed);
  const lines = out.get('items.level.json').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((o) => [o.name, o.nodes[0][0], o.nodes.at(-1)[0]]).sort(), [['a_c0_0', 0, 20], ['stray_c0_0', 50, 60]]);
});

test('streamed scene: folders left empty by the stream are dropped, folders that hold something stay', async () => {
  const { liveGroups } = await import('../services/chunkSceneStaging.js');
  const root = 'levels/l/main/items.level.json';
  const mg = 'levels/l/main/MissionGroup/items.level.json';
  const files = new Map([
    [root, { groups: new Set(['MissionGroup']), solid: 0 }],
    [mg, { groups: new Set(['level_objects', 'Decal_Roads', 'tunnels']), solid: 0 }],
    ['levels/l/main/MissionGroup/level_objects/items.level.json', { groups: new Set(), solid: 3 }],
    ['levels/l/main/MissionGroup/Decal_Roads/items.level.json', { groups: new Set(['road_1', 'road_2']), solid: 0 }],
    ['levels/l/main/MissionGroup/Decal_Roads/road_1/items.level.json', { groups: new Set(), solid: 0 }],
    ['levels/l/main/MissionGroup/tunnels/items.level.json', { groups: new Set(['t1']), solid: 0 }],
  ]);
  const { liveFiles, deadGroups, dropped } = liveGroups(files);
  assert.deepEqual([...liveFiles].sort(), [mg, 'levels/l/main/MissionGroup/level_objects/items.level.json', root].sort());
  assert.ok(deadGroups.has(`${mg}\nDecal_Roads`) && deadGroups.has(`${mg}\ntunnels`) && !deadGroups.has(`${mg}\nlevel_objects`));
  assert.equal(dropped, 5);   // Decal_Roads, road_1, road_2, tunnels, t1
});

test('streamed scene: writeScene drops the empty folders and still sends their roads to the stream', async (t) => {
  const { createChunkSceneStaging } = await import('../services/chunkSceneStaging.js');
  const { scratch } = staging(t);
  const out = new Map();
  const staged = createChunkSceneStaging(scratch, async (p, parts) => { let s = ''; for await (const x of parts) s += x; out.set(p, s); });
  const mg = 'levels/l/main/MissionGroup/items.level.json';
  staged.addItems('levels/l/main/items.level.json', [{ class: 'SimGroup', name: 'MissionGroup' }], true);
  staged.addItems(mg, [{ class: 'SimGroup', name: 'sky' }, { class: 'SimGroup', name: 'roads' }], true);
  staged.addItems('levels/l/main/MissionGroup/sky/items.level.json', [{ class: 'ScatterSky', name: 'sun' }], true);
  staged.addItems('levels/l/main/MissionGroup/roads/items.level.json', [{ class: 'DecalRoad', name: 'r_c0_0', material: 'm', nodes: [[0, 0, 0, 5], [9, 0, 0, 5]] }], true);
  staged.roads();
  const diverted = [];
  const dropped = await staged.writeScene('l', new Set(), (o) => diverted.push(o.name));
  assert.equal(dropped, 1);
  assert.deepEqual(diverted, ['r_c0_0']);
  assert.ok(!out.has('levels/l/main/MissionGroup/roads/items.level.json'));
  assert.deepEqual(out.get(mg).split('\n').filter(Boolean).map((l) => JSON.parse(l).name), ['sky']);
  assert.ok(out.has('levels/l/main/MissionGroup/sky/items.level.json'));
});
