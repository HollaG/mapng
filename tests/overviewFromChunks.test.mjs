// overviewFromChunks.js: a chunked level's overview map data built from its chunks, each feature counted once, a
// thinned set drawn; and generateChunked handing that set to the overview's Generate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clipLineToBox, simplifyLine, overviewCollector, overviewKeep, OVERVIEW_ROAD_CLASSES } from '../services/overviewFromChunks.js';
import { chunkLayout, levelLattice } from '../services/chunkLayout.js';
import { generateChunked } from '../services/chunkedGenerate.js';

// a level of 2 x 1 chunks: 20 x 10 px at 10 m/px, chunks of 12 px with 2 px overlap (cores 10 px)
const LEVEL = { center: { lat: 1.35, lng: 103.8 }, W: 20, H: 10, mpp: 10 };
const layout = () => chunkLayout([[0, 0, LEVEL.W, LEVEL.H]], LEVEL.W, LEVEL.H, { size: 12, overlap: 2 });
const L = levelLattice(LEVEL.center, LEVEL.mpp, LEVEL.W, LEVEL.H);
const at = (gx, gy) => ({ lat: L.latOf(gy), lng: L.lngOf(gx) });
// what a chunk's own Generate holds of a feature: its lines cut to the chunk's bounds (overlap included), the rest whole
const seenBy = (chunk, f) => {
  const b = L.chunkBounds(chunk);
  if (!['road', 'railway'].includes(f.type)) return [f];
  return clipLineToBox(f.geometry, b).map((g, k) => ({ ...f, id: `${f.id}_seg_${k}`, geometry: g }));
};

test('a line cut at two neighbouring boxes: the pieces meet end to end', () => {
  const g = [{ lat: 0, lng: 0 }, { lat: 0, lng: 10 }];
  const west = clipLineToBox(g, { north: 1, south: -1, west: -1, east: 5 });
  const east = clipLineToBox(g, { north: 1, south: -1, west: 5, east: 11 });
  assert.equal(west.length, 1); assert.equal(east.length, 1);
  assert.deepEqual(west[0].at(-1), east[0][0]);
  assert.equal(west[0][0], g[0]); assert.equal(east[0].at(-1), g[1]);
  // (a line leaving and coming back: two pieces)
  const zig = [{ lat: 0, lng: 0 }, { lat: 3, lng: 1 }, { lat: 0, lng: 2 }];
  assert.equal(clipLineToBox(zig, { north: 1, south: -1, west: -1, east: 3 }).length, 2);
  // (wholly outside: nothing)
  assert.equal(clipLineToBox([{ lat: 5, lng: 5 }, { lat: 6, lng: 6 }], { north: 1, south: -1, west: -1, east: 1 }).length, 0);
});

test('simplify keeps the ends and drops what is within the tolerance', () => {
  const g = [{ lat: 0, lng: 0 }, { lat: 0.000001, lng: 0.001 }, { lat: 0, lng: 0.002 }, { lat: 0.01, lng: 0.003 }];
  const s = simplifyLine(g, 5);
  assert.equal(s[0], g[0]); assert.equal(s.at(-1), g.at(-1));
  assert.ok(!s.includes(g[1]));
  assert.ok(s.includes(g[2]));
});

test('what the overview draws', () => {
  const line = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.001 }];
  assert.equal(overviewKeep({ type: 'road', tags: { highway: 'primary' }, geometry: line }, 20), 'line');
  assert.equal(overviewKeep({ type: 'road', tags: { highway: 'footway' }, geometry: line }, 20), null);
  assert.equal(overviewKeep({ type: 'road', tags: { highway: 'service', tunnel: 'yes' }, geometry: line }, 20), 'full');
  assert.equal(overviewKeep({ type: 'railway', tags: {}, geometry: line }, 20), 'line');
  assert.equal(overviewKeep({ type: 'building', tags: { building: 'yes' }, geometry: [...line, line[0]] }, 20), null);
  const square = (m) => { const d = m / 111000; return [{ lat: 0, lng: 0 }, { lat: 0, lng: d }, { lat: d, lng: d }, { lat: d, lng: 0 }, { lat: 0, lng: 0 }]; };
  assert.equal(overviewKeep({ type: 'water', tags: {}, geometry: square(100) }, 20), 'area');
  assert.equal(overviewKeep({ type: 'landuse', tags: {}, geometry: square(5) }, 20), null);
  assert.ok(OVERVIEW_ROAD_CLASSES.has('motorway') && !OVERVIEW_ROAD_CLASSES.has('service'));
});

test('every feature counted once across chunks; lines drawn once, joined at the core edge', () => {
  const chunks = layout(); assert.equal(chunks.length, 2);
  const road = { id: '1', type: 'road', tags: { highway: 'primary' }, geometry: [at(1, 5), at(19, 5)] };   // across both
  const tunnel = { id: '2', type: 'road', tags: { highway: 'service', tunnel: 'yes' }, geometry: [at(2, 2), at(18, 2.5)] };
  const path = { id: '3', type: 'road', tags: { highway: 'footway' }, geometry: [at(9, 8), at(11, 8)] };   // in the overlap
  const house = { id: '4', type: 'building', tags: { building: 'yes' }, geometry: [at(9.5, 3), at(10.5, 3), at(10.5, 4), at(9.5, 4), at(9.5, 3)] };
  const lake = { id: '5', type: 'water', tags: { natural: 'water' }, geometry: [at(-5, -5), at(25, -5), at(25, 15), at(-5, 15), at(-5, -5)] };
  const tree = { id: '6', type: 'vegetation', tags: { natural: 'tree' }, geometry: [at(10.5, 6)] };
  const all = [road, tunnel, path, house, lake, tree];
  const c = overviewCollector({ ...LEVEL, overviewMpp: 20 });
  for (const ch of chunks) {
    const b = L.chunkBounds(ch);
    const inChunk = (p) => p.lat <= b.north && p.lat >= b.south && p.lng >= b.west && p.lng <= b.east;
    c.add(ch, all.flatMap((f) => seenBy(ch, f)).filter((f) => f.type === 'water' || f.geometry.some(inChunk)));
  }
  const { features, stats } = c.result();
  assert.equal(stats.chunks, 2);
  assert.deepEqual(stats.byType, { road: 3, building: 1, water: 1, vegetation: 1 });
  assert.equal(stats.features, 6);
  // drawn: the main road and the tunnel in one piece per core, the lake once; no path, house or tree
  const drawn = (id) => features.filter((f) => f.id.startsWith(`${id}_seg_0~`) || f.id === id);
  assert.equal(drawn('1').length, 2); assert.equal(drawn('2').length, 2); assert.equal(drawn('5').length, 1);
  assert.equal(features.filter((f) => ['3', '4', '6'].some((id) => f.id.startsWith(id))).length, 0);
  const [a, b] = drawn('1').map((f) => f.geometry);
  const ends = [[a.at(-1), b[0]], [b.at(-1), a[0]]];
  assert.ok(ends.some(([p, q]) => p.lat === q.lat && p.lng === q.lng), 'the two pieces meet at the core edge');
  // (a tunnel keeps its full detail)
  assert.equal(drawn('2').reduce((n, f) => n + f.geometry.length, 0), 4);
});

test('tag counts summed over the chunks', () => {
  const chunks = layout();
  const c = overviewCollector({ ...LEVEL, overviewMpp: 20 });
  c.add(chunks[0], [{ id: 'a', type: 'street_furniture', tags: { amenity: 'bench' }, geometry: [at(2, 2)] }]);
  c.add(chunks[1], [{ id: 'b', type: 'street_furniture', tags: { amenity: 'bench' }, geometry: [at(15, 2)] }, { id: 'a', type: 'street_furniture', tags: { amenity: 'bench' }, geometry: [at(2, 2)] }]);
  const { stats } = c.result();
  const benches = Object.values(stats.tagCounts).flat().find((x) => x.tag === 'amenity=bench');
  assert.equal(benches?.count, 2);
  // (the fullest chunk's points, its overlap included: what one chunk's export reads)
  assert.equal(stats.mapPoints, 2);
  assert.equal(stats.chunkMapPointsMax, 2);
});

test('Generate: the overview gets the chunks\' thinned map data and their counts', async () => {
  const calls = [];
  const fetch = async (c, size, o) => {
    calls.push(o);
    if (!o.chunkPrefetch) return { width: size.width, osmFeatures: o.presetOsmFeatures };
    const b = o.targetBounds; const mid = { lat: (b.north + b.south) / 2, lng: (b.east + b.west) / 2 };
    return { osmFeatures: [
      { id: `r${mid.lng}`, type: 'road', tags: { highway: 'primary' }, geometry: [{ lat: mid.lat, lng: mid.lng - 2 * L.dlng }, { lat: mid.lat, lng: mid.lng + 2 * L.dlng }] },
      { id: `h${mid.lng}`, type: 'building', tags: { building: 'yes' }, geometry: [mid] },
    ] };
  };
  const td = await generateChunked({ fetch, ...LEVEL, footprint: [[0, 0, LEVEL.W, LEVEL.H]], size: 12, overlap: 2 });
  const last = calls.at(-1);
  assert.ok(!last.chunkPrefetch && Array.isArray(last.presetOsmFeatures));
  assert.ok(last.presetOsmFeatures.every((f) => f.type === 'road'));
  assert.equal(td.overviewStats.byType.building, 2);
  assert.equal(td.overviewStats.byType.road, 2);
  // (nothing of it goes into what the export generates each chunk with again)
  assert.equal(td.chunked.generationOptions.presetOsmFeatures, undefined);
});
