-- MapNG streamer, the pure part (no engine calls): runs under plain LuaJIT for tests (tests/lua/streamcore_test.lua).
-- The package it reads is written by MapNG (services/streamPackage.js; docs/streaming/design.md):
--   stream/manifest.json, stream/ground/g_<i>_<j>.bin (height cells), stream/objects/o_<i>_<j>.ndjson,
--   stream/forest/f_<i>_<j>.ndjson.
-- Level frame: global pixel (gx, gy) (east, south from the level's NW corner) is at x = x0 + gx mpp,
-- y = yTop - gy mpp. A TerrainBlock's samples are rows from the south; its position is its SW sample.

local M = {}

local okFfi, ffi = pcall(require, 'ffi')
if not okFfi then ffi = nil end
M.hasFfi = ffi ~= nil

local floor, max, min, abs, sqrt = math.floor, math.max, math.min, math.abs, math.sqrt

M.HOLE = 255
M.CELL_MAGIC = 'MNGC'
M.CELL_HEADER = 16

-- ── frame ─────────────────────────────────────────────────────────────────────

function M.frame(man)
  local f = man.frame
  local g = man.ground
  local o = man.objects
  return {
    W = f.W, H = f.H, mpp = f.mpp, x0 = f.x0, yTop = f.yTop,
    cellPx = g.cellPx, blockPx = g.blockPx, zBase = g.zBase, maxHeight = g.maxHeight, materials = g.materials,
    objCellM = o.cellM, objX0 = o.x0, objY0 = o.y0,
  }
end

-- global pixel of a level point (fractional)
function M.pixelOf(fr, x, y) return (x - fr.x0) / fr.mpp, (fr.yTop - y) / fr.mpp end
function M.xOf(fr, gx) return fr.x0 + gx * fr.mpp end
function M.yOf(fr, gy) return fr.yTop - gy * fr.mpp end

-- The block corner (gx0, gy0: its NW sample, both multiples of cellPx) centred as near as can be on (x, y).
-- Same rule as streamPackage.js blockCornerFor (round to the nearest cell line).
function M.blockCornerFor(fr, x, y)
  local gx, gy = M.pixelOf(fr, x, y)
  local n, px = fr.blockPx, fr.cellPx
  local function rnd(v) return floor(v + 0.5) end
  return rnd((gx - n / 2) / px) * px, rnd((gy - n / 2) / px) * px
end

-- The block's SW sample position (what TerrainBlock:setPosition takes).
function M.blockPosition(fr, gx0, gy0)
  return M.xOf(fr, gx0), M.yOf(fr, gy0 + fr.blockPx - 1), fr.zBase
end

-- The block's centre in level metres.
function M.blockCentre(fr, gx0, gy0)
  local n = fr.blockPx
  return M.xOf(fr, gx0 + n / 2), M.yOf(fr, gy0 + n / 2)
end

-- How far (m, Chebyshev) a point is inside the block's collidable square ((n - 1) squares wide; BeamNG.Earth
-- lattice.lua:9-10: the last row and column are not ground). Negative: outside.
function M.insideBlock(fr, gx0, gy0, x, y)
  local gx, gy = M.pixelOf(fr, x, y)
  local n = fr.blockPx
  local d = min(gx - gx0, gx0 + n - 1 - gx, gy - gy0, gy0 + n - 1 - gy)
  return d * fr.mpp
end

-- The block to have for a car at (x, y) moving at (vx, vy): centred on where it will be in `lead` s.
-- Returns gx0, gy0, and whether the current block (cx0, cy0) should be replaced: when the wanted block differs
-- and the car is more than `recentre` m (Chebyshev) from the current block's centre, or less than `edge` m
-- inside its collidable square (then it is urgent).
function M.wantBlock(fr, cx0, cy0, x, y, vx, vy, lead, recentre, edge)
  local tx, ty = x + (vx or 0) * (lead or 0), y + (vy or 0) * (lead or 0)
  local gx0, gy0 = M.blockCornerFor(fr, tx, ty)
  if not cx0 then return gx0, gy0, true, true end
  if gx0 == cx0 and gy0 == cy0 then return gx0, gy0, false, false end
  local inside = M.insideBlock(fr, cx0, cy0, x, y)
  local mx, my = M.blockCentre(fr, cx0, cy0)
  local off = max(abs(x - mx), abs(y - my))
  local urgent = inside < (edge or 300)
  return gx0, gy0, urgent or off > (recentre or 400), urgent
end

-- ── object cells ──────────────────────────────────────────────────────────────

function M.objCellOf(fr, x, y)
  return floor((x - fr.objX0) / fr.objCellM), floor((y - fr.objY0) / fr.objCellM)
end

function M.cellKey(i, j) return tostring(i) .. '_' .. tostring(j) end

-- The object cells within `r` m (plus each cell's reach past its square, ext) of (x, y): { key = true }.
-- cells: the manifest's objects.cells ({ key = { o, f, ext } }).
function M.cellsNear(fr, cells, x, y, r, maxExt)
  local out = {}
  local c = fr.objCellM
  local reach = r + (maxExt or 0)
  local i0, j0 = M.objCellOf(fr, x - reach, y - reach)
  local i1, j1 = M.objCellOf(fr, x + reach, y + reach)
  for j = j0, j1 do
    for i = i0, i1 do
      local key = M.cellKey(i, j)
      local info = cells[key]
      if info then
        local cx0, cy0 = fr.objX0 + i * c, fr.objY0 + j * c
        local e = type(info) == 'table' and info.ext or 0
        if M.distToBox(x, y, cx0 - e, cy0 - e, cx0 + c + e, cy0 + c + e) <= r then out[key] = info end
      end
    end
  end
  return out
end

-- Horizontal distance from (x, y) to a box (0 inside).
function M.distToBox(x, y, x0, y0, x1, y1)
  local dx = max(x0 - x, 0, x - x1)
  local dy = max(y0 - y, 0, y - y1)
  return sqrt(dx * dx + dy * dy)
end

-- An object's distance from (x, y): to its bounds __b {x0, y0, z0, x1, y1, z1}.
function M.objDist(o, x, y)
  local b = o.__b
  if not b then return 0 end
  return M.distToBox(x, y, b[1], b[2], b[4], b[5])
end

-- Should an object be loaded / collide, with hysteresis: loaded when within r, kept until r * 1.1 + 50.
function M.wantLoaded(dist, r, loaded)
  if loaded then return dist <= r * 1.1 + 50 end
  return dist <= r
end

-- The collision radius for a kind at speed v: its own, or what `lead` s of driving reaches (capped).
function M.collideRadius(base, v, lead, cap)
  if not base then return nil end
  return min(max(base, (v or 0) * (lead or 0)), cap or 2000)
end

-- ── values for setField ──────────────────────────────────────────────────────

-- A JSON value as the engine's field text: arrays space-separated, booleans 1 / 0.
function M.fieldText(v)
  local t = type(v)
  if t == 'table' then
    local parts = {}
    for i = 1, #v do parts[i] = M.fieldText(v[i]) end
    return table.concat(parts, ' ')
  elseif t == 'boolean' then
    return v and '1' or '0'
  elseif t == 'number' then
    if v == floor(v) and abs(v) < 1e15 then return string.format('%d', v) end
    return string.format('%.9g', v)
  end
  return tostring(v)
end

-- Fields set from the line as they are; the rest are handled by the spawner (or are MapNG's own).
M.SKIP_FIELDS = {
  class = true, name = true, persistentId = true, __parent = true, __k = true, __b = true, position = true,
  nodes = true, rotationMatrix = true, scale = true, internalName = false,
}

function M.isIdentityRotation(r)
  if type(r) ~= 'table' or #r ~= 9 then return true end
  local id = { 1, 0, 0, 0, 1, 0, 0, 0, 1 }
  for i = 1, 9 do if abs((r[i] or 0) - id[i]) > 1e-6 then return false end end
  return true
end

-- ── ground cells and the .ter ────────────────────────────────────────────────

local function u16(s, i) local a, b = s:byte(i, i + 1); return a + b * 256 end

-- A float32 (little-endian) from 4 bytes at i, without ffi.
local function f32(s, i)
  local b1, b2, b3, b4 = s:byte(i, i + 3)
  local sign = b4 >= 128 and -1 or 1
  local e = (b4 % 128) * 2 + floor(b3 / 128)
  local m = ((b3 % 128) * 256 + b2) * 256 + b1
  if e == 0 then
    if m == 0 then return 0 * sign end
    return sign * m * 2 ^ -149
  elseif e == 255 then
    return m == 0 and sign * math.huge or 0 / 0
  end
  return sign * (1 + m / 2 ^ 23) * 2 ^ (e - 127)
end
M.f32 = f32

-- A ground cell from its file's bytes: { px, zMin, zStep, q(k), layer(k), bytes } (k from 0, rows from the south),
-- or nil, why.
function M.parseCell(bytes)
  if type(bytes) ~= 'string' or #bytes < M.CELL_HEADER then return nil, 'short file' end
  if bytes:sub(1, 4) ~= M.CELL_MAGIC then return nil, 'not a ground cell' end
  local px = u16(bytes, 7)
  local want = M.CELL_HEADER + 3 * px * px
  if #bytes ~= want then return nil, string.format('%d bytes, %d expected (a text-mode read?)', #bytes, want) end
  local cell = { px = px, zMin = f32(bytes, 9), zStep = f32(bytes, 13), bytes = bytes }
  if ffi then
    local p = ffi.cast('const uint8_t *', bytes)
    cell.ptr = p
    cell.qptr = ffi.cast('const uint16_t *', p + M.CELL_HEADER)
    cell.lptr = p + M.CELL_HEADER + 2 * px * px
  end
  return cell
end

function M.cellQ(cell, k)
  if cell.qptr then return cell.qptr[k] end
  return u16(cell.bytes, M.CELL_HEADER + 1 + 2 * k)
end

function M.cellLayer(cell, k)
  if cell.lptr then return cell.lptr[k] end
  return cell.bytes:byte(M.CELL_HEADER + 1 + 2 * cell.px * cell.px + k)
end

-- A block composer: compose(n, gx0, gy0) step by step (one cell a step) into a .ter's bytes.
-- cellAt(ci, cj) -> parsed cell or nil (a hole). Returns an object with :step() -> done, and :bytes() once done.
-- Same arithmetic as streamPackage.js composeBlock + terBytes (q = floor((z - zBase) 65536 / maxHeight + 0.5)).
function M.newComposer(fr, gx0, gy0, cellAt)
  local n, px = fr.blockPx, fr.cellPx
  local cells = n / px
  local k = 65536 / fr.maxHeight
  local zBase = fr.zBase
  local names = fr.materials or { 'DefaultMaterial' }
  local namesLen = 0
  for _, nm in ipairs(names) do namesLen = namesLen + (#nm < 255 and 1 or 3) + #nm end
  local total = 5 + 3 * n * n + 4 + namesLen
  local job = { n = n, gx0 = gx0, gy0 = gy0, total = total, next = 0, cells = cells * cells, done = false }
  local buf, hq, ly
  if ffi then
    buf = ffi.new('uint8_t[?]', total)
    hq = ffi.cast('uint16_t *', buf + 5)
    ly = buf + 5 + 2 * n * n
    ffi.fill(ly, n * n, M.HOLE)
  else
    hq, ly = {}, {}
    for i = 0, n * n - 1 do hq[i] = 0; ly[i] = M.HOLE end
  end
  job.missing = 0
  job.row = 0
  -- One step: up to `rows` rows of the current cell (all of it when nil), so a slow Lua (no JIT: ~15 ms a cell)
  -- still fits the frame budget; the caller steps again while its budget lasts.
  function job:step(rows)
    if self.done then return true end
    local idx = self.next
    local di, dj = idx % cells, floor(idx / cells)
    if self.row == 0 then self.cell = cellAt(gx0 / px + di, gy0 / px + dj); if not self.cell then self.missing = self.missing + 1 end end
    local cell = self.cell
    local r0 = self.row
    local r1 = cell and min(px, r0 + (rows or px)) or px
    if cell then
      local rowBase = (cells - 1 - dj) * px
      local zMin, zStep = cell.zMin, cell.zStep
      for r = r0, r1 - 1 do
        local d0 = (rowBase + r) * n + di * px
        local s0 = r * px
        for c = 0, px - 1 do
          local z = zMin + M.cellQ(cell, s0 + c) * zStep
          local q = floor((z - zBase) * k + 0.5)
          if q < 0 then q = 0 elseif q > 65535 then q = 65535 end
          hq[d0 + c] = q
          ly[d0 + c] = M.cellLayer(cell, s0 + c)
        end
      end
    end
    if r1 >= px then self.row = 0; self.cell = nil; self.next = idx + 1 else self.row = r1 end
    if self.next >= self.cells then self.done = true end
    return self.done
  end
  function job:bytes()
    if ffi then
      buf[0] = 9
      ffi.cast('uint32_t *', buf + 1)[0] = n          -- (unaligned: fine on x86-64, the game's platform)
      local o = 5 + 3 * n * n
      ffi.cast('uint32_t *', buf + o)[0] = #names
      o = o + 4
      for _, nm in ipairs(names) do
        if #nm < 255 then buf[o] = #nm; o = o + 1 else buf[o] = 255; buf[o + 1] = #nm % 256; buf[o + 2] = floor(#nm / 256); o = o + 3 end
        ffi.copy(buf + o, nm, #nm); o = o + #nm
      end
      return ffi.string(buf, total)
    end
    local parts = { string.char(9, n % 256, floor(n / 256) % 256, floor(n / 65536) % 256, 0) }
    local row = {}
    for i = 0, n * n - 1 do row[#row + 1] = string.char(hq[i] % 256, floor(hq[i] / 256)) end
    parts[#parts + 1] = table.concat(row)
    row = {}
    for i = 0, n * n - 1 do row[#row + 1] = string.char(ly[i]) end
    parts[#parts + 1] = table.concat(row)
    parts[#parts + 1] = string.char(#names % 256, floor(#names / 256), 0, 0)
    for _, nm in ipairs(names) do parts[#parts + 1] = string.char(#nm) .. nm end
    return table.concat(parts)
  end
  return job
end

-- ── JSON lines ───────────────────────────────────────────────────────────────

-- The lines of a text (NDJSON), each decoded with `decode`; bad lines counted, not fatal.
function M.decodeLines(text, decode)
  local out, bad = {}, 0
  for line in string.gmatch(text or '', '[^\n]+') do
    local ok, v = pcall(decode, line)
    if ok and type(v) == 'table' then out[#out + 1] = v else bad = bad + 1 end
  end
  return out, bad
end

-- ── budget ───────────────────────────────────────────────────────────────────

-- The per-frame time budget (ms): `base`, `loading` while the car is (near) still or the stream is filling.
function M.budgetFor(cfg, speed, stillFor, filling)
  if filling or (speed < 1 and stillFor > 3) then return cfg.loadingBudgetMs end
  return cfg.budgetMs
end

-- Sort a list of { d = distance } nearest first (in place).
function M.byDistance(list)
  table.sort(list, function(a, b) return a.d < b.d end)
  return list
end

return M
