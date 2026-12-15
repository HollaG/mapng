// The level map's data (services/levelMapData.js, levelMapMerge.js), its mod's build (scripts/levelmap) and its
// page's arithmetic (beamng/mapng_levelmap/ui/.../mapmath.js): docs/levelmap/design.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { frameBounds, frameLatLngAt } from '../services/mapFrame.js';
import {
  buildLevelMapPart, finishLevelMap, levelFrame, clipPolyline, routingOf, mapClassOf, roadLabel, decalHeightLookup,
  pyramidLevels, MAP_CLASSES, FLAG_ONEWAY, FLAG_PRIVATE,
} from '../services/levelMapData.js';
import { cornersForBox } from '../services/levelMapMerge.js';
import { createChunkMerger } from '../services/chunkMerge.js';
import { LEVEL_MAP_MOD_FILES, LEVEL_MAP_MOD_ID } from '../services/levelMapModFiles.generated.js';
import * as mm from '../beamng/mapng_levelmap/ui/ui-vue/mods/mapnglm/mapmath.js';
import { words, LANGS } from '../beamng/mapng_levelmap/ui/ui-vue/mods/mapnglm/i18n.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = 1000;
const bounds = frameBounds({ lat: 1.3, lng: 103.8 }, WS, WS);
const frame = levelFrame(bounds, WS);
const ll = (x, y) => frameLatLngAt(bounds, x / WS + 0.5, 0.5 - y / WS);
const way = (id, pts, tags, type = 'road') => ({ id, type, tags, geometry: pts.map(([x, y]) => ll(x, y)) });
const ALL = [-500, -500, 500, 500];

test('the frame turns OSM positions into level metres and back', () => {
  const [x, y] = frame.toXY(ll(123.4, -321.5).lat, ll(123.4, -321.5).lng);
  assert.ok(Math.abs(x - 123.4) < 0.01 && Math.abs(y + 321.5) < 0.01, `${x}, ${y}`);
  assert.ok(frame.corners.nw[0] > frame.corners.sw[0] && frame.corners.ne[1] > frame.corners.nw[1]);
});

test('roads are classed, named and judged for cars', () => {
  assert.equal(mapClassOf({ highway: 'motorway_link' }), 'motorway');
  assert.equal(mapClassOf({ highway: 'residential' }), 'minor');
  assert.equal(mapClassOf({ highway: 'footway' }), 'path');
  assert.equal(mapClassOf({ building: 'yes' }), null);
  assert.equal(roadLabel({ name: 'Pan Island Expressway', ref: 'PIE' }), 'Pan Island Expressway (PIE)');
  assert.equal(roadLabel({ ref: 'A1' }), 'A1');
  assert.equal(routingOf({ highway: 'footway' }), null);
  assert.equal(routingOf({ highway: 'residential', access: 'no' }), null);
  assert.equal(routingOf({ highway: 'residential' }).kmh, 30);
  assert.equal(Math.round(routingOf({ highway: 'primary', maxspeed: '70' }).kmh), 70);
  assert.equal(routingOf({ highway: 'primary', oneway: 'yes' }).oneway, 1);
  assert.equal(routingOf({ highway: 'primary', oneway: '-1' }).oneway, -1);
  assert.equal(routingOf({ highway: 'service', service: 'driveway' }).private, true);
  assert.equal(routingOf({ highway: 'residential', access: 'private' }).private, true);
});

test('a polyline is cut at the box, with heights carried', () => {
  const runs = clipPolyline([[-10, 0, 0], [10, 0, 10], [10, 20, 10], [-10, 20, 0]], [0, -5, 50, 50]);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0][0], [0, 0, 5]);
  assert.deepEqual(runs[0].at(-1), [0, 20, 5]);
  // (out and back in: two runs)
  const two = clipPolyline([[1, 0], [-5, 0], [-5, 10], [1, 10]], [0, -5, 50, 50]);
  assert.equal(two.length, 2);
  assert.deepEqual(clipPolyline([[-10, -10], [-5, -5]], [0, 0, 1, 1]), []);
});

test('route heights come from the drivable DecalRoads: highest on a bridge, lowest in a tunnel', () => {
  const decals = [
    { drivability: 1, nodes: [[0, 0, 2, 8], [10, 0, 2, 8]] },
    { drivability: 1, nodes: [[0, 0, 12, 8], [10, 0, 12, 8]] },
    { drivability: 0, nodes: [[0, 0, 50, 8]] },
  ];
  const at = decalHeightLookup(decals, () => 0);
  assert.equal(at(0.5, 0, { bridge: 'yes' }), 12);
  assert.equal(at(0.5, 0, { tunnel: 'yes' }), 2);
  assert.equal(at(0.5, 0, {}), 2);
  assert.equal(at(100, 100, {}), null);
});

// a small town: a two-way street with a side street, a one-way loop and a private drive, a footpath, a railway
const town = () => [
  way(1, [[-400, 0], [-200, 0], [0, 0]], { highway: 'primary', name: 'Main Street' }),
  way(2, [[0, 0], [200, 0], [400, 0]], { highway: 'primary', name: 'Main Street' }),
  way(3, [[0, 0], [0, 200]], { highway: 'residential', name: 'Side Road' }),
  way(4, [[0, 200], [100, 200], [100, 100], [0, 200]], { highway: 'tertiary', oneway: 'yes', name: 'Loop' }),
  way(5, [[200, 0], [200, -100]], { highway: 'service', service: 'driveway' }),
  way(6, [[-400, 50], [400, 50]], { highway: 'footway' }),
  way(7, [[-450, -300], [450, -300]], { railway: 'rail', name: 'Rail' }, 'railway'),
  way(8, [[300, 300], [800, 300]], { highway: 'residential', name: 'Out Road' }),
  { id: 9, type: 'fuel_station', tags: { amenity: 'fuel', brand: 'Shell' }, geometry: [ll(150, 10)] },
  { id: 10, type: 'fuel_station', tags: { amenity: 'charging_station' }, geometry: [ll(-150, 10)] },
  { id: 11, type: 'tag_object', tags: { highway: 'bus_stop', name: 'Opp Main St', ref: '12345' }, geometry: [ll(50, -8)] },
  { id: 12, type: 'tag_object', tags: { highway: 'bus_stop' }, geometry: [ll(-60, -8)] },
  { id: 13, type: 'fuel_station', tags: { amenity: 'fuel', name: 'Far Fuel' }, geometry: [ll(900, 900)] },
];

test('a part holds what the map draws, routes on and searches, inside its box', () => {
  const part = buildLevelMapPart(town(), frame, ALL);
  const classes = new Set(part.roads.map((r) => r.c));
  for (const c of ['primary', 'minor', 'tertiary', 'service', 'path', 'rail']) assert.ok(classes.has(c), c);
  // the footway and railway are drawn, not routed; the out road is cut at the level's edge
  assert.equal(part.segs.length, 6);
  const out = part.segs.find((s) => s.n === 'Out Road');
  assert.equal(out.p.at(-1)[0], 500);
  assert.equal(part.segs.find((s) => s.priv).c, 'service');
  const kinds = part.places.map((p) => p[0]).sort();
  assert.deepEqual(kinds.filter((k) => k !== 'street'), ['bus_stop', 'bus_stop', 'charging', 'fuel']);
  assert.ok(part.places.some((p) => p[0] === 'bus_stop' && p[1] === 'Opp Main St · 12345'));
  assert.ok(part.places.some((p) => p[0] === 'fuel' && p[1] === 'Shell'));
  assert.ok(!part.places.some((p) => p[1] === 'Far Fuel'), 'outside the box');
});

test('the graph joins ways at shared nodes, contracts chains, keeps one-way direction and flags', () => {
  const part = buildLevelMapPart(town(), frame, ALL);
  const { graph, roads, places, map, log } = finishLevelMap([{ part }], { level: 't' });
  assert.equal(map.version, 1);
  assert.ok(log[0].startsWith('map data:'));
  const n = graph.nodes.length / 3; const e = graph.edges.length / 7;
  // Main Street's two ways join into one at (0, 0) where Side Road meets them: edges (-400..0), (0..400) split at the
  // driveway's (200, 0), Side Road, the one-way loop (two edges between (0,200) and its corner), the driveway, Out Road
  const pos = (i) => [graph.nodes[i * 3] / 10, graph.nodes[i * 3 + 1] / 10];
  const at = (x, y) => [...Array(n).keys()].find((i) => Math.hypot(pos(i)[0] - x, pos(i)[1] - y) < 0.2);
  assert.notEqual(at(0, 0), undefined);
  assert.equal(at(-200, 0), undefined, 'a degree-2 node is contracted away');
  const edges = [...Array(e).keys()].map((k) => graph.edges.slice(k * 7, k * 7 + 7));
  const between = (a, b) => edges.filter((ed) => (ed[0] === a && ed[1] === b) || (ed[0] === b && ed[1] === a));
  const west = between(at(-400, 0), at(0, 0));
  assert.equal(west.length, 1);
  assert.equal(west[0][2], 4000, 'length in decimetres');
  assert.equal(graph.geom[edges.indexOf(west[0])].length, 3, 'the contracted node kept as geometry');
  // speed: 400 m at 60 km/h = 24 s
  assert.equal(west[0][3], 240);
  const loop = edges.filter((ed) => ed[4] & FLAG_ONEWAY);
  assert.ok(loop.length >= 1);
  // the loop is driven (0,200) -> (100,200) -> (100,100) -> (0,200): every one-way edge a -> b in that direction
  for (const ed of loop) {
    const g = graph.geom[edges.indexOf(ed)];
    const pts = [pos(ed[0]), ...Array.from({ length: g.length / 3 }, (_, i) => [g[i * 3] / 10, g[i * 3 + 1] / 10]), pos(ed[1])];
    const ahead = [[[0, 200], [100, 200]], [[100, 200], [100, 100]], [[100, 100], [0, 200]]];
    const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.2;
    for (let i = 1; i < pts.length; i++) assert.ok(ahead.some(([a, b]) => near(a, pts[i - 1]) && near(b, pts[i])), `loop order ${JSON.stringify(pts)}`);
  }
  const drive = edges.find((ed) => ed[4] & FLAG_PRIVATE);
  assert.equal(drive[3], Math.round((100 / (20 / 3.6)) * 5 * 10), 'a private road costs five times its time');
  assert.equal(roads.classes, MAP_CLASSES);
  assert.ok(roads.names.includes('Main Street'));
  // Main Street is named once for its two ways (one per 400 m stretch)
  assert.ok(places.places.filter((p) => p[1] === 'Main Street').length <= 2);
});

test('a way mapped twice is joined once', () => {
  const twice = [way(1, [[0, 0], [100, 0]], { highway: 'residential' }), way(2, [[100, 0], [0, 0]], { highway: 'residential' })];
  const { graph, map } = finishLevelMap([{ part: buildLevelMapPart(twice, frame, ALL) }]);
  assert.equal(graph.edges.length / 7, 1);
  assert.equal(map.counts.duplicateLinks, 1);
});

test('a road cut at a chunk seam joins again in the level', () => {
  const road = [way(1, [[-300, 10], [300, 10]], { highway: 'secondary', name: 'Across' })];
  const west = buildLevelMapPart(road, frame, [-500, -500, 0, 500]);
  const east = buildLevelMapPart(road, frame, [0, -500, 500, 500]);
  const { graph } = finishLevelMap([{ part: west }, { part: east }]);
  assert.equal(graph.edges.length / 7, 1, 'one edge across the seam');
  assert.equal(graph.edges[2], 6000);
});

test('the chunk merger joins the chunks\' parts into the level\'s map files and puts the map mod in', async () => {
  const files = new Map();
  const sink = { put: (p, d) => { files.set(p, d); }, has: (p) => files.has(p) };
  const merger = createChunkMerger(sink, 'lvl', {});
  const road = [way(1, [[-300, 10], [300, 10]], { highway: 'secondary', name: 'Across' })];
  for (const [key, core, dx] of [['a', [-500, -500, 0, 500], -250], ['b', [0, -500, 500, 500], 250]]) {
    // (each chunk in its own frame, centred on itself: moved back by its offset)
    const part = buildLevelMapPart(road, frame, core);
    const shift = (p) => ({ ...p, core: [p.core[0] - dx, p.core[1], p.core[2] - dx, p.core[3]], roads: p.roads.map((r) => ({ ...r, p: r.p.map(([x, y]) => [x - dx, y]) })), segs: p.segs.map((s) => ({ ...s, p: s.p.map(([x, y, z]) => [x - dx, y, z]) })), places: p.places.map(([k, n, x, y]) => [k, n, x - dx, y]) });
    const zip = new JSZip();
    const header = { box: [-250, -500, 250, 500], corners: cornersForBox(frame.corners, [-500, -500, 500, 500], [core[0], -500, core[2], 500]), attribution: ['x'] };
    // (the chunk's corners in its own frame: its box)
    zip.file(`levels/c_${key}/mapng_map/part.json`, JSON.stringify({ part: shift(part), image: { dir: 'mapng_map/sat', box: [-250, -500, 250, 500], px: 512, levels: [512, 256], ext: 'jpg' }, header }));
    zip.file(`levels/c_${key}/mapng_map/sat/0/0_0.jpg`, new Uint8Array([1, 2, 3]));
    await merger.add({ zip, key, levelName: `c_${key}`, offsetM: { x: dx, y: 0 }, minHeight: 0 });
  }
  await merger.finish();
  const map = JSON.parse(files.get('levels/lvl/mapng_map/map.json'));
  const graph = JSON.parse(files.get('levels/lvl/mapng_map/graph.json'));
  assert.equal(map.mod, LEVEL_MAP_MOD_ID);
  assert.deepEqual(map.box, [-500, -500, 500, 500]);
  assert.equal(map.images.length, 2);
  assert.equal(map.images[0].dir, 'chunks/a/mapng_map/sat');
  assert.deepEqual(map.images[0].box, [-500, -500, 0, 500]);
  assert.ok(files.has('levels/lvl/chunks/a/mapng_map/sat/0/0_0.jpg'));
  assert.ok(!files.has('levels/lvl/chunks/a/mapng_map/part.json'), 'the parts are not copied');
  assert.equal(graph.edges.length / 7, 1);
  for (const k of ['nw', 'ne', 'sw', 'se']) for (let i = 0; i < 2; i++) assert.ok(Math.abs(map.corners[k][i] - frame.corners[k][i]) < 1e-6, `${k} ${map.corners[k]} vs ${frame.corners[k]}`);
  for (const p of Object.keys(LEVEL_MAP_MOD_FILES)) assert.ok(files.has(p), p);
});

test('the picture pyramid halves down to one tile', () => {
  assert.deepEqual(pyramidLevels(8192).map((l) => l.px), [8192, 4096, 2048, 1024, 512, 256]);
  assert.equal(pyramidLevels(8192).reduce((s, l) => s + l.tiles * l.tiles, 0), 1365);
  assert.deepEqual(pyramidLevels(1000).map((l) => l.tiles), [4, 2, 1]);
});

test('the map mod module is up to date and scoped to its own name', () => {
  execFileSync(process.execPath, [path.join(REPO, 'scripts/levelmap/buildLevelMapMod.mjs'), '--check'], { stdio: 'pipe' });
  assert.match(LEVEL_MAP_MOD_ID, /^mapng[0-9a-f]{10}lm$/);
  for (const [p, text] of Object.entries(LEVEL_MAP_MOD_FILES)) {
    assert.ok(!p.includes('mapnglm/') && !p.includes('/mapnglm_'), p);
    assert.ok(!/\bmapnglm\b|Mapnglm/.test(text), `${p} still has the placeholder`);
  }
  const lua = LEVEL_MAP_MOD_FILES[`lua/ge/extensions/${LEVEL_MAP_MOD_ID}/levelmap.lua`];
  assert.ok(lua.includes(`M.MOD = '${LEVEL_MAP_MOD_ID}'`));
  assert.ok(lua.includes(`require('${LEVEL_MAP_MOD_ID}/routecore')`));
  assert.ok(LEVEL_MAP_MOD_FILES[`scripts/${LEVEL_MAP_MOD_ID}_levelmap/modScript.lua`].includes(`'${LEVEL_MAP_MOD_ID}_levelmap'`));
  assert.ok(LEVEL_MAP_MOD_FILES[`ui/ui-vue/mods/${LEVEL_MAP_MOD_ID}/LevelMap.vue`].includes(`const EXT = "${LEVEL_MAP_MOD_ID}_levelmap"`));
});

test('the map page: view, tiles, coordinates, search, Lua literals and its words', () => {
  let v = { w: 800, h: 600, s: 1, cx: 0, cy: 0 };
  assert.deepEqual(mm.toScreen(v, 10, 10), [410, 290]);
  assert.deepEqual(mm.toLevel(v, 410, 290), [10, 10]);
  const z = mm.zoomAt(v, 2, 600, 300);
  assert.deepEqual(mm.toLevel(z, 600, 300), mm.toLevel(v, 600, 300));
  v = mm.fitBox(800, 600, [-500, -500, 500, 500], 0);
  assert.equal(v.s, 0.6);
  const img = { box: [-500, -500, 500, 500], px: 2048, levels: [2048, 1024, 512, 256] };
  const whole = mm.tilesFor(v, img);
  // (1.67 m a screen pixel: the 512 px level's 1.95 m pixels, the finest no finer than 1.5 screen pixels)
  assert.ok(whole.every((t) => t.z === 2), `a 0.6 px/m view uses the 512 px level: ${whole[0].z}`);
  assert.equal(whole.length, 4);
  const close = mm.tilesFor({ w: 256, h: 256, s: 2.048, cx: -437.5, cy: 437.5 }, img);
  assert.equal(close[0].z, 0); assert.equal(close[0].tx, 0); assert.equal(close[0].ty, 0);
  // (a chunk at the level's edge: 3584 x 2048 m, its tiles cut from its north-west corner as far as the box runs;
  // the picture's top is the box's north edge, not the top of the square round it)
  const edge = { box: [0, -2048, 3584, 0], px: 1792, levels: [1792, 896, 448, 224] };
  const all = mm.tilesFor({ w: 2000, h: 2000, s: 1 / 2, cx: 1792, cy: -1024 }, edge);
  assert.equal(all[0].z, 0);
  assert.equal(Math.max(...all.map((t) => t.ty)), 3, 'rows only as far as the box runs (1024 px of 1792)');
  assert.equal(Math.max(...all.map((t) => t.tx)), 6);
  assert.equal(all.find((t) => t.ty === 0).y1, 0, 'the first row starts at the box\'s north edge');
  const info = { box: [-500, -500, 500, 500], corners: frame.corners };
  const p = mm.latLngAt(info, 123, -321);
  const want = ll(123, -321);
  assert.ok(Math.abs(p.lat - want.lat) < 1e-6 && Math.abs(p.lng - want.lng) < 1e-6);
  assert.match(mm.formatLatLng({ lat: 1.3, lng: -103.8 }), /^1\.300000°N 103\.800000°W$/);
  assert.equal(mm.formatDistance(1234), '1.2 km');
  assert.equal(mm.formatDistance(1609.344 * 3, 'imperial'), '3.0 mi');
  assert.equal(mm.formatDuration(3720), '1 h 02');
  const places = [['street', 'Main Street', 0, 0], ['street', 'Mainz Road', 900, 0], ['bus_stop', 'Opp Main St', 100, 0], ['fuel', 'Shell', 10, 0]];
  assert.deepEqual(mm.searchPlaces(places, 'main').map((r) => r.name), ['Main Street', 'Mainz Road', 'Opp Main St']);
  assert.deepEqual(mm.searchPlaces(places, 'main st', { nx: 100 }).map((r) => r.name), ['Main Street', 'Opp Main St']);
  assert.deepEqual(mm.searchPlaces(places, 'shell', { kinds: new Set(['bus_stop']) }), []);
  const twice = [['street', 'Sunrise Way', 0, 0], ['street', 'Sunrise Way', 250, 0], ['street', 'Sunrise Way', 2000, 0]];
  assert.deepEqual(mm.searchPlaces(twice, 'sunrise').map((r) => r.x), [0, 2000], 'the same street within 300 m once');
  assert.equal(mm.luaLiteral([{ x: 1.5, y: -2, name: 'a "b"\\' }]), '{{x=1.5,y=-2,name="a \\"b\\"\\\\"}}');
  const roads = mm.decodeRoads({ lines: [[2, 0, 10, 20, 30, -40]] });
  assert.deepEqual([...roads[0].pts], [1, 2, 3, -4]);
  assert.deepEqual(roads[0].box, [1, -4, 3, 2]);
  assert.deepEqual(LANGS, ['en', 'de', 'es', 'fr', 'it', 'pl', 'ru']);
  const keys = (o) => Object.keys(o).sort().join(',');
  for (const l of LANGS) {
    assert.equal(keys(words(l)), keys(words('en')), l);
    assert.equal(keys(words(l).kinds), keys(words('en').kinds), l);
  }
  assert.equal(words('de-DE').title, 'Karte');
  assert.equal(words('ja').title, 'Map');
});

test('the export option has its words in every language', () => {
  for (const l of ['en', 'de', 'es', 'fr', 'it', 'pl', 'ru']) {
    const j = JSON.parse(fs.readFileSync(path.join(REPO, `locales/${l}.json`), 'utf8'));
    assert.ok(j.exportPanel.ui.levelMap && j.exportPanel.ui.levelMapHint, l);
  }
});
