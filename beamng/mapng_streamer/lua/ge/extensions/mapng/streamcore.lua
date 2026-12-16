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

-- A grass clump's item type (streamPackage.js isGrassItem: /^mapng_grass_/): no warm-up for it (a streamed level's
-- grass is GroundCover).
function M.isGrassType(name) return type(name) == 'string' and name:match('^mapng_grass_') ~= nil end

-- The block's collidable square in level metres, shrunk by `margin` m: x0, y0, x1, y1 (the road graph is clipped to
-- it, as BeamNG.Earth clips its graph to the block less EDGE_M = 60 m: navgraph.lua:16; research §2.7: traffic placed
-- past the ground falls for ever).
function M.blockBox(fr, gx0, gy0, margin)
  local n, m = fr.blockPx, margin or 0
  return M.xOf(fr, gx0) + m, M.yOf(fr, gy0 + n - 1) + m, M.xOf(fr, gx0 + n - 1) - m, M.yOf(fr, gy0) - m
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

-- Keep the original list for cleanup. The planner can reject a whole kind
-- using its union bounds, even when a long object extends past the cell.
function M.indexCell(records)
  local cell = { recs = {}, groups = {}, nav = {} }
  local kinds = {}
  for i, rec in ipairs(records) do
    local e = { rec = rec }
    cell.recs[i] = e
    if rec.class == 'DecalRoad' and (tonumber(rec.drivability) or -1) > 0 then
      cell.nav[#cell.nav + 1] = rec
    end
    if not rec.__navOnly then
      local kind = rec.__k or 'other'
      local g = kinds[kind]
      if not g then
        g = { kind = kind, entries = {}, x0 = math.huge, y0 = math.huge, x1 = -math.huge, y1 = -math.huge }
        kinds[kind] = g
        cell.groups[#cell.groups + 1] = g
      end
      g.entries[#g.entries + 1] = e
      local b = rec.__b
      if b then
        g.x0, g.y0 = min(g.x0, b[1]), min(g.y0, b[2])
        g.x1, g.y1 = max(g.x1, b[4]), max(g.y1, b[5])
      else
        g.unbounded = true
      end
    end
  end
  return cell
end

-- Live entries must still be visited on the way out to queue their deletion.
function M.needsScan(g, x, y, load)
  return g.live or g.unbounded or M.distToBox(x, y, g.x0, g.y0, g.x1, g.y1) <= load
end

-- Should an object be loaded / collide, with hysteresis: loaded when within r, kept until r * 1.1 + 50.
function M.wantLoaded(dist, r, loaded)
  if loaded then return dist <= r * 1.1 + 50 end
  return dist <= r
end

-- DecalRoads share the road group with baked asphalt and paint. The group
-- bounds stay conservative, while only the live decals use the shorter range.
function M.loadRadius(rec, load, decalCap, projectedCap)
  if rec.class == 'DecalRoad' then
    if rec.overObjects and projectedCap then return math.min(load, decalCap, projectedCap) end
    return math.min(load, decalCap)
  end
  return load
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
  return { px = px, zMin = f32(bytes, 9), zStep = f32(bytes, 13), bytes = bytes }
end

function M.cellQ(cell, k)
  return u16(cell.bytes, M.CELL_HEADER + 1 + 2 * k)
end

function M.cellLayer(cell, k)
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
  -- BeamNG 0.40 can reject even a cast pointer plus an offset. Keep the arrays aligned
  -- and separate. Only the finished .ter string has a five-byte header before the heights.
  local job = { n = n, gx0 = gx0, gy0 = gy0, next = 0, cells = cells * cells, done = false }
  local hq, ly
  if ffi then
    hq = ffi.new('uint16_t[?]', n * n)
    ly = ffi.new('uint8_t[?]', n * n)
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
    local function u32(v)
      return string.char(v % 256, floor(v / 256) % 256, floor(v / 65536) % 256, floor(v / 16777216))
    end
    local parts = { string.char(9), u32(n) }
    if ffi then
      parts[#parts + 1] = ffi.string(hq, 2 * n * n)
      parts[#parts + 1] = ffi.string(ly, n * n)
    else
      local row = {}
      for i = 0, n * n - 1 do row[#row + 1] = string.char(hq[i] % 256, floor(hq[i] / 256)) end
      parts[#parts + 1] = table.concat(row)
      row = {}
      for i = 0, n * n - 1 do row[#row + 1] = string.char(ly[i]) end
      parts[#parts + 1] = table.concat(row)
    end
    parts[#parts + 1] = u32(#names)
    for _, nm in ipairs(names) do
      parts[#parts + 1] = #nm < 255 and string.char(#nm) or string.char(255, #nm % 256, floor(#nm / 256))
      parts[#parts + 1] = nm
    end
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

-- ── the AI's road graph (BeamNG.Earth navgraph.lua's way: a node table handed to map.reset(nodes)) ─────────────
-- From the streamed nav roads (MapNG's drivable DecalRoads: drivability > 0, beamngMapNavigation.js) within `windowM`
-- of (cx, cy): a node at every road point (named by its place, so the same point keeps its name from one graph to the
-- next), linked along each road; a road's end left loose is joined to the nearest point of another road within snapM
-- (BeamNG's own parser joins ends that meet; MapNG's nav roads meet exactly at 90 % of junctions, 94 % joined with
-- 2 m, measured on the Holland Village level 2026-12-10). Edge fields as navgraph.lua:350-354; lanes as its
-- M.lanes (:157-160), MapNG's lanesLeft/lanesRight being physical sides in node order (beamngMapNavigation.js:66-78);
-- links steeper than MAX_GRADE left out (navgraph.lua:162-171).
M.NAV_MAX_GRADE = 0.45
M.NAV_DEFAULT_SPEED = 13.9      -- m/s where MapNG's road has no speedLimit (50 km/h)

function M.navLanes(forward, backward, leftHand)
  local plus, minus = string.rep('+', forward), string.rep('-', backward)
  return leftHand and (plus .. minus) or (minus .. plus)
end

local function navKey(x, y, z) return string.format('%d_%d_%d', floor(x * 20 + 0.5), floor(y * 20 + 0.5), floor(z / 3 + 0.5)) end
M.navKey = navKey
-- a road's point names, made once and kept on its record (the records outlive the graphs: one is built every 400 m)
local function navKeys(rec)
  local ks = rec.__nk
  if not ks then
    ks = {}
    for i, n in ipairs(rec.nodes) do ks[i] = navKey(n[1], n[2], n[3]) end
    rec.__nk = ks
  end
  return ks
end
M.navKeys = navKeys

-- A job: :run(yield) builds the graph (yield() called every few hundred items: a coroutine's yield, or nothing);
-- its result: { nodes = { [name] = { pos, radius, links = { [other] = edge } } }, nodeCount, edgeCount, snapped }.
-- recs: an iterator of stream records; vec(x, y, z): the engine's vec3 (a plain table in tests).
-- clip (optional): { x0, y0, x1, y1 }, the box the graph's points must lie in (the physics block less a margin): a
-- road leaving it is cut at its last point inside.
function M.newNavJob(recs, cx, cy, windowM, leftHand, snapM, vec, clip)
  local job = { cx = cx, cy = cy }
  function job:run(yield)
    local nodes, pos = {}, {}
    local nn, ne, steps = 0, 0, 0
    local function step() steps = steps + 1; if yield and steps % 48 == 0 then yield() end end
    local function node(k, p, r)
      local t = nodes[k]
      if not t then
        t = { pos = vec(p[1], p[2], p[3]), radius = r, links = {} }
        nodes[k] = t; pos[k] = p; nn = nn + 1
      elseif r > t.radius then t.radius = r end
      return t
    end
    local function link(a, b, pa, pb, rec, fwd, back, ra, rb)
      if a == b or nodes[a].links[b] then return end
      local run = sqrt((pa[1] - pb[1]) ^ 2 + (pa[2] - pb[2]) ^ 2)
      if abs(pa[3] - pb[3]) > M.NAV_MAX_GRADE * max(run, 1.0) then return end
      local A, B = nodes[a], nodes[b]
      local e = { drivability = tonumber(rec.drivability) or 1, oneWay = rec.oneWay == true, lanes = M.navLanes(fwd, back, leftHand),
        speedLimit = tonumber(rec.speedLimit) or M.NAV_DEFAULT_SPEED, inNode = a, outNode = b, inPos = A.pos, outPos = B.pos,
        inRadius = ra, outRadius = rb }
      A.links[b] = e; B.links[a] = e; ne = ne + 1
    end
    local ends = {}
    local x0, y0, x1, y1 = cx - windowM, cy - windowM, cx + windowM, cy + windowM
    if clip then x0, y0, x1, y1 = math.max(x0, clip[1]), math.max(y0, clip[2]), math.min(x1, clip[3]), math.min(y1, clip[4]) end
    local function inClip(n) return not clip or (n[1] >= x0 and n[1] <= x1 and n[2] >= y0 and n[2] <= y1) end
    -- the nav roads in the window, and how many roads pass each point (a point of two or more is a junction: kept)
    local roads, seen = {}, {}
    for rec in recs do
      step()
      local bb = rec.__b
      if rec.class == 'DecalRoad' and (tonumber(rec.drivability) or -1) > 0 and type(rec.nodes) == 'table' and #rec.nodes >= 2
        and (not bb or (bb[4] >= x0 and bb[1] <= x1 and bb[5] >= y0 and bb[2] <= y1)) then
        roads[#roads + 1] = rec
        local mine = {}
        for _, k in ipairs(navKeys(rec)) do
          if not mine[k] then mine[k] = true; seen[k] = (seen[k] or 0) + 1 end
        end
      end
    end
    -- loose road ends (on no other road) joined to the nearest point of another road within snapM: that point is kept
    -- (found among every point, before the thinning, so a join in the middle of a road keeps its point)
    local grid, G, pts = {}, 4, {}
    for ri, rec in ipairs(roads) do
      local ks = navKeys(rec)
      for i, n in ipairs(rec.nodes) do
        if i % 8 == 0 then step() end
        local k = ks[i]
        if not pts[k] then
          pts[k] = { n, ri }
          local gk = floor(n[1] / G) .. '_' .. floor(n[2] / G)
          local l = grid[gk]; if not l then l = {}; grid[gk] = l end
          l[#l + 1] = k
        end
      end
    end
    local snaps = {}
    for ri, rec in ipairs(roads) do
      local ks = navKeys(rec)
      for e, n in ipairs({ rec.nodes[1], rec.nodes[#rec.nodes] }) do
        step()
        local k = e == 1 and ks[1] or ks[#ks]
        if (seen[k] or 0) == 1 then
          local gx, gy = floor(n[1] / G), floor(n[2] / G)
          local best, bd = nil, snapM
          for dx = -1, 1 do for dy = -1, 1 do
            for _, q in ipairs(grid[(gx + dx) .. '_' .. (gy + dy)] or {}) do
              local p = pts[q]
              if q ~= k and p[2] ~= ri then
                local d = sqrt((p[1][1] - n[1]) ^ 2 + (p[1][2] - n[2]) ^ 2)
                if d < bd and abs(p[1][3] - n[3]) < 1.5 then best, bd = q, d end
              end
            end
          end end
          if best then snaps[#snaps + 1] = { k = k, q = best, rec = rec }; seen[best] = math.max(seen[best] or 0, 2) end
        end
      end
    end
    -- a road's points kept: its ends, junctions, bends over KEEP_TURN, else one every KEEP_EVERY_M (BeamNG.Earth compacts
    -- its graph too, navgraph.lua:366-367: a node every 2 m made 44 k nodes within 1.1 km of Holland Village)
    local KEEP_EVERY_M, KEEP_TURN = 25, math.cos(math.rad(10))
    for _, rec in ipairs(roads) do
      do
        local l, r = tonumber(rec.lanesLeft) or 1, tonumber(rec.lanesRight) or 1
        if rec.oneWay == true then if leftHand then r = 0 else l = 0 end end
        local fwd, back = leftHand and l or r, leftHand and r or l
        local prevK, prevP, prevR
        local ns = rec.nodes; local last = #ns; local ks = navKeys(rec)
        for i, n in ipairs(ns) do
          if i % 4 == 0 then step() end
          local k = ks[i]
          local inside = inClip(n)
          -- (past the clip: the road ends at its last point inside, and starts again at its next one)
          if not inside then prevK, prevP, prevR = nil, nil, nil end
          local keep = inside and (i == 1 or i == last or (seen[k] or 0) > 1 or not prevK or not inClip(ns[i + 1] or n))
          if not keep and prevP then
            local dx, dy = n[1] - prevP[1], n[2] - prevP[2]
            if dx * dx + dy * dy >= KEEP_EVERY_M * KEEP_EVERY_M then keep = true
            else
              local q = ns[i + 1]
              local ax, ay, bx, by = n[1] - ns[i - 1][1], n[2] - ns[i - 1][2], q[1] - n[1], q[2] - n[2]
              local la, lb = sqrt(ax * ax + ay * ay), sqrt(bx * bx + by * by)
              if la > 0 and lb > 0 and (ax * bx + ay * by) / (la * lb) < KEEP_TURN then keep = true end
            end
          end
          if keep then
            local rad = (tonumber(n[4]) or 4) / 2
            node(k, n, rad)
            if prevK then link(prevK, k, prevP, n, rec, fwd, back, prevR, rad) end
            prevK, prevP, prevR = k, n, rad
          end
        end
      end
    end
    local snapped = 0
    for _, sn in ipairs(snaps) do
      step()
      local a, b = nodes[sn.k], nodes[sn.q]
      if a and b and not a.links[sn.q] then
        local l, r = tonumber(sn.rec.lanesLeft) or 1, tonumber(sn.rec.lanesRight) or 1
        local fwd, back = leftHand and l or r, leftHand and r or l
        link(sn.k, sn.q, pos[sn.k], pos[sn.q], sn.rec, fwd, back, a.radius, b.radius); snapped = snapped + 1
      end
    end
    self.result = { nodes = nodes, nodeCount = nn, edgeCount = ne, snapped = snapped }
    return self.result
  end
  return job
end

-- ── budget ───────────────────────────────────────────────────────────────────

-- The per-frame time budget (ms): `base`, `loading` while the car is (near) still or the stream is filling.
function M.budgetFor(cfg, speed, stillFor, filling)
  if filling or (speed < 1 and stillFor > 3) then return cfg.loadingBudgetMs end
  return cfg.budgetMs
end

-- Reconsider the backlog after turns. Give approaching objects up to half
-- the distance gained in two seconds, without demoting anything close by.
function M.orderCreates(queue, x, y, vx, vy)
  if #queue < 2 then return end
  local lead = math.min(2, 80 / math.max(1, math.sqrt(vx * vx + vy * vy)))
  local px, py = x + vx * lead, y + vy * lead
  for _, e in ipairs(queue) do
    local d = M.objDist(e.rec, x, y)
    if d > 100 and (vx ~= 0 or vy ~= 0) then
      d = math.max(100, (d + math.min(d, M.objDist(e.rec, px, py))) * 0.5)
    end
    e.d = d
  end
  M.byDistance(queue)
end

-- Sort a list of { d = distance } nearest first (in place).
function M.byDistance(list)
  table.sort(list, function(a, b) return a.d < b.d end)
  return list
end

return M
