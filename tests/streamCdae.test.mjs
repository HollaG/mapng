import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import JSZip from 'jszip';
import { compileTile, compileInfrastructure } from '../services/streamCdae.js';
import { readTile } from '../scripts/streaming/readTile.mjs';
import { generateBridgeDAEs, getBridgeMaterialDefs } from '../services/beamngStructureModels.js';
import { deckEnd } from '../services/streamMarkings.js';
import { decksFromSolver } from '../services/structures/adapters.js';
import { describeScene, writeDae } from '../services/daeWorker.js';
import { buildingTileScene } from '../services/buildingTiles.js';
import { createChunkMerger } from '../services/chunkMerge.js';
import { createStreamPackager } from '../services/streamPackage.js';
import { createChunkScratch } from '../desktop/runner/chunkScratch.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('ground paint crosses tile and ground cell seams with continuous UVs and no collision', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mapng-markings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const scratch of [null, createChunkScratch(join(dir, 'scratch'))]) {
    const files = new Map();
    const pk = createStreamPackager({ put: (path, data) => files.set(path, data), levelName: 'sim',
      W: 16, H: 16, mpp: 1, cellPx: 8, scratch });
    const heights = Float32Array.from({ length: 256 }, (_, i) => 1 + (i % 16) / 10);
    await pk.addGround({ heights, chunk: { key: '0_0', x0: 0, y0: 0, size: 16, core: [0, 0, 16, 16] } });
    pk.setSpawn([0, 0, 2]);
    const paint = { class: 'DecalRoad', material: 'm_line_white_discontinue', textureLength: 4,
      nodes: [[-4, 1, 0, 0.2], [4, 1, 0, 0.2]], overObjects: false };
    pk.addObject(paint);
    pk.addObject({ ...paint, overObjects: true });
    pk.addObject({ ...paint, drivability: 1 });
    pk.addObject({ ...paint, material: 'road_asphalt_2lane', overObjects: true });
    pk.addObject({ ...paint, nodes: [[30, 0, 0, 1], [40, 0, 0, 1]] });
    const { manifest } = await pk.finish();
    const objects = [...files].filter(([p]) => p.endsWith('.ndjson')).flatMap(([, data]) => data.trim().split('\n').map(JSON.parse));
    assert.equal(manifest.counts.objects, 6);
    assert.equal(objects.filter(o => o.class === 'DecalRoad').length, 4);
    const shapes = objects.filter(o => o.class === 'TSStatic').sort((a, b) => a.position[0] - b.position[0]);
    assert.equal(shapes.length, 2);
    for (const [index, o] of shapes.entries()) {
      assert.equal(o.collisionType, 'None');
      assert.equal(o.__k, 'road');
      const tile = readTile(files.get(o.shapeName.slice(1)));
      assert.deepEqual(tile.materials, [paint.material]);
      assert.equal(tile.meshes.length, 1);
      const { positions, uv, normals } = tile.meshes[0];
      assert.equal(uv[1], index);
      assert.equal(uv.at(-1), index + 1);
      for (let i = 0; i < positions.length; i += 3) {
        assert.ok(Math.abs(positions[i + 2] - (1.82 + (positions[i] + o.position[0]) / 10)) < 0.001);
        assert.ok(normals[i + 2] > 0.99);
      }
    }
  }
});

function triangle(name) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 2, 0, 0, 0, 3, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1], 3));
  g.setIndex([0, 1, 2]);
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ name }));
}

test('asphalt follows the cross-slope under the paint and keeps the AI centre lines', async () => {
  const files = new Map();
  const pk = createStreamPackager({ put: (path, data) => files.set(path, data),
    levelName: 'sim', W: 16, H: 16, mpp: 1, cellPx: 8 });
  pk.setSpawn([0, 0, 2]);
  const heights = Float32Array.from({ length: 256 }, (_, i) => Math.abs(7 - Math.floor(i / 16)) / 4);
  await pk.addGround({ heights, chunk: { key: '0_0', x0: 0, y0: 0, size: 16, core: [0, 0, 16, 16] } });
  const road = { class: 'DecalRoad', material: 'road_asphalt_2lane', textureLength: 4, drivability: 1,
    nodes: [[-4, 0, 0, 4], [4, 0, 0, 4]], overObjects: false };
  pk.addObject(road);
  pk.addObject({ ...road, material: 'road_invisible' });
  pk.addObject({ ...road, overObjects: true });
  await pk.finish();
  const records = [...files].filter(([p]) => p.endsWith('.ndjson')).flatMap(([, data]) => data.trim().split('\n').map(JSON.parse));
  assert.equal(records.filter(o => o.__navOnly).length, 2);
  assert.equal(records.filter(o => o.overObjects && !o.__navOnly).length, 1);
  const meshes = records.filter(o => o.class === 'TSStatic');
  assert.equal(meshes.length, 2);
  const mat = JSON.parse(files.get('levels/sim/stream/asphalt/main.materials.json')).mapng_stream_asphalt;
  assert.equal(mat.translucent, false);
  let area = 0;
  for (const o of meshes) {
    assert.equal(o.collisionType, 'None');
    const t = readTile(files.get(o.shapeName.slice(1)));
    assert.deepEqual(t.materials, [mat.mapTo]);
    const { positions: p, indices: idx } = t.meshes[0];
    for (let i = 0; i < p.length; i += 3) assert.ok(Math.abs(p[i + 2] - Math.abs(p[i + 1]) / 4 - 0.003) < 0.0001);
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = idx.slice(i, i + 3).map(n => n * 3);
      area += ((p[c] - p[a]) * (p[b + 1] - p[a + 1]) - (p[c + 1] - p[a + 1]) * (p[b] - p[a])) / 2;
    }
  }
  assert.equal(area, 32);
});

test('solver decks inherit asphalt from the matching road segment, including segment zero', () => {
  const edges = [8, 0, 3].map(seg => ({ seg, x: [0, 10], y: [0, 0], s: [0, 10], half: 4 }));
  const segments = edges.map((_, edge) => ({ edge, kind: 'deck', i0: 0, i1: 1 }));
  const graph = { edges, classes: { segments }, profile: { z: edges.map(() => [5, 5]) } };
  const roads = [{ __items: [{ __owner: 0, material: 'road_asphalt_2lane' }, { __owner: 8, material: 'road_invisible' }] }];
  assert.deepEqual(decksFromSolver(graph, roads).map(d => d.parts[0].asphalt), [false, true, false]);
});

test('only streamed asphalt decks change surface, keeping the concrete structure and collision geometry', async () => {
  const xy = Array.from({ length: 11 }, (_, i) => [i * 2, 0]);
  const part = { xy, z: xy.map(() => 10), half: 5, asphalt: true };
  async function build(streamed, overrides = {}) {
    const [span] = await generateBridgeDAEs([{ parts: [{ ...part, ...overrides }] }], () => 0, [], [], [], { streamed });
    const decode = data => readTile(compileInfrastructure(data)[0].data);
    assert.equal(decode(await span.data.text()).materials[0], 'mapng_bridge_concrete');
    return decode(await span.deckData.text());
  }
  const regular = await build(false);
  const asphalt = await build(true);
  assert.equal(regular.materials[0], 'mapng_bridge_concrete');
  assert.equal(asphalt.materials[0], 'mapng_bridge_asphalt');
  assert.equal(getBridgeMaterialDefs(true)[asphalt.materials[0]].mapTo, asphalt.materials[0]);
  assert.equal(getBridgeMaterialDefs()[asphalt.materials[0]], undefined);
  assert.deepEqual(asphalt.meshes, regular.meshes);
  assert.equal((await build(true, { rail: true })).materials[0], 'mapng_bridge_concrete');
  assert.equal((await build(true, { asphalt: false })).materials[0], 'mapng_bridge_concrete');
  assert.equal((await build(true, { osm: { highway: 'track' } })).materials[0], 'mapng_bridge_dirt');
});

test('streamed bridge paint follows the matching stacked span and keeps incomplete or drivable lines live', async () => {
  const xy = Array.from({ length: 11 }, (_, i) => [i * 2, 0]);
  const part = { xy, z: xy.map(([x]) => 5 + x / 10), half: 4, asphalt: true };
  const [deck] = await generateBridgeDAEs([{ parts: [part] }], () => 0, [], [], [], { streamed: true });
  const zip = new JSZip(), out = new JSZip(), records = [];
  for (const i of [0, 1]) {
    const path = 'levels/lv_c0_0/map_assets/custom_assets/bridges/bridge_b00' + i + '_deck.dae';
    zip.file(path, await deck.deckData.text());
    const position = [...deck.origin];
    position[2] += 8 * i;
    records.push({ class: 'TSStatic', name: 'bridge_' + i, position, shapeName: '/' + path });
  }
  const paint = { class: 'DecalRoad', material: 'm_line_white', overObjects: true, textureLength: 4,
    nodes: [[2, 0, 13.22, 0.15], [18, 0, 14.82, 0.15]] };
  records.push({ ...paint, name: 'upper' }, { ...paint, name: 'drive', drivability: 1 },
    { ...paint, name: 'partial', nodes: [paint.nodes[0], [24, 0, 15.42, 0.15]] },
    { ...paint, name: 'between', nodes: paint.nodes.map(([x,y,z,w]) => [x,y,z-4,w]) });
  const road = Array.from({ length: 15 }, (_, i) => {
    const x = 2 * i - 4;
    return [x, 0, 13.02 + x / 10, 6];
  });
  records.push({ ...paint, material: 'road_asphalt_2lane', name: 'surface', drivability: 1, nodes: road });
  zip.file('levels/lv_c0_0/main/MissionGroup/items.level.json', records.map(o => JSON.stringify(o)).join('\n'));
  const merger = createChunkMerger({ put: (p,d) => out.file(p,d), has: p => !!out.file(p) }, 'lv',
    { refMinHeight: 0, stream: { W: 64, H: 64, mpp: 1, cellPx: 8 } });
  await merger.add({ zip, key: '0_0', levelName: 'lv_c0_0', offsetM: { x: -10, y: 6 }, minHeight: 3,
    ground: { heights: new Float32Array(4096), materials: ['DefaultMaterial'], chunk: { key: '0_0', x0: 0, y0: 0, size: 64, core: [0,0,64,64] } } });
  await merger.finish();
  const rows = (await out.file(/\/objects\/o_.*ndjson/)[0].async('string')).trim().split('\n').map(JSON.parse);
  const decals = rows.filter(o => o.class === 'DecalRoad');
  assert.deepEqual(decals.filter(o => o.material === paint.material).map(o => o.name).sort(), ['between_c0_0', 'drive_c0_0', 'partial_c0_0']);
  const nav = decals.find(o => o.__navOnly);
  assert.equal(nav.nodes.length, road.length);
  assert.equal(nav.drivability, 1);
  const ends = decals.filter(o => o.material === 'road_asphalt_2lane' && !o.__navOnly);
  assert.deepEqual(ends.map(o => o.nodes.map(n => n[0])), [[-14, -12, -10], [10, 12, 14]]);
  assert.ok(ends.every(o => o.drivability < 0 && o.overObjects));
  const tiles = rows.filter(o => o.shapeName?.includes('/markings/'));
  assert.equal(tiles.length, 2);
  for (const tile of tiles) {
    assert.equal(tile.collisionType, 'None');
    const t = readTile(await out.file(tile.shapeName.slice(1)).async('uint8array'));
    assert.deepEqual(t.materials, ['m_line_white']);
    const p = t.meshes[0].positions;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i] + tile.position[0];
      assert.ok(Math.abs(p[i+2] - (17.02 + x / 10)) < 0.001);
    }
  }
});

test('bridge parts preserve material groups, deck collision and local position', async () => {
  const root = new THREE.Group();
  for (const name of ['bridge_deck', 'Colmesh-1']) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([50,0,1, 52,0,1, 50,2,1, -50,0,1, -48,0,1, -50,2,1], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 0,1, 0,0, 1,0, 0,1], 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: 'concrete' }));
    mesh.name = name;
    root.add(mesh);
  }
  const text = await writeDae(describeScene(root)).text();
  const parts = compileInfrastructure(text, 1);
  assert.equal(parts.length, 2);
  for (const [i, part] of parts.entries()) {
    const t = readTile(part.data);
    const x = i ? 50 : -50;
    assert.deepEqual(t.bounds, [x, 0, 1, x + 2, 2, 1]);
    assert.deepEqual(t.materials, ['concrete', 'concrete']);
    assert.deepEqual(t.meshes[0].positions, t.meshes[2].positions);
    assert.equal(t.meshes[0].indices.length, 3);
  }
});

test('oversized buildings split only the close detail and keep one collision mesh', async () => {
  const wall = triangle('wall');
  const count = 65538;
  const geo = wall.geometry;
  for (const attr of Object.values(geo.attributes)) {
    const values = new Float32Array(count * attr.itemSize);
    for (let offset = 0; offset < values.length; offset += attr.array.length) values.set(attr.array, offset);
    attr.array = values;
    attr.count = count;
  }
  geo.setIndex(Array.from({ length: count }, (_, i) => i));
  for (let i = 0; i < count; i++) geo.attributes.position.setZ(i, Math.floor(i / 3));
  const { root, meta } = buildingTileScene({ origin: [0, 0], full: [wall], lite: [triangle('far')] });
  const text = await writeDae(describeScene(root)).text();
  const tile = compileTile(text);
  const t = readTile(tile.data);
  assert.equal(tile.splitMeshes, 2);
  assert.equal(new Set(t.header.objectNames).size, 4);
  assert.deepEqual([t.details[3], t.details[16], t.details[29]], [meta.fullPx, 2, -1]);
  assert.deepEqual(t.meshes.map(m => m?.indices.length), [65535, 3, undefined, 3, undefined, undefined, 3]);
  assert.deepEqual(t.materials, ['wall', 'wall', 'far', 'osm_object']);
  assert.deepEqual([...t.meshes[1].indices], [2, 1, 0]);
  assert.equal(t.meshes[1].positions[8], 21845);
  assert.throws(() => compileTile(text.replace('65536 65537', '65536 65538')), /index/);
});

test('a close-only building keeps its own cutoff without adding distant geometry or collision', async () => {
  const { root, meta } = buildingTileScene({ origin: [0, 0], full: [triangle('wall')], lite: [] }, { cloneLite: false });
  const text = await writeDae(describeScene(root)).text();
  const t = readTile(compileTile(text).data);
  assert.deepEqual([t.size, t.level, t.details[3]], [meta.fullPx, 0, meta.fullPx]);
  assert.deepEqual(t.header.objectNames, ['blda']);
  assert.equal(t.meshes.length, 1);
  assert.throws(() => compileTile(text.replaceAll('blda' + meta.fullPx, 'ground_a')), /missing visible or collision/);
});

test('a compiled building preserves both visible details, winding, colors and collision', async () => {
  const { root, meta } = buildingTileScene({ origin: [0, 0], full: [triangle('wall')], lite: [triangle('far')] });
  const text = await writeDae(describeScene(root)).text();
  const t = readTile(Buffer.from(compileTile(text).data));
  assert.deepEqual(t.bounds, [0, 0, 0, 2, 3, 0]);
  assert.deepEqual(t.header.objectNames, ['blda', 'litea', 'Colmesh']);
  assert.deepEqual([t.details[3], t.details[16], t.details[29]], [meta.fullPx, 2, -1]);
  assert.deepEqual(t.materials, ['wall', 'far', 'osm_object']);
  assert.deepEqual(t.meshes.map(Boolean), [true, false, true, false, false, true]);
  assert.deepEqual([...t.meshes[0].colors.slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...t.meshes[0].uv], [0, 1, 1, 1, 0, 0]);
  for (const m of t.meshes.filter(Boolean)) {
    assert.deepEqual([...m.indices], [2, 1, 0]);
    assert.equal(m.normals[2], 1);
    assert.ok(m.tangents.every(Number.isFinite));
  }
  assert.throws(() => compileTile(text.replace('<p>0 1 2', '<p>0 1 3')), /index/);
});

test('streamed tiles use final chunk materials and bounds, with per-file fallback in either file order', async () => {
  const root = new THREE.Group();
  for (const name of ['ground_a', 'Colmesh-1']) {
    const mesh = triangle('mapng_ground_Test');
    mesh.name = name;
    root.add(mesh);
  }
  const text = await writeDae(describeScene(root)).text();
  for (const sceneFirst of [false, true]) {
    const zip = new JSZip(); const out = new JSZip();
    const base = 'levels/lv_c0_0/map_assets/custom_assets/ground/ground_';
    const records = [0, 1].map(i => ({ class: 'TSStatic', name: 'ground_' + i, position: [0, 0, 0], shapeName: '/' + base + i + '.dae' }));
    const rail = 'levels/lv_c0_0/map_assets/custom_assets/railways/track_';
    for (const i of [0, 1]) records.push({ class: 'TSStatic', name: 'railway_' + i, position: [0, 0, 0], shapeName: '/' + rail + i + '.dae' });
    const scene = () => zip.file('levels/lv_c0_0/main/MissionGroup/items.level.json', records.map(o => JSON.stringify(o)).join('\n'));
    if (sceneFirst) scene();
    zip.file(base + '0.dae', text);
    zip.file(base + '1.dae', text.replace('Z_UP', 'Y_UP'));
    const track = text.replaceAll('ground_a', 'track_steel');
    zip.file(rail + '0.dae', track);
    const sleeper = new THREE.Group();
    const mesh = triangle('concrete');
    mesh.name = 'track_sleeper_concrete';
    sleeper.add(mesh);
    const original = await writeDae(describeScene(sleeper)).text();
    zip.file(rail + '1.dae', original);
    if (!sceneFirst) scene();
    const merger = createChunkMerger({ put: (p, d) => out.file(p, d), has: p => !!out.file(p) }, 'lv',
      { stream: { W: 8, H: 8, mpp: 1, cellPx: 4 } });
    await merger.add({ zip, key: '0_0', levelName: 'lv_c0_0', offsetM: { x: 0, y: 0 }, minHeight: 0,
      ground: { heights: new Float32Array(64), materials: ['DefaultMaterial'], chunk: { key: '0_0', x0: 0, y0: 0, size: 8, core: [0, 0, 8, 8] } } });
    await merger.finish();
    const rows = (await out.file(/\/objects\/o_.*ndjson/)[0].async('string')).trim().split('\n').map(JSON.parse);
    assert.match(rows[0].shapeName, /0\.cdae$/);
    assert.match(rows[1].shapeName, /1\.dae$/);
    assert.deepEqual(rows[0].__b, [0, 0, 0, 2, 3, 0]);
    const tile = readTile(await out.file(rows[0].shapeName.slice(1)).async('uint8array'));
    assert.equal(tile.materials[0], 'mapng_ground_c0_0_Test');
    assert.ok(out.file(rows[1].shapeName.slice(1)));
    const rails = rows.filter(o => o.__k === 'rail');
    assert.equal(rails.length, 2);
    assert.match(rails[0].shapeName, /track_0\.cdae$/);
    assert.match(rails[1].shapeName, /track_1\.dae$/);
    const compiled = readTile(await out.file(rails[0].shapeName.slice(1)).async('uint8array'));
    assert.deepEqual(compiled.header.objectNames, ['track_steel', 'Colmesh']);
    assert.equal(await out.file(rails[1].shapeName.slice(1)).async('string'), original);
  }
});

test('a partial bridge stripe keeps the approach and dash phase', () => {
  const nodes = [0, 5, 10, 15, 20].map(x => [x,0,1,0.15]);
  const line = { nodes, material: 'm_line_white_discontinue', textureLength: 4, overObjects: true };
  const split = deckEnd(line, { at: x => x >= 5 ? 1 : NaN }, 2);
  assert.deepEqual(split.live.nodes, nodes.slice(0,2));
  assert.equal(split.strips[0].rows[0][6], 5/4);
  assert.equal(deckEnd(line, { at: x => x < 15 ? 1 : NaN }, 2), null);
  assert.equal(deckEnd(line, { at: () => NaN }, 2), null);
});
