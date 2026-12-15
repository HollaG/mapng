-- MapNG level map (docs/levelmap/design.md): in a MapNG level that carries mapng_map/map.json made for this build,
-- the M key and the pause menu's Map open the level's own 2D map (ui/ui-vue/mods/mapnglm, a route of its own)
-- instead of the game's big map, and its GPS route drives the game's own arrows (core_groundMarkers).
-- After BeamNG.Earth's settings.lua redirectBigMap / mapControls and gps.lua (MIT, TecnaGamer), tailored to a level
-- whose map data is prepared at export: no server, nothing downloaded.
-- 'mapnglm' is replaced by this build's own name (scripts/levelmap/buildLevelMapMod.mjs), so two levels from
-- different MapNG builds each run their own copy.
local M = {}
local rc = require('mapnglm/routecore')

M.MOD = 'mapnglm'                 -- map.json "mod" must say this
M.ROUTE = 'mapnglmMap'            -- the UI route (ui/ui-vue/mods/mapnglm/index.js)
M.INPUT_HOOK = 'MapnglmMapInput'  -- pad and keyboard map actions to the page

M.CHECK_S = 1.0
M.ARRIVE_M = 40
M.OFF_ROUTE_M = 120
M.REROUTE_S = 20
M.PIN_STEP_M = 250
M.LOOKAHEAD_M = 1500
M.LOOKAHEAD_STREAMED_M = 600      -- a streamed level's road graph is the loaded window only
M.RETARGET_M = 150
M.SNAP_M = 400
M.PAGE_GONE_S = 3            -- the page asks for uiState every 0.5 s: this long without it, it is closed

local st = {
  active = false, level = nil, dir = nil, info = nil, graph = nil, graphTried = false,
  open = false, pausedByUs = false, swapped = nil, ctl = nil,
  route = nil, rev = 0, stops = {}, gpsClock = 0, lastPlan = -1e9, pinAt = nil, message = nil, sincePing = 0,
}
M._state = function() return st end

local function log(level, msg)
  local g = rawget(_G, 'log')
  if g then g(level, 'mapng.levelmap', msg) else print(msg) end
end
local function now() return os.clock() end

-- ---- the level --------------------------------------------------------------------------------------------------

local function levelName()
  local ok, name = pcall(function()
    local f = getMissionFilename and getMissionFilename() or ''
    if f == '' then return nil end
    return (core_levels and core_levels.getLevelName and core_levels.getLevelName(f)) or f:match('/?levels/([^/]+)/')
  end)
  return ok and name or nil
end

local function readJson(path)
  if jsonReadFile then return jsonReadFile(path) end
  return nil
end

local function careerActive()
  local c = rawget(_G, 'career_career')
  return c and c.isActive and c.isActive() or false
end

-- The big map's functions swapped for ours (BeamNG.Earth settings.lua redirectBigMap): the M key (toggleBigMap) and
-- the pause menu's Map (enterBigMap). Put back when the level ends or career starts.
local function redirect(want)
  local bm = rawget(_G, 'freeroam_bigMapMode')
  if want and bm and not st.swapped then
    st.swapped = { bm = bm, toggle = bm.toggleBigMap, enter = bm.enterBigMap }
    bm.toggleBigMap = function(...) M.toggleMap() end
    bm.enterBigMap = function(...) if not st.open then M.toggleMap() end end
  elseif not want and st.swapped then
    st.swapped.bm.toggleBigMap, st.swapped.bm.enterBigMap = st.swapped.toggle, st.swapped.enter
    st.swapped = nil
  end
end

local function activate()
  local name = levelName()
  if not name then return end
  local dir = '/levels/' .. name .. '/mapng_map/'
  local info = readJson(dir .. 'map.json')
  if not info or info.mod ~= M.MOD then
    if info and info.mod then log('I', 'map.json is for ' .. tostring(info.mod) .. ', this is ' .. M.MOD .. ': left to that build') end
    return
  end
  st.active, st.level, st.dir, st.info = true, name, dir, info
  st.graph, st.graphTried = nil, false
  log('I', 'level map for ' .. name .. ' (' .. tostring(info.counts and info.counts.edges or '?') .. ' road edges): M opens it')
end

local function deactivate()
  if st.open then M.mapOpened(false) end
  M.clearRoute()
  redirect(false)
  st.active, st.level, st.dir, st.info, st.graph, st.graphTried = false, nil, nil, nil, nil, false
end

local function graph()
  if st.graph or st.graphTried then return st.graph end
  st.graphTried = true
  local t0 = now()
  local j = readJson(st.dir .. 'graph.json')
  if not j then log('E', 'graph.json missing: no routes'); return nil end
  st.graph = rc.build(j)
  log('I', string.format('road graph: %d edges, %d nodes, read in %.2f s', st.graph.edgeCount, st.graph.n, now() - t0))
  return st.graph
end
M.graph = graph

-- ---- the map screen ---------------------------------------------------------------------------------------------

local function navigate(route)
  local r = rawget(_G, 'ui_router')
  if r and r.navigate and pcall(r.navigate, route) then return true end
  if guihooks then guihooks.trigger('ChangeState', { state = route }) return true end
  return false
end

function M.toggleMap()
  if not st.active then
    if st.swapped and st.swapped.toggle then return st.swapped.toggle() end
    return
  end
  if st.open then navigate('play') else navigate(M.ROUTE) end
end

-- The stock big map, from our page's button
function M.openGameMap()
  local fn = st.swapped and st.swapped.toggle
  navigate('play')
  if fn then pcall(fn) end
end

-- Pad / keyboard map actions while the page is open (the stock BigMap action map; BeamNG.Earth mapControls)
local function controls(on)
  local bm = rawget(_G, 'freeroam_bigMapMode')
  if on and bm and not st.ctl then
    st.ctl = { bm = bm }
    for _, f in ipairs({ 'camMoveController', 'camMoveKey', 'zoomInOut', 'controllerZoom', 'zoom', 'onControllerSelect' }) do st.ctl[f] = bm[f] end
    local send = function(kind, v, dir) if guihooks then guihooks.trigger(M.INPUT_HOOK, { kind = kind, v = v, dir = dir }) end end
    bm.camMoveController = function(upDown, v) send(upDown and 'move_ud' or 'move_lr', v) end
    bm.camMoveKey = function(v, dir) send('move_key', v, dir) end
    bm.zoomInOut = function(v, zoomIn) send('zoom_trigger', v, zoomIn) end
    bm.controllerZoom = function(v) send('zoom_axis', v) end
    bm.zoom = function(v) send('zoom_axis', v) end
    bm.onControllerSelect = function() send('select') end
    if pushActionMap then pcall(pushActionMap, 'BigMap') end
  elseif not on and st.ctl then
    for f, fn in pairs(st.ctl) do if f ~= 'bm' then st.ctl.bm[f] = fn end end
    st.ctl = nil
    if popActionMap then pcall(popActionMap, 'BigMap') end
  end
end

-- The page opened or closed (LevelMap.vue): the game waits while the map is open, as the stock map does
function M.mapOpened(on)
  st.open = on and true or false
  st.sincePing = 0
  local sta = rawget(_G, 'simTimeAuthority')
  if st.open then
    if sta and sta.getPause and not sta.getPause() then pcall(sta.pause, true); st.pausedByUs = true end
  elseif st.pausedByUs then
    if sta then pcall(sta.pause, false) end
    st.pausedByUs = false
  end
  controls(st.open)
end

-- ---- the player -------------------------------------------------------------------------------------------------

local function player()
  local veh = getPlayerVehicle and getPlayerVehicle(0)
  if veh then
    local p = veh:getPosition(); local d = veh:getDirectionVector(); local v = veh:getVelocity()
    return { x = p.x, y = p.y, z = p.z, heading = math.deg(math.atan2(d.x, d.y)), speed = math.sqrt(v.x * v.x + v.y * v.y), veh = veh }
  end
  if core_camera and core_camera.getPosition then
    local p = core_camera.getPosition()
    return { x = p.x, y = p.y, z = p.z, heading = nil, speed = 0, camera = true }
  end
end

-- ---- GPS --------------------------------------------------------------------------------------------------------

local function setPins(list)
  local gm = rawget(_G, 'core_groundMarkers')
  if not gm or not gm.setPath then return end
  if not list or #list == 0 then pcall(gm.setPath, nil) return end
  local wps = {}
  for i, p in ipairs(list) do wps[i] = vec3(p[1], p[2], p[3]) end
  pcall(gm.setPath, wps, { clearPathOnReachingTarget = false })
end

function M.clearRoute()
  st.route, st.stops, st.pinAt, st.message = nil, {}, nil, nil
  st.rev = st.rev + 1
  setPins(nil)
end

-- Plan from where the player is through `stops` ({ {x, y, name}, ... }); returns the UI's answer
local function plan(stops, why)
  local g = graph()
  if not g then return { ok = false, error = 'nograph' } end
  local pl = player()
  if not pl then return { ok = false, error = 'noplayer' } end
  local points = { { pl.x, pl.y } }
  for _, s in ipairs(stops) do points[#points + 1] = { s.x, s.y } end
  local t0 = now()
  local r = rc.route(g, points, M.SNAP_M)
  if not r.pts then
    return { ok = false, error = r.missed == 1 and 'nostart' or 'noway', missed = r.missed }
  end
  local cum = rc.cumulative(r.pts)
  st.route = { pts = r.pts, cum = cum, length = r.length, time = r.time, stopAlong = r.stops, at = 0, i = 1, missed = r.missed }
  st.stops = stops
  st.lastPlan, st.pinAt = now(), nil
  st.rev = st.rev + 1
  log('I', string.format('route (%s): %.0f m, %.0f s, %d stop(s), %d points, planned in %.0f ms', why or 'asked', r.length, r.time, #stops, #r.pts / 3, (now() - t0) * 1000))
  return { ok = true, length = r.length, time = r.time, missed = r.missed }
end

local function lookahead()
  return (st.info and st.info.streamed) and M.LOOKAHEAD_STREAMED_M or M.LOOKAHEAD_M
end

local function message(text)
  st.message = text
  if guihooks then pcall(guihooks.trigger, 'Message', { ttl = 5, msg = text, category = 'mapnglm', icon = 'map' }) end
end

local function gpsTick()
  local r = st.route
  if not r then return end
  local pl = player()
  if not pl or pl.camera then return end
  local n = #r.cum
  -- (search near where the car was last: a route may pass the same place twice)
  local p = rc.project(r.pts, r.cum, pl.x, pl.y, math.max(1, r.i - 20), math.min(n - 1, r.i + 400))
  if p.dist > M.OFF_ROUTE_M then
    p = rc.project(r.pts, r.cum, pl.x, pl.y)
    if p.dist > M.OFF_ROUTE_M and now() - st.lastPlan > M.REROUTE_S then
      local ans = plan(st.stops, 'off the route')
      if ans.ok then message('Route planned again') end
      return
    end
  end
  r.at, r.i = p.along, p.i
  -- stops: the next one reached?
  local nextAlong = r.stopAlong[1]
  if nextAlong and r.at >= nextAlong - M.ARRIVE_M then
    local reached = table.remove(st.stops, 1)
    table.remove(r.stopAlong, 1)
    st.rev = st.rev + 1
    if #st.stops == 0 then
      message('Arrived' .. (reached and reached.name and reached.name ~= '' and (': ' .. reached.name) or ''))
      M.clearRoute()
      return
    end
    message('Stop reached' .. (reached and reached.name and reached.name ~= '' and (': ' .. reached.name) or ''))
  end
  -- the game's arrows: pins ahead, set again each RETARGET_M
  if not st.pinAt or r.at - st.pinAt >= M.RETARGET_M or r.at < st.pinAt - 50 then
    st.pinAt = r.at
    setPins(rc.pins(r.pts, r.cum, r.at, lookahead(), M.PIN_STEP_M))
  end
end

-- ---- what the page asks ----------------------------------------------------------------------------------------

local function lang()
  local ok, l = pcall(function() return Lua and Lua.getSelectedLanguage and Lua:getSelectedLanguage() end)
  return ok and l or 'en-US'
end
local function units()
  local ok, u = pcall(function() return settings and settings.getValue and settings.getValue('uiUnitLength') end)
  return ok and u or 'metric'
end

-- Polled by the page every 0.5 s
function M.uiState()
  if not st.active then return { active = false } end
  st.sincePing = 0
  local pl = player()
  local r = st.route
  local stops = {}
  for i, s in ipairs(st.stops) do stops[i] = { x = s.x, y = s.y, name = s.name } end
  return {
    active = true, level = st.level, info = st.info, lang = lang(), units = units(),
    player = pl and { x = pl.x, y = pl.y, heading = pl.heading, speed = pl.speed, camera = pl.camera } or nil,
    rev = st.rev,
    route = r and { length = r.length, time = r.time, left = math.max(0, r.length - r.at), leftTime = r.length > 0 and r.time * math.max(0, r.length - r.at) / r.length or 0, missed = r.missed } or nil,
    stops = stops, message = st.message, gameMap = st.swapped ~= nil,
  }
end

-- The route's line for the page (asked when rev changes): flat x, y
function M.uiRouteLine()
  if not st.route then return { rev = st.rev } end
  return { rev = st.rev, pts = rc.thin(st.route.pts, 4000) }
end

-- Go to these places: { {x=, y=, name=}, ... } (the last the destination)
function M.uiRoute(stops)
  if type(stops) ~= 'table' or #stops == 0 then M.clearRoute(); return { ok = true } end
  local list = {}
  for i, s in ipairs(stops) do list[i] = { x = tonumber(s.x) or 0, y = tonumber(s.y) or 0, name = s.name and tostring(s.name) or '' } end
  return plan(list, 'map')
end

function M.uiClearRoute() M.clearRoute(); return { ok = true } end

-- Put the car on the road nearest (x, y), facing along it
function M.uiTeleport(x, y)
  local g = graph()
  local pl = player()
  if not pl or not pl.veh then return { ok = false, error = 'noplayer' } end
  local sn = g and rc.snap(g, x, y, M.SNAP_M)
  local px, py, pz, dir = x, y, nil, nil
  if sn then
    px, py, pz = sn.x, sn.y, sn.z
    local e = g.e[sn.edge]; local m = sn.seg * 3 - 2
    dir = { e.pts[m + 3] - e.pts[m], e.pts[m + 4] - e.pts[m + 1] }
  end
  if not pz and be and be.getSurfaceHeightBelow then pz = be:getSurfaceHeightBelow(vec3(px, py, 5000)) end
  if not pz or pz < -1e5 then return { ok = false, error = 'noground' } end
  local pos = vec3(px, py, pz + 0.5)
  local rot = quat(0, 0, 0, 1)
  if dir then rot = quatFromDir(vec3(dir[1], dir[2], 0):normalized(), vec3(0, 0, 1)) end
  local ok = false
  if spawn and spawn.safeTeleport then ok = pcall(spawn.safeTeleport, pl.veh, pos, rot) end
  if not ok then ok = pcall(function() pl.veh:setPositionRotation(pos.x, pos.y, pos.z, rot.x, rot.y, rot.z, rot.w) end) end
  st.pinAt = nil
  return { ok = ok }
end

-- A data file's text, for a page that cannot fetch the level's files itself
function M.uiReadFile(name)
  if not st.active or type(name) ~= 'string' or not name:match('^[%w_%-%./]+$') or name:find('%.%.') then return nil end
  return readFile and readFile(st.dir .. name) or nil
end

function M.uiClose() navigate('play') end

-- ---- hooks ------------------------------------------------------------------------------------------------------

function M.onWorldReadyState(state)
  if state == 2 then activate() end
end
function M.onClientPostStartMission() activate() end
function M.onClientEndMission() deactivate() end
function M.onExtensionUnloaded() deactivate() end

function M.onUpdate(dtReal)
  if not st.active then return end
  -- (the freeroam big map extension may load after us, and career may start: checked as we go)
  local want = not careerActive()
  if want ~= (st.swapped ~= nil) then redirect(want) end
  -- (the page gone without saying so (the UI reloaded, another screen took over): the game not left paused)
  if st.open then
    st.sincePing = st.sincePing + (dtReal or 0)
    if st.sincePing > M.PAGE_GONE_S then log('W', 'map page gone without closing: resuming'); M.mapOpened(false) end
  end
  st.gpsClock = st.gpsClock + (dtReal or 0)
  if st.gpsClock >= M.CHECK_S then
    st.gpsClock = 0
    if not st.open then local ok, err = pcall(gpsTick) if not ok then log('E', 'gps: ' .. tostring(err)) end end
  end
end

return M
