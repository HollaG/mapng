-- Timing of the streamer's pure work under LuaJIT (the game's Lua is LuaJIT too; its CPU may differ):
--   luajit tests/lua/bench.lua [blockPx=1024] [cellPx=256]
-- Composes a block from synthetic cells: the time a cell (one step of the budgeted work) and the whole block take,
-- and making the .ter's bytes; then the object plan's distance tests for N objects.
package.path = (debug.getinfo(1, 'S').source:sub(2):match('^(.*)/[^/]*$') or '.') .. '/../../beamng/mapng_streamer/lua/ge/extensions/?.lua;' .. package.path
local core = require('mapng/streamcore')
local n = tonumber(arg[1]) or 1024
local px = tonumber(arg[2]) or 256
local clock = os.clock

-- a cell's bytes: header + heights + layers
local function cellBytes(seed)
  local parts = { 'MNGC', string.char(1, 0, px % 256, math.floor(px / 256)) }
  -- zMin 10.0, zStep 0.001 as float32 (little-endian)
  parts[#parts + 1] = string.char(0x00, 0x00, 0x20, 0x41) .. string.char(0x6f, 0x12, 0x83, 0x3a)
  local h = {}
  for k = 0, px * px - 1 do local q = (k * 7 + seed) % 65536; h[#h + 1] = string.char(q % 256, math.floor(q / 256)) end
  parts[#parts + 1] = table.concat(h)
  local l = {}
  for k = 0, px * px - 1 do l[#l + 1] = string.char((k + seed) % 10) end
  parts[#parts + 1] = table.concat(l)
  return table.concat(parts)
end

local cells = {}
local nc = n / px
for j = 0, nc - 1 do for i = 0, nc - 1 do cells[i .. '_' .. j] = assert(core.parseCell(cellBytes(i * 31 + j))) end end
local fr = { blockPx = n, cellPx = px, zBase = 0, maxHeight = 256, materials = { 'DefaultMaterial', 'Grass', 'asphalt' } }

local function run()
  local job = core.newComposer(fr, 0, 0, function(i, j) return cells[i .. '_' .. j] end)
  local t0 = clock(); local steps, worst = 0, 0
  while true do
    local s0 = clock(); local done = job:step(tonumber(os.getenv("ROWS") or "") ); local d = clock() - s0
    steps = steps + 1; if d > worst then worst = d end
    if done then break end
  end
  local tCompose = clock() - t0
  local b0 = clock(); local bytes = job:bytes(); local tBytes = clock() - b0
  return tCompose, worst, steps, tBytes, #bytes
end
run()   -- (warm the JIT)
local best = math.huge; local r
for _ = 1, 5 do local a = { run() }; if a[1] < best then best = a[1]; r = a end end
print(string.format('ffi %s: block %d² from %d cells of %d²: compose %.1f ms (%.2f ms the slowest cell step), .ter bytes %.1f ms, %.1f MB',
  tostring(core.hasFfi), n, r[3], px, r[1] * 1000, r[2] * 1000, r[4] * 1000, r[5] / 1e6))

-- the plan's distance tests: N objects against a moving point
local N = tonumber(os.getenv('BENCH_OBJECTS') or '50000')
local objs = {}
for k = 1, N do local x, y = (k * 37) % 8000 - 4000, (k * 91) % 8000 - 4000; objs[k] = { __b = { x, y, 0, x + 20, y + 20, 10 } } end
local t0 = clock(); local near = 0
for k = 1, N do if core.wantLoaded(core.objDist(objs[k], 100, 200), 1500, false) then near = near + 1 end end
print(string.format('plan: %d objects tested in %.2f ms (%d in reach)', N, (clock() - t0) * 1000, near))
