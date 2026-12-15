// The one-sort city sites loader (beamng/mapng_streamer/lua/ge/extensions/mapng/zoneload.lua) under plain LuaJIT,
// against a stand-in for the game's sortedList that sorts after every create exactly as the game's does. Checks that
// the one-sort load gives the same order, names, ids and old-id map as the per-insertion load, and that installing and
// removing it leaves the class as it was (the last line of output: the module logs above it). Skipped where luajit is not installed. The game's own file is checked in
// game (docs/streaming/design.md, "Road names at load").
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replaceAll('\\', '/');
const hasLuajit = spawnSync('luajit', ['-v']).status === 0;
const skip = hasLuajit ? false : 'luajit is not installed';

function luaRun(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapng-zone-'));
  const file = path.join(dir, 't.lua');
  fs.writeFileSync(file, `package.path = '${REPO}/beamng/mapng_streamer/lua/ge/extensions/?.lua;' .. package.path\n${code}`);
  try { return execFileSync('luajit', [file], { encoding: 'utf8' }).trim().split(/\r?\n/).pop(); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// The game's sortedList as it behaves (create sorts unless skipSort; new objects start at sortOrder 999999).
const FAKE_SORTED_LIST = `
local C = {}
function C:init(name, parent, ctor) self.objectConstructor = ctor; self.name = name; self.parent = parent; self:clear() end
C.postClear = function() end
C.postCreate = function() end
function C:clear() self.objects = {}; self.sorted = {}; self.byName = {}; self.postClear() end
function C:create(name, forceId, skipSort)
  local obj = self.objectConstructor(self.parent, name, forceId)
  self.objects[obj.id] = obj
  if not skipSort then self:sort() end
  self.postCreate(obj)
  return obj
end
function C:sort()
  for k in pairs(self.sorted) do self.sorted[k] = nil end
  for _, o in pairs(self.objects) do table.insert(self.sorted, o) end
  table.sort(self.sorted, function(a, b) return a.sortOrder < b.sortOrder end)
  for i, o in ipairs(self.sorted) do o.sortOrder = i end
end
function C:onDeserialized(data, oldIdMap)
  self:clear()
  for _, d in ipairs(data or {}) do
    local o = self:create(d.name)
    o:onDeserialized(d, oldIdMap)
    oldIdMap[tonumber(d.oldId)] = o.id
  end
end
package.loaded['/lua/ge/extensions/gameplay/util/sortedList'] = function(...)
  local o = setmetatable({}, C); C.__index = C; o:init(...); return o
end
local nextId = 0
local Zone = {}
Zone.__index = Zone
function Zone:onDeserialized(d) self.prio = d.prio end
function newZone(parent, name) nextId = nextId + 1; return setmetatable({ id = nextId, name = name, sortOrder = 999999 }, Zone) end
function makeData(n)
  local data = {}
  for i = 1, n do data[i] = { name = 'Road ' .. (i % 97), oldId = 1000 + i, prio = i % 5 } end
  return data
end
function listOf(n, data)
  local l = package.loaded['/lua/ge/extensions/gameplay/util/sortedList']('zones', {}, newZone)
  local map = {}
  l:onDeserialized(data, map)
  local out = {}
  for i, o in ipairs(l.sorted) do out[i] = table.concat({ o.name, o.sortOrder, o.prio, o.id - (l.sorted[1].id - 1) }, ':') end
  local m = {}
  for old, id in pairs(map) do m[#m + 1] = old .. '>' .. (id - (l.sorted[1].id - 1)) end
  table.sort(m)
  return table.concat(out, ','), table.concat(m, ','), l
end
`;

test('one sort gives the same zone list as the game\'s sort after every zone', { skip }, () => {
  const out = luaRun(`${FAKE_SORTED_LIST}
    local zl = require('mapng/zoneload')
    local data = makeData(600)
    local slowOrder, slowMap = listOf(600, data)
    assert(zl.install(), 'install')
    local fastOrder, fastMap, l = listOf(600, data)
    assert(zl.uninstall(), 'uninstall')
    print(slowOrder == fastOrder, slowMap == fastMap, #l.sorted, zl.counts.entries)
  `);
  assert.equal(out, 'true\ttrue\t600\t600');
});

test('the game\'s loader is back after uninstall, and a second build neither takes nor removes it', { skip }, () => {
  const out = luaRun(`${FAKE_SORTED_LIST}
    local zl = require('mapng/zoneload')
    local probe = package.loaded['/lua/ge/extensions/gameplay/util/sortedList']('p', {}, newZone)
    local C = getmetatable(probe)
    local original = C.onDeserialized
    -- a second build: the same file loaded again is a separate module with its own owner token
    local other = dofile('${REPO}/beamng/mapng_streamer/lua/ge/extensions/mapng/zoneload.lua')
    assert(zl.install())
    local patched = C.onDeserialized ~= original
    local otherTakes = other.install()
    local otherRemoves = other.uninstall()
    local stillPatched = C.onDeserialized ~= original
    zl.uninstall()
    print(patched, otherTakes, otherRemoves, stillPatched, C.onDeserialized == original, zl.installed())
  `);
  assert.equal(out, 'true\tfalse\tfalse\ttrue\ttrue\tfalse');
});

test('without the game\'s sortedList nothing is changed', { skip }, () => {
  const out = luaRun(`
    local zl = require('mapng/zoneload')
    print(zl.install(), zl.installed(), zl.uninstall())
  `);
  assert.equal(out, 'false\tfalse\tfalse');
});

test('the bundled streamer installs the one-sort loader for its own streamed level and removes it once the world is ready', { skip }, async () => {
  const { STREAMER_FILES, STREAMER_MANIFEST } = await import('../services/streamerModFiles.generated.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mapng-mod-')).replaceAll('\\', '/');
  try {
    for (const [name, text] of Object.entries(STREAMER_FILES)) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    const script = Object.keys(STREAMER_FILES).find((p) => p.endsWith('/modScript.lua'));
    const out = luaRun(`${FAKE_SORTED_LIST}
      package.path = '${root}/lua/ge/extensions/?.lua;' .. package.path
      local registered
      function setExtensionUnloadMode(name, mode) registered = name end
      dofile('${root}/${script}')
      local bundled = require((registered:gsub('_', '/')))
      local zl = require((registered:gsub('_streamer', '/zoneload')))
      freeroam_freeroam = { spawningOptionsHelper = { trafficMode = 'enabled' } }
      FS = { fileExists = function(_, p) return p == '/levels/test/stream/${STREAMER_MANIFEST}' end }
      bundled.onClientPreStartMission('/levels/other/main.level.json')
      local onOther = zl.installed()
      bundled.onClientPreStartMission('/levels/test/main.level.json')
      local onOwn = zl.installed()
      bundled.onWorldReadyState(1)
      local atOne = zl.installed()
      bundled.onWorldReadyState(2)
      local atTwo = zl.installed()
      bundled.onClientPreStartMission('/levels/test/main.level.json')
      bundled.onClientEndMission()
      print(onOther, onOwn, atOne, atTwo, zl.installed())
    `);
    assert.equal(out, 'false\ttrue\ttrue\tfalse\tfalse');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
