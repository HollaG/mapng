-- Native trafficSignals.lua expects a graph before setupSignals(..., false, true).
-- Keep source data separate: BeamNG clears the arrays it owns on resetSignals().
local M = {}

function M.index(data)
  local source = { heads = {}, instances = data.instances or {}, controllers = {}, sequences = {} }
  for _, c in ipairs(data.controllers or {}) do source.controllers[c.id] = c end
  for _, s in ipairs(data.sequences or {}) do source.sequences[s.id] = s end
  return source
end

local function add(list, factory, data)
  local obj = factory()
  obj:onDeserialized(data)
  list[#list+1] = obj
  return obj
end

-- Include every controller in a sequence, even across the edge of the local graph.
function M.activate(source, ts, roads, x, y, radius, elapsed)
  local data = { instances = {}, controllers = {}, sequences = {} }
  local used, sequences = {}, {}
  for _, v in ipairs(source.instances) do
    local p = v.pos
    if math.abs(p[1]-x) <= radius and math.abs(p[2]-y) <= radius and source.controllers[v.controllerId] then
      local a,b,d = roads.findClosestRoad(vec3(p))
      if a and b and d and d <= 20 then
        local instance = add(data.instances, ts.newSignal, v)
        -- BeamNG 0.41 reads obj.signalInstance, which can be nil even when
        -- getField returns the name. An empty cache makes it rescan every
        -- static object once per signal. Only override our own instances.
        instance.getSignalObjects = function(self)
          return source.heads[self.name] or {}
        end
        used[v.controllerId] = true
        sequences[v.sequenceId or 0] = true
      end
    end
  end
  if #data.instances == 0 then return 0 end
  for id in pairs(sequences) do
    local s = source.sequences[id]
    if s then
      local duration = 0
      for _, phase in ipairs(s.phases) do
        for _, cid in ipairs(phase.controllerIds) do used[cid] = true end
        -- Explicit starts overlap, as in SignalSequence:calcDuration.
        local finish = (phase.startTime or duration) + (phase.totalDuration or 0)
        duration = math.max(duration, finish)
      end
      local seq = add(data.sequences, ts.newSequence, deepcopy(s))
      -- Native setup resets its timer. Start partway through the current cycle.
      if duration > 0 then seq.startTime = (s.startTime or 0) - elapsed % duration end
    end
  end
  for id in pairs(used) do
    if source.controllers[id] then add(data.controllers, ts.newController, deepcopy(source.controllers[id])) end
  end
  ts.setupSignals(data, false, true)
  return #data.instances
end

-- The engine scans heads only at setup. Maintain the list as scenery streams.
function M.head(source, ts, name, id, remove)
  local ids = source.heads[name] or {}
  source.heads[name] = ids
  for i, value in ipairs(ids) do
    if value == id then
      if remove then
        table.remove(ids, i)
        if #ids == 0 then source.heads[name] = nil end
      end
      return
    end
  end
  if not remove then
    ids[#ids+1] = id
    local sig = ts and ts.getSignalByName(name)
    if not sig or sig._invalid or not sig.linkedObjects then return end
    sig.linkedObjects = ids
    local _, state = sig:getState()
    if state then sig:setLights(state.lights) end
  end
end

return M
