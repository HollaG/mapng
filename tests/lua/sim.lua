-- A fake of the engine API the streamer uses, and a drive across a streamed level's package with it.
--   luajit tests/lua/sim.lua <dir holding levels/> <level name> [path: x0,y0;x1,y1;...] [--speed m/s] [--json out]
-- Checks (exit 1 on a failure): the block is swapped as the car moves and its .ter equals the cells it was made from;
-- objects are made only within their radius and deleted past it; nothing is made twice; collision is turned on only
-- near the car; forest items come and go with their cells; nothing is left once every object is far.
-- The engine's behaviour is NOT simulated: object creation always succeeds, cost is zero. It tests the streamer's
-- logic and its file handling, not the game.

local root = arg[1]; local level = arg[2]
local pathArg = arg[3] or ''
local speed = 25
local jsonOut = nil
local traceOut = nil
for i = 1, #arg do if arg[i] == '--speed' then speed = tonumber(arg[i + 1]) end; if arg[i] == '--json' then jsonOut = arg[i + 1] end; if arg[i] == '--trace' then traceOut = arg[i + 1] end end
assert(root and level, 'usage: sim.lua <root> <level> [path]')

package.path = root .. '/../?.lua;' .. package.path
local here = debug.getinfo(1, 'S').source:sub(2):match('^(.*)/[^/]*$') or '.'
package.path = here .. '/../../beamng/mapng_streamer/lua/ge/extensions/?.lua;' .. package.path

-- ── files: '/levels/..' and '/temp/..' under root ──
local realOpen = io.open
local function real(p) p = p:gsub('^/', ''); return root .. '/' .. p end
io.open = function(p, mode) return realOpen(real(p), mode) end
function readFile(p) local f = realOpen(real(p), 'rb'); if not f then return nil end; local d = f:read('*all'); f:close(); return d end
function writeFile(p, d) local f = realOpen(real(p), 'wb'); f:write(d); f:close(); return true end
FS = {}
function FS:fileExists(p) local f = realOpen(real(p), 'rb'); if f then f:close(); return true end; return false end
function FS:directoryCreate(p)
  if package.config:sub(1, 1) == '\\' then return end  -- the Windows test creates the temp directory
  os.execute('mkdir -p "' .. real(p) .. '"')
end
function FS:removeFile(p) os.remove(real(p)) end

-- ── JSON (a small decoder: the game has jsonDecode) ──
local function decode(s)
  local i = 1
  local function ws() i = s:find('[^ \t\r\n]', i) or #s + 1 end
  local val
  local function str()
    local out = {}; i = i + 1
    while true do
      local c = s:sub(i, i)
      if c == '"' then i = i + 1; return table.concat(out) end
      if c == '\\' then
        local n = s:sub(i + 1, i + 1)
        local map = { n = '\n', t = '\t', r = '\r', b = '\b', f = '\f', ['"'] = '"', ['\\'] = '\\', ['/'] = '/' }
        if n == 'u' then out[#out + 1] = '?'; i = i + 6 else out[#out + 1] = map[n] or n; i = i + 2 end
      else out[#out + 1] = c; i = i + 1 end
    end
  end
  function val()
    ws()
    local c = s:sub(i, i)
    if c == '{' then
      local t = {}; i = i + 1; ws()
      if s:sub(i, i) == '}' then i = i + 1; return t end
      while true do ws(); local k = str(); ws(); i = i + 1; t[k] = val(); ws(); local d = s:sub(i, i); i = i + 1; if d == '}' then return t end end
    elseif c == '[' then
      local t = {}; i = i + 1; ws()
      if s:sub(i, i) == ']' then i = i + 1; return t end
      while true do t[#t + 1] = val(); ws(); local d = s:sub(i, i); i = i + 1; if d == ']' then return t end end
    elseif c == '"' then return str()
    elseif s:sub(i, i + 3) == 'true' then i = i + 4; return true
    elseif s:sub(i, i + 4) == 'false' then i = i + 5; return false
    elseif s:sub(i, i + 3) == 'null' then i = i + 4; return nil
    else local num = s:match('^-?[%d.eE+-]+', i); i = i + #num; return tonumber(num) end
  end
  return val()
end
jsonDecode = decode

-- ── the scene ──
local objects = {}; local nextId = 1000; local byName = {}
local counts = { created = 0, deleted = 0, reloads = 0, navResets = 0, swaps = 0, items = 0, itemsRemoved = 0 }
local changes = { DecalRoad = 0, TSStatic = 0 }
local function newObj(class)
  local o = { class = class, fields = {}, children = {} }
  function o:setField(k, _, v) self.fields[k] = v end
  function o:getField(k) return self.fields[k] or '' end
  function o:setPosition(p) self.pos = { p.x, p.y, p.z } end
  function o:getPosition() local p = self.pos or { 0, 0, 0 }; return { x = p[1], y = p[2], z = p[3] } end
  function o:registerObject(name)
    if changes[class] then changes[class] = changes[class] + 1 end
    nextId = nextId + 1; self.id = nextId; objects[self.id] = self
    if name and name ~= '' then self.name = name; byName[name] = self end
    if class ~= 'SimGroup' and class ~= 'Forest' and class ~= 'TSForestItemData' then counts.created = counts.created + 1 end
    return true
  end
  function o:getId() return self.id end
  o.getID = o.getId
  function o:delete()
    if changes[class] then changes[class] = changes[class] + 1 end
    objects[self.id] = nil; if self.name then byName[self.name] = nil end; counts.deleted = counts.deleted + 1; self.dead = true
  end
  function o:addObject(c) self.children[#self.children + 1] = c end
  function o:insertNodeNoRegen(p, w) self.nodes = self.nodes or {}; self.nodes[#self.nodes + 1] = { p.x, p.y, p.z, w } end
  function o:regenerate() end
  function o:setTransform(m) self.m = m end
  function o:setScale(v) self.scale = v end
  function o:postApply()
    if class == 'TerrainBlock' then counts.swaps = counts.swaps + 1; self.boundFile = self.fields.terrainFile end
  end
  function o:setRenderEnabled(on) self.render = on end
  if class == 'Forest' then
    local data = { items = {}, n = 0 }
    function data:createNewItem(d, m, sc) self.n = self.n + 1; local it = { d = d, pos = { m.p.x, m.p.y, m.p.z } }; self.items[it] = true; counts.items = counts.items + 1; return it end
    function data:removeItem(it) self.items[it] = nil; counts.itemsRemoved = counts.itemsRemoved + 1 end
    function o:getData() return data end
  end
  return o
end
function createObject(class) return newObj(class) end
scenetree = { MissionGroup = newObj('SimGroup') }
function scenetree.findObject(name) return byName[name] end
function scenetree.findObjectById(id) return objects[id] end
function scenetree.findClassObjects(class) local out = {}; for _, o in pairs(objects) do if o.class == class and o.name then out[#out + 1] = o.name end end; return out end
function vec3(x, y, z)
  local v = { x = x or 0, y = y or 0, z = z or 0 }
  function v:set(a, b, c) self.x, self.y, self.z = a, b, c end
  return v
end
function MatrixF() local m = { c = {}, p = { x = 0, y = 0, z = 0 } }; function m:setColumn(i, v) self.c[i] = { v.x, v.y, v.z } end; function m:setPosition(v) self.p = { x = v.x, y = v.y, z = v.z } end; return m end
be = { reloadCollision = function() counts.reloads = counts.reloads + 1 end, queueAllObjectLua = function() end }
-- map.reset(nodes): the graph's shape checked as the game's map.lua would take it (BeamNG.Earth navgraph.lua:330-356)
counts.navBad, counts.navMaxNodes, counts.navStale = 0, 0, 0
local mapNow = { nodes = {} }
-- the stock traffic, started with the level (before any graph of ours), keeps the node table it found
-- (gameplay/traffic.lua onTrafficStarted: mapNodes = map.getMap().nodes); its respawn search finds a road on the live
-- map and then reads mapNodes[n1] (traffic.lua getNextSpawnPoint: "attempt to index a nil value", in game 2026-12-10)
local trafficNodes = mapNow.nodes
map = {
  reset = function(nodes)
    counts.navResets = counts.navResets + 1
    if type(nodes) ~= 'table' then counts.navBad = counts.navBad + 1; return end
    local n = 0
    for name, nd in pairs(nodes) do
      n = n + 1
      if type(nd.pos) ~= 'table' or not nd.radius or type(nd.links) ~= 'table' then counts.navBad = counts.navBad + 1 end
      for other, e in pairs(nd.links) do
        if not nodes[other] or nodes[other].links[name] ~= e then counts.navBad = counts.navBad + 1 end
        if not (e.inNode and e.outNode and e.inPos and e.outPos and e.drivability and e.speedLimit and type(e.lanes) == 'string' and e.lanes:match('^[+-]*$')) then counts.navBad = counts.navBad + 1 end
      end
    end
    if n > counts.navMaxNodes then counts.navMaxNodes = n end
    -- every node inside the physics block less its margin (the clip; 1 m slack)
    local st = package.loaded['mapng/streamer'] and package.loaded['mapng/streamer']._state()
    if st and st.block then
      local x0, y0, x1, y1 = package.loaded['mapng/streamcore'].blockBox(st.fr, st.block.gx0, st.block.gy0, package.loaded['mapng/streamer'].cfg.navEdgeM - 1)
      for _, nd in pairs(nodes) do if nd.pos.x < x0 or nd.pos.x > x1 or nd.pos.y < y0 or nd.pos.y > y1 then counts.navOutside = counts.navOutside + 1 end end
    end
    -- loadMap empties the old node table first, then installs the new one (BeamNG.Earth research 2026-10-10 §2.7.2)
    for k in pairs(mapNow.nodes) do mapNow.nodes[k] = nil end
    mapNow = { nodes = nodes }
  end,
  getMap = function() return mapNow end,
  -- after the frame's apply: every node of the live map must be in the table the traffic holds
  checkTraffic = function()
    for k in pairs(mapNow.nodes) do if trafficNodes[k] == nil then counts.navStale = counts.navStale + 1; return end end
  end,
}
counts.grassFlushes = 0
function flushGroundCoverGrids() counts.grassFlushes = counts.grassFlushes + 1 end
Sim = { getDataBlockSet = function() return { addObject = function() end } end }
function log(l, tag, msg) if l == 'E' then io.stderr:write('[E] ' .. msg .. '\n') elseif os.getenv('SIM_LOG') then io.stderr:write('[' .. l .. '] ' .. msg .. '\n') end end
core_levels = { getLevelName = function() return level end }
function getMissionFilename() return '/levels/' .. level .. '/main.level.json' end
local clockT = 0
os.clock = function() return clockT end   -- (a fake wall clock: every frame 1/60 s; the budget never runs out)

-- the level's TerrainBlock and its forest item types, as the level file would make them
local tb = newObj('TerrainBlock'); tb:registerObject('theTerrain')
local manText = readFile('/levels/' .. level .. '/stream/manifest.json')
local man = decode(manText)
do
  local types = readFile('/levels/' .. level .. '/art/forest/managedItemData.json')
  if types then for name in pairs(decode(types)) do local d = newObj('TSForestItemData'); d:registerObject(name) end end
end
-- the level's GroundCover objects, as its scene makes them
for _, def in ipairs(man.groundCover or {}) do local g = newObj('GroundCover'); g:registerObject(def.name) end
counts.created = 0

-- ── the car ──
local car = { x = 0, y = 0, vx = 0, vy = 0 }
-- (the car's level position is car.x, car.y; the game sees it in the world frame: minus the streamer's origin)
local origin = function() local st = package.loaded['mapng/streamer'] and package.loaded['mapng/streamer']._state(); return st and st.ox or 0, st and st.oy or 0 end
counts.vehicleMoves = 0
local vehicle = {
  getPosition = function() local ox, oy = origin(); return { x = car.x - ox, y = car.y - oy, z = 0 } end,
  getVelocity = function() return { x = car.vx, y = car.vy, z = 0 } end,
  -- (a rebase moves the car in the world, not on the map: its level position stays)
  setClusterPosRelRot = function() counts.vehicleMoves = counts.vehicleMoves + 1 end,
  queueLuaCommand = function() end,
  getID = function() return 1 end,
}
-- ── the game's traffic (gameplay/traffic.lua) and freeroam's level-start choice, faked ──
-- One AI car, first standing where the ground is not (off the map): the streamer must hold the traffic until its first
-- road graph (BeamNG.Earth navgraph.lua:1072-1116), then respawn that car (forceTeleport) onto the graph.
counts.trafficSetups, counts.trafficEarly, counts.trafficTeleports, counts.navOutside = 0, 0, 0, 0
freeroam_freeroam = { spawningOptionsHelper = { trafficMode = 'enabled', trafficParked = 'enabled', trafficPolice = 'disabled', trafficAmount = 5 } }
local trafficState = 'off'
local aiCar = { x = 1e5, y = 1e5 }
local aiObj = { getPosition = function() local ox, oy = origin(); return { x = aiCar.x - ox, y = aiCar.y - oy, z = 0 } end, getActive = function() return true end }
gameplay_traffic = {
  getState = function() return trafficState end,
  setupTraffic = function() counts.trafficSetups = counts.trafficSetups + 1; if counts.navResets == 0 then counts.trafficEarly = counts.trafficEarly + 1 end; trafficState = 'on' end,
  getTrafficData = function() return { [2] = { isAi = true } } end,
  forceTeleport = function() counts.trafficTeleports = counts.trafficTeleports + 1; aiCar.x, aiCar.y = car.x, car.y end,
}
-- the engine's frame metrics (Engine.Debug.getLastPerformanceMetrics): a heavy 40 ms "Ticking" every frame, so the
-- engine debt (streamer cfg engineFreeMs) is charged after every frame of ours; the drive's checks must still pass
Engine = { Debug = { getLastPerformanceMetrics = function(t) t.Ticking = 40; t.Render = 90; t.virtAvailable = 75083112448; return t end } }
function getObjectByID(id) if id == 2 then return aiObj elseif id == 1 then return vehicle end end
function getPlayerVehicle() return vehicle end
function getAllVehicles() return { vehicle } end

local streamer = require('mapng/streamer')
local core = streamer._core
streamer.onClientPreStartMission('/levels/' .. level .. '/main.level.json')
if freeroam_freeroam.spawningOptionsHelper.trafficMode ~= 'disabled' then fail('traffic not held at level start') end
streamer.onClientPostStartMission()
local S = streamer._state()
assert(S, 'the streamer did not start')

-- the route
local pts = {}
-- ("!x,y": a teleport to there, not a drive)
for bang, a, b in pathArg:gmatch('(!?)(-?[%d.]+),(-?[%d.]+)') do pts[#pts + 1] = { tonumber(a), tonumber(b), jump = bang == '!' } end
for i = 1, #arg do
  if arg[i] == '--set' then local k, v = arg[i + 1]:match('^([%w_]+)=(.*)$'); streamer.set(k, tonumber(v) or (v == 'true' and true) or (v == 'false' and false) or v) end
end
if #pts == 0 then local sp = man.spawn or { 0, 0 }; pts = { { sp[1], sp[2] } } end
car.x, car.y = pts[1][1], pts[1][2]

local fails = {}
local function fail(m) fails[#fails + 1] = m; io.stderr:write('FAIL ' .. m .. '\n') end
local maxLive, frames = 0, 0
local function liveObjects() local n = 0; for _, o in pairs(objects) do if o.class ~= 'SimGroup' and o.class ~= 'Forest' and o.class ~= 'TerrainBlock' and o.class ~= 'TSForestItemData' and o.class ~= 'GroundCover' then n = n + 1 end end; return n end
local function groundCovers() local n = 0; for _, o in pairs(objects) do if o.class == 'GroundCover' then n = n + 1 end end; return n end
local trace = {}
local peakDeletes = 0
local function frame()
  clockT = clockT + 1 / 60; frames = frames + 1
  -- (every 900th frame a long one: the hitch log must name it)
  local previousMoves = counts.vehicleMoves
  streamer.onUpdate(frames % 900 == 0 and 0.3 or 1 / 60, frames < 500 and 1 / 120 or 1 / 60); map.checkTraffic()
  assert(not (S.fw.navMs and (S.fw.swapMs or S.fw.reloadMs)), 'road graph stacked with terrain or collision')
  if S.fw.swapMs then
    assert(not next(S.fw.made) and S.fw.cellsRead == 0, 'kept loading after terrain swap')
  end
  if car.vx ~= 0 or car.vy ~= 0 then
    local made = 0
    for _, n in pairs(S.fw.made) do made = made + n end
    assert(not S.filling, 'backlog raised the driving budget')
    assert(made <= streamer.cfg.movingBatch and S.fw.deleted <= streamer.cfg.movingBatch, 'driving batch exceeded')
    assert(#S.fw.newShapes <= streamer.cfg.newShapesPerFrame, 'shape cap exceeded')
    -- A world rebase clears the old forest immediately, outside the normal queues.
    if S.renderRest and previousMoves == counts.vehicleMoves then
      assert(made + S.fw.deleted + S.fw.forestMade + S.fw.forestRemoved == 0, 'scene work during recovery')
    end
  end
  peakDeletes = math.max(peakDeletes, S.fw.deleted)
  local n = liveObjects(); if n > maxLive then maxLive = n end
  if traceOut and frames % 30 == 0 then
    local S2 = streamer._state()
    local b = S2.block or {}
    local kinds = {}
    for _, c in pairs(S2.cellRecs) do for _, e in ipairs(c.recs) do if e.id then kinds[e.rec.__k] = (kinds[e.rec.__k] or 0) + 1 end end end
    local solid = 0
    for _, o in pairs(objects) do if o.class == 'TSStatic' and o.fields.collisionType and o.fields.collisionType ~= 'None' then solid = solid + 1 end end
    local ks = {}
    for k, v in pairs(kinds) do ks[#ks + 1] = string.format('"%s":%d', k, v) end
    trace[#trace + 1] = string.format('{"t":%.2f,"x":%.1f,"y":%.1f,"live":%d,"solid":%d,"items":%d,"swaps":%d,"reloads":%d,"nav":%d,"gx0":%s,"gy0":%s,"kinds":{%s}}',
      clockT, car.x, car.y, n, solid, counts.items - counts.itemsRemoved, counts.swaps, counts.reloads, counts.navResets, tostring(b.gx0), tostring(b.gy0), table.concat(ks, ','))
  end
end
-- settle at the start, drive the route, settle at the end
local checks = 0
local checkedStatics = {}
local function checkNow()
  checks = checks + 1
  -- every live object is within its radius (with the hysteresis) and every object within its radius is live
  for _, c in pairs(S.cellRecs) do
    for _, e in ipairs(c.recs) do
      local r = (streamer.radii[e.rec.__k] or streamer.radii.other).load
      if e.rec.class == 'DecalRoad' then r = math.min(r, streamer.cfg.decalRoadRadiusM) end
      local d = core.objDist(e.rec, car.x, car.y)
      if e.rec.__navOnly then assert(not e.id, 'AI-only road was spawned') end
      if e.id and d > r * 1.1 + 50 + 200 then fail(string.format('%s %s live at %.0f m (radius %d)', e.rec.__k, tostring(e.rec.name), d, r)) end
      if e.id then
        local o = objects[e.id]
        if not o then fail('a live record points at a deleted object') end
        local cr = streamer.radii[e.rec.__k] and streamer.radii[e.rec.__k].collide
        if o and o.pos and e.rec.position and (math.abs(o.pos[1] - (e.rec.position[1] - S.ox)) > 1e-6 or math.abs(o.pos[2] - (e.rec.position[2] - S.oy)) > 1e-6) then fail('an object is not at its place in the current frame') end
        -- buildings static, everything else 'dynamic' (streamer cfg staticKinds)
        if o and o.class == 'TSStatic' then
          local want = e.rec.__k ~= 'building' and '1' or nil
          if o.fields.dynamic ~= want then fail(string.format('%s made with dynamic %s', tostring(e.rec.__k), tostring(o.fields.dynamic))) end
          checkedStatics[e.rec.__k] = (checkedStatics[e.rec.__k] or 0) + 1
        end
        if o and o.class == 'TSStatic' and e.rec.__k == 'ground' and o.fields.collisionType ~= 'None' then fail('a ground model collides') end
        if o and o.class == 'TSStatic' and cr and o.fields.collisionType ~= 'None' and d > core.collideRadius(cr, 0, 0, 2000) * 1.1 + 50 + 14 * speed then fail(string.format('%s collides at %.0f m (solid %s, want %s, queued %s, ct %s, dropping %s)', e.rec.__k, d, tostring(e.solid), tostring(e.solidWant), tostring(e.solidQueued), tostring(o.fields.collisionType), tostring(c.dropping))) end
      end
    end
  end
end
for _ = 1, 600 do frame() end
assert(S.summary and S.summary.sim and S.summary.sim < S.summary.s, 'simulation time not tracked separately')
checkNow()
-- With both budgets zero a teleport must not swap terrain or delete the scenery.
local savedX, savedBudget, savedLoading = car.x, streamer.cfg.budgetMs, streamer.cfg.loadingBudgetMs
local before = counts.swaps + counts.deleted + counts.created + counts.itemsRemoved + counts.reloads
streamer.set('budgetMs', 0); streamer.set('loadingBudgetMs', 0)
car.x = car.x + 10000
for _ = 1, 20 do frame() end
assert(before == counts.swaps + counts.deleted + counts.created + counts.itemsRemoved + counts.reloads)
car.x = savedX
streamer.set('budgetMs', savedBudget); streamer.set('loadingBudgetMs', savedLoading)
-- Exercise actual engine calls, including deletes, rather than trusting the logged group.
if arg[#arg] == '--probe' then
  local oldLoad = streamer.radii.building.load
  local oldLive = liveObjects()
  assert(streamer.near(true) and streamer.near(true))
  for _ = 1, 180 do frame() end
  assert(streamer.radii.building.load == 1250 and liveObjects() < oldLive)
  for _, cell in pairs(S.cellRecs) do
    for _, e in ipairs(cell.recs) do
      if e.id and e.rec.__k == 'building' then
        assert(core.objDist(e.rec, car.x, car.y) <= 1250, 'old profile buffer still loaded')
      end
    end
  end
  checkNow()
  assert(streamer.near(false) and streamer.radii.building.load == oldLoad)
  for _ = 1, 180 do frame() end
  assert(liveObjects() == oldLive, 'restoring scenery failed to restore the initial objects')
  checkNow()
  local seen = { forest = 0, roads = 0, models = 0 }
  assert(streamer.probe('bad') and not S.test)
  streamer.probe()
  for i = 1, 3900 do
    local trees, roads, models = counts.items + counts.itemsRemoved, changes.DecalRoad, changes.TSStatic
    local other = counts.reloads + counts.navResets + counts.swaps
    frame()
    if S.probe then
      assert(other == counts.reloads + counts.navResets + counts.swaps)
      local delta = { forest = counts.items + counts.itemsRemoved - trees, roads = changes.DecalRoad - roads, models = changes.TSStatic - models }
      for group, n in pairs(delta) do
        assert(n == 0 or S.probe == group, group .. ' changed during ' .. S.probe)
        seen[group] = seen[group] + n
      end
    end
  end
  assert(not S.test and not S.probe, 'probe never finished')
  for group, n in pairs(seen) do assert(n > 0, 'no changes for ' .. group) end
  streamer.probe('roads')
  frame()
  assert(S.probe == 'roads')
  car.vx = 3
  frame()
  assert(not S.test and not S.probe, 'driving should stop the test')
  car.vx = 0
  checkNow()
  streamer.set('pauseRoads', true)
  local roads, models = changes.DecalRoad, changes.TSStatic
  car.x = savedX + 800
  for _ = 1, 300 do frame() end
  assert(changes.DecalRoad == roads, 'paused roads changed')
  assert(changes.TSStatic > models, 'models stopped with roads')
  streamer.set('pauseRoads', false)
  car.x = savedX
  for _ = 1, 600 do frame() end
  checkNow()
end
local inside0 = core.insideBlock(S.fr, S.block.gx0, S.block.gy0, car.x, car.y)
if inside0 < 0 then fail('the car is off the block at the start') end
local minInside = math.huge
for k = 2, #pts do
  if pts[k].jump then
    car.x, car.y, car.vx, car.vy = pts[k][1], pts[k][2], 0, 0
    for _ = 1, 600 do frame() end
    checkNow()
    local inside = core.insideBlock(S.fr, S.block.gx0, S.block.gy0, car.x, car.y)
    if inside < minInside then minInside = inside end
    goto continue
  end
  do
  local ax, ay, bx, by = pts[k - 1][1], pts[k - 1][2], pts[k][1], pts[k][2]
  local len = math.sqrt((bx - ax) ^ 2 + (by - ay) ^ 2)
  local steps = math.max(1, math.floor(len / speed * 60))
  car.vx, car.vy = (bx - ax) / len * speed, (by - ay) / len * speed
  for s = 1, steps do
    car.x, car.y = ax + (bx - ax) * s / steps, ay + (by - ay) * s / steps
    frame()
    local inside = core.insideBlock(S.fr, S.block.gx0, S.block.gy0, car.x, car.y)
    if inside < minInside then minInside = inside end
    if s % 120 == 0 then checkNow() end
  end
  end
  ::continue::
end
car.vx, car.vy = 0, 0
for _ = 1, 900 do frame() end
checkNow()
if minInside < 50 then fail(string.format('the car came within %.0f m of the block edge', minInside)) end

-- the block bound now equals the cells it was made from (the same arithmetic as the JS composer)
local bound = tb.boundFile
if bound then
  local bytes = readFile(bound)
  local n = bytes:byte(2) + bytes:byte(3) * 256
  if n ~= S.fr.blockPx then fail('block of ' .. n .. ' samples') end
  local bad = 0
  for j = 0, n - 1, 37 do
    for i = 0, n - 1, 41 do
      local gx, gy = S.block.gx0 + i, S.block.gy0 + n - 1 - j
      local px = S.fr.cellPx
      local ci, cj = math.floor(gx / px), math.floor(gy / px)
      local cb = readFile(S.man.ground.dir .. 'g_' .. ci .. '_' .. cj .. '.bin')
      local k = 5 + 2 * (j * n + i)
      local q = bytes:byte(k + 1) + bytes:byte(k + 2) * 256
      local lay = bytes:byte(5 + 2 * n * n + j * n + i + 1)
      local cell = cb and core.parseCell(cb)
      if cell then
        local r = (cj * px + px - 1) - gy; local kk = r * px + (gx - ci * px)
        local z = cell.zMin + core.cellQ(cell, kk) * cell.zStep
        local zq = S.fr.zBase + q * S.fr.maxHeight / 65536
        if math.abs(z - zq) > S.fr.maxHeight / 65536 + 1e-4 or lay ~= core.cellLayer(cell, kk) then bad = bad + 1 end
      elseif lay ~= 255 then bad = bad + 1 end
    end
  end
  if bad > 0 then fail(bad .. ' block samples differ from their cells') end
end

-- drive far away: everything goes (a point well outside the level)
local far = (S.fr.W * S.fr.mpp) * 3
car.x, car.y = far, far
for _ = 1, 3000 do frame() end
local left = liveObjects()
if left > 0 then fail(left .. ' object(s) left when every cell is far') end
-- (the warm-up's items, one a type under the spawn, stay for the session: streamer warmForestTypes)
local warmed = streamer._state().stats.warmedTypes or 0
if counts.items - counts.itemsRemoved - warmed > 0 then fail((counts.items - counts.itemsRemoved - warmed) .. ' forest item(s) left') end
if warmed < 1 then fail('no forest item type warmed at the start') end

local st = streamer._state().stats
if counts.navBad > 0 then fail(counts.navBad .. ' bad graph node(s) or edge(s)') end
if frames > 1200 and streamer._state().stats.hitches < 1 then fail('no long frame logged by the hitch log') end
for _, h in ipairs(streamer._state().hitches or {}) do assert(h:find('Render 90') and not h:find('virtAvailable')); if not h:match('^hitch %d+ ms at %d+ km/h after: .+%(Lua %d') then fail('hitch line: ' .. h) end end
if counts.navOutside > 0 then fail(counts.navOutside .. ' road graph node(s) outside the physics block') end
if counts.trafficEarly > 0 then fail('traffic started before the first road graph') end
if counts.navResets > 0 and counts.trafficSetups ~= 1 then fail(counts.trafficSetups .. ' traffic setups (1 wanted, after the first graph)') end
if counts.navResets > 0 and counts.trafficTeleports < 1 then fail('the AI car off the ground was never respawned') end
if counts.navResets > 0 and freeroam_freeroam.spawningOptionsHelper.trafficMode ~= 'enabled' then fail('the player\'s traffic choice was not given back') end
if counts.navStale > 0 then fail(counts.navStale .. ' frame(s) where the traffic\'s node table lacked the live graph\'s nodes') end
if counts.grassFlushes < counts.swaps then fail(string.format('%d block swaps, %d grass flushes', counts.swaps, counts.grassFlushes)) end
if groundCovers() ~= #(man.groundCover or {}) then fail(string.format('%d GroundCover objects, %d in the level', groundCovers(), #(man.groundCover or {}))) end
local result = {
  renderRests = st.renderRests or 0, peakDeletes = peakDeletes, frames = frames, created = counts.created, deleted = counts.deleted, maxLive = maxLive, swaps = counts.swaps, reloads = counts.reloads,
  navResets = counts.navResets, items = counts.items, itemsRemoved = counts.itemsRemoved, minInsideBlockM = minInside,
  errors = S.errors, buildingsStatic = checkedStatics.building or 0, checks = checks, fails = #fails, missingTypes = st.missingTypes, vehicleMoves = counts.vehicleMoves, navBad = counts.navBad, navStale = counts.navStale, warmed = streamer._state().stats.warmedTypes or 0, navOutside = counts.navOutside, trafficSetups = counts.trafficSetups, trafficTeleports = counts.trafficTeleports, hitches = streamer._state().stats.hitches, navMaxNodes = counts.navMaxNodes, navBuildMs = st.navBuildMs or 0, grassFlushes = counts.grassFlushes, groundCovers = groundCovers(), origin = '"' .. S.ox .. ',' .. S.oy .. '"',
}
local parts = {}
for k, v in pairs(result) do parts[#parts + 1] = string.format('"%s": %s', k, tostring(v)) end
local json = '{' .. table.concat(parts, ', ') .. '}'
print(json)
if jsonOut then local f = realOpen(jsonOut, 'w'); f:write(json); f:close() end
if traceOut then local f = realOpen(traceOut, 'w'); f:write(table.concat(trace, '\n'), '\n'); f:close() end
if S.errors > 0 then fail(S.errors .. ' streamer error(s)') end
os.exit(#fails == 0 and 0 or 1)
