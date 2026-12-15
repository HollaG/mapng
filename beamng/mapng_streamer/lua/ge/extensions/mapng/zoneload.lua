-- MapNG streamer: city sites loaded with one sort (docs/streaming/design.md, "Road names at load").
--
-- Why: a streamed MapNG level carries tens of thousands of road-name zones in its city.sites.json (the 16 km Kaki
-- Bukit level: 33,745). The game reads them through its sortedList (lua/ge/extensions/gameplay/util/sortedList.lua),
-- whose onDeserialized calls create(name) for each entry, and create sorts the WHOLE list after every insertion: about
-- n^2/2 entries sorted, 6-7 minutes of loading for that level (gameplay_city.onClientStartMission ->
-- sitesManager.loadSites -> sites:onDeserialized). The same file loads in about 18 s with one sort at the end.
--
-- What: while a streamed MapNG level loads, sortedList.onDeserialized adds every entry with create's own skipSort
-- argument, numbers them in file order and sorts once. The result is the same list as the game's own: the game's
-- per-insertion sort leaves entry k at sortOrder k (each new object starts at 999999, so it sorts last), which is what
-- numbering in file order gives. Names, priorities, parking spots and locations are untouched.
--
-- Scope: installed at onClientPreStartMission of a streamed MapNG level, removed once the world is ready or the level
-- ends, so editors and other levels keep the game's own function. Several MapNG builds may be mounted: the first to
-- install it owns it and only the owner removes it. If the game's sortedList is not what this expects, nothing is
-- changed and the level loads the slow way.

local M = {}

local LOG = 'mapngZones'
local function log_(level, msg) if log then log(level, LOG, msg) else print(LOG .. ': ' .. msg) end end

local KEY = '__mapngOneSort'        -- on the game's sortedList class, shared by every MapNG build
local owner = {}                    -- this build's token
M.counts = nil                      -- the last load's numbers (lists, entries, ms), for the log and the tests

local function clock()
  if hptimer then local t = hptimer(); return function() return t:stop() end end
  local c = os.clock(); return function() return (os.clock() - c) * 1000 end
end

-- The game's sortedList class (the metatable its factory gives every list), or nil.
local function sortedListClass()
  local ok, factory = pcall(require, '/lua/ge/extensions/gameplay/util/sortedList')
  if not ok or type(factory) ~= 'function' then return nil end
  local okP, probe = pcall(factory, 'mapngProbe', {}, function() return {} end)
  if not okP or type(probe) ~= 'table' then return nil end
  local C = getmetatable(probe)
  if type(C) ~= 'table' or type(C.onDeserialized) ~= 'function' or type(C.create) ~= 'function'
    or type(C.sort) ~= 'function' or type(C.clear) ~= 'function' then return nil end
  return C
end

-- The one-sort onDeserialized: the game's own steps (clear, create, the object's onDeserialized, the old id map) with
-- create's skipSort, the file order kept in sortOrder, and one sort at the end.
local function oneSortDeserialized(self, data, oldIdMap)
  local t = clock()
  self:clear()
  oldIdMap = oldIdMap or {}
  local n = 0
  for _, d in ipairs(data or {}) do
    local o = self:create(d.name, nil, true)
    n = n + 1
    o.sortOrder = n
    o:onDeserialized(d, oldIdMap)
    oldIdMap[tonumber(d.oldId)] = o.id
  end
  self:sort()
  local ms = t()
  if M.counts then
    M.counts.lists = M.counts.lists + 1
    M.counts.entries = M.counts.entries + n
    M.counts.ms = M.counts.ms + ms
  end
  if n >= 1000 then log_('I', string.format('%s: %d entries added with one sort in %.0f ms', tostring(self.name), n, ms)) end
end

function M.install()
  local C = sortedListClass()
  if not C then log_('W', 'the game\'s sortedList is not as expected: city sites load the game\'s own (slow) way'); return false end
  if rawget(C, KEY) then return rawget(C, KEY).owner == owner end
  rawset(C, KEY, { owner = owner, original = C.onDeserialized })
  C.onDeserialized = oneSortDeserialized
  M.counts = { lists = 0, entries = 0, ms = 0 }
  log_('I', 'city sites will load with one sort per list')
  return true
end

function M.uninstall()
  local C = sortedListClass()
  local held = C and rawget(C, KEY)
  if not held or held.owner ~= owner then return false end
  C.onDeserialized = held.original
  rawset(C, KEY, nil)
  if M.counts then
    log_('I', string.format('city sites loaded: %d lists, %d entries, %.0f ms; the game\'s own loader is back', M.counts.lists, M.counts.entries, M.counts.ms))
  end
  return true
end

function M.installed() local C = sortedListClass(); return C ~= nil and rawget(C, KEY) ~= nil end

-- (tests)
M._oneSortDeserialized = oneSortDeserialized

return M
