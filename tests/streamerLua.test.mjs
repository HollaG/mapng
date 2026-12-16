// The streamer mod's Lua (beamng/mapng_streamer) run under plain LuaJIT: its pure part against the JS package writer,
// and a drive across a package with the engine faked (tests/lua/sim.lua). Skipped where luajit is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createStreamPackager, blockCornerFor, streamFrame, encodeGroundCell, composeBlock, decodeGroundCell, terBytes } from '../services/streamPackage.js';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replaceAll('\\', '/');
const hasLuajit = spawnSync('luajit', ['-v']).status === 0;
const skip = hasLuajit ? false : 'luajit is not installed';

function luaRun(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapng-lua-'));
  const file = path.join(dir, 't.lua');
  fs.writeFileSync(file, `package.path = '${REPO}/beamng/mapng_streamer/lua/ge/extensions/?.lua;' .. package.path\n${code}`);
  try { return execFileSync('luajit', [file], { encoding: 'utf8' }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('streamed signals keep phase dependencies and relink late heads', { skip }, () => {
  luaRun(`
    local signals = require('mapng/localsignals')
    vec3 = function(v) return v end
    deepcopy = function(t) return t end
    local function factory()
      return {onDeserialized=function(self,t) for k,v in pairs(t) do self[k]=v end end}
    end
    local source = signals.index({
      instances={{name='head',pos={5,0},controllerId=1,sequenceId=3},{pos={50,0},controllerId=2},{pos={3,0},controllerId=2}},
      controllers={{id=1},{id=2}},
      sequences={{id=3,phases={{controllerIds={1},totalDuration=20},{controllerIds={2},startTime=10,totalDuration=20}}}}
    })
    local ts = {newSignal=factory,newController=factory,newSequence=factory}
    local roads = {findClosestRoad=function(p) return 1,2,p[1]==3 and 24 or 1 end}
    local lamp
    ts.setupSignals=function(data,merge,run)
      assert(run and not merge and #data.controllers==2 and #data.instances==1)
      assert(data.sequences[1].startTime==-5)
      lamp=data.instances[1]
      lamp.linkedObjects=lamp:getSignalObjects()
      assert(lamp.linkedObjects[1]==8)
      lamp.getState=function() return 'red',{lights={'red'}} end
      lamp.setLights=function(self,c) self.light=c[1] end
    end
    ts.getSignalByName=function() return lamp end
    signals.head(source,nil,'head',8,false)
    assert(signals.activate(source,ts,roads,0,0,25,35)==1)
    signals.head(source,ts,'head',8,true)
    signals.head(source,ts,'head',9,false)
    signals.head(source,ts,'head',9,false)
    assert(#lamp.linkedObjects==1 and lamp.light=='red')
    signals.head(source,ts,'head',9,true)
    assert(#lamp.linkedObjects==0)
    assert(signals.activate(source,ts,roads,200,0,25,36)==0)
  `)
})

test('only the matching streamer holds traffic when two builds are mounted', { skip }, async () => {
  const { STREAMER_FILES, STREAMER_MANIFEST } = await import('../services/streamerModFiles.generated.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mapng-mod-')).replaceAll('\\', '/');
  try {
    for (const [name, text] of Object.entries(STREAMER_FILES)) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    const script = Object.keys(STREAMER_FILES).find((p) => p.endsWith('/modScript.lua'));
    luaRun(`
      package.path = '${root}/lua/ge/extensions/?.lua;' .. package.path
      local registered
      function setExtensionUnloadMode(name, mode) assert(mode == 'manual'); registered = name end
      dofile('${root}/${script}')
      local bundled = require((registered:gsub('_', '/')))
      local legacy = require('mapng/streamer')
      local traffic = { trafficMode = 'enabled' }
      freeroam_freeroam = { spawningOptionsHelper = traffic }
      FS = { fileExists = function(_, p) return p == '/levels/test/stream/${STREAMER_MANIFEST}' end }
      legacy.onClientPreStartMission('/levels/test/main.level.json')
      assert(traffic.trafficMode == 'enabled')
      bundled.onClientPreStartMission('/levels/test/main.level.json')
      assert(traffic.trafficMode == 'disabled')
      bundled.onClientEndMission()
      assert(traffic.trafficMode == 'enabled')
    `);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the decal cap leaves baked road tiles and their unloading buffer intact', { skip }, () => {
  luaRun(`
    local core = require('mapng/streamcore')
    local m = require('mapng/streamer')
    local cap, load = m.cfg.decalRoadRadiusM, m.cfg.radiusCaps.road
    local decal = {class='DecalRoad', __k='road'}
    local tile = {class='TSStatic', __k='road'}
    local r = core.loadRadius(decal, load, cap)
    assert(r == 450 and core.loadRadius(tile, load, cap) == 700)
    assert(core.loadRadius(decal, 300, cap) == 300)
    local projected = {class='DecalRoad', overObjects=true}
    local p = m.cfg.projectedRadiusM
    assert(core.loadRadius(projected, load, cap, p) == 300)
    assert(core.loadRadius(projected, load, 200, p) == 200)
    assert(core.loadRadius(decal, load, cap, p) == 450)
    assert(core.loadRadius(tile, load, cap, p) == 700)
    assert(core.loadRadius(decal, load, 700) == 700)
    assert(core.wantLoaded(450, r, false) and not core.wantLoaded(451, r, false))
    assert(core.wantLoaded(545, r, true) and not core.wantLoaded(546, r, true))
    assert(core.wantLoaded(600, core.loadRadius(tile, load, cap), false))
  `)
})

test('creation backlog follows turns, protects close objects and resets when parked', { skip }, () => {
  luaRun(`
    local core = require('mapng/streamcore')
    local function entry(x) return {rec={__b={x,0,0,x,0,1}}} end
    local back, ahead, close, edge = entry(-200), entry(210), entry(-99), entry(115)
    local q = {back, ahead, edge, close}
    core.orderCreates(q, 0, 0, 30, 0)
    assert(q[1]==close and q[2]==edge and q[3]==ahead and q[4]==back)
    core.orderCreates(q, 0, 0, -30, 0)
    assert(q[3]==back and q[4]==ahead)
    core.orderCreates(q, 0, 0, 0, 0)
    assert(back.d==200 and ahead.d==210 and edge.d==115)
    core.orderCreates(q, 0, 0, 300, 0)
    assert(ahead.d==170)
  `)
})

test('every streamer Lua file compiles', { skip }, () => {
  for (const f of ['lua/ge/extensions/mapng/streamcore.lua', 'lua/ge/extensions/mapng/streamer.lua', 'lua/ge/extensions/mapng/gcpace.lua', 'scripts/mapng_streamer/modScript.lua']) {
    execFileSync('luajit', ['-bl', path.join(REPO, 'beamng/mapng_streamer', f)], { stdio: 'ignore' });
  }
});

// A name the file defines as a local function, read as a global somewhere (called above its definition): LuaJIT
// compiles that, and it fails only when it runs (in game and the fake drive 2026-12-10: rebuildGrass, releaseTraffic).
test('no streamer function is called as a global above its local definition', { skip }, () => {
  for (const f of ['lua/ge/extensions/mapng/streamcore.lua', 'lua/ge/extensions/mapng/streamer.lua', 'lua/ge/extensions/mapng/gcpace.lua']) {
    const file = path.join(REPO, 'beamng/mapng_streamer', f);
    const src = fs.readFileSync(file, 'utf8');
    const locals = new Set([...src.matchAll(/^\s*local function ([A-Za-z_][\w]*)/gm)].map((m) => m[1]));
    const listing = execFileSync('luajit', ['-bl', file], { encoding: 'utf8' });
    const globals = new Set([...listing.matchAll(/GGET .*; "([A-Za-z_][\w]*)"/g)].map((m) => m[1]));
    const bad = [...locals].filter((n) => globals.has(n));
    assert.deepEqual(bad, [], `${f}: read as globals but defined as local functions: ${bad.join(', ')}`);
  }
});

// gcpace.lua (BeamNG.Earth's pacing): a fake heap and collector. The engine's full collection is seen from the
// heap's fall; garbage past PACE_START of the room under the trigger is stepped away while driving; while paused with
// the heap far up the room a collection is provoked (a ballast), never while driving.
test('the Lua garbage pacing steps the collector before the engine\'s full collection', { skip }, () => {
  const out = luaRun(`
    local g = require('mapng/gcpace')
    local heap, steps, t = 100000, 0, 0
    g.setClock(function() t = t + 0.0001; return t end)
    g.setCollector(function(what, n)
      if what == 'count' then return heap end
      if what == 'step' then steps = steps + 1; heap = heap - 64; return false end
    end)
    g.update(0, false)                       -- base 100 MB, trigger 133 MB
    heap = 60000; local _, from, to = g.update(0.1, false)
    local sawFull = from == 100000 and to == 60000
    local live = 60000
    for i = 1, 30 do heap = heap + 100; g.update(0.2 + i, false) end
    local stepsLow = steps                   -- garbage well under half the room: no stepping
    heap = live + 0.8 * (g.trigger() - live) -- 80 % of the room: stepping
    g.update(30.5, false, true)
    assert(steps == stepsLow, 'do not spend the terrain swap frame stepping the collector')
    g.update(40, false)
    local stepped = steps > stepsLow
    local provokedDriving = g.status().provoked
    heap = live + 0.9 * (g.trigger() - live)
    g.update(50, true)                        -- paused: provoked
    print(string.format('%s %s %d %s %d', tostring(sawFull), tostring(stepsLow == 0), provokedDriving, tostring(stepped), g.status().provoked))
  `).trim();
  assert.equal(out, 'true true 0 true 1');
});

test('the Lua block corner and composition match the package writer\'s', { skip }, () => {
  const W = 1024; const H = 1024; const mpp = 2; const px = 64; const n = 256;
  const fr = streamFrame(W, H, mpp);
  const pts = [[0, 0], [-700.5, 333.2], [1000, -1000], [12.7, -511]];
  const want = pts.map(([x, y]) => blockCornerFor(fr, x, y, n, px));
  // cells: a slope with a hole
  const cells = {};
  for (let cj = 0; cj < 6; cj++) for (let ci = 0; ci < 6; ci++) {
    const h = new Float32Array(px * px); const l = new Uint8Array(px * px);
    for (let k = 0; k < px * px; k++) { h[k] = ci * 3.1 + cj * 0.7 + (k % px) * 0.01 + Math.floor(k / px) * 0.02; l[k] = (ci + cj) % 4; }
    if (ci === 2 && cj === 1) h[100] = NaN;
    cells[`${ci}_${cj}`] = encodeGroundCell(h, l, px).bytes;
  }
  delete cells['3_3'];
  const enc = { zBase: -2, maxHeight: 64 };
  const js = composeBlock({ n, gx0: 64, gy0: 0, px, cellAt: (i, j) => (cells[`${i}_${j}`] ? decodeGroundCell(cells[`${i}_${j}`]) : null), ...enc });
  const jsTer = terBytes(n, js.q, js.layers, ['DefaultMaterial', 'Grass']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapng-cells-')).replaceAll('\\', '/');
  for (const [k, b] of Object.entries(cells)) fs.writeFileSync(path.join(dir, `g_${k}.bin`), b);
  const out = dir + '/lua.ter';
  const res = luaRun(`
-- Reproduce a runtime that permits arrays but rejects pointer operations (BeamNG 0.40.6).
local ffi = require('ffi')
package.loaded.ffi = { new = ffi.new, fill = ffi.fill, string = ffi.string }
local core = require('mapng/streamcore')
local fr = { W = ${W}, H = ${H}, mpp = ${mpp}, x0 = ${fr.xOf(0)}, yTop = ${fr.yOf(0)}, cellPx = ${px}, blockPx = ${n}, zBase = ${enc.zBase}, maxHeight = ${enc.maxHeight}, materials = { 'DefaultMaterial', 'Grass' } }
for _, p in ipairs({ ${pts.map(([x, y]) => `{ ${x}, ${y} }`).join(', ')} }) do local a, b = core.blockCornerFor(fr, p[1], p[2]); io.write(a, ',', b, ';') end
local function cellAt(i, j) local f = io.open('${dir}/g_' .. i .. '_' .. j .. '.bin', 'rb'); if not f then return nil end; local d = f:read('*all'); f:close(); return assert(core.parseCell(d)) end
local job = core.newComposer(fr, 64, 0, cellAt)
while not job:step() do end
local f = io.open('${out}', 'wb'); f:write(job:bytes()); f:close()
`);
  assert.equal(res, want.map((c) => `${c.gx0},${c.gy0};`).join(''));
  const luaTer = new Uint8Array(fs.readFileSync(out));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(luaTer.length, jsTer.length);
  let diff = 0; for (let i = 0; i < jsTer.length; i++) if (luaTer[i] !== jsTer[i]) diff++;
  assert.equal(diff, 0, 'the Lua .ter equals the JS one byte for byte');
});

test('a drive across a package with the engine faked: things come and go with the car', { skip }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mapng-sim-'));
  try {
    const put = (p, d) => { const f = path.join(root, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, d); };
    // a 4 x 4 km level at 2 m: 2048 px, cells of 256 px
    const W = 2048; const H = 2048; const mpp = 2;
    const pk = createStreamPackager({ put, levelName: 'sim', W, H, mpp, cellPx: 256, materials: ['DefaultMaterial', 'Grass'] });
    pk.setSpawn([0, 0, 5]);
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const size = 1024; const heights = new Float32Array(size * size);
      for (let k = 0; k < heights.length; k++) heights[k] = 10 + (k % size) * 0.01;
      await pk.addGround({ heights, layers: new Uint8Array(size * size).fill(1), chunk: { key: `${a}_${b}`, x0: a * 1024, y0: b * 1024, size, core: [a * 1024, b * 1024, a * 1024 + 1024, b * 1024 + 1024] }, dz: 0 });
    }
    // a building and a road every 200 m, trees every 100 m
    for (let x = -1900; x <= 1900; x += 200) for (let y = -1900; y <= 1900; y += 200) {
      const shape = `/levels/sim/chunks/k/b_${x}_${y}.dae`;
      pk.addShapeBounds(shape, '<float_array id="Mesh1-position-array">-10 -10 0 10 10 12</float_array>');
      pk.addObject({ class: 'TSStatic', name: `buildings_${x}_${y}`, shapeName: shape, position: [x, y, 10], collisionType: 'Collision Mesh' });
      pk.addObject({ class: 'DecalRoad', name: `r_${x}_${y}`, material: 'asphalt', drivability: 1, lanesLeft: 1, lanesRight: 1, nodes: [[x - 50, y + 30, 10, 6], [x, y + 30, 10, 6], [x + 150, y + 30, 10, 6]] });
    }
    for (let x = -1950; x <= 1950; x += 100) for (let y = -1950; y <= 1950; y += 100) pk.addForest({ type: 'tree_a', pos: [x, y, 10], rotationMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1 });
    for (let x = -1990; x <= 1990; x += 20) for (let y = -1990; y <= 1990; y += 20) pk.addForest({ type: 'mapng_grass_grass_0', pos: [x, y, 10], rotationMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1 });
    pk.holdTerrainBlock({ class: 'TerrainBlock', name: 'theTerrain' });
    for (const name of ['mapng_grass_cover', 'mapng_weed_cover']) pk.addGroundCover({ class: 'GroundCover', name, maxElements: 1000, radius: 120, Types: [{ layer: 'Grass', probability: 1 }, {}] });
    const blk = pk.block();
    put('levels/sim/art/terrains/terrain.ter', blk.ter);
    put('levels/sim/art/forest/managedItemData.json', JSON.stringify({ tree_a: { class: 'TSForestItemData', shapeFile: '/x.dae' }, mapng_grass_grass_0: { class: 'TSForestItemData', shapeFile: '/g.dae' } }));
    pk.addObject({ class: 'DecalRoad', name: 'aiOnly', material: 'road_invisible', drivability: 1,
      nodes: [[0, 0, 10, 6], [50, 0, 10, 6]] });
    const { manifest } = await pk.finish();
    assert.equal(manifest.counts.grass, 200 * 200);
    const drive = (route, ...more) => {
      fs.mkdirSync(path.join(root, 'temp/mapng_stream/sim'), { recursive: true });
      const r = spawnSync('luajit', [REPO + 'tests/lua/sim.lua', root, 'sim', route, '--speed', '40', '--trace', path.join(root, 't.ndjson'), ...more], { encoding: 'utf8' });
      if (r.error) throw r.error;
      return { r, out: JSON.parse(r.stdout.trim().split('\n').pop() || '{}'), trace: fs.readFileSync(path.join(root, 't.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) };
    };
    const { r, out, trace } = drive('0,0;1800,0;1800,1800;-1800,-1800', '--probe');
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    // (grass every 20 m within 150 m: ~180 clumps; a 128 m cell's 41 more at most each side; trees within 900 m ~250)
    // the AI's road graph: built here and handed over every ~400 m of driving (map.reset() parsing the scene took 440 ms
    // in game), never empty where there are roads, every node and edge well formed (tests/lua/sim.lua navBad)
    assert.ok(out.navMaxNodes > 0, 'a road graph was handed to the game');
    // (buildings not 'dynamic', the cost of every frame they are in view; the rest is: sim.lua checks each object)
    assert.ok(out.buildingsStatic > 0, 'the buildings were checked');
    let driven = 0; let lastAt = null; const gaps = [];
    for (let i = 1; i < trace.length; i++) {
      driven += Math.hypot(trace[i].x - trace[i - 1].x, trace[i].y - trace[i - 1].y);
      if (trace[i].nav > trace[i - 1].nav) { if (lastAt !== null && driven - lastAt < 5000) gaps.push(driven - lastAt); lastAt = driven; }
    }
    // (made again at each block move, the graph being clipped to the block: never twice within 200 m of driving)
    assert.ok(gaps.length >= 3 && gaps.every((g) => g >= 200), `graph rebuild spacing (m): ${gaps.map(Math.round).join(', ')}`);
    const most = Math.max(...trace.map((t) => t.items));
    assert.ok(most < 2500, `forest items at once: ${most}`);
    // a teleport, then rebases every 700 m: all made again in the new frame, nothing left behind
    const jumped = drive('0,0;-1500,0;!1500,1500;1500,-1500', '--set', 'rebaseM=700');
    assert.equal(jumped.r.status, 0, `${jumped.r.stdout}\n${jumped.r.stderr}`);
    assert.ok(jumped.out.vehicleMoves >= 3, `rebases: ${jumped.out.vehicleMoves}`);
    // the grass: one flush a block swap at least (rebuilds flush too), each GroundCover once after the rebases
    assert.ok(out.grassFlushes >= out.swaps && out.swaps > 0, `swaps ${out.swaps}, flushes ${out.grassFlushes}`);
    assert.equal(jumped.out.groundCovers, 2);
    assert.ok(jumped.out.grassFlushes > jumped.out.swaps);
    // a cell file cut short (a text-mode read): one error named, a hole, the drive goes on
    const cell = path.join(root, 'levels/sim/stream/ground/g_3_3.bin');
    fs.writeFileSync(cell, fs.readFileSync(cell).subarray(0, 1000));
    const cut = drive('0,0;800,0');
    assert.match(cut.r.stderr, /ground cell 3_3: 1000 bytes, 196624 expected/);
    assert.equal(cut.out.errors, 1);
    assert.ok(out.swaps >= 3, `block swaps: ${out.swaps}`);
    assert.equal(out.created, out.deleted);
    assert.ok(out.renderRests > 0, 'the drive exercised render recovery');
    assert.ok(out.peakDeletes > 0 && out.peakDeletes <= 24, 'removals stay within the per-frame cap');
    assert.ok(out.maxLive < 400 * 2, `at most this many objects at once: ${out.maxLive}`);
    // (every item made is removed again, but the warm-up's: one a forest type, kept for the session)
    assert.ok(out.warmed >= 1 && out.items > out.warmed && out.items - out.warmed === out.itemsRemoved, `items ${out.items}, removed ${out.itemsRemoved}, warmed ${out.warmed}`);
    assert.ok(out.minInsideBlockM > 300, `the car stayed well inside the block: ${out.minInsideBlockM}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
