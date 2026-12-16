-- Lua garbage collection pacing for the streamer, adapted from BeamNG.Earth's gcpace.lua
-- (github.com/TecnaGamer/BeamNG.Earth, mod/beamng_earth/lua/ge/extensions/beamngEarth/gcpace.lua at 56840f1).
--
-- BeamNG.Earth is MIT licensed:
--   Copyright (c) 2026 TecnaGamer
--   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
--   documentation files (the "Software"), to deal in the Software without restriction, including without limitation
--   the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
--   permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright
--   notice and this permission notice shall be included in all copies or substantial portions of the Software.
--   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
--   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS
--   OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
--   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
--
-- What it answers (their notes, gcpace.lua:4-17, from the game's machine code and in-game checks): the game runs GE
-- Lua's collector itself once a frame, and whenever the heap passes 1.33x what it was after its last FULL collection
-- it marks and sweeps the whole heap in one frame (100-310 ms frames, "LuaGC" in the engine's metrics). A streamer
-- that decodes cells and builds road graphs while driving makes garbage fast enough to cross that line again and
-- again. So, as there:
--  * pacing: once the garbage over the live data has taken PACE_START of the room left under the engine's trigger,
--    step the incremental collector within a small budget a frame, so the running cycle ends and frees it first;
--  * provoking: while the game is paused (no one is driving), with the heap far up the room, let the engine's full
--    collection happen there (a ballast lifts the heap past its trigger for a few frames).
-- The trigger is not readable from Lua; it is estimated from the heap seen right after a full collection (a sudden
-- fall), as theirs. Pure Lua; the clock and the collector can be replaced for tests.
local M = {}

M.PACE = true
M.PROVOKE = true
M.RATIO = 1.33
M.FULL_DROP = 0.8
M.FULL_MIN_KB = 4096
M.PACE_START = 0.5
M.STEP_KB = 32
M.BUDGET_MS = 0.4
M.MAX_MS = 2.0
M.PROVOKE_AT = 0.8
M.BALLAST = 0.15
M.PROVOKE_GAP_S = 5
M.PROVOKE_FRAMES = 3
M.PROVOKED_DROP = 0.95
M.PROVOKE_LIVE = 0.5
M.LIVE_S = 20
M.PACE_MIN_KB = 2048
-- (ours: at most this many steps a frame whatever the clock says, 8 MB of work; a clock that does not move within a frame,
-- as in the tests' fake engine, ran a whole cycle a frame)
M.MAX_STEPS = 256

local st, stats
local clock = os.clock
local collect = collectgarbage
function M.setClock(f) clock = f or os.clock end
function M.setCollector(f) collect = f or collectgarbage end

local newBallast = (function()
  local ok, ffi = pcall(require, 'ffi')
  if ok and type(ffi) == 'table' and type(ffi.new) == 'function' and pcall(ffi.new, 'uint8_t[?]', 1) then
    return function(n) return ffi.new('uint8_t[?]', n) end
  end
  return function(n) return string.rep('\0', n) end
end)()

function M.reset()
  st = { base = nil, exact = false, floor = 0, prevKb = nil, mins = {}, minAt = nil, curMin = nil, ballast = nil,
    provokedAt = nil, provokeKb = nil, provokeFrames = 0, lastProvoke = -math.huge, lastFull = nil }
  stats = { fulls = 0, fullsHidden = 0, provoked = 0, provokeMissed = 0, paceMs = 0, paceFrames = 0, paceMax = 0, cycles = 0, frames = 0 }
end
M.reset()

function M.trigger() return st.base and st.base * M.RATIO or nil end
function M.live()
  local m = st.curMin
  for i = 1, #st.mins do if not m or st.mins[i] < m then m = st.mins[i] end end
  return m
end

local function noteMin(now, kb)
  if not st.minAt then st.minAt = now end
  if not st.curMin or kb < st.curMin then st.curMin = kb end
  if now - st.minAt >= 1 then
    table.insert(st.mins, st.curMin)
    if #st.mins > M.LIVE_S then table.remove(st.mins, 1) end
    st.minAt, st.curMin = now, kb
  end
end

-- One frame, after the streamer's own work. now: seconds; hidden: no one is driving this frame (paused).
-- Returns the ms spent stepping, and the heap before and after (KB) when a full collection ran since the last frame.
function M.update(now, hidden, busy)
  stats.frames = stats.frames + 1
  local kb = collect('count')
  local prev = st.prevKb
  local drop = prev and prev - kb or 0
  local fullFrom = nil
  if drop >= M.FULL_MIN_KB and (kb < prev * M.FULL_DROP or (st.provokedAt and kb < prev * M.PROVOKED_DROP)) then
    st.base, st.exact = kb, true
    stats.fulls = stats.fulls + 1
    if hidden then stats.fullsHidden = stats.fullsHidden + 1 end
    fullFrom = prev
    st.lastFull = { prev, kb }
    st.provokedAt, st.ballast = nil, nil
    st.mins, st.minAt, st.curMin = {}, nil, nil
  elseif st.provokedAt then
    st.provokeFrames = st.provokeFrames + 1
    if st.provokeFrames > M.PROVOKE_FRAMES then
      stats.provokeMissed = stats.provokeMissed + 1
      if st.provokeKb then
        st.floor = math.max(st.floor, st.provokeKb / M.RATIO)
        st.base = math.max(st.base or 0, st.floor)
      end
      st.provokedAt, st.ballast = nil, nil
    end
  end
  if not st.base then st.base = kb
  elseif kb > st.base * M.RATIO then st.base = kb / M.RATIO
  elseif not st.exact and kb < st.base and not st.provokedAt then st.base = math.max(kb, st.floor) end
  noteMin(now, kb)
  local T, live = st.base * M.RATIO, M.live() or kb
  local spent = 0
  if busy or st.provokedAt then
    -- (waiting for the engine's collection)
  elseif M.PROVOKE and hidden and now - st.lastProvoke >= M.PROVOKE_GAP_S
      and (live - st.base > M.PROVOKE_LIVE * (T - st.base) or kb - st.base > M.PROVOKE_AT * (T - st.base)) then
    local want = math.max(T * 1.02 - kb, kb * M.BALLAST)
    st.ballast = newBallast(math.floor(want * 1024))
    st.provokedAt, st.provokeKb, st.lastProvoke, st.provokeFrames = now, kb + want, now, 0
    stats.provoked = stats.provoked + 1
  elseif M.PACE and T > live and kb - live >= M.PACE_MIN_KB then
    local used = (kb - live) / (T - live)
    if used > M.PACE_START then
      local urgency = math.min(1, (used - M.PACE_START) / (1 - M.PACE_START))
      local budget = (M.BUDGET_MS + (M.MAX_MS - M.BUDGET_MS) * urgency) / 1000
      local t0, n = clock(), 0
      repeat
        n = n + 1
        if collect('step', M.STEP_KB) then stats.cycles = stats.cycles + 1; break end
      until clock() - t0 >= budget or n >= M.MAX_STEPS
      spent = (clock() - t0) * 1000
      stats.paceMs, stats.paceFrames = stats.paceMs + spent, stats.paceFrames + 1
      if spent > stats.paceMax then stats.paceMax = spent end
    end
  end
  st.prevKb = collect('count')
  return spent, fullFrom, fullFrom and kb or nil
end

function M.status()
  local kb = collect('count')
  return { fulls = stats.fulls, fullsHidden = stats.fullsHidden, provoked = stats.provoked, provokeMissed = stats.provokeMissed,
    cycles = stats.cycles, paceFrames = stats.paceFrames, paceMs = math.floor(stats.paceMs + 0.5),
    paceMax = math.floor(stats.paceMax * 10 + 0.5) / 10, frames = stats.frames, heapMB = math.floor(kb / 1024 + 0.5),
    baseMB = st.base and math.floor(st.base / 1024 + 0.5), triggerMB = st.base and math.floor(st.base * M.RATIO / 1024 + 0.5),
    liveMB = M.live() and math.floor(M.live() / 1024 + 0.5), exact = st.exact }
end

return M
