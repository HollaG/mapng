// The level map mod's Lua (beamng/mapng_levelmap) under plain LuaJIT: routing on a graph the export makes
// (services/levelMapData.js), and the extension with the engine faked: the M key taken over and given back, the page's
// calls, the GPS pins and arrival. Skipped where luajit is not installed (work/luajit/src is tried too).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { frameBounds, frameLatLngAt } from '../services/mapFrame.js';
import { buildLevelMapPart, finishLevelMap, levelFrame } from '../services/levelMapData.js';
import { luaLiteral } from '../beamng/mapng_levelmap/ui/ui-vue/mods/mapnglm/mapmath.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LUAJIT = ['luajit', path.resolve(REPO, '../luajit/src/luajit.exe'), path.resolve(REPO, '../luajit/src/luajit')].find((p) => spawnSync(p, ['-v']).status === 0);
const skip = LUAJIT ? false : 'luajit is not installed';
const EXT = path.join(REPO, 'beamng/mapng_levelmap/lua/ge/extensions').split(path.sep).join('/');

// (a LuaJIT built from source finds its jit.* modules, for -bl, next to it)
const LUA_ENV = LUAJIT && LUAJIT !== 'luajit' ? { ...process.env, LUA_PATH: `${path.dirname(LUAJIT).split(path.sep).join('/')}/?.lua;;` } : process.env;
function luaRun(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapng-lm-'));
  const file = path.join(dir, 't.lua');
  fs.writeFileSync(file, `package.path = '${EXT}/?.lua;' .. package.path\n${code}`);
  try { return execFileSync(LUAJIT, [file], { encoding: 'utf8', env: LUA_ENV }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const WS = 2000;
const bounds = frameBounds({ lat: 1.3, lng: 103.8 }, WS, WS);
const ll = (x, y) => frameLatLngAt(bounds, x / WS + 0.5, 0.5 - y / WS);
const way = (id, pts, tags) => ({ id, type: 'road', tags, geometry: pts.map(([x, y]) => ll(x, y)) });

// A grid of streets 200 m apart (-600..600), a fast ring road round it, a one-way street and a private shortcut
function graphJson() {
  const f = []; let id = 1;
  // (a node at every crossing, as OSM ways share them)
  const steps = [-600, -400, -200, 0, 200, 400, 600];
  for (const k of steps) {
    f.push(way(id++, steps.map((t) => [t, k]), { highway: 'residential', name: `Row ${k}` }));
    f.push(way(id++, steps.map((t) => [k, t]), { highway: 'residential', name: `Col ${k}` }));
  }
  f.push(way(id++, [[-600, -600], [-800, -800], [800, -800], [800, 800], [600, 600]], { highway: 'trunk', maxspeed: '100', name: 'Ring' }));
  f.push(way(id++, [[-600, 700], [600, 700]], { highway: 'primary', oneway: 'yes', name: 'East Only' }));
  f.push(way(id++, [[-600, 600], [-600, 700]], { highway: 'residential' }));
  f.push(way(id++, [[600, 600], [600, 700]], { highway: 'residential' }));
  f.push(way(id++, [[-500, -500], [500, 500]], { highway: 'service', access: 'private', name: 'Private' }));
  const part = buildLevelMapPart(f, levelFrame(bounds, WS), [-1000, -1000, 1000, 1000]);
  return finishLevelMap([{ part }], { level: 'lmtest', mod: 'mapnglm', box: [-1000, -1000, 1000, 1000], streamed: false });
}

test('every level map Lua file compiles', { skip }, () => {
  for (const f of ['lua/ge/extensions/mapnglm/levelmap.lua', 'lua/ge/extensions/mapnglm/routecore.lua', 'scripts/mapnglm_levelmap/modScript.lua']) {
    execFileSync(LUAJIT, ['-bl', path.join(REPO, 'beamng/mapng_levelmap', f)], { stdio: 'ignore', env: LUA_ENV });
  }
});

test('no level map function is called as a global above its local definition', { skip }, () => {
  for (const f of ['lua/ge/extensions/mapnglm/levelmap.lua', 'lua/ge/extensions/mapnglm/routecore.lua']) {
    const file = path.join(REPO, 'beamng/mapng_levelmap', f);
    const src = fs.readFileSync(file, 'utf8');
    const locals = new Set([...src.matchAll(/^\s*local function ([A-Za-z_][\w]*)/gm)].map((m) => m[1]));
    const listing = execFileSync(LUAJIT, ['-bl', file], { encoding: 'utf8', env: LUA_ENV });
    const globals = new Set([...listing.matchAll(/GGET .*; "([A-Za-z_][\w]*)"/g)].map((m) => m[1]));
    assert.deepEqual([...locals].filter((n) => globals.has(n)), [], f);
  }
});

test('routing: snaps, shortest time, one-way streets, private roads last, the route\'s pins', { skip }, () => {
  const { graph } = graphJson();
  const out = luaRun(`
local rc = require('mapnglm/routecore')
local g = rc.build(${luaLiteral(graph)})
local function show(r) return string.format('%.0f %.0f %s', r.length or -1, r.time or -1, tostring(r.missed)) end
-- along one street: straight
local a = rc.route(g, { { -390, -195 }, { 390, -205 } })
print('straight', show(a))
-- a snap 12 m off the road
local s = rc.snap(g, 105, -188)
print('snap', string.format('%.1f %.1f %.1f', s.x, s.y, s.dist))
-- across the grid corner to corner
local b = rc.route(g, { { -600, -600 }, { 600, 600 } })
print('corner', show(b))
-- along East Only, west to east, then back: the way back must avoid it
local e1 = rc.route(g, { { -500, 700 }, { 500, 700 } })
local e2 = rc.route(g, { { 500, 700 }, { -500, 700 } })
print('oneway', show(e1), show(e2))
-- via a stop
local v = rc.route(g, { { -600, 0 }, { 0, 0 }, { 0, 400 } })
print('via', show(v), #v.stops, string.format('%.0f', v.stops[1]))
-- no road near
print('far', tostring(rc.route(g, { { 0, 0 }, { 5000, 5000 } }).missed))
-- pins along the route
local cum = rc.cumulative(b.pts)
local pins = rc.pins(b.pts, cum, 0, 1500, 250)
print('pins', #pins, string.format('%.0f', cum[#cum]))
local p = rc.project(b.pts, cum, 0, -790)
print('project', string.format('%.0f %.1f', p.along, p.dist))
print('thin', #rc.thin(b.pts, 3) >= 4)
`);
  // (print separates its arguments with tabs)
  const line = (k) => { const l = out.split(/\r?\n/).map((x) => x.trim().split(/\s+/)).find((x) => x[0] === k); assert.ok(l, `${k} missing:\n${out}`); return l.slice(1); };
  assert.deepEqual(line('straight').map(Number).slice(0, 1), [780]);
  assert.deepEqual(line('snap'), ['105.0', '-200.0', '12.0']);
  // (the fastest, not the shortest: the 100 km/h ring, 3766 m in 136 s, beats 2400 m of 30 km/h streets (288 s) and
  // the private diagonal (1697 m at 20 km/h, counted five times))
  const [cl, ct] = line('corner').map(Number);
  assert.ok(Math.abs(cl - 3766) <= 2 && Math.abs(ct - 136) <= 2, `corner route ${cl} m ${ct} s`);
  const ow = line('oneway');
  assert.equal(Number(ow[0]), 1000, 'with the one-way street');
  assert.ok(Number(ow[3]) > 1000, `against it: round by the grid (${ow[3]} m)`);
  const via = line('via');
  assert.equal(Number(via[0]), 1000); assert.equal(via[3], '2'); assert.equal(via[4], '600');
  assert.equal(line('far')[0], '2');
  assert.deepEqual(line('pins'), ['6', '3766']);
  assert.deepEqual(line('project'), ['1083', '10.0']);
  assert.equal(line('thin')[0], 'true');
});

test('the extension: M taken over in its level only, the map pauses, routes drive the arrows, arrival clears them', { skip }, () => {
  const { graph, map } = graphJson();
  const out = luaRun(`
local logged = {}
function log(l, tag, m) logged[#logged + 1] = m end
local calls = {}
local function rec(s) calls[#calls + 1] = s end
-- the engine, faked
local stockToggled = 0
freeroam_bigMapMode = { toggleBigMap = function() stockToggled = stockToggled + 1 end, enterBigMap = function() end }
ui_router = { navigate = function(r) rec('nav ' .. r) end }
guihooks = { trigger = function(h, d) rec('hook ' .. h .. ' ' .. tostring(type(d) == 'table' and d.msg or '')) end }
local paused = false
simTimeAuthority = { getPause = function() return paused end, pause = function(p) paused = p end }
local pins
core_groundMarkers = { setPath = function(w) pins = w end }
local V = {}; V.__index = V
function V:normalized() return self end
function vec3(x, y, z) return setmetatable({ x = x, y = y, z = z }, V) end
local mission = '/levels/lmtest/main.level.json'
function getMissionFilename() return mission end
local files = { ['/levels/lmtest/mapng_map/map.json'] = ${luaLiteral(map)}, ['/levels/lmtest/mapng_map/graph.json'] = ${luaLiteral(graph)} }
function jsonReadFile(p) return files[p] end
function readFile(p) return files[p] and 'x' or nil end
local car = { x = -600, y = 0, z = 0 }
local veh = { getPosition = function() return car end, getDirectionVector = function() return { x = 1, y = 0, z = 0 } end, getVelocity = function() return { x = 0, y = 0, z = 0 } end }
function getPlayerVehicle() return veh end
career_career = { isActive = function() return false end }

local M = require('mapnglm/levelmap')
-- another level's map.json: nothing
files['/levels/lmtest/mapng_map/map.json'].mod = 'mapngother'
M.onClientPostStartMission(); M.onUpdate(0.1)
print('other', tostring(M._state().active), tostring(freeroam_bigMapMode.toggleBigMap ~= nil and M._state().swapped == nil))
files['/levels/lmtest/mapng_map/map.json'].mod = 'mapnglm'
M.onClientPostStartMission(); M.onUpdate(0.1)
print('active', tostring(M._state().active), tostring(M._state().swapped ~= nil))
freeroam_bigMapMode.toggleBigMap()
print('m', calls[#calls], stockToggled)
M.mapOpened(true)
print('paused', tostring(paused))
local ans = M.uiRoute({ { x = 0, y = 0, name = 'Centre' }, { x = 0, y = 400, name = 'Home' } })
print('route', tostring(ans.ok), string.format('%.0f', ans.length))
M.mapOpened(false)
print('resumed', tostring(paused))
-- the page gone without closing (the UI reloaded): the game not left paused
M.mapOpened(true); M.uiState(); M.onUpdate(1); local still = paused; M.onUpdate(2.5)
print('watchdog', tostring(still), tostring(paused), tostring(M._state().open))
local st = M.uiState()
print('state', st.level, #st.stops, string.format('%.0f', st.route.left))
print('line', #M.uiRouteLine().pts >= 4)
M.onUpdate(1.1)
print('pins', pins and #pins or 0, pins and string.format('%.0f %.0f', pins[#pins].x, pins[#pins].y) or '')
-- drive to the first stop, then the last
car.x, car.y = -20, 0; M.onUpdate(1.1)
print('stop1', #M._state().stops, calls[#calls])
car.x, car.y = 0, 380; M.onUpdate(1.1)
print('arrived', tostring(M._state().route == nil), calls[#calls], tostring(pins))
-- off the route: planned again (after REROUTE_S)
M.uiRoute({ { x = 600, y = 600 } })
M._state().lastPlan = -1000
car.x, car.y = 300, -400; M.onUpdate(1.1)
print('reroute', calls[#calls])
-- teleport onto the nearest road
local tp
spawn = { safeTeleport = function(v, pos) tp = pos end }
function quat() return {} end
function quatFromDir() return {} end
local okTp = M.uiTeleport(105, -188)
print('teleport', tostring(okTp.ok), string.format('%.0f %.0f', tp.x, tp.y))
-- career: the stock map back
career_career.isActive = function() return true end; M.onUpdate(0.1)
print('career', tostring(M._state().swapped == nil))
-- leaving the level: the stock map back
career_career.isActive = function() return false end; M.onUpdate(0.1)
M.onClientEndMission()
freeroam_bigMapMode.toggleBigMap()
print('left', stockToggled, tostring(M._state().active))
`);
  const line = (k) => { const l = out.split(/\r?\n/).map((x) => x.trim().split(/\s+/)).find((x) => x[0] === k); assert.ok(l, `${k} missing:\n${out}`); return l.slice(1); };
  assert.deepEqual(line('other'), ['false', 'true']);
  assert.deepEqual(line('active'), ['true', 'true']);
  assert.deepEqual(line('m'), ['nav', 'mapnglmMap', '0']);
  assert.deepEqual(line('paused'), ['true']);
  assert.deepEqual(line('route'), ['true', '1000']);
  assert.deepEqual(line('resumed'), ['false']);
  assert.deepEqual(line('watchdog'), ['true', 'false', 'false']);
  assert.deepEqual(line('state'), ['lmtest', '2', '1000']);
  assert.deepEqual(line('line'), ['true']);
  assert.deepEqual(line('pins'), ['4', '0', '400']);
  assert.equal(line('stop1')[0], '1');
  assert.ok(line('stop1').join(' ').includes('Stop reached: Centre'));
  assert.equal(line('arrived')[0], 'true');
  assert.ok(line('arrived').join(' ').includes('Arrived: Home'));
  assert.equal(line('arrived').at(-1), 'nil', 'the arrows cleared');
  assert.ok(line('reroute').join(' ').includes('Route planned again'));
  assert.deepEqual(line('teleport'), ['true', '105', '-200']);
  assert.deepEqual(line('career'), ['true']);
  assert.deepEqual(line('left'), ['1', 'false']);
});
