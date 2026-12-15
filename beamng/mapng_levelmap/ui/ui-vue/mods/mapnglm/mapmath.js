// The level map page's arithmetic, kept apart from the page (LevelMap.vue) so tests/levelMapUi.test.mjs runs it in
// node: the view (level metres <-> screen), which picture tiles a view needs, latitude / longitude from the level's
// corners, search, the roads' decoding and Lua literals for the page's calls.

/** The view: centre (cx, cy) in level metres, s screen pixels a metre, w x h the screen. */
export function toScreen(v, x, y) { return [v.w / 2 + (x - v.cx) * v.s, v.h / 2 - (y - v.cy) * v.s] }
export function toLevel(v, sx, sy) { return [v.cx + (sx - v.w / 2) / v.s, v.cy - (sy - v.h / 2) / v.s] }

/** Zoom by `f` about screen point (sx, sy): the level point under it stays put. Returns the new view. */
export function zoomAt(v, f, sx, sy, minS = 0.002, maxS = 8) {
  const s = Math.min(maxS, Math.max(minS, v.s * f))
  const [x, y] = toLevel(v, sx, sy)
  return { ...v, s, cx: x - (sx - v.w / 2) / s, cy: y + (sy - v.h / 2) / s }
}

/** The view that shows the box [x0, y0, x1, y1] whole, with `pad` px round it. */
export function fitBox(w, h, box, pad = 24) {
  const bw = Math.max(1, box[2] - box[0]); const bh = Math.max(1, box[3] - box[1])
  const s = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh)
  return { w, h, s: Math.max(1e-4, s), cx: (box[0] + box[2]) / 2, cy: (box[1] + box[3]) / 2 }
}

/**
 * The tiles of one picture (map.json images[i]: { dir, box, px, levels }) a view needs: [{ z, tx, ty, x0, y1, m }]
 * (m: the tile's size in metres, x0 / y1 its north-west corner). The finest z whose pixels are no smaller than the
 * screen's, so a tile is drawn at most a little magnified.
 */
export function tilesFor(v, img, tilePx = 256) {
  const bw = img.box[2] - img.box[0]; const bh = img.box[3] - img.box[1]
  const size = Math.max(bw, bh)
  const levels = img.levels || [img.px]
  let z = 0
  // (metres a picture pixel at z; the screen's metres a pixel 1 / s)
  while (z < levels.length - 1 && size / levels[z] < 1 / v.s / 1.5) z++
  const tileM = (tilePx * size) / levels[z]
  // (tiles cut from the box's north-west corner, as far as the box runs: a chunk at the level's edge is not square,
  // and its picture is the box, not the square round it)
  const nx = Math.ceil((levels[z] * bw) / size / tilePx); const ny = Math.ceil((levels[z] * bh) / size / tilePx)
  const [lx0, ly1] = toLevel(v, 0, 0); const [lx1, ly0] = toLevel(v, v.w, v.h)
  const ox = img.box[0]; const oy = img.box[3]
  const tx0 = Math.max(0, Math.floor((lx0 - ox) / tileM)); const tx1 = Math.min(nx - 1, Math.floor((lx1 - ox) / tileM))
  const ty0 = Math.max(0, Math.floor((oy - ly1) / tileM)); const ty1 = Math.min(ny - 1, Math.floor((oy - ly0) / tileM))
  const out = []
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push({ z, tx, ty, x0: ox + tx * tileM, y1: oy - ty * tileM, m: tileM })
  return out
}

/**
 * Latitude / longitude at level (x, y) from map.json's corners ({ nw, ne, sw, se }: [lat, lng]) and box: bilinear
 * between the corners (exact for a level's frame to well under a metre at these sizes).
 */
export function latLngAt(info, x, y) {
  const b = info.box; const c = info.corners
  const u = (x - b[0]) / (b[2] - b[0]); const t = (b[3] - y) / (b[3] - b[1])
  const lerp = (a, bb, k) => [a[0] + (bb[0] - a[0]) * k, a[1] + (bb[1] - a[1]) * k]
  const top = lerp(c.nw, c.ne, u); const bot = lerp(c.sw, c.se, u)
  const p = lerp(top, bot, t)
  return { lat: p[0], lng: p[1] }
}

// (the hemisphere's letter: a sign, not a place)
const signed = (v, pos, neg) => `${Math.abs(v).toFixed(6)}°${v < 0 ? neg : pos}`

/** "1.234567°N 103.123456°E" */
export function formatLatLng({ lat, lng }) {
  return `${signed(lat, "N", "S")} ${signed(lng, "E", "W")}`
}

/** A distance for the route panel: metres or feet / miles */
export function formatDistance(m, units = "metric") {
  if (units === "imperial") {
    const mi = m / 1609.344
    return mi < 0.2 ? `${Math.round(m * 3.28084 / 10) * 10} ft` : `${mi.toFixed(mi < 10 ? 1 : 0)} mi`
  }
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`
}
export function formatDuration(s) {
  const min = Math.max(1, Math.round(s / 60))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`
}

/** roads.json into drawable lines: [{ c: class index, n: name index, pts: Float32Array x, y ... (metres) }] */
export function decodeRoads(j) {
  return (j?.lines || []).map(l => {
    const pts = new Float32Array(l.length - 2)
    for (let i = 2; i < l.length; i++) pts[i - 2] = l[i] / 10
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]) }
    return { c: l[0], n: l[1], pts, box: [x0, y0, x1, y1] }
  })
}

const fold = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")

/**
 * Search places.json's places ([kind, name, x, y]) for `query`: those whose name has every word of it, names that
 * start with it first, then the nearest to (nx, ny). At most `limit`; `kinds` (a Set) limits the kinds.
 */
export function searchPlaces(places, query, { nx = 0, ny = 0, limit = 30, kinds = null } = {}) {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const q = words.join(" ")
  const hits = []
  for (const p of places) {
    if (kinds && !kinds.has(p[0])) continue
    const n = fold(p[1])
    if (!words.every(w => n.includes(w))) continue
    const d = Math.hypot(p[2] - nx, p[3] - ny)
    hits.push({ kind: p[0], name: p[1], x: p[2], y: p[3], d, starts: n.startsWith(q) ? 0 : 1 })
  }
  hits.sort((a, b) => a.starts - b.starts || a.d - b.d)
  // (one street kept in pieces, or a stop mapped on both sides: once, the nearest, within 300 m)
  const kept = []
  for (const h of hits) {
    if (kept.some(k => k.kind === h.kind && k.name === h.name && Math.hypot(k.x - h.x, k.y - h.y) < 300)) continue
    kept.push(h)
    if (kept.length >= limit) break
  }
  return kept
}

/** A value as a Lua literal (numbers, strings, booleans, arrays and tables of them) for bngApi.engineLua */
export function luaLiteral(v) {
  if (v === null || v === undefined) return "nil"
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "0"
  if (typeof v === "boolean") return v ? "true" : "false"
  if (typeof v === "string") return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/[\u0000-\u001f]/g, "") + '"'
  if (Array.isArray(v)) return "{" + v.map(luaLiteral).join(",") + "}"
  if (typeof v === "object") return "{" + Object.entries(v).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).map(([k, x]) => `${k}=${luaLiteral(x)}`).join(",") + "}"
  return "nil"
}
