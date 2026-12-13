-- MapNG streamer: GE extension 'mapng_streamer' (lua/ge/extensions/mapng/streamer.lua).
--
-- Loads a streamed MapNG level's content round the car and drops it behind (docs/streaming/design.md). Active only in
-- a level that has levels/<name>/stream/manifest.json (MapNG's "streamed level" export, services/streamPackage.js).
--
-- What it does, and where each technique comes from (BeamNG.Earth, MIT, github.com/TecnaGamer/BeamNG.Earth @ 56840f1,
-- mod/beamng_earth/lua/ge/extensions/beamngEarth/):
--  * Ground physics: the level's TerrainBlock is a hidden physics block (terrain.lua:5-9: setRenderEnabled(false), a
--    render-disabled block stays collidable) that follows the car. Its .ter is composed here from the package's height
--    cells and swapped in by terrainFile + postApply (terrain.lua:589-631: ~11 ms for 512², collision follows next
--    frame with no be:reloadCollision; a new file name each time, the engine skips a name it already has).
--  * The drawn ground: MapNG's ground models (TSStatic, collisionType None, as farfield.lua:449-466).
--  * Objects as TSStatic (roads.lua:864-889: setField, setPosition, registerObject(''), group:addObject; 'dynamic'
--    true so the sun's cached shadow map is not redrawn for each one, farfield.lua:456-461).
--  * DecalRoads (roads.lua:933-942: fields, registerObject, insertNodeNoRegen per node, regenerate).
--  * Collision only near the car, one throttled be:reloadCollision for many changes (roads.lua:16-17, 89-104: a
--    TSStatic collides only after it; its cost grows with every colliding triangle loaded).
--  * Forest items in small Forests from a pool, never deleted (trees.lua:62-66: one big Forest made every change slow;
--    deleting a Forest whose items are in the static collision hung the game), createNewItem / removeItem
--    (trees.lua:1279, 1295), non-colliding copies of item types (trees.lua:1045-1066).
--  * A small, steady per-frame time budget for all of it (governor.lua:1-22).
--  * AI roads: map.reset() rebuilds the navgraph from the roads now loaded (navgraph.lua:10, 657), then the vehicles
--    are told to fetch it (navgraph.lua:682).
--  * Rebase (off by default): translation only, vehicles by setClusterPosRelRot (rebase.lua:99-110).
--
-- Console: mapng_streamer.status(), mapng_streamer.set('budgetMs', 3), mapng_streamer.setRadius('building', 1200),
--          mapng_streamer.showBlock(true)

local M = {}

local core = require('mapng/streamcore')
local gcpace = require('mapng/gcpace')     -- Lua garbage collection pacing (BeamNG.Earth gcpace.lua, MIT)

local LOG = 'mapngStreamer'
local function log_(level, msg) if log then log(level, LOG, msg) else print(LOG .. ': ' .. msg) end end

-- ── settings (mapng_streamer.set(name, value); the manifest's radii, then settings.json beside it, override) ──
M.cfg = {
  budgetMs = 2.0,          -- streaming work a frame while driving (governor.lua DEFAULT_TARGET_MS)
  loadingBudgetMs = 8.0,   -- ... while the stream fills or the car stands (governor.lua LOADING_TARGET_MS)
  hideBlock = true,        -- the physics TerrainBlock is not drawn (the ground models are)
  groundCollision = false, -- the ground models collide too (off: the TerrainBlock is the ground's collision)
  -- Where the roads are drawn (a feasibility test, docs/streaming/README.md): nil keeps the export's choice (roads
  -- over objects, on the ground models' collision mesh: beamngGroundModels.js:176-178); roadsOverObjects = false and
  -- groundDecalType = 'None' put them on the hidden TerrainBlock only (BeamNG.Earth roads.lua:3-4, 706-707).
  roadsOverObjects = nil,
  groundDecalType = nil,
  dynamicStatics = true,   -- TSStatics 'dynamic' (farfield.lua:456-461)
  blockLeadS = 4,          -- the block is centred where the car will be this many seconds ahead (follow.lua LOOKAHEAD_S_1024)
  blockRecentreM = nil,    -- ... and moved once the car is this far from its centre (nil: a fifth of its width)
  blockEdgeM = nil,        -- ... at once (in one frame) when the car gets this near its collidable edge (nil: 0.15 of
                           -- its width; follow.lua's 1 km block commits at 192 m and must at 320 m off centre)
  collideLeadS = 14,       -- collision reaches this many seconds of driving (roads.lua COLLIDE_LEAD_S)
  collideCapM = 2000,
  reloadEveryS = 6,        -- be:reloadCollision at most this often (roads.lua RELOAD_EVERY_S) ...
  reloadUrgentS = 1,       -- ... or this often when a collider the car reaches within urgentS waits
  urgentS = 6,
  reloadDeletesS = 30,     -- colliders deleted far behind: their stale collision can wait (roads.lua RELOAD_DELETES_S)
  forestSolidSplit = true, -- trees beyond their collide radius use non-colliding copies of their types
  -- The AI's road graph, as BeamNG.Earth keeps it (navgraph.lua): built here from the nav roads within navWindowM of
  -- the car, a little each frame, and handed to map.reset(nodes) again every navMoveM of driving (its graph reaches
  -- WINDOW_M = 1100 m, a new one every ~400 m: navgraph.lua:3, 38-39). map.reset() with no graph made the game parse
  -- every road in the scene: 416-440 ms on a 2.6 km level of 8,500 roads (in game, 2026-12-10).
  navgraph = true,
  navWindowM = 1100,
  navMoveM = 400,
  navSnapM = 2,
  navEdgeM = 60,           -- the graph only this far inside the physics block (BeamNG.Earth navgraph.lua:16 EDGE_M)
  -- Traffic (BeamNG.Earth navgraph.lua:45-47, 1072-1116, 1268-1274): the player's choice is held at level start
  -- (freeroam would spawn it before our first graph: in game 2026-12-10, ten cars and "no road network exists", the
  -- worst stutter), started once the first graph is in; an AI car within trafficGuardM of the block's edge is
  -- respawned on the graph (gameplay_traffic.forceTeleport), looked at every trafficGuardS.
  trafficGuardM = 40,
  trafficGuardS = 0.5,
  rebaseM = 0,             -- move the world back to the origin past this distance (0: never; try 14000)
  checkEveryS = 0.25,      -- how often the wanted sets are worked out
  composeRows = 32,
  -- The grass: the level's GroundCover objects, which grow on the hidden TerrainBlock by its layer map (BeamNG.Earth
  -- groundcover.lua:1-4). grassShare scales their element counts (1: as exported; the frame of every block move
  -- regenerates them and grows with the count: +15-30 ms in BeamNG.Earth's measurements, groundcover.lua:53-55).
  grassShare = 0.2,        -- rows of a height cell composed between budget checks (LuaJIT: ~0.04 ms; no JIT: ~2 ms)
  tempDir = '/temp/mapng_stream/',
  -- The engine pays for some of our work in its own tick, after the Lua (unseen by the budget above): a shape's first
  -- load (BeamNG.Earth trees.lua:1305-1313: 75-255 ms a frame of new shapes, so NEW_SHAPES_PER_FRAME = 2) and every
  -- Forest item made or removed (trees.lua:128-132: ~0.5 us for each item in the level of every shape touched).
  newShapesPerFrame = 1,   -- TSStatic shapes (DAE) never shown before this session, a frame (3 while filling)
  forestItemsPerFrame = 250, -- Forest items made or removed a frame (trees.lua PER_FRAME)
  -- A frame that adds or removes Forest items costs the engine ~0.5 us for every item in the level of each shape it
  -- touches (BeamNG.Earth trees.lua:127-132: 300 items of ~20 shapes among 130 k items, ~100 ms; in the user's game
  -- 2026-12-12, 250 items a frame cost 105-145 ms): a frame touches item types whose live items add up to this at
  -- most (always at least one type).
  shapeItemsPerFrame = 4000,
  paused = false,          -- mapng_streamer.pause(true): nothing made, removed or moved (an A/B test of the streamer's cost)
  forestNewTypesPerFrame = 2,
  -- The hitch log: a frame longer than hitchMs is logged ('W', mapngStreamer) with what the streamer did the frame
  -- before it (the engine's tick that ran long followed that Lua), or 'nothing' (then the hitch is not ours).
  -- Load radius caps (m) over the package's radii, by kind: the roads fade out by 400 m (the export's distanceFade 250 +
  -- 150) but were made out to 1.5 km, ~8,600 DecalRoads in Holland Village; BeamNG.Earth makes its road chunks within
  -- 640 m and drops them at 960 m (roads.lua; lod-research.md §2). The road graph still reads every road (the cells
  -- are read to the largest radius).
  -- Trees within 500 m (900 before: the user's game 2026-12-12, forest batches were the measured cost; "fewer trees
  -- is fine", 2026-12-13).
  radiusCaps = { road = 700, forest = 500 },
  hitchMs = 100,
  -- The engine's deferred work for what we made (BeamNG.Earth governor.lua:56-62, 426-436: new shapes, materials and
  -- textures cost the NEXT frame's engine "Ticking" 50-250 ms, unseen by the Lua budget): each frame's Ticking beyond
  -- engineFreeMs is a debt, at most engineMaxDebtMs, paid from the next frames' budgets before any new work.
  engineFreeMs = 2.0,
  engineMaxDebtMs = 50.0,
  summaryS = 10,           -- every this many seconds a line: frames, the worst, how many over 33 / 50 / 100 ms, the work done
}
M.radii = {}

local S = nil   -- the level's state (nil: not a streamed level)

local function newFrameWork()
  return { made = {}, newShapes = {}, deleted = 0, cellsRead = 0, forestMade = 0, forestRemoved = 0, forestTypes = {},
    newTypes = 0, touched = {}, shapeLoad = 0, swapMs = nil, urgent = false, reloadMs = nil, navMs = nil, grass = false, luaMs = 0, vehicles = 0 }
end

-- A frame's work record as one line (the hitch log).
local function frameWorkText(fw)
  local parts = {}
  local mk = {}
  for cls, n in pairs(fw.made) do mk[#mk + 1] = cls .. ' ' .. n end
  table.sort(mk)
  if #mk > 0 then parts[#parts + 1] = 'made ' .. table.concat(mk, ', ') end
  if #fw.newShapes > 0 then parts[#parts + 1] = 'new shapes ' .. table.concat(fw.newShapes, ' ') end
  if fw.deleted > 0 then parts[#parts + 1] = 'deleted ' .. fw.deleted end
  if fw.cellsRead > 0 then parts[#parts + 1] = 'cells read ' .. fw.cellsRead end
  if fw.forestMade > 0 or fw.forestRemoved > 0 then
    local ts = {}
    for t in pairs(fw.forestTypes) do ts[#ts + 1] = t end
    table.sort(ts)
    parts[#parts + 1] = string.format('forest +%d -%d items (%d new types; %s)', fw.forestMade, fw.forestRemoved, fw.newTypes, table.concat(ts, ' '))
  end
  if fw.swapMs then parts[#parts + 1] = string.format('block swap%s %.1f ms', fw.urgent and ' (urgent)' or '', fw.swapMs) end
  if fw.reloadMs then parts[#parts + 1] = string.format('collision reload %.1f ms', fw.reloadMs) end
  if fw.navMs then parts[#parts + 1] = string.format('road graph map.reset %.1f ms', fw.navMs) end
  if fw.grass then parts[#parts + 1] = 'grass rebuilt' end
  -- (not ours, but beside it: vehicles spawned, removed, or traffic's pooled cars shown / hidden; BeamNG.Earth notes
  -- them for a slow frame too: core.lua:4571-4575, GitHub #594 "freezes as traffic despawns")
  if fw.vehicles > 0 then parts[#parts + 1] = 'vehicles spawned / removed / shown / hidden ' .. fw.vehicles end
  if #parts == 0 then return string.format('nothing (Lua %.1f ms)', fw.luaMs) end
  return table.concat(parts, '; ') .. string.format(' (Lua %.1f ms)', fw.luaMs)
end

local function now() return os.clock() end      -- (in the game os.clock reads wall time: stopwatch.lua:4)
local function newClock()
  local hp = rawget(_G, 'hptimer')
  if hp then
    local ok, t = pcall(hp)
    if ok and t and t.stopAndReset then t:stopAndReset(); local acc = 0; return function() acc = acc + t:stopAndReset(); return acc end end
  end
  local t0 = os.clock()
  return function() return (os.clock() - t0) * 1000 end
end

-- ── files ────────────────────────────────────────────────────────────────────

-- A file's bytes, binary-safe: io.open 'rb' first (the game's readFile opens text mode: baretrees.lua:430-444).
local function readBin(path)
  local f = io and io.open and io.open(path, 'rb')
  if f then local d = f:read('*all'); f:close(); if d then return d end end
  return readFile and readFile(path) or nil
end
local function writeBin(path, data)
  local f = io and io.open and io.open(path, 'wb')
  if f then f:write(data); f:close(); return true end
  if writeFile then return writeFile(path, data) end
  return false
end
local function decodeJson(text)
  if jsonDecode then return jsonDecode(text) end
  return require('json').decode(text)
end

-- ── groups ───────────────────────────────────────────────────────────────────

local function group(name)
  local g = scenetree.findObject(name)
  if not g then
    g = createObject('SimGroup')
    g.canSave = false
    g:registerObject(name)
    scenetree.MissionGroup:addObject(g)
  end
  return g
end

-- ── the physics block ────────────────────────────────────────────────────────

local function findBlock()
  local tb = scenetree.findObject('theTerrain')
  if tb then return tb end
  for _, name in ipairs(scenetree.findClassObjects('TerrainBlock') or {}) do
    local o = scenetree.findObject(name)
    if o then return o end
  end
  return nil
end

local function applyBlockRender(tb)
  if tb and tb.setRenderEnabled then pcall(function() tb:setRenderEnabled(not M.cfg.hideBlock) end) end
end

local function cellPath(ci, cj) return S.man.ground.dir .. 'g_' .. ci .. '_' .. cj .. '.bin' end

-- A height cell, read once and kept while the block may need it (dropped when far).
local function cellAt(ci, cj)
  local key = ci .. '_' .. cj
  local c = S.cells[key]
  if c ~= nil then return c or nil end
  if not S.groundCells[key] then S.cells[key] = false; return nil end
  local bytes = readBin(cellPath(ci, cj))
  local cell, why = core.parseCell(bytes)
  if not cell then
    S.errors = S.errors + 1
    log_('E', 'ground cell ' .. key .. ': ' .. tostring(why))
    S.cells[key] = false
    return nil
  end
  S.cells[key] = cell
  return cell
end

-- Swap the block to a composed .ter (terrain.lua:595-631).
local function swapBlock(job)
  local tb = findBlock()
  if not tb then S.errors = S.errors + 1; log_('E', 'no TerrainBlock to move'); return false end
  S.blockSerial = S.blockSerial + 1
  local path = M.cfg.tempDir .. S.levelName .. '/blk_' .. S.blockSerial .. '.ter'
  local clock = newClock()
  if FS and FS.directoryCreate then pcall(function() FS:directoryCreate(M.cfg.tempDir .. S.levelName .. '/', true) end) end
  if not writeBin(path, job:bytes()) then S.errors = S.errors + 1; log_('E', 'could not write ' .. path); return false end
  local tWrite = clock()
  local x, y, z = core.blockPosition(S.fr, job.gx0, job.gy0)
  local ok, err = pcall(function()
    tb:setField('maxHeight', 0, tostring(S.fr.maxHeight))
    tb:setField('squareSize', 0, tostring(S.fr.mpp))
    tb:setPosition(vec3(x - S.ox, y - S.oy, z))
    tb:setField('terrainFile', 0, path)
    tb:postApply()
  end)
  applyBlockRender(tb)
  if not ok then S.errors = S.errors + 1; log_('E', 'block swap failed: ' .. tostring(err)); return false end
  -- the file before the last one is no longer bound: removed (the last one may still be read this frame)
  if S.lastBlockFile and FS and FS.removeFile then pcall(function() FS:removeFile(S.lastBlockFile) end) end
  S.lastBlockFile = S.blockFile
  S.blockFile = path
  S.block = { gx0 = job.gx0, gy0 = job.gy0 }
  S.stats.swaps = S.stats.swaps + 1
  -- (the graph is clipped to the block: made again for the new one; BeamNG.Earth re-clips when its block moves)
  S.navAt, S.navJob = nil, nil
  -- every GroundCover cell on the block is dropped by the move; regenerated before this frame is drawn
  -- (BeamNG.Earth groundcover.lua:9-15, 150-154: flushGroundCoverGrids, needs CPU placement, set at export)
  if rawget(_G, 'flushGroundCoverGrids') then
    local ok, err = pcall(flushGroundCoverGrids)
    if ok then S.stats.grassFlushes = (S.stats.grassFlushes or 0) + 1 else log_('W', 'flushGroundCoverGrids: ' .. tostring(err)) end
  end
  S.stats.lastSwapMs = clock()
  S.stats.lastWriteMs = tWrite
  S.fw.swapMs = S.stats.lastSwapMs
  -- cells far from the new block are let go
  local px = S.fr.cellPx; local n = S.fr.blockPx
  for key, c in pairs(S.cells) do
    local ci, cj = key:match('^(-?%d+)_(-?%d+)$')
    ci, cj = tonumber(ci), tonumber(cj)
    if ci and (ci * px < job.gx0 - n or ci * px > job.gx0 + 2 * n or cj * px < job.gy0 - n or cj * px > job.gy0 + 2 * n) then S.cells[key] = nil end
  end
  log_('I', string.format('block %d at (%.0f, %.0f): %d cells missing (holes), write %.1f ms, swap %.1f ms', S.blockSerial, x, y, job.missing, tWrite, S.stats.lastSwapMs))
  return true
end

local function composeNow(gx0, gy0)
  local job = core.newComposer(S.fr, gx0, gy0, cellAt)
  while not job:step() do end
  return swapBlock(job)
end

-- ── spawning ─────────────────────────────────────────────────────────────────

local function setFields(o, rec, override)
  for k, v in pairs(rec) do
    if not core.SKIP_FIELDS[k] and k:sub(1, 2) ~= '__' then
      local val = override and override[k]
      if val == nil then val = core.fieldText(v) end
      pcall(function() o:setField(k, 0, val) end)
    end
  end
end

local function placeTransform(o, rec, px, py, pz)
  if not core.isIdentityRotation(rec.rotationMatrix) and MatrixF then
    local r = rec.rotationMatrix
    local m = MatrixF(true)
    for c = 0, 2 do m:setColumn(c, vec3(r[1 + c], r[4 + c], r[7 + c])) end
    m:setPosition(vec3(px, py, pz))
    o:setTransform(m)
  end
  if type(rec.scale) == 'table' and o.setScale then o:setScale(vec3(rec.scale[1] or 1, rec.scale[2] or 1, rec.scale[3] or 1)) end
end

local COLLIDERS = { TSStatic = true }

-- The collision type an object of `kind` has now (its own when it should collide, 'None' else).
local function collisionFor(rec, solid)
  if rec.class ~= 'TSStatic' then return nil end
  if rec.__k == 'ground' and not M.cfg.groundCollision then return 'None' end
  local own = rec.collisionType or 'Collision Mesh'
  return solid and own or 'None'
end

local function spawn(rec, solid)
  local cls = rec.class
  local p = rec.position or { 0, 0, 0 }
  local px, py, pz = (p[1] or 0) - S.ox, (p[2] or 0) - S.oy, p[3] or 0
  if cls == 'DecalRoad' then
    local r = createObject('DecalRoad')
    setFields(r, rec, M.cfg.roadsOverObjects ~= nil and { overObjects = M.cfg.roadsOverObjects and '1' or '0' } or nil)
    r.canSave = false
    r:registerObject('')
    S.gRoads:addObject(r)
    for _, n in ipairs(rec.nodes or {}) do r:insertNodeNoRegen(vec3(n[1] - S.ox, n[2] - S.oy, n[3]), n[4] or 4, -1) end
    r:regenerate()
    return r:getId()
  end
  local o = createObject(cls)
  if not o then return nil end
  local override = nil
  if COLLIDERS[cls] then
    override = { collisionType = collisionFor(rec, solid) }
    if rec.__k == 'ground' and M.cfg.groundDecalType then override.decalType = M.cfg.groundDecalType end
    if M.cfg.dynamicStatics then override.dynamic = '1' end
  end
  setFields(o, rec, override)
  -- (set whether or not the line names them: a TSStatic left without a collision type collides, the engine's default)
  if override then
    pcall(function() o:setField('collisionType', 0, override.collisionType) end)
    if override.dynamic then pcall(function() o:setField('dynamic', 0, '1') end) end
  end
  o.canSave = false
  if o.setPosition then o:setPosition(vec3(px, py, pz)) end
  if not o:registerObject('') then pcall(function() o:delete() end); return nil end
  placeTransform(o, rec, px, py, pz)
  S.gObjects:addObject(o)
  return o:getId()
end

local function despawn(id)
  local o = id and scenetree.findObjectById(id)
  if o then o:delete() end
end

-- ── collision rebuilds (roads.lua 89-104) ───────────────────────────────────

local function wantReload(urgent, deleteOnly)
  S.reload.pending = true
  if urgent then S.reload.urgent = true end
  if not deleteOnly then S.reload.changed = true end
end

local function maybeReload()
  local r = S.reload
  if not r.pending then return end
  local t = now(); local since = t - r.last
  local due = (r.urgent and since >= M.cfg.reloadUrgentS) or (r.changed and since >= M.cfg.reloadEveryS) or since >= M.cfg.reloadDeletesS
  if not due then return end
  local clock = newClock()
  be:reloadCollision()
  S.stats.reloads = S.stats.reloads + 1
  S.stats.lastReloadMs = clock()
  S.fw.reloadMs = S.stats.lastReloadMs
  r.pending, r.urgent, r.changed, r.last = false, false, false, t
end

-- ── forest (trees.lua) ──────────────────────────────────────────────────────

local function forestFromPool()
  local f = table.remove(S.forestPool)
  if f then f = scenetree.findObjectById(f) end
  if f then return f end
  S.forestCount = S.forestCount + 1
  f = createObject('Forest')
  f:registerObject('mapngStreamForest_' .. S.forestCount)
  f.canSave = false
  scenetree.MissionGroup:addObject(f)
  return f
end

local COPY_FIELDS = { 'windScale', 'branchAmp', 'detailAmp', 'trunkBendScale', 'tightnessCoefficient', 'dampingCoefficient', 'mass', 'rigidity', 'detailFreq', 'annotation' }
-- The item type for a level type name, solid or a non-colliding copy (trees.lua:1045-1066).
local function itemType(name, solid)
  local key = solid and name or (name .. '#n')
  local d = S.types[key]
  if d ~= nil then return d or nil end
  local base = scenetree.findObject(name)
  if not base then S.types[key] = false; S.stats.missingTypes = S.stats.missingTypes + 1; return nil end
  if solid or not M.cfg.forestSolidSplit then S.types[key] = base; return base end
  local cname = 'mapngStream_' .. name .. '_n'
  d = scenetree.findObject(cname)
  if not d then
    d = (worldEditorCppApi and worldEditorCppApi.createObject) and worldEditorCppApi.createObject('TSForestItemData') or createObject('TSForestItemData')
    d:setField('shapeFile', 0, base:getField('shapeFile', 0))
    d:setField('collidable', 0, '0')
    for _, f in ipairs(COPY_FIELDS) do local v = base:getField(f, 0); if v and v ~= '' then d:setField(f, 0, v) end end
    d:registerObject(cname)
    if Sim and Sim.getDataBlockSet then Sim.getDataBlockSet():addObject(d) end
  end
  S.types[key] = d
  return d
end

-- May this frame add or remove items of type t? (shapeItemsPerFrame; the first type of a frame always may)
local function touchType(t)
  local fw = S.fw
  if fw.touched[t] then return true end
  local c = S.typeCount[t] or 0
  if next(fw.touched) ~= nil and fw.shapeLoad + c > M.cfg.shapeItemsPerFrame then return false end
  fw.touched[t] = true; fw.shapeLoad = fw.shapeLoad + c
  return true
end

local itemMat, itemVec, itemPos
-- Make up to `budget` items of cell `fc`; returns whether it is done.
local function forestFill(fc, deadline, clock, cap)
  if not fc.forest then fc.forest = forestFromPool(); fc.made = {}; fc.madeT = {} end
  local fd = fc.forest:getData()
  if not itemMat then itemMat, itemVec, itemPos = MatrixF(true), vec3(0, 0, 0), vec3(0, 0, 0) end
  local items = fc.items
  local i = fc.next or 1
  local n = 0
  while i <= #items and n < cap do
    local it = items[i]
    -- a type never shown this session loads its shape in the engine's tick: a few a frame (trees.lua:1305-1316)
    if not S.typesSeen[it.type] then
      if S.fw.newTypes >= M.cfg.forestNewTypesPerFrame then break end
      S.typesSeen[it.type] = true; S.fw.newTypes = S.fw.newTypes + 1
    end
    if not touchType(it.type) then break end
    local d = itemType(it.type, fc.solid)
    n = n + 1
    S.fw.forestTypes[it.type] = true
    if d then
      local r = it.rotationMatrix
      if r and #r == 9 then
        for c = 0, 2 do itemVec:set(r[1 + c], r[4 + c], r[7 + c]); itemMat:setColumn(c, itemVec) end
      else
        itemVec:set(1, 0, 0); itemMat:setColumn(0, itemVec); itemVec:set(0, 1, 0); itemMat:setColumn(1, itemVec)
        itemVec:set(0, 0, 1); itemMat:setColumn(2, itemVec)
      end
      itemPos:set(it.pos[1] - S.ox, it.pos[2] - S.oy, it.pos[3]); itemMat:setPosition(itemPos)
      local ok, made = pcall(function() return fd:createNewItem(d, itemMat, it.scale or 1) end)
      if ok and made then
        fc.made[#fc.made + 1] = made; fc.madeT[#fc.made] = it.type; S.typeCount[it.type] = (S.typeCount[it.type] or 0) + 1
        S.stats.items = S.stats.items + 1; S.fw.forestMade = S.fw.forestMade + 1
      else S.errors = S.errors + 1 end
    end
    i = i + 1
    if i % 32 == 0 and clock() > deadline then break end
  end
  fc.next = i
  if i > #items then fc.filled = true; if fc.solid then wantReload(false) end; return true end
  return false
end

-- Every forest item type of the level loaded under the loading screen (BeamNG.Earth trees.lua:1772-1790, its "warm-up"):
-- a type's first item costs the engine's tick 10-200 ms (its shape and materials), which while driving made ~30
-- frames of 50-400 ms after each load there. One item of each, in a Forest of its own, WARM_DEPTH_M under the spawn
-- on a grid WARM_GRID_M apart (all at one point made the engine's forest cells split without end: their 2026-11-14
-- soak); non-colliding copies, so the static collision stays as it was. Kept for the session.
local WARM_DEPTH_M, WARM_GRID_M, WARM_GRID_N = 1500, 3.0, 24
local function warmForestTypes()
  local text = readFile('/levels/' .. S.levelName .. '/art/forest/managedItemData.json')
  local ok, types = pcall(decodeJson, text or '')
  if not ok or type(types) ~= 'table' then return 0 end
  local names = {}
  for name in pairs(types) do if not core.isGrassType(name) then names[#names + 1] = name end end
  table.sort(names)
  if #names == 0 then return 0 end
  local f = forestFromPool()
  local fd = f:getData()
  local sp = S.man.spawn or { 0, 0, 0 }
  local m, v = MatrixF(true), vec3(0, 0, 0)
  v:set(1, 0, 0); m:setColumn(0, v); v:set(0, 1, 0); m:setColumn(1, v); v:set(0, 0, 1); m:setColumn(2, v)
  local n = 0
  for i, name in ipairs(names) do
    local d = itemType(name, false)
    if d then
      local gx, gy = (i - 1) % WARM_GRID_N, math.floor((i - 1) / WARM_GRID_N)
      v:set(sp[1] - S.ox + gx * WARM_GRID_M, sp[2] - S.oy + gy * WARM_GRID_M, (sp[3] or 0) - WARM_DEPTH_M); m:setPosition(v)
      if pcall(function() return fd:createNewItem(d, m, 1) end) then n = n + 1; S.typesSeen[name] = true end
    end
  end
  S.warmForest = f
  return n
end

-- Remove up to `cap` of a dropped cell's items; returns how many (its Forest goes back to the pool once empty).
local function forestClear(fc, cap, force)
  local n = 0
  if fc.forest and fc.made then
    local fd = fc.forest:getData()
    while #fc.made > 0 and n < cap do
      local t = fc.madeT and fc.madeT[#fc.made]
      if t and not force and not touchType(t) then break end
      local it = table.remove(fc.made)
      if t then fc.madeT[#fc.made + 1] = nil; S.typeCount[t] = math.max(0, (S.typeCount[t] or 1) - 1) end
      pcall(function() fd:removeItem(it) end)
      n = n + 1
    end
    S.stats.items = S.stats.items - n
    S.fw.forestRemoved = S.fw.forestRemoved + n
    if #fc.made > 0 then return n, false end
    S.forestPool[#S.forestPool + 1] = fc.forest:getID()
    if fc.solid then wantReload(false, true) end
  end
  fc.forest, fc.made, fc.madeT, fc.next, fc.filled = nil, nil, nil, nil, false
  return n, true
end

-- A cell let go: its items removed over the next frames (forestItemsPerFrame), not all in one.
local function forestDrop(fc)
  if fc.forest and fc.made and #fc.made > 0 then S.forestDropping[#S.forestDropping + 1] = fc
  else forestClear(fc, 0) end
end

-- ── the level's state ───────────────────────────────────────────────────────

local function radius(kind)
  local r = M.radii[kind] or M.radii.other or { load = 1000 }
  return r
end

local function loadManifest(levelName)
  local path = '/levels/' .. levelName .. '/stream/manifest.json'
  if not (FS and FS:fileExists(path)) then return nil end
  local text = readFile(path)
  local ok, man = pcall(decodeJson, text)
  if not ok or type(man) ~= 'table' or man.format ~= 'mapng-stream' then log_('E', 'bad manifest ' .. path); return nil end
  return man, path
end

local rebuildGrass     -- (defined with the grass below; start calls it)
local function start(levelName)
  gcpace.reset()        -- (the level's load ran full collections of its own: estimate afresh, as BeamNG.Earth core.lua:3673)
  local t0 = now()
  local man = loadManifest(levelName)
  local tManifest = now() - t0
  if not man then S = nil; return end
  local fr = core.frame(man)
  S = {
    levelName = levelName, man = man, fr = fr, ox = 0, oy = 0,
    groundCells = {}, cells = {}, block = nil, job = nil, blockSerial = 0,
    cellRecs = {},       -- object cell key -> { recs = { {rec, id, solid} }, loaded = true }
    cellQueue = {},      -- object cell keys to read
    forestCells = {},    -- key -> { items, forest, made, solid, filled }
    forestPool = {}, forestCount = 0, types = {}, typeCount = {},
    createQ = {}, deleteQ = {}, solidQ = {},
    reload = { pending = false, last = -1e9 },
    lastCheck = -1e9, still = 0, started = now(), errors = 0, maxExt = 0,
    roadsChanged = false, lastNav = -1e9,
    fw = newFrameWork(), hitches = {}, shapesSeen = {}, typesSeen = {}, forestDropping = {},
    stats = { hitches = 0, hitchMaxMs = 0, framesTimed = 0, swaps = 0, reloads = 0, objects = 0, items = 0, made = 0, deleted = 0, missingTypes = 0, lastSwapMs = 0, lastReloadMs = 0 },
  }
  for _, key in ipairs(man.ground.cells or {}) do S.groundCells[key] = true end
  for _, c in pairs(man.objects.cells or {}) do if (c.ext or 0) > S.maxExt then S.maxExt = c.ext end end
  -- (grass on its own finer grid: the same frame with its cell size)
  if man.grass and man.grass.cells then
    S.grassFr = {}
    for k, v in pairs(fr) do S.grassFr[k] = v end
    S.grassFr.objCellM = man.grass.cellM; S.grassFr.objX0 = man.grass.x0; S.grassFr.objY0 = man.grass.y0
  end
  M.radii = {}
  for k, v in pairs(man.radii or {}) do M.radii[k] = { load = v.load, collide = v.collide } end
  for k, cap in pairs(M.cfg.radiusCaps or {}) do
    local r = M.radii[k]
    if r and r.load and r.load > cap then r.load = cap end
  end
  local userCfg = '/levels/' .. levelName .. '/stream/settings.json'
  if FS:fileExists(userCfg) then
    local ok, u = pcall(decodeJson, readFile(userCfg))
    if ok and type(u) == 'table' then
      for k, v in pairs(u.cfg or {}) do M.cfg[k] = v end
      for k, v in pairs(u.radii or {}) do M.radii[k] = v end
    end
  end
  -- (the driving side for the graph's lanes: the level's roadRules, rightHandDrive meaning traffic on the left, as
  -- BeamNG.Earth passes it to its lanes: navgraph.lua:157-160, 299)
  do
    local okI, info = pcall(function() return decodeJson(readFile('/levels/' .. levelName .. '/info.json')) end)
    S.leftHand = okI and type(info) == 'table' and type(info.roadRules) == 'table' and info.roadRules.rightHandDrive == true or false
  end
  S.gObjects = group('mapngStreamObjects')
  S.gRoads = group('mapngStreamRoads')
  local tb = findBlock()
  if tb then
    applyBlockRender(tb)
    local st = man.ground.start
    S.block = { gx0 = st.gx0, gy0 = st.gy0 }        -- (the level's own terrain.ter is this block)
  else
    log_('W', 'no TerrainBlock in the level: the ground has no collision')
  end
  local tGrass = now()
  if M.cfg.grassShare ~= 1 then rebuildGrass() end
  tGrass = now() - tGrass
  local tWarm = now()
  do
    local okW, nW = pcall(warmForestTypes)
    if okW then S.stats.warmedTypes = nW; if nW > 0 then log_('I', 'forest item types loaded under the loading screen: ' .. nW) end
    else log_('W', 'forest warm-up: ' .. tostring(nW)) end
  end
  tWarm = now() - tWarm
  log_('I', string.format('start took %.2f s: manifest %.2f s, grass %.2f s, forest warm-up %.2f s', now() - t0, tManifest, tGrass, tWarm))
  log_('I', string.format('streamed level %s: %d ground cells, %d object cells, block %d samples at %.2f m', levelName,
    #(man.ground.cells or {}), (function() local n = 0; for _ in pairs(man.objects.cells) do n = n + 1 end; return n end)(), fr.blockPx, fr.mpp))
end

-- ── the focus (the car, else the camera) ─────────────────────────────────────

local function focus()
  local veh = getPlayerVehicle and getPlayerVehicle(0)
  if veh then
    local p = veh:getPosition(); local v = veh:getVelocity()
    return p.x + S.ox, p.y + S.oy, p.z, v.x, v.y, math.sqrt(v.x * v.x + v.y * v.y)
  end
  if core_camera and core_camera.getPosition then
    local p = core_camera.getPosition()
    return p.x + S.ox, p.y + S.oy, p.z, 0, 0, 0
  end
  return 0, 0, 0, 0, 0, 0
end

-- ── what is wanted (every checkEveryS) ──────────────────────────────────────

local function plan(x, y, speed)
  local maxR = 0
  for _, r in pairs(M.radii) do if r.load and r.load > maxR then maxR = r.load end end
  local near = core.cellsNear(S.fr, S.man.objects.cells, x, y, maxR, S.maxExt)
  -- (a cell is read within the largest radius and dropped only past its keep radius: core.keepRadius)
  local keep = core.cellsNear(S.fr, S.man.objects.cells, x, y, core.keepRadius(maxR), S.maxExt)
  -- object cells to read / drop
  for key, info in pairs(keep) do
    local c = S.cellRecs[key]
    if c and c.dropping then c.dropping = false; for _, e in ipairs(c.recs) do e.dropped = false end end
    if near[key] and info.o and info.o > 0 and not c and not S.cellQueue[key] then S.cellQueue[key] = true end
  end
  for key, c in pairs(S.cellRecs) do
    if not keep[key] and not c.dropping then
      for _, e in ipairs(c.recs) do
        e.dropped = true; e.queued = false
        if e.id and not e.deleting then e.deleting = true; S.deleteQ[#S.deleteQ + 1] = e end
      end
      c.dropping = true
    end
  end
  -- objects to make / delete / turn solid
  local create = {}
  for key, c in pairs(S.cellRecs) do
    if not c.dropping then
      for _, e in ipairs(c.recs) do
        local r = radius(e.rec.__k)
        local d = core.objDist(e.rec, x, y)
        local want = core.wantLoaded(d, r.load, e.id ~= nil)
        if want and not e.id and not e.queued then e.queued = true; e.d = d; create[#create + 1] = e
        elseif not want and e.id and not e.deleting then e.deleting = true; S.deleteQ[#S.deleteQ + 1] = e end
        if e.id and not e.deleting and COLLIDERS[e.rec.class] and r.collide then
          local cr = core.collideRadius(r.collide, speed, M.cfg.collideLeadS, M.cfg.collideCapM)
          local solid = core.wantLoaded(d, cr, e.solid)
          if solid ~= (e.solid or false) then
            e.solidWant = solid; e.d = d
            if not e.solidQueued then e.solidQueued = true; S.solidQ[#S.solidQ + 1] = e end
          end
        end
      end
    end
  end
  core.byDistance(create)
  for _, e in ipairs(create) do S.createQ[#S.createQ + 1] = e end
  -- forest cells (trees, props: 512 m cells) and grass cells (128 m: manifest.grass), each a layer of its own
  local fr = radius('forest')
  local cr = core.collideRadius(fr.collide or 0, speed, M.cfg.collideLeadS, M.cfg.collideCapM)
  local layers = {
    { name = 'f', fr = S.fr, cells = S.man.objects.cells, count = function(info) return info.f or 0 end, r = fr.load,
      solidNear = core.cellsNear(S.fr, S.man.objects.cells, x, y, cr, 0), file = S.man.objects.forestDir .. 'f_' },
  }
  if S.grassFr then
    layers[2] = { name = 'g', fr = S.grassFr, cells = S.man.grass.cells, count = function(info) return info end, r = radius('grass').load,
      solidNear = {}, file = S.man.grass.dir .. 'r_' }
  end
  local wanted = {}
  for _, L in ipairs(layers) do
    local add = core.cellsNear(L.fr, L.cells, x, y, L.r, 0)
    for key, info in pairs(core.cellsNear(L.fr, L.cells, x, y, core.keepRadius(L.r), 0)) do
      local id = L.name .. key
      wanted[id] = true
      if add[key] and L.count(info) > 0 and not S.forestCells[id] then
        local i0, j0 = key:match('^(-?%d+)_(-?%d+)$')
        S.forestCells[id] = { key = key, file = L.file .. key .. '.ndjson', solid = L.solidNear[key] ~= nil, layer = L,
          cx = L.fr.objX0 + (tonumber(i0) + 0.5) * L.fr.objCellM, cy = L.fr.objY0 + (tonumber(j0) + 0.5) * L.fr.objCellM }
      end
    end
  end
  for id, fc in pairs(S.forestCells) do
    if not wanted[id] then fc.drop = true
    else
      local solid = fc.layer.solidNear[fc.key] ~= nil
      -- collision on / off: the cell made again with the other item types, the old items removed over the next frames
      if fc.filled and solid ~= fc.solid then
        forestDrop(fc)
        S.forestCells[id] = { key = fc.key, file = fc.file, solid = solid, layer = fc.layer, cx = fc.cx, cy = fc.cy, items = fc.items }
      end
    end
  end
end

-- ── a frame's work ───────────────────────────────────────────────────────────

local function work(budgetMs, x, y, speed)
  local clock = newClock()
  local deadline = budgetMs
  -- deletes first (cheap), then the block job, then reads, solids, creates, forest
  while #S.deleteQ > 0 and clock() < deadline do
    local e = table.remove(S.deleteQ)
    e.deleting = false
    if e.id then
      despawn(e.id); e.id = nil; e.queued = false; S.stats.deleted = S.stats.deleted + 1; S.stats.objects = S.stats.objects - 1
      S.fw.deleted = S.fw.deleted + 1
      if e.rec.class == 'DecalRoad' then S.roadsChanged = true end
      if e.solid then wantReload(core.objDist(e.rec, x, y) < 200, true) end
      e.solid = false
    end
  end
  for key, c in pairs(S.cellRecs) do
    if c.dropping then
      local live = false
      for _, e in ipairs(c.recs) do if e.id then live = true; break end end
      if not live then S.cellRecs[key] = nil end
    end
  end
  -- the block (one cell a step)
  if S.job then
    while clock() < deadline do
      if S.job:step(M.cfg.composeRows) then
        S.stats.composeMs = (S.stats.composeMs or 0)
        swapBlock(S.job); S.job = nil; break
      end
    end
  end
  -- read object cells (one a frame at most)
  for key in pairs(S.cellQueue) do
    if clock() >= deadline then break end
    S.cellQueue[key] = nil
    local text = readFile(S.man.objects.dir .. 'o_' .. key .. '.ndjson')
    local recs, bad = core.decodeLines(text, decodeJson)
    if bad > 0 then S.errors = S.errors + bad end
    local list = {}
    for i, rec in ipairs(recs) do list[i] = { rec = rec } end
    S.cellRecs[key] = { recs = list }
    S.fw.cellsRead = S.fw.cellsRead + 1
    S.lastCheck = -1e9          -- plan again now that they are known
    break
  end
  -- collision on / off
  while #S.solidQ > 0 and clock() < deadline do
    local e = table.remove(S.solidQ, 1)
    e.solidQueued = false
    local o = e.id and scenetree.findObjectById(e.id)
    if o and e.solidWant ~= nil and e.solidWant ~= (e.solid or false) then
      local ct = collisionFor(e.rec, e.solidWant)
      pcall(function() o:setField('collisionType', 0, ct) end)
      e.solid = e.solidWant
      if ct ~= 'None' then wantReload(e.d < (speed * M.cfg.urgentS + 100)) else wantReload(false, true) end
    end
    e.solidWant = nil
  end
  -- creates, nearest first; a TSStatic whose shape was never shown this session waits for a frame with room for a
  -- new shape (its load is paid in the engine's tick: trees.lua:1305-1313)
  local newCap = S.filling and 3 * M.cfg.newShapesPerFrame or M.cfg.newShapesPerFrame
  local i, kept = 1, {}
  while i <= #S.createQ and clock() < deadline do
    local e = S.createQ[i]; i = i + 1
    if e.queued and not e.id and not e.dropped then
      local shape = e.rec.class == 'TSStatic' and e.rec.shapeName or nil
      local isNew = shape and not S.shapesSeen[shape]
      if isNew and #S.fw.newShapes >= newCap then
        kept[#kept + 1] = e
      else
        local r = radius(e.rec.__k)
        local solid = false
        if COLLIDERS[e.rec.class] and r.collide then
          solid = core.objDist(e.rec, x, y) <= core.collideRadius(r.collide, speed, M.cfg.collideLeadS, M.cfg.collideCapM)
        end
        local ok, id = pcall(spawn, e.rec, solid)
        if ok and id then
          e.id = id; e.solid = solid and collisionFor(e.rec, true) ~= 'None'
          S.stats.made = S.stats.made + 1; S.stats.objects = S.stats.objects + 1
          local tag = e.rec.class == 'TSStatic' and (e.rec.__k or 'static') or e.rec.class
          S.fw.made[tag] = (S.fw.made[tag] or 0) + 1
          if isNew then
            S.shapesSeen[shape] = true
            S.fw.newShapes[#S.fw.newShapes + 1] = tostring(shape):match('([^/]+)$') or tostring(shape)
          end
          if e.rec.class == 'DecalRoad' then S.roadsChanged = true end
          if e.solid then wantReload(core.objDist(e.rec, x, y) < speed * M.cfg.urgentS + 100) end
        else
          S.errors = S.errors + 1
          if not ok then log_('E', 'spawn ' .. tostring(e.rec.class) .. ' ' .. tostring(e.rec.name) .. ': ' .. tostring(id)) end
        end
        e.queued = false
      end
    end
  end
  if i > 1 then
    for k = i, #S.createQ do kept[#kept + 1] = S.createQ[k] end
    S.createQ = kept
  end
  -- forest: drop, then fill the nearest unfilled
  for key, fc in pairs(S.forestCells) do
    if fc.drop then forestDrop(fc); S.forestCells[key] = nil end
  end
  local itemRoom = M.cfg.forestItemsPerFrame
  while #S.forestDropping > 0 and itemRoom > 0 do
    local n, done = forestClear(S.forestDropping[1], itemRoom)
    itemRoom = itemRoom - n
    if done then table.remove(S.forestDropping, 1)
    elseif n == 0 then break end   -- (this frame's shapes are spent: shapeItemsPerFrame)
  end
  if clock() < deadline and itemRoom > 0 then
    -- the nearest unfilled cell; its file read when it is its turn (one read a frame at most)
    local best, bestD = nil, math.huge
    for _, fc in pairs(S.forestCells) do
      if not fc.filled then
        local d = math.abs(fc.cx - x) + math.abs(fc.cy - y)
        if d < bestD then best, bestD = fc, d end
      end
    end
    if best then
      if not best.items then
        local items, bad = core.decodeLines(readFile(best.file), decodeJson)
        best.items = items; S.errors = S.errors + bad
      else
        forestFill(best, deadline, clock, itemRoom)
      end
    end
  end
  S.stats.lastWorkMs = clock()
end

-- ── navgraph (navgraph.lua) ─────────────────────────────────────────────────

-- every record of the object cells read so far (the graph's window lies inside them: their reach is the largest radius)
local function allRecs()
  return coroutine.wrap(function()
    for _, c in pairs(S.cellRecs) do for _, e in ipairs(c.recs) do coroutine.yield(e.rec) end end
  end)
end

-- The graph handed to the game, with what BeamNG.Earth does round it (navgraph.lua:627-690): the signals reset first,
-- the UI not sent the whole map, the same node table object kept across resets (traffic caches it), every vehicle
-- told to fetch the new map, the minimap's road index reset.
local releaseTraffic     -- (defined with the traffic below; the first graph's apply calls it)
local function applyNav(res)
  local clock = newClock()
  local ts = rawget(_G, 'core_trafficSignals')
  if ts and ts.resetSignals then pcall(ts.resetSignals) end
  local trig = guihooks and guihooks.trigger
  if trig then guihooks.trigger = function(name, ...) if name ~= 'NavigationMapChanged' then return trig(name, ...) end end end
  -- The table kept is the one in the map before our first reset, not the first one we hand over: the stock traffic
  -- can start with the level, before our first graph (BeamNG.Earth starts it after, navgraph.lua:45), and keeps the
  -- table it found (traffic.lua onTrafficStarted); map.reset empties that table, so its respawn search found our road
  -- on the live map and then read nil from its own (in game 2026-12-10: traffic.lua:476 getNextSpawnPoint).
  if not S.navPersistent then
    local before = map.getMap and map.getMap()
    if before and type(before.nodes) == 'table' then S.navPersistent = before.nodes end
  end
  local ok, err = pcall(map.reset, res.nodes)
  if trig then guihooks.trigger = trig end
  if not ok then S.errors = S.errors + 1; log_('E', 'map.reset: ' .. tostring(err)); return end
  local m = map.getMap and map.getMap()
  if m and m.nodes then
    if S.navPersistent and S.navPersistent ~= m.nodes then
      for k in pairs(S.navPersistent) do S.navPersistent[k] = nil end
      for k, v in pairs(m.nodes) do S.navPersistent[k] = v end
      m.nodes = S.navPersistent
    else
      S.navPersistent = m.nodes
    end
  end
  if be and be.queueAllObjectLua then be:queueAllObjectLua('mapmgr.requestMap()') end
  local mr = rawget(_G, 'ui_apps_minimap_roads')
  if mr and mr.reset then pcall(mr.reset) end
  S.stats.navMs = clock()
  S.fw.navMs = S.stats.navMs
  S.stats.navApplies = (S.stats.navApplies or 0) + 1
  releaseTraffic()
  S.stats.navNodes, S.stats.navEdges, S.stats.navSnapped = res.nodeCount, res.edgeCount, res.snapped
end

-- Each frame: start a graph when the car is navMoveM from the last one's middle (and the cells near it are read), work
-- on it within the budget, hand it over when done.
-- ── traffic (BeamNG.Earth navgraph.lua) ─────────────────────────────────────

-- The player's traffic choice, held from level start until our first graph (module level: it is taken before S).
local heldTraffic = nil   -- { opts = freeroam's options table, v = their values, choice = { traffic, police, amount } }

local function holdTraffic()
  local fr = rawget(_G, 'freeroam_freeroam')
  local o = fr and fr.spawningOptionsHelper
  if type(o) ~= 'table' then
    -- (the game's traffic then spawns at level start over a level with no roads yet: 400 s of the loading screen in
    -- game 0.40.6, 2026-12-12, where the level setup moved to freeroam_freeroamConfigurator)
    log_('W', 'traffic not held: freeroam_freeroam.spawningOptionsHelper not found (' .. (fr and 'freeroam loaded' or 'no freeroam_freeroam') .. '); turn traffic off before loading a streamed level')
    return
  end
  if heldTraffic and heldTraffic.opts == o then return end      -- (level start runs twice: navgraph.lua:1091)
  heldTraffic = { opts = o, v = { o.trafficMode, o.trafficParked, o.trafficPolice },
    choice = { traffic = o.trafficMode == 'enabled', police = o.trafficPolice == 'enabled', amount = tonumber(o.trafficAmount) or -1 } }
  o.trafficMode, o.trafficParked, o.trafficPolice = 'disabled', 'disabled', 'disabled'
  log_('I', string.format('traffic held until the first road graph (the player chose traffic %s, police %s)',
    tostring(heldTraffic.choice.traffic), tostring(heldTraffic.choice.police)))
end

function releaseTraffic()
  local h = heldTraffic
  if not h then return end
  heldTraffic = nil
  h.opts.trafficMode, h.opts.trafficParked, h.opts.trafficPolice = h.v[1], h.v[2], h.v[3]
  local gt = rawget(_G, 'gameplay_traffic')
  if h.choice.traffic and gt and gt.setupTraffic and (not gt.getState or gt.getState() ~= 'on') then
    local ok, err = pcall(gt.setupTraffic, h.choice.amount ~= 0 and h.choice.amount or -1, { police = h.choice.police })
    log_(ok and 'I' or 'W', ok and 'traffic started on the road graph' or ('setupTraffic: ' .. tostring(err)))
  end
end

-- Every trafficGuardS: an AI car near or past the block's edge (where the ground ends) respawned on the graph.
local function guardTraffic()
  local gt = rawget(_G, 'gameplay_traffic')
  if not (gt and gt.getTrafficData and gt.forceTeleport and S.block) then return end
  if gt.getState and gt.getState() ~= 'on' then return end
  local t = now()
  if t < (S.guardAt or 0) then return end
  S.guardAt = t + M.cfg.trafficGuardS
  local player = getPlayerVehicle and getPlayerVehicle(0)
  local pid = player and player:getID() or -1
  for id, td in pairs(gt.getTrafficData() or {}) do
    if id ~= pid and not (type(td) == 'table' and td.isAi == false) then
      local o = getObjectByID and getObjectByID(id) or scenetree.findObjectById(id)
      if o and (not o.getActive or o:getActive()) then
        local p = o:getPosition()
        if core.insideBlock(S.fr, S.block.gx0, S.block.gy0, p.x + S.ox, p.y + S.oy) < M.cfg.trafficGuardM then
          local ok = pcall(gt.forceTeleport, id)
          if ok then S.stats.trafficRespawns = (S.stats.trafficRespawns or 0) + 1 end
        end
      end
    end
  end
end

local function maybeNavgraph(x, y, deadline, clock)
  if not M.cfg.navgraph then return end
  if not S.navJob then
    -- (with a block the graph is its box less navEdgeM, made again at each block move (S.navAt cleared): BeamNG.Earth
    -- re-clips when its block moves, navgraph.lua:38-41; without one, every navMoveM of driving)
    if S.navAt and (S.block or math.max(math.abs(x - S.navAt[1]), math.abs(y - S.navAt[2])) < M.cfg.navMoveM) then return end
    if next(S.cellQueue) then return end      -- (wait for the cells near the car to be read)
    local clip = S.block and { core.blockBox(S.fr, S.block.gx0, S.block.gy0, M.cfg.navEdgeM) } or nil
    local job = core.newNavJob(allRecs(), x, y, M.cfg.navWindowM, S.leftHand, M.cfg.navSnapM, vec3, clip)
    S.navJob = { job = job, co = coroutine.create(function() return job:run(coroutine.yield) end), x = x, y = y, ms = 0 }
  end
  local j = S.navJob
  local t0 = clock()
  while clock() < deadline do
    local ok, err = coroutine.resume(j.co)
    if not ok then S.errors = S.errors + 1; log_('E', 'navgraph: ' .. tostring(err)); S.navJob = nil; S.navAt = { x, y }; return end
    if coroutine.status(j.co) == 'dead' then
      j.ms = j.ms + (clock() - t0)
      S.stats.navBuildMs = j.ms
      applyNav(j.job.result)
      S.navAt = { j.x, j.y }; S.navJob = nil
      return
    end
  end
  j.ms = j.ms + (clock() - t0)
end

-- ── grass: the level's GroundCover made again (BeamNG.Earth groundcover.lua M.rebuild, fieldsFor) ─────────────

local GC_SKIP = { name = true, class = true, persistentId = true, __parent = true, Types = true, internalName = true, canSave = true }
-- Every GroundCover the manifest lists deleted and made again from its definition, its element count times
-- grassShare (a rebase moved the world under the grass; or a new share). Returns how many were made.
function rebuildGrass()
  local defs = S.man.groundCover or {}
  local made = 0
  for _, def in ipairs(defs) do
    local old = def.name and scenetree.findObject(def.name)
    if old then pcall(function() old:delete() end) end
    if M.cfg.grassShare > 0 then
      local gc = createObject('GroundCover')
      for k, v in pairs(def) do
        if not GC_SKIP[k] and k:sub(1, 2) ~= '__' then
          if k == 'maxElements' then v = math.max(1, math.floor((tonumber(v) or 0) * M.cfg.grassShare + 0.5)) end
          pcall(function() gc:setField(k, 0, core.fieldText(v)) end)
        end
      end
      for i, t in ipairs(def.Types or {}) do
        for k, v in pairs(t) do pcall(function() gc:setField(k, i - 1, core.fieldText(v)) end) end
      end
      gc.canSave = false
      gc:registerObject(def.name or '')
      scenetree.MissionGroup:addObject(gc)
      pcall(function() gc:postApply() end)    -- (a first GroundCover once showed nothing until this: groundcover.lua:181)
      made = made + 1
    end
  end
  if made > 0 and rawget(_G, 'flushGroundCoverGrids') then pcall(flushGroundCoverGrids) end
  if S.fw then S.fw.grass = true end
  S.stats.grassRebuilds = (S.stats.grassRebuilds or 0) + 1
  return made
end

-- ── rebase: translation only (rebase.lua:99-110), off by default ──────────────

local function rebase(x, y)
  local c = S.fr.objCellM
  local nox, noy = math.floor(x / c + 0.5) * c, math.floor(y / c + 0.5) * c
  local dx, dy = nox - S.ox, noy - S.oy
  if dx == 0 and dy == 0 then return end
  log_('I', string.format('rebase by (%.0f, %.0f)', -dx, -dy))
  -- everything made goes and is made again in the new frame
  for _, c2 in pairs(S.cellRecs) do for _, e in ipairs(c2.recs) do if e.id then despawn(e.id); e.id = nil; e.solid = false end; e.queued = false; e.deleting = false; e.solidQueued = false end end
  S.createQ, S.deleteQ, S.solidQ = {}, {}, {}
  S.stats.objects = 0
  for _, fc in pairs(S.forestCells) do forestClear(fc, math.huge, true) end
  for _, fc in ipairs(S.forestDropping) do forestClear(fc, math.huge, true) end
  S.forestCells, S.forestDropping = {}, {}
  for _, veh in ipairs(getAllVehicles and getAllVehicles() or {}) do
    local p = veh:getPosition()
    veh:setClusterPosRelRot(-1, p.x - dx, p.y - dy, p.z, 0, 0, 0, 1)
    -- the vehicle's recovery points, in the old frame (rebase.lua:133-160, translation only)
    pcall(veh.queueLuaCommand, veh, string.format([[
local dx, dy = %.17g, %.17g
local function shiftPt(pt) if type(pt) == 'table' and pt.pos then pt.pos = vec3(pt.pos.x - dx, pt.pos.y - dy, pt.pos.z) end end
if recovery then local d = recovery.recoveryPoints; if d and d.head and d.tail then for i = d.head + 1, d.tail do shiftPt(d[i]) end end; shiftPt(recovery.homePoint) end]], dx, dy))
  end
  S.ox, S.oy = nox, noy
  if S.block then composeNow(S.block.gx0, S.block.gy0) end
  rebuildGrass()
  S.navAt = nil; S.navJob = nil
  S.lastCheck = -1e9; S.roadsChanged = true; S.filling = true
  wantReload(true)
end

-- ── hooks ────────────────────────────────────────────────────────────────────

local function levelNameNow()
  if core_levels and getMissionFilename then
    local n = core_levels.getLevelName(getMissionFilename())
    if n and n ~= '' then return n end
  end
  return nil
end

-- Before the level loads (freeroam spawns its traffic at camera-ready, which can come before onClientPostStartMission):
-- a streamed level's traffic is held (BeamNG.Earth core.lua:3733-3738).
function M.onClientPreStartMission(levelPath)
  local name = type(levelPath) == 'string' and levelPath:match('/levels/([^/]+)/')
  if name and FS and FS:fileExists('/levels/' .. name .. '/stream/manifest.json') then pcall(holdTraffic) end
end

function M.onClientPostStartMission()
  local name = levelNameNow()
  if name then
    if FS and FS:fileExists('/levels/' .. name .. '/stream/manifest.json') then pcall(holdTraffic) end
    start(name)
  end
end

function M.onClientEndMission()
  -- (the player's options back as they chose them, if no graph came)
  if heldTraffic then local h = heldTraffic; heldTraffic = nil; h.opts.trafficMode, h.opts.trafficParked, h.opts.trafficPolice = h.v[1], h.v[2], h.v[3] end
  S = nil
end

function M.onExtensionLoaded()
  -- (loaded after the level started: a reload of this extension)
  local name = scenetree and scenetree.MissionGroup and levelNameNow()
  if name then start(name) end
end

-- The hitch log: dtReal is the frame that just ended, whose engine tick followed the last onUpdate's Lua; a long one
-- is logged with that Lua's work (the frame record), kept in S.hitches (the last 50) and counted in the stats.
-- The frame is timed with our own hptimer between two onUpdates, as BeamNG.Earth does (core.lua:952, 3271, 3296), not
-- with dtReal (in game 2026-12-10: a stuttering drive logged no frame over 150 ms by dtReal).
local frameTimer = nil
local function summary(sm)
  local w = sm.work
  log_('I', string.format('last %.0f s: %d frames, worst %.0f ms, %d over 33 ms, %d over 50 ms, %d over 100 ms; made %d, deleted %d, new shapes %d, forest +%d -%d, swaps %d, reloads %d, road graphs %d; Lua worst %.1f ms; engine Ticking worst %.0f ms, %.0f ms over %g charged as debt',
    sm.s, sm.n, sm.worst, sm.o33, sm.o50, sm.o100, w.made, w.deleted, w.shapes, w.fm, w.fr, w.swaps, w.reloads, w.navs, sm.luaWorst,
    sm.tickWorst or 0, sm.debt or 0, M.cfg.engineFreeMs))
end
local function newSummary() return { s = 0, n = 0, worst = 0, o33 = 0, o50 = 0, o100 = 0, luaWorst = 0, work = { made = 0, deleted = 0, shapes = 0, fm = 0, fr = 0, swaps = 0, reloads = 0, navs = 0 } } end

-- The engine's own split of the last frame (CPU phases, ms), its largest few as text: Engine.Debug.
-- getLastPerformanceMetrics, as BeamNG.Earth reads it (frameprofile.lua:2, 52-56; its phase names: 9-14).
local perfScratch = {}
local function engineSplit()
  local eng = rawget(_G, 'Engine')
  local dbg = eng and eng.Debug
  if not (dbg and dbg.getLastPerformanceMetrics) then return nil end
  for k in pairs(perfScratch) do perfScratch[k] = nil end
  local ok, ret = pcall(dbg.getLastPerformanceMetrics, perfScratch)
  if not ok then return nil end
  local t = type(ret) == 'table' and ret or perfScratch
  local list = {}
  for name, v in pairs(t) do
    v = tonumber(v)
    if type(name) == 'string' and v and v >= 5 then list[#list + 1] = { name, v } end
  end
  table.sort(list, function(a, b) return a[2] > b[2] end)
  local parts = {}
  for i = 1, math.min(5, #list) do parts[i] = string.format('%s %.0f', list[i][1], list[i][2]) end
  return #parts > 0 and table.concat(parts, ', ') or 'none over 5 ms'
end

-- The last frame's engine "Ticking" (ms), as BeamNG.Earth reads it (core.lua:3215-3219); nil without the metrics.
local tickScratch = {}
local function engineTickMs()
  local eng = rawget(_G, 'Engine')
  local dbg = eng and eng.Debug
  if not (dbg and dbg.getLastPerformanceMetrics) then return nil end
  for k in pairs(tickScratch) do tickScratch[k] = nil end
  local ok, ret = pcall(dbg.getLastPerformanceMetrics, tickScratch)
  if not ok then return nil end
  local t = type(ret) == 'table' and ret or tickScratch
  return tonumber(t.Ticking)
end

local function noteFrame(dtReal)
  local prev = S.fw
  S.fw = newFrameWork()
  -- (the level's first frame: the timer last ran in the level before, and measured the gap between the two, in game
  -- 2026-12-12 a "386 s hitch")
  if not S.framesBegun then
    S.framesBegun = true
    if frameTimer then frameTimer:stopAndReset() end
    log_('I', string.format('first frame %.1f s after the streamer started (the loading screen held it)', now() - S.started))
    if frameTimer ~= nil then return end
  end
  if frameTimer == nil then
    local hp = rawget(_G, 'hptimer')
    local ok, t = false, nil
    if hp then ok, t = pcall(hp) end
    frameTimer = (ok and t and t.stopAndReset) and t or false
    if frameTimer then frameTimer:stopAndReset(); return end
  end
  local ms = frameTimer and frameTimer:stopAndReset() or (dtReal or 0) * 1000
  S.stats.framesTimed = S.stats.framesTimed + 1
  local tick = engineTickMs()
  -- (charged only after a frame that made or removed something: the engine's tick then pays for our work; a quiet
  -- frame's tick is the engine's own and must not hold the streaming back)
  local ours = prev.deleted > 0 or prev.forestMade > 0 or prev.forestRemoved > 0 or next(prev.made) ~= nil or prev.swapMs ~= nil
  if tick and ours then
    local d = tick - M.cfg.engineFreeMs
    if d > 0 then
      S.debt = math.min(M.cfg.engineMaxDebtMs, (S.debt or 0) + d)
      S.stats.engineDebtMs = (S.stats.engineDebtMs or 0) + d
    end
  end
  if now() - S.started < 5 then return end
  -- the summary
  local sm = S.summary or newSummary(); S.summary = sm
  sm.s, sm.n = sm.s + ms / 1000, sm.n + 1
  if ms > sm.worst then sm.worst = ms end
  if ms > 33 then sm.o33 = sm.o33 + 1 end
  if ms > 50 then sm.o50 = sm.o50 + 1 end
  if ms > 100 then sm.o100 = sm.o100 + 1 end
  if prev.luaMs > sm.luaWorst then sm.luaWorst = prev.luaMs end
  if tick and tick > (sm.tickWorst or 0) then sm.tickWorst = tick end
  if tick and ours and tick > M.cfg.engineFreeMs then sm.debt = (sm.debt or 0) + tick - M.cfg.engineFreeMs end
  local w = sm.work
  for _, n in pairs(prev.made) do w.made = w.made + n end
  w.deleted, w.shapes, w.fm, w.fr = w.deleted + prev.deleted, w.shapes + #prev.newShapes, w.fm + prev.forestMade, w.fr + prev.forestRemoved
  if prev.swapMs then w.swaps = w.swaps + 1 end
  if prev.reloadMs then w.reloads = w.reloads + 1 end
  if prev.navMs then w.navs = w.navs + 1 end
  if sm.s >= M.cfg.summaryS then summary(sm); S.summary = newSummary() end
  if ms < M.cfg.hitchMs then return end
  S.stats.hitches = S.stats.hitches + 1
  if ms > S.stats.hitchMaxMs then S.stats.hitchMaxMs = ms end
  local veh = getPlayerVehicle and getPlayerVehicle(0)
  local v = veh and veh.getVelocity and veh:getVelocity()
  local kmh = v and math.sqrt(v.x * v.x + v.y * v.y) * 3.6 or 0
  local split = engineSplit()
  local text = string.format('hitch %.0f ms at %.0f km/h after: %s', ms, kmh, frameWorkText(prev))
  if split then text = text .. '; engine: ' .. split end
  -- (the game's full Lua collection in this frame: the heap fell since our last update, gcpace.lua)
  if S.heapEnd then
    local kb = collectgarbage('count')
    if S.heapEnd - kb >= gcpace.FULL_MIN_KB and kb < S.heapEnd * gcpace.FULL_DROP then
      text = text .. string.format('; a full Lua garbage collection ran (heap %.0f -> %.0f MB)', S.heapEnd / 1024, kb / 1024)
    end
  end
  S.hitches[#S.hitches + 1] = text
  if #S.hitches > 50 then table.remove(S.hitches, 1) end
  log_('W', text)
end

function M.onUpdate(dtReal)
  if not S then return end
  pcall(noteFrame, dtReal)
  local luaClock = newClock()
  local ok, err = pcall(function()
    if M.cfg.paused then return end
    local x, y, z, vx, vy, speed = focus()
    if speed < 1 then S.still = S.still + (dtReal or 0) else S.still = 0 end
    -- the block: urgent moves at once, the rest a cell a step within the budget (its own pcall: a failure here must
    -- not stop the objects, in game 2026-12-10 an error in the composer stopped every frame's streaming)
    local okB, errB = pcall(function()
    if S.block then
      local w = S.fr.blockPx * S.fr.mpp
      local gx0, gy0, move, urgent = core.wantBlock(S.fr, S.block.gx0, S.block.gy0, x, y, vx, vy, M.cfg.blockLeadS, M.cfg.blockRecentreM or 0.2 * w, M.cfg.blockEdgeM or 0.15 * w)
      if urgent and (not S.job or S.job.gx0 ~= gx0 or S.job.gy0 ~= gy0) then
        S.job = nil; composeNow(gx0, gy0); S.stats.urgentSwaps = (S.stats.urgentSwaps or 0) + 1; S.fw.urgent = true
      elseif move and (not S.job or S.job.gx0 ~= gx0 or S.job.gy0 ~= gy0) then
        S.job = core.newComposer(S.fr, gx0, gy0, cellAt)
      end
    else
      local gx0, gy0 = core.blockCornerFor(S.fr, x, y)
      composeNow(gx0, gy0)
    end
    end)
    if not okB then
      S.job = nil
      S.stats.blockErrors = (S.stats.blockErrors or 0) + 1
      if S.stats.blockErrors % 100 == 1 then log_('E', 'block: ' .. tostring(errB)) end
    end
    if M.cfg.rebaseM > 0 and math.max(math.abs(x - S.ox), math.abs(y - S.oy)) > M.cfg.rebaseM then rebase(x, y) end
    local t = now()
    if t - S.lastCheck >= M.cfg.checkEveryS then S.lastCheck = t; plan(x, y, speed) end
    -- (the catch-up budget only at the start and while parked: while driving it made frames of 8 ms of work and more
    -- on a long queue, user's game 2026-12-12)
    S.filling = (t - S.started < 10) or (speed < 1 and #S.createQ > 200)
    -- (the engine's debt first: what is left of the budget after paying it, BeamNG.Earth governor.lua:346, 433)
    local budget = core.budgetFor(M.cfg, speed, S.still, S.filling)
    if (S.debt or 0) > 0 then
      local pay = math.min(S.debt, budget)
      S.debt = S.debt - pay; budget = budget - pay
    end
    work(budget, x, y, speed)
    maybeReload()
    do local c = newClock(); maybeNavgraph(x, y, core.budgetFor(M.cfg, speed, S.still, S.filling), c) end
    pcall(guardTraffic)
  end)
  if S and S.fw then S.fw.luaMs = luaClock() end
  -- the game's full Lua collections kept out of play (gcpace.lua): after the frame's own work, as BeamNG.Earth
  if S then
    local sta = rawget(_G, 'simTimeAuthority')
    local paused = sta and sta.getPause and sta.getPause() or false
    local okG, spent, from, to = pcall(gcpace.update, now(), paused)
    if okG and from then S.stats.gcFulls = (S.stats.gcFulls or 0) + 1 end
    S.heapEnd = collectgarbage('count')
  end
  if not ok then
    S.errors = (S.errors or 0) + 1
    if (S.errors % 100) == 1 then log_('E', 'update: ' .. tostring(err)) end
  end
end

local function noteVehicle() if S and S.fw then S.fw.vehicles = S.fw.vehicles + 1 end end
M.onVehicleSpawned = noteVehicle
M.onVehicleDestroyed = noteVehicle
M.onVehicleActiveChanged = noteVehicle

-- ── console ──────────────────────────────────────────────────────────────────

function M.status()
  if not S then print('mapng_streamer: not a streamed level'); return nil end
  local st = {
    level = S.levelName, block = S.block, blockFile = S.blockFile, origin = { S.ox, S.oy },
    objectCells = (function() local n = 0; for _ in pairs(S.cellRecs) do n = n + 1 end; return n end)(),
    forestCells = (function() local n = 0; for _ in pairs(S.forestCells) do n = n + 1 end; return n end)(),
    queued = { create = #S.createQ, delete = #S.deleteQ, solid = #S.solidQ, forestDropping = #S.forestDropping },
    errors = S.errors, stats = S.stats, hitches = S.hitches, gc = gcpace.status(),
    cfg = M.cfg, radii = M.radii,
  }
  if dump then dump(st) else print(st) end
  return st
end
-- The last long frames and what the streamer did before each (the hitch log), printed.
function M.hitches()
  if not S then print('mapng_streamer: not a streamed level'); return nil end
  print(string.format('%d frames over %d ms of %d (longest %.0f ms):', S.stats.hitches, M.cfg.hitchMs, S.stats.framesTimed, S.stats.hitchMaxMs))
  for _, h in ipairs(S.hitches) do print('  ' .. h) end
  return S.hitches
end

function M.set(k, v)
  M.cfg[k] = v
  if k == 'hideBlock' and S then applyBlockRender(findBlock()) end
  if k == 'grassShare' and S then rebuildGrass() end
  return M.cfg[k]
end
function M.setRadius(kind, load, collide)
  M.radii[kind] = M.radii[kind] or {}
  if load then M.radii[kind].load = load end
  if collide ~= nil then M.radii[kind].collide = collide or nil end
  if S then S.lastCheck = -1e9 end
  return M.radii[kind]
end
function M.showBlock(on) return M.set('hideBlock', not on) end
-- Nothing made, removed or moved while paused (the frame log goes on): one switch tells whether a stall is the
-- streamer's. mapng_streamer.pause(true) / pause(false).
function M.pause(on)
  M.cfg.paused = on ~= false
  print('mapng_streamer: ' .. (M.cfg.paused and 'paused (nothing is made, removed or moved; the ground ends at the physics block)' or 'running'))
  return M.cfg.paused
end
-- Not in place: starting again over the live stream left every streamed object, road and Forest in the scene and
-- made a second full set beside them (user's game, 2026-12-12: the frame rate fell sharply). Radii and budgets that
-- need a fresh start go in the level's stream/settings.json, then the level is loaded again; the road switches
-- (roadsOverObjects, groundDecalType) belong to the export (set from the user folder, they stuck the loading screen).
function M.reload()
  print('mapng_streamer.reload: not available in a running level (it doubled every streamed object). Load the level again to apply settings.')
  return false
end
-- (tests)
M._core = core
function M._state() return S end

return M
