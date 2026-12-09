// chunkedGenerate.js: when a shape is chunked, the overview's footprint, and the Generate calls made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import JSZip from 'jszip';
import { needsChunks, scaleFootprint, generateChunked, paddedSide } from '../services/chunkedGenerate.js';
import { exportChunked } from '../services/chunkedExport.js';

test('chunked only past the one-grid cap', () => {
  assert.equal(paddedSide(12425, 18544), 32768);
  assert.equal(needsChunks(12425, 18544), true); assert.equal(needsChunks(16000, 300), false);
});
test('overview footprint: every coarse pixel any fine footprint touches', () => {
  const s = scaleFootprint({ runs: [[0, 5, 9], [7, 0, 2]] }, 10, 8, 4);
  assert.equal(s.width, 3); assert.equal(s.height, 2);
  assert.deepEqual(s.runs, [[0, 1, 3], [1, 0, 1]]);
});
test('Generate: every chunk fetched (cached), then the overview, which carries what the export needs', async () => {
  const calls = [];
  const fetch = async (c, size, o) => { calls.push({ size, o }); return { width: typeof size === 'object' ? size.width : size }; };
  const td = await generateChunked({ fetch, center: { lat: 10, lng: 20 }, W: 3000, H: 1000, mpp: 1, footprint: [[0, 0, 3000, 1000]], size: 1024, overlap: 256 });
  const chunkCalls = calls.filter((c) => c.o.targetBounds);
  assert.ok(chunkCalls.length >= 4); assert.ok(chunkCalls.every((c) => c.o.targetBounds && c.size === 1024));
  assert.equal(calls.at(-1).o.targetBounds, undefined);
  assert.equal(td.chunked.W, 3000); assert.equal(td.chunked.size, 1024); assert.ok(td.chunked.footprint.runs.length === 1000);
});

const twoChunks = {
  center: { lat: 1.35, lng: 103.8 }, W: 12, H: 6, mpp: 2,
  footprint: [[0, 0, 12, 6]], size: 8, overlap: 2,
};

function makeTextures(t) {
  const terrain = {};
  for (const kind of ['satellite', 'osm', 'hybrid', 'game']) {
    const url = URL.createObjectURL(new Blob([kind]));
    terrain[`${kind}TextureUrl`] = url;
    t.after(() => URL.revokeObjectURL(url));
  }
  return terrain;
}

test('prefetch releases each chunk texture before the next fetch and keeps the overview textures', async (t) => {
  const prefetched = [];
  const overview = await generateChunked({
    ...twoChunks,
    fetch: async (_center, _size, { chunkPrefetch }) => {
      for (const url of prefetched) assert.equal(resolveObjectURL(url), undefined);
      const terrain = makeTextures(t);
      if (chunkPrefetch) prefetched.push(...Object.values(terrain));
      return terrain;
    },
  });
  assert.equal(prefetched.length, 8);
  assert.equal(await resolveObjectURL(overview.satelliteTextureUrl).text(), 'satellite');
  assert.equal(await resolveObjectURL(overview.gameTextureUrl).text(), 'game');
});

test('export releases completed chunk textures and still writes the texture to the merged ZIP', async (t) => {
  const generated = [];
  const { zip } = await exportChunked({
    ...twoChunks, JSZip, levelName: 'test',
    generateChunk: async () => {
      for (const url of generated) assert.equal(resolveObjectURL(url), undefined);
      const terrain = makeTextures(t);
      generated.push(...Object.values(terrain));
      return terrain;
    },
    exportChunk: async (terrain, _center, { levelName }) => {
      const chunkZip = new JSZip();
      chunkZip.file(`levels/${levelName}/test/texture.png`, await resolveObjectURL(terrain.gameTextureUrl).arrayBuffer());
      return { blob: await chunkZip.generateAsync({ type: 'uint8array' }), finalMinHeight: 0, finalHeights: new Float32Array(64) };
    },
  });
  assert.equal(generated.length, 8);
  for (const url of generated) assert.equal(resolveObjectURL(url), undefined);
  assert.equal(await zip.file('levels/test/chunks/1_0/test/texture.png').async('string'), 'game');
});

test('export releases chunk textures on failure and cancellation', async (t) => {
  for (const cancelled of [false, true]) {
    const controller = new AbortController();
    const terrain = makeTextures(t);
    await assert.rejects(exportChunked({
      ...twoChunks, JSZip, levelName: 'test', signal: controller.signal,
      generateChunk: async () => {
        if (cancelled) controller.abort();
        return terrain;
      },
      exportChunk: async () => {
        assert.equal(cancelled, false);
        throw new Error('texture export failed');
      },
    }), cancelled ? { name: 'AbortError' } : /texture export failed/);
    for (const url of Object.values(terrain)) assert.equal(resolveObjectURL(url), undefined);
  }
});
