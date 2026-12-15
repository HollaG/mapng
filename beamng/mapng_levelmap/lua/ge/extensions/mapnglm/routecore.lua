-- MapNG level map: routing over the level's road graph (docs/levelmap/design.md). Pure Lua, no engine calls, so
-- tests/levelMapLua.test.mjs runs it under plain LuaJIT. The graph is the export's graph.json (services/levelMapData.js
-- finishLevelMap): nodes [x, y, z, ...] and edges stride 7 [a, b, length, time, flags, class, name] in decimetres /
-- deciseconds, 0-based node ids, geom[i] the points between a and b.
local M = {}

local FLAG_ONEWAY = 1
local CELL = 64           -- the snap grid's cell (m)
local floor, sqrt, huge = math.floor, math.sqrt, math.huge

-- The graph ready to route on: g.x/y/z (1-based nodes), per edge e: a, b (1-based), len (m), time (s), oneway,
-- cls, name, pts (flat x, y, z from a to b, ends included), cum (lengths along pts); g.out[n] = { edge, edge, ... }
-- with the edge negative when it is left by its b end (driven b to a).
function M.build(j)
  local g = { x = {}, y = {}, z = {}, e = {}, out = {}, grid = {}, names = j.names or {}, classes = j.classes or {}, maxSpeed = 1 }
  local nodes = j.nodes or {}
  local n = 0
  for i = 1, #nodes, 3 do
    n = n + 1
    g.x[n], g.y[n], g.z[n] = nodes[i] / 10, nodes[i + 1] / 10, nodes[i + 2] / 10
    g.out[n] = {}
  end
  g.n = n
  local edges = j.edges or {}
  local geom = j.geom or {}
  local k = 0
  for i = 1, #edges, 7 do
    k = k + 1
    local a, b = edges[i] + 1, edges[i + 1] + 1
    local e = { a = a, b = b, len = edges[i + 2] / 10, time = edges[i + 3] / 10, oneway = (edges[i + 4] % 2) == FLAG_ONEWAY,
      cls = edges[i + 5], name = edges[i + 6] }
    local mid = geom[k] or {}
    local pts = { g.x[a], g.y[a], g.z[a] }
    for m = 1, #mid, 3 do pts[#pts + 1] = mid[m] / 10; pts[#pts + 1] = mid[m + 1] / 10; pts[#pts + 1] = mid[m + 2] / 10 end
    pts[#pts + 1] = g.x[b]; pts[#pts + 1] = g.y[b]; pts[#pts + 1] = g.z[b]
    local cum, s = { 0 }, 0
    for m = 4, #pts, 3 do
      local dx, dy = pts[m] - pts[m - 3], pts[m + 1] - pts[m - 2]
      s = s + sqrt(dx * dx + dy * dy)
      cum[#cum + 1] = s
    end
    e.pts, e.cum, e.plen = pts, cum, s
    if s > 0 and e.time > 0 then local v = s / e.time if v > g.maxSpeed then g.maxSpeed = v end end
    g.e[k] = e
    local oa = g.out[a]; oa[#oa + 1] = k
    if not e.oneway then local ob = g.out[b]; ob[#ob + 1] = -k end
    -- the snap grid: every segment in the cells its box touches
    for m = 1, #pts - 3, 3 do
      local x0, x1 = math.min(pts[m], pts[m + 3]), math.max(pts[m], pts[m + 3])
      local y0, y1 = math.min(pts[m + 1], pts[m + 4]), math.max(pts[m + 1], pts[m + 4])
      for cx = floor(x0 / CELL), floor(x1 / CELL) do
        for cy = floor(y0 / CELL), floor(y1 / CELL) do
          local key = cx * 100003 + cy
          local list = g.grid[key]
          if not list then list = {}; g.grid[key] = list end
          list[#list + 1] = k; list[#list + 1] = (m + 2) / 3
        end
      end
    end
  end
  g.edgeCount = k
  return g
end

-- The nearest road point to (x, y) within maxDist (default 300 m): { edge, seg, t, x, y, z, along, dist } or nil.
function M.snap(g, x, y, maxDist)
  maxDist = maxDist or 300
  local best, bestD = nil, maxDist * maxDist
  local r = math.max(1, math.ceil(maxDist / CELL))
  local gx, gy = floor(x / CELL), floor(y / CELL)
  for ring = 0, r do
    for cx = gx - ring, gx + ring do
      for cy = gy - ring, gy + ring do
        if math.abs(cx - gx) == ring or math.abs(cy - gy) == ring then
          local list = g.grid[cx * 100003 + cy]
          if list then
            for i = 1, #list, 2 do
              local e = g.e[list[i]]; local seg = list[i + 1]; local p = e.pts; local m = seg * 3 - 2
              local ax, ay, bx, by = p[m], p[m + 1], p[m + 3], p[m + 4]
              local dx, dy = bx - ax, by - ay
              local L = dx * dx + dy * dy
              local t = L > 0 and ((x - ax) * dx + (y - ay) * dy) / L or 0
              if t < 0 then t = 0 elseif t > 1 then t = 1 end
              local px, py = ax + dx * t, ay + dy * t
              local d = (px - x) ^ 2 + (py - y) ^ 2
              if d < bestD then
                bestD = d
                best = { edge = list[i], seg = seg, t = t, x = px, y = py, z = p[m + 2] + (p[m + 5] - p[m + 2]) * t,
                  along = e.cum[seg] + (e.cum[seg + 1] - e.cum[seg]) * t }
              end
            end
          end
        end
      end
    end
    -- (a hit in this ring: one more ring can still be nearer only by the cell's diagonal; stop after it)
    if best and ring * CELL > sqrt(bestD) + CELL then break end
  end
  if best then best.dist = sqrt(bestD) end
  return best
end

-- binary heap of { key, node }
local function push(h, key, node)
  local i = #h + 1; h[i] = { key, node }
  while i > 1 do local p = floor(i / 2); if h[p][1] <= h[i][1] then break end h[p], h[i] = h[i], h[p]; i = p end
end
local function pop(h)
  local top = h[1]; local last = h[#h]; h[#h] = nil
  if #h > 0 then
    h[1] = last; local i = 1
    while true do
      local l, r, s = 2 * i, 2 * i + 1, i
      if l <= #h and h[l][1] < h[s][1] then s = l end
      if r <= #h and h[r][1] < h[s][1] then s = r end
      if s == i then break end
      h[s], h[i] = h[i], h[s]; i = s
    end
  end
  return top
end

-- append an edge's points between along-positions s0 and s1 (s0 > s1 drives it backwards) to the flat list `out`
local function appendPart(out, e, s0, s1)
  local p, cum = e.pts, e.cum
  local function at(s)
    local n = #cum
    if s <= 0 then return p[1], p[2], p[3] end
    if s >= cum[n] then return p[n * 3 - 2], p[n * 3 - 1], p[n * 3] end
    for i = 2, n do
      if cum[i] >= s then
        local t = (s - cum[i - 1]) / math.max(1e-9, cum[i] - cum[i - 1])
        local m = (i - 1) * 3 - 2
        return p[m] + (p[m + 3] - p[m]) * t, p[m + 1] + (p[m + 4] - p[m + 1]) * t, p[m + 2] + (p[m + 5] - p[m + 2]) * t
      end
    end
  end
  local function add(x, y, z)
    local n = #out
    if n >= 3 and math.abs(out[n - 2] - x) < 0.01 and math.abs(out[n - 1] - y) < 0.01 then return end
    out[n + 1] = x; out[n + 2] = y; out[n + 3] = z
  end
  add(at(s0))
  if s1 >= s0 then
    for i = 1, #cum do if cum[i] > s0 and cum[i] < s1 then local m = i * 3 - 2; add(p[m], p[m + 1], p[m + 2]) end end
  else
    for i = #cum, 1, -1 do if cum[i] < s0 and cum[i] > s1 then local m = i * 3 - 2; add(p[m], p[m + 1], p[m + 2]) end end
  end
  add(at(s1))
end

-- One leg from snap `s` to snap `d`: { pts (flat x, y, z), length, time } or nil (no way there). A*, the time as cost.
function M.leg(g, s, d)
  local es, ed = g.e[s.edge], g.e[d.edge]
  local speedOf = function(e) return e.plen > 0 and e.time > 0 and e.plen / e.time or 10 end
  -- the same edge, in its direction (or either way on a two-way road): straight along it
  if s.edge == d.edge and (d.along >= s.along or not es.oneway) then
    local pts = {}
    appendPart(pts, es, s.along, d.along)
    local len = math.abs(d.along - s.along)
    return { pts = pts, length = len, time = len / speedOf(es) }
  end
  local vmax = g.maxSpeed
  local dist, prev, prevEdge, closed = {}, {}, {}, {}
  local h = {}
  local function relax(node, cost, from, viaEdge)
    if dist[node] == nil or cost < dist[node] then
      dist[node] = cost; prev[node] = from; prevEdge[node] = viaEdge
      local dx, dy = g.x[node] - d.x, g.y[node] - d.y
      push(h, cost + sqrt(dx * dx + dy * dy) / vmax, node)
    end
  end
  -- leave the start edge by its b end, or by its a end on a two-way road ('S' marks the start)
  local v = speedOf(es)
  relax(es.b, (es.plen - s.along) / v, 'S', s.edge)
  if not es.oneway then relax(es.a, s.along / v, 'S', -s.edge) end
  -- the end: reach the destination edge's a end (then along it), or its b end on a two-way road
  local vd = speedOf(ed)
  local enterA, enterB = d.along / vd, (ed.plen - d.along) / vd
  local best, bestVia = huge, nil
  while #h > 0 do
    local top = pop(h); local node = top[2]
    if not closed[node] then
      closed[node] = true
      local c = dist[node]
      if top[1] >= best then break end
      if node == ed.a and c + enterA < best then best = c + enterA; bestVia = 'a' end
      if node == ed.b and not ed.oneway and c + enterB < best then best = c + enterB; bestVia = 'b' end
      for _, k in ipairs(g.out[node]) do
        local e = g.e[k > 0 and k or -k]
        local nxt = k > 0 and e.b or e.a
        if not closed[nxt] then relax(nxt, c + e.time, node, k) end
      end
    end
  end
  if not bestVia then return nil end
  -- back from the destination edge's entry node to the start
  local chain = {}
  local node = bestVia == 'a' and ed.a or ed.b
  while prev[node] ~= 'S' do
    table.insert(chain, 1, prevEdge[node]); node = prev[node]
    if node == nil then return nil end
  end
  local first = prevEdge[node]
  local pts, len = {}, 0
  if first > 0 then appendPart(pts, es, s.along, es.plen); len = es.plen - s.along
  else appendPart(pts, es, s.along, 0); len = s.along end
  for _, k in ipairs(chain) do
    local e = g.e[k > 0 and k or -k]
    if k > 0 then appendPart(pts, e, 0, e.plen) else appendPart(pts, e, e.plen, 0) end
    len = len + e.plen
  end
  if bestVia == 'a' then appendPart(pts, ed, 0, d.along); len = len + d.along
  else appendPart(pts, ed, ed.plen, d.along); len = len + ed.plen - d.along end
  return { pts = pts, length = len, time = best }
end

-- A route through `points` ({ {x, y}, ... }, the first where it starts): { pts, length, time, stops = { along of each
-- stop }, missed = index of the first point with no road near it or no way there } ; nil pts when the first leg fails.
function M.route(g, points, maxSnap)
  local snaps = {}
  for i, p in ipairs(points) do
    snaps[i] = M.snap(g, p[1] or p.x, p[2] or p.y, maxSnap)
    if not snaps[i] then return { missed = i } end
  end
  local out = { pts = {}, length = 0, time = 0, stops = {} }
  for i = 2, #snaps do
    local leg = M.leg(g, snaps[i - 1], snaps[i])
    if not leg then out.missed = i; break end
    local n = #out.pts
    for m = 1, #leg.pts, 3 do
      if not (m == 1 and n >= 3 and math.abs(out.pts[n - 2] - leg.pts[1]) < 0.01 and math.abs(out.pts[n - 1] - leg.pts[2]) < 0.01) then
        out.pts[#out.pts + 1] = leg.pts[m]; out.pts[#out.pts + 1] = leg.pts[m + 1]; out.pts[#out.pts + 1] = leg.pts[m + 2]
      end
    end
    out.length = out.length + leg.length; out.time = out.time + leg.time
    out.stops[#out.stops + 1] = out.length
  end
  if #out.pts == 0 then out.pts = nil end
  return out
end

-- Lengths along a flat x, y, z list
function M.cumulative(pts)
  local cum, s = { 0 }, 0
  for m = 4, #pts, 3 do
    local dx, dy = pts[m] - pts[m - 3], pts[m + 1] - pts[m - 2]
    s = s + sqrt(dx * dx + dy * dy); cum[#cum + 1] = s
  end
  return cum
end

-- Where (x, y) is on the route: { along, dist, i } searched from point i0 to i1 (defaults: all of it)
function M.project(pts, cum, x, y, i0, i1)
  local n = #cum
  i0 = math.max(1, i0 or 1); i1 = math.min(n - 1, i1 or n - 1)
  local best = { along = 0, dist = huge, i = i0 }
  for i = i0, i1 do
    local m = i * 3 - 2
    local ax, ay, bx, by = pts[m], pts[m + 1], pts[m + 3], pts[m + 4]
    local dx, dy = bx - ax, by - ay
    local L = dx * dx + dy * dy
    local t = L > 0 and ((x - ax) * dx + (y - ay) * dy) / L or 0
    if t < 0 then t = 0 elseif t > 1 then t = 1 end
    local d = sqrt((ax + dx * t - x) ^ 2 + (ay + dy * t - y) ^ 2)
    if d < best.dist then best = { along = cum[i] + (cum[i + 1] - cum[i]) * t, dist = d, i = i } end
  end
  return best
end

-- The point `s` metres along the route: x, y, z
function M.pointAt(pts, cum, s)
  local n = #cum
  if s <= 0 then return pts[1], pts[2], pts[3] end
  if s >= cum[n] then return pts[n * 3 - 2], pts[n * 3 - 1], pts[n * 3] end
  local lo, hi = 1, n
  while hi - lo > 1 do local mid = floor((lo + hi) / 2); if cum[mid] <= s then lo = mid else hi = mid end end
  local t = (s - cum[lo]) / math.max(1e-9, cum[hi] - cum[lo])
  local m = lo * 3 - 2
  return pts[m] + (pts[m + 3] - pts[m]) * t, pts[m + 1] + (pts[m + 4] - pts[m + 1]) * t, pts[m + 2] + (pts[m + 5] - pts[m + 2]) * t
end

-- The GPS pins from `s` on: a point every `step` m up to `ahead` m (the route's end if nearer). { {x, y, z}, ... }
function M.pins(pts, cum, s, ahead, step)
  local out = {}
  local total = cum[#cum]
  local stop = math.min(total, s + ahead)
  local at = s + step
  while at < stop do
    local x, y, z = M.pointAt(pts, cum, at); out[#out + 1] = { x, y, z }
    at = at + step
  end
  local x, y, z = M.pointAt(pts, cum, stop); out[#out + 1] = { x, y, z }
  return out
end

-- Every `keep`-th point and the ends, for the UI (a long route is thousands of points): flat x, y
function M.thin(pts, maxPoints)
  local n = #pts / 3
  local step = math.max(1, math.ceil(n / (maxPoints or 4000)))
  local out = {}
  for i = 1, n, step do local m = i * 3 - 2; out[#out + 1] = math.floor(pts[m] * 10 + 0.5) / 10; out[#out + 1] = math.floor(pts[m + 1] * 10 + 0.5) / 10 end
  if (n - 1) % step ~= 0 then local m = n * 3 - 2; out[#out + 1] = math.floor(pts[m] * 10 + 0.5) / 10; out[#out + 1] = math.floor(pts[m + 1] * 10 + 0.5) / 10 end
  return out
end

return M
