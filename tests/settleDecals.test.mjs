import test from 'node:test';
import assert from 'node:assert/strict';
import { settleOntoGround, SETTLE_LIFT_M } from '../services/settleDecals.js';
import { buildPedestrianStreetDecals } from '../services/beamngPedestrian.js';
import { terrainDrape } from '../services/terrainLookup.js';

const N = 64;
const SQ = 1113.2 / N;
const road = (id, tags, coords) => ({ id, type: 'road', tags, geometry: coords.map(([lat, lng]) => ({ lat, lng })) });
const terrain = (osmFeatures) => ({
  width: N, height: N, minHeight: 0, maxHeight: 200, heightMap: new Float32Array(N * N).fill(40),
  bounds: { north: 0.01, south: 0, west: 0, east: 0.01 }, osmFeatures,
});

test('settling: marked decals take the finished ground under each node, the rest are left alone', () => {
  const marked = { nodes: [[0, 0, 3, 2], [10, 0, 9, 2]], position: [0, 0, 3] };
  Object.defineProperty(marked, '__settle', { value: true, enumerable: false });
  const street = { nodes: [[0, 0, 3, 6], [10, 0, 9, 6]] };
  const groups = [{ class: 'SimGroup', __items: [{ class: 'SimGroup', __items: [marked, street] }] }];
  const st = settleOntoGround(groups, (x) => 5 + x / 10, { maxFall: Infinity });
  assert.equal(st.decals, 1); assert.equal(st.nodes, 2);
  assert.deepEqual(marked.nodes.map((n) => +n[2].toFixed(3)), [5 + SETTLE_LIFT_M, 6 + SETTLE_LIFT_M].map((v) => +v.toFixed(3)));
  assert.equal(marked.nodes[0][3], 2);                       // (the width kept)
  assert.deepEqual(marked.position, marked.nodes[0].slice(0, 3));
  assert.deepEqual(street.nodes.map((n) => n[2]), [3, 9]);   // (a street's decal: the solver's heights, not touched)
  assert.ok(Math.abs(st.up - 2.1) < 1e-9 && Math.abs(st.down - 2.9) < 1e-9 && st.over05 === 2 && st.held === 0);
  assert.ok(!Object.keys(marked).includes('__settle'));      // (never written to the level file)
});

test('settling: a cycleway and a service road laid before the ground was raised end on the raised ground', () => {
  // (Kent Ridge, 2026-12-11: the ground shaped round a graded service road ended 1-9 m over the paths laid before it)
  const td = terrain([
    road('c1', { highway: 'cycleway' }, [[0.005, 0.002], [0.005, 0.008]]),
    road('s1', { highway: 'service' }, [[0.003, 0.002], [0.003, 0.008]]),
  ]);
  const built = buildPedestrianStreetDecals(td, SQ, []);
  const decals = built.decals.map((d) => d.decal);
  assert.ok(decals.length >= 2);
  assert.ok(decals.every((d) => d.__settle), 'every path and service-road decal is marked');
  const laid = decals[0].nodes[0][2];
  assert.ok(Math.abs(laid - (40 + SETTLE_LIFT_M)) < 1e-6);
  // the terrain steps raise the ground by 6 m
  td.heightMap = new Float32Array(N * N).fill(46);
  const st = settleOntoGround([{ __items: decals }], terrainDrape(td, SQ).drapeAt);
  assert.equal(st.decals, decals.length);
  for (const d of decals) for (const n of d.nodes) assert.ok(Math.abs(n[2] - (46 + SETTLE_LIFT_M)) < 1e-4);
});

test('settling: a footbridge is not drawn by the path builder, so nothing of it is settled', () => {
  const td = terrain([road('b1', { highway: 'footway', bridge: 'yes', layer: '1' }, [[0.005, 0.002], [0.005, 0.008]])]);
  assert.equal(buildPedestrianStreetDecals(td, SQ, []).decals.length, 0);
});

test('settling: a node comes up onto raised ground any distance, but down at most SETTLE_MAX_FALL_M', () => {
  // (Boat Quay, 2026-12-11: the promenade's end at the river taken 16 m down into the river's bed)
  const quay = { nodes: [[0, 0, 8.6, 2], [2, 0, 8.6, 2], [4, 0, 8.6, 2]] };
  Object.defineProperty(quay, '__settle', { value: true, enumerable: false });
  const st = settleOntoGround([quay], (x) => (x < 3 ? 12 : -8));
  assert.deepEqual(quay.nodes.map((n) => +n[2].toFixed(3)), [12.1, 12.1, 7.6]);
  assert.equal(st.held, 1);
});
