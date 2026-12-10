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

test('a chunk core given: only roads ending near its edge are held open for the join, the level is the same', async (t) => {
  const { scratch } = staging(t);
  const chunks = fixture().map((c) => {
    // (an inner road, 5 m from every core edge: written as built, no record kept)
    const name = `levels/${c.levelName}/main/MissionGroup/items.level.json`;
    return { ...c, coreM: [0, -50, 10, 50], inner: name };
  });
  for (const c of chunks) {
    const text = await c.zip.file(c.inner).async('string');
    c.zip.file(c.inner, `${text}\n${JSON.stringify({ class: 'DecalRoad', name: 'lane', material: 'asphalt', position: [5, 20, 0], nodes: [[5, 20, 0, 4], [5.5, 20, 0, 4]] })}`);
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
  assert.deepEqual(await lines(actual), await lines(expected));
  assert.ok(logs.some((l) => /6 road piece\(s\) looked at \(ends near a chunk's edge; 3 more lie inside/.test(l)), logs.join('\n'));
  scratch.cleanup();
});

test('mayJoinAt: ends near the core edge or off it may join, an inner road may not, no core: every road', async () => {
  const { mayJoinAt } = await import('../services/chunkMerge.js');
  const road = (a, b) => ({ nodes: [a, b] });
  const may = mayJoinAt([0, 0, 100, 100], 1000, 0);
  assert.equal(may(road([1050, 50, 0], [1060, 50, 0])), false);
  assert.equal(may(road([1050, 50, 0], [1099, 50, 0])), true);
  assert.equal(may(road([1050, 2, 0], [1060, 50, 0])), true);
  assert.equal(may(road([1050, 50, 0], [1200, 50, 0])), true);
  assert.equal(mayJoinAt(null, 0, 0), null);
});
