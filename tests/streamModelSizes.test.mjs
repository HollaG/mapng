import test from 'node:test';
import assert from 'node:assert/strict';
import { exportState, STREAM_GROUND_TILE, STREAM_MODEL_TILE_M } from '../services/beamngExportState.js';
import { buildingTileSize } from '../services/beamngBuildingModels.js';
import { groundModelMaterialDefs } from '../services/beamngGroundModels.js';
import { buildGroundTiles } from '../services/groundMesh.js';

// A streamed level's models are read by the game on its main thread when first shown (~3 ms per 1,000 triangles),
// one new model a frame: the chunks of a streamed level cut them to a quarter of the area (beamngExportState.js).
test('a streamed chunk cuts buildings and sidewalks into 128 m tiles; a level loaded whole keeps its sizes', () => {
  const was = exportState.streamedModels;
  try {
    exportState.streamedModels = false;
    assert.equal(buildingTileSize(4096), 256);
    assert.equal(buildingTileSize(16384), 512);
    exportState.streamedModels = true;
    assert.equal(buildingTileSize(4096), STREAM_MODEL_TILE_M);
    assert.equal(buildingTileSize(16384), STREAM_MODEL_TILE_M);
  } finally { exportState.streamedModels = was; }
});

test('ground models of 128 squares: four times the tiles, none bigger than a quarter of a 256-square tile', () => {
  const N = 257; const heightMap = new Float32Array(N * N);
  // (rough ground everywhere, so the simplification keeps much: the worst case for a tile's size)
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) heightMap[r * N + c] = 5 * Math.sin(c * 0.9) * Math.cos(r * 1.3) + ((c * 7 + r * 13) % 5) * 0.3;
  const terrain = { width: N, height: N, heightMap, minHeight: 0 };
  const big = buildGroundTiles(terrain, 2, {});
  const small = buildGroundTiles(terrain, 2, { tile: STREAM_GROUND_TILE });
  assert.equal(small.summary.tile, 128);
  assert.ok(small.tiles.length >= 4 * big.tiles.length - 4, `${big.tiles.length} -> ${small.tiles.length}`);
  const maxTri = (r) => Math.max(...r.tiles.map((t) => t.triangles));
  assert.ok(maxTri(small) <= 128 * 128 * 2 + 4 * 128 * 2, `largest small tile ${maxTri(small)}`);
  assert.ok(maxTri(small) < maxTri(big) / 3, `${maxTri(big)} -> ${maxTri(small)}`);
});

test('streamed lawns and grass reuse biome detail textures without tinting roads', () => {
  const surfaces = ['Grass', 'Lawn', 'asphalt', 'DirtGrass'];
  const defs = new Map(surfaces.map(s => [s, { baseColorDetailTex: s + '.png', normalDetailTex: 'n.png' }]));
  const stages = streamed => Object.values(groundModelMaterialDefs('lv', surfaces, defs, 4096, streamed)).map(m => m.Stages[0]);
  const [grass, lawn, road, dirt] = stages(true);
  assert.equal(grass.detailMap, 'Grass.png');
  assert.equal(lawn.detailMap, 'Lawn.png');
  assert.deepEqual(grass.detailScale, [2048, 2048]);
  assert.equal(grass.detailBaseColorMapStrength, 0.32);
  assert.equal(grass.detailNormalMapStrength, 0.45);
  assert.deepEqual([road, dirt], stages(false).slice(2));
  assert.ok(stages(false).every(s => !s.detailMap));
  defs.set('Grass', { normalDetailTex: 'n.png' });
  assert.deepEqual(stages(true)[0], stages(false)[0]);
});
