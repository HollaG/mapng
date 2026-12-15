<template>
  <div class="lm" tabindex="-1" ref="rootEl" @keydown.esc.stop="close">
    <canvas ref="cv" class="lm-canvas"
      @mousedown="onDown" @wheel.prevent="onWheel" @dblclick.prevent="onDbl" @contextmenu.prevent="onContext"></canvas>

    <!-- search -->
    <div class="lm-search">
      <input v-model="query" :placeholder="w.search" @keydown.enter="pickResult(results[0])" @keydown.esc.stop="query = ''" />
      <div class="lm-results" v-if="query.trim()">
        <div v-if="!results.length" class="lm-none">{{ w.noResults }}</div>
        <div v-for="(r, i) in results" :key="i" class="lm-result" @click="pickResult(r)">
          <span class="lm-kind" :class="'k-' + r.kind">{{ w.kinds[r.kind] || r.kind }}</span>
          <span class="lm-name">{{ r.name }}</span>
          <span class="lm-dist">{{ fmtDist(r.d) }}</span>
        </div>
      </div>
    </div>

    <!-- top right: style, layers, follow, game map, close -->
    <div class="lm-tools">
      <div class="lm-group">
        <span class="lm-label">{{ w.style }}</span>
        <button v-for="s in styles" :key="s" :class="{ on: style === s }" :disabled="s === 'satellite' && !hasImages" @click="style = s; dirty = true">{{ w[s] }}</button>
      </div>
      <div class="lm-group">
        <span class="lm-label">{{ w.layers }}</span>
        <label v-for="l in layerNames" :key="l"><input type="checkbox" v-model="layers[l]" @change="dirty = true" /> {{ w[l] }}</label>
      </div>
      <div class="lm-group">
        <button :class="{ on: follow }" @click="follow = !follow; dirty = true">{{ w.follow }}</button>
        <button v-if="state.gameMap" @click="call('openGameMap()')">{{ w.gameMap }}</button>
        <button @click="close">{{ w.close }}</button>
      </div>
    </div>

    <!-- route -->
    <div class="lm-route">
      <div class="lm-title">{{ w.route }}</div>
      <div v-if="busy" class="lm-note">{{ w.planning }}</div>
      <div v-else-if="error" class="lm-note err">{{ error }}</div>
      <template v-if="state.route">
        <div class="lm-sum">{{ fmtDist(state.route.left) }} · {{ fmtTime(state.route.leftTime) }} {{ w.left }}</div>
        <div class="lm-stops">
          <div v-for="(s, i) in state.stops" :key="i" class="lm-stop">
            <span class="lm-num">{{ i === state.stops.length - 1 ? '★' : i + 1 }}</span>
            <span class="lm-name" @click="centre(s.x, s.y)">{{ s.name || (i === state.stops.length - 1 ? w.destination : w.stops + ' ' + (i + 1)) }}</span>
            <button class="lm-x" :title="w.remove" @click="removeStop(i)">×</button>
          </div>
        </div>
        <button @click="clearRoute">{{ w.clear }}</button>
      </template>
      <div v-else-if="!busy && !error" class="lm-note">{{ w.noRoute }}</div>
    </div>

    <!-- the clicked point's menu -->
    <div v-if="pop" class="lm-pop" :style="{ left: pop.sx + 'px', top: pop.sy + 'px' }" @mousedown.stop>
      <div class="lm-popname">{{ pop.name || w.here }}</div>
      <button @click="goTo(pop, false)">{{ w.goHere }}</button>
      <button v-if="state.route" @click="goTo(pop, true)">{{ w.addStop }}</button>
      <button @click="teleport(pop)">{{ w.teleport }}</button>
    </div>

    <!-- bottom: where the pointer is, help, credits -->
    <div class="lm-foot">
      <span>{{ cursorText }}</span>
      <span class="lm-help">{{ w.help }}</span>
      <span class="lm-credit">{{ (state.info?.attribution || []).join(' · ') }}</span>
    </div>
    <div v-if="loading" class="lm-loading">{{ w.loading }}</div>
  </div>
</template>

<script setup>
// MapNG level map page (docs/levelmap/design.md): the level's pictures and roads on a canvas, search, layers and the
// GPS route, all from the level's own mapng_map files (prepared at export). Talks to levelmap.lua through
// bngApi.engineLua. After BeamNG.Earth's EarthMap.vue (MIT, TecnaGamer).
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from "vue"
import { useEvents } from "@/services/events"
import { words } from "./i18n.js"
import { toScreen, toLevel, zoomAt, fitBox, tilesFor, latLngAt, formatLatLng, formatDistance, formatDuration, decodeRoads, searchPlaces, luaLiteral } from "./mapmath.js"

// (the extension's global; guarded as BeamNG.Earth's EarthMap.vue does, so a call before it loads answers nil)
const EXT = "mapnglm_levelmap"
const call = expr => new Promise(resolve => {
  try { window.bngApi.engineLua(`${EXT} and ${EXT}.${expr} or nil`, resolve) } catch (e) { resolve(null) }
})
// (Lua's empty table arrives as {}, and a list as an array: a list either way)
const list = v => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : [])

const rootEl = ref(null); const cv = ref(null)
const state = reactive({ active: false, info: null, player: null, route: null, stops: [], rev: -1, lang: "en", units: "metric", gameMap: false })
const w = computed(() => words(state.lang))
const styles = ["satellite", "street", "dark"]
const style = ref("satellite")
const layerNames = ["roads", "labels", "fuel", "charging", "busStops", "places"]
const layers = reactive({ roads: true, labels: true, fuel: true, charging: true, busStops: false, places: false })
const follow = ref(false)
const query = ref(""); const pop = ref(null); const busy = ref(false); const error = ref(""); const loading = ref(true)
const cursorText = ref("")
let view = { w: 800, h: 600, s: 0.1, cx: 0, cy: 0 }
let roads = []; let roadsByClass = []; let places = []; let routeLine = null; let routeRev = -2
let dirty = true; let raf = 0; let poll = 0
const hasImages = computed(() => !!state.info?.images?.length)

const fmtDist = m => formatDistance(m || 0, state.units)
const fmtTime = s => formatDuration(s || 0)

// ---- data ---------------------------------------------------------------------------------------------------------
async function readJson(name) {
  const level = state.info?.level
  try {
    const r = await fetch(`/levels/${level}/mapng_map/${name}`)
    if (r.ok) return await r.json()
  } catch (e) { /* the level's files through Lua instead */ }
  const text = await call(`uiReadFile(${luaLiteral(name)})`)
  try { return text ? JSON.parse(text) : null } catch (e) { return null }
}

async function loadData() {
  const [r, p] = await Promise.all([readJson("roads.json"), readJson("places.json")])
  roads = decodeRoads(r)
  // (drawn a class at a time: each class's lines found once, not by a pass over every road per class)
  roadsByClass = Array.from({ length: 9 }, () => [])
  for (const rd of roads) (roadsByClass[rd.c] || roadsByClass[5]).push(rd)
  roadNames = r?.names || []
  places = p?.places || []
  loading.value = false
  dirty = true
}

// ---- the picture tiles ----------------------------------------------------------------------------------------------
const tileCache = new Map()
const TILE_CACHE = 600
function tileImage(url) {
  let t = tileCache.get(url)
  if (t) { tileCache.delete(url); tileCache.set(url, t); return t.ok ? t.img : null }
  const img = new Image()
  t = { img, ok: false }
  img.onload = () => { t.ok = true; dirty = true }
  img.src = url
  tileCache.set(url, t)
  if (tileCache.size > TILE_CACHE) tileCache.delete(tileCache.keys().next().value)
  return null
}

// ---- drawing ------------------------------------------------------------------------------------------------------
const ROAD_STYLE = {
  // class index (levelMapData MAP_CLASSES): [width at 1 px/m, street colour, dark colour, satellite colour]
  0: [16, "#e892a2", "#a4626e", "rgba(255,170,120,0.85)"],
  1: [14, "#f9b29c", "#9a6a55", "rgba(255,200,140,0.8)"],
  2: [12, "#fcd6a4", "#8a7350", "rgba(255,230,160,0.75)"],
  3: [11, "#f7fabf", "#7b7b55", "rgba(255,255,200,0.7)"],
  4: [10, "#ffffff", "#6b6f78", "rgba(255,255,255,0.65)"],
  5: [8, "#ffffff", "#585c66", "rgba(255,255,255,0.5)"],
  6: [5, "#ffffff", "#4b4f58", "rgba(255,255,255,0.4)"],
  7: [2, "#c9a98a", "#4a4640", "rgba(230,210,190,0.35)"],
  8: [3, "#8d8d8d", "#77777f", "rgba(200,200,210,0.6)"],
}
const MIN_CLASS_AT = s => (s > 0.6 ? 8 : s > 0.25 ? 6 : s > 0.08 ? 5 : s > 0.03 ? 3 : 1)

function draw() {
  const c = cv.value; if (!c) return
  const ctx = c.getContext("2d")
  const v = view
  const st = style.value === "satellite" && !hasImages.value ? "street" : style.value
  ctx.fillStyle = st === "dark" ? "#1b1e24" : st === "street" ? "#efe9dd" : "#1c1f25"
  ctx.fillRect(0, 0, v.w, v.h)
  const info = state.info
  if (!info) return
  // the level's edge
  const [bx0, by0] = toScreen(v, info.box[0], info.box[3]); const [bx1, by1] = toScreen(v, info.box[2], info.box[1])
  ctx.fillStyle = st === "dark" ? "#22262e" : st === "street" ? "#f4f0e8" : "#22262e"
  ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0)
  // pictures
  if (st === "satellite") {
    for (const img of info.images || []) {
      for (const t of tilesFor(v, img)) {
        const im = tileImage(`/levels/${info.level}/${img.dir}/${t.z}/${t.tx}_${t.ty}.${img.ext || "jpg"}`)
        if (!im) continue
        const [sx, sy] = toScreen(v, t.x0, t.y1)
        const sz = t.m * v.s
        ctx.drawImage(im, sx, sy, sz + 0.5, sz + 0.5)
      }
    }
  }
  // roads
  const [lx0, ly1] = toLevel(v, 0, 0); const [lx1, ly0] = toLevel(v, v.w, v.h)
  const visible = r => r.box[2] >= lx0 && r.box[0] <= lx1 && r.box[3] >= ly0 && r.box[1] <= ly1
  const minClass = MIN_CLASS_AT(v.s)
  if (layers.roads || st !== "satellite") {
    ctx.lineCap = "round"; ctx.lineJoin = "round"
    for (let cls = 8; cls >= 0; cls--) {
      if (cls > minClass) continue
      const [wd, street, dark, sat] = ROAD_STYLE[cls]
      ctx.strokeStyle = st === "street" ? street : st === "dark" ? dark : sat
      ctx.lineWidth = Math.max(cls === 7 ? 0.8 : 1.2, Math.min(wd * v.s, 40))
      if (cls === 8) ctx.setLineDash([6, 4]); else ctx.setLineDash([])
      ctx.beginPath()
      for (const r of roadsByClass[cls] || []) {
        if (!visible(r)) continue
        const p = r.pts
        let [sx, sy] = toScreen(v, p[0], p[1]); ctx.moveTo(sx, sy)
        for (let i = 2; i < p.length; i += 2) { [sx, sy] = toScreen(v, p[i], p[i + 1]); ctx.lineTo(sx, sy) }
      }
      ctx.stroke()
    }
    ctx.setLineDash([])
  }
  // route
  if (routeLine && routeLine.length >= 4) {
    ctx.strokeStyle = "rgba(40,120,255,0.95)"; ctx.lineWidth = Math.max(4, Math.min(14, 10 * v.s))
    ctx.beginPath()
    let [sx, sy] = toScreen(v, routeLine[0], routeLine[1]); ctx.moveTo(sx, sy)
    for (let i = 2; i < routeLine.length; i += 2) { [sx, sy] = toScreen(v, routeLine[i], routeLine[i + 1]); ctx.lineTo(sx, sy) }
    ctx.stroke()
  }
  // street names
  if (layers.labels && v.s > 0.3) drawLabels(ctx, v, visible, st)
  // places
  const kindOn = { fuel: layers.fuel, charging: layers.charging, bus_stop: layers.busStops && v.s > 0.15, place: layers.places && v.s > 0.2, building: layers.places && v.s > 0.4 }
  const colour = { fuel: "#e8590c", charging: "#2b8a3e", bus_stop: "#1971c2", place: "#862e9c", building: "#5f3dc4" }
  const letter = { fuel: "F", charging: "C", bus_stop: "B", place: "•", building: "•" }
  ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"
  // (one icon a 18 px cell: zoomed out over a city, a hundred stations otherwise pile into one blot)
  const taken = new Set()
  for (const p of places) {
    if (!kindOn[p[0]] || p[2] < lx0 || p[2] > lx1 || p[3] < ly0 || p[3] > ly1) continue
    const [sx, sy] = toScreen(v, p[2], p[3])
    const cell = Math.floor(sx / 18) + "," + Math.floor(sy / 18)
    if (taken.has(cell)) continue
    taken.add(cell)
    ctx.fillStyle = colour[p[0]]; ctx.beginPath(); ctx.arc(sx, sy, 7, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.stroke()
    ctx.fillStyle = "#fff"; ctx.fillText(letter[p[0]], sx, sy + 0.5)
  }
  // stops
  state.stops.forEach((s, i) => {
    const [sx, sy] = toScreen(v, s.x, s.y)
    ctx.fillStyle = i === state.stops.length - 1 ? "#e03131" : "#1c7ed6"
    ctx.beginPath(); ctx.arc(sx, sy - 14, 10, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.moveTo(sx - 6, sy - 8); ctx.lineTo(sx + 6, sy - 8); ctx.lineTo(sx, sy); ctx.fill()
    ctx.fillStyle = "#fff"; ctx.font = "bold 11px sans-serif"; ctx.fillText(i === state.stops.length - 1 ? "★" : String(i + 1), sx, sy - 14)
  })
  // the player
  const pl = state.player
  if (pl) {
    const [sx, sy] = toScreen(v, pl.x, pl.y)
    ctx.save(); ctx.translate(sx, sy)
    if (pl.heading != null) {
      ctx.rotate((pl.heading * Math.PI) / 180)
      ctx.fillStyle = "#ffd43b"; ctx.strokeStyle = "#222"; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(9, 10); ctx.lineTo(0, 5); ctx.lineTo(-9, 10); ctx.closePath(); ctx.fill(); ctx.stroke()
    } else { ctx.fillStyle = "#ffd43b"; ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill() }
    ctx.restore()
  }
  // the pad's crosshair
  if (padActive()) {
    ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(v.w / 2 - 12, v.h / 2); ctx.lineTo(v.w / 2 + 12, v.h / 2); ctx.moveTo(v.w / 2, v.h / 2 - 12); ctx.lineTo(v.w / 2, v.h / 2 + 12); ctx.stroke()
  }
}

let roadNames = []
function drawLabels(ctx, v, visible, st) {
  const taken = new Set(); const cell = 90
  ctx.font = "12px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"
  ctx.lineWidth = 3; ctx.strokeStyle = st === "street" ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.75)"
  ctx.fillStyle = st === "street" ? "#333" : "#f1f3f5"
  for (const r of roads) {
    if (r.n < 0 || r.c > 6 || !visible(r)) continue
    const name = roadNames[r.n]; if (!name) continue
    // the line's longest segment on screen
    const p = r.pts; let best = 0; let bi = -1
    for (let i = 0; i + 3 < p.length; i += 2) { const d = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]); if (d > best) { best = d; bi = i } }
    if (bi < 0 || best * v.s < name.length * 7) continue
    const [ax, ay] = toScreen(v, p[bi], p[bi + 1]); const [bx, by] = toScreen(v, p[bi + 2], p[bi + 3])
    const mx = (ax + bx) / 2; const my = (ay + by) / 2
    if (mx < 0 || my < 0 || mx > v.w || my > v.h) continue
    const k = `${Math.floor(mx / cell)},${Math.floor(my / cell)}`
    if (taken.has(k)) continue
    taken.add(k)
    let ang = Math.atan2(by - ay, bx - ax); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI
    ctx.save(); ctx.translate(mx, my); ctx.rotate(ang); ctx.strokeText(name, 0, 0); ctx.fillText(name, 0, 0); ctx.restore()
  }
}

function frame() {
  raf = requestAnimationFrame(frame)
  padStep()
  if (follow.value && state.player) { view.cx = state.player.x; view.cy = state.player.y }
  if (dirty) { dirty = false; draw() }
}

function resize() {
  const c = cv.value; if (!c) return
  const r = c.getBoundingClientRect()
  c.width = Math.max(1, Math.round(r.width)); c.height = Math.max(1, Math.round(r.height))
  view = { ...view, w: c.width, h: c.height }
  dirty = true
}

// ---- the mouse ----------------------------------------------------------------------------------------------------
let drag = null
function onDown(e) {
  if (e.button !== 0) return
  pop.value = null
  drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false }
  window.addEventListener("mousemove", onMove); window.addEventListener("mouseup", onUp)
}
function onMove(e) {
  if (!drag) return
  const dx = e.clientX - drag.x; const dy = e.clientY - drag.y
  if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true
  if (drag.moved) { follow.value = false; view.cx = drag.cx - dx / view.s; view.cy = drag.cy + dy / view.s; dirty = true }
}
function onUp(e) {
  window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp)
  if (drag && !drag.moved) {
    const p = pointAt(e)
    if (e.shiftKey) goTo(p, true)
    else pop.value = p
  }
  drag = null
}
function pointAt(e) {
  const r = cv.value.getBoundingClientRect()
  const sx = e.clientX - r.left; const sy = e.clientY - r.top
  const [x, y] = toLevel(view, sx, sy)
  // a place under the pointer gives its name
  let name = ""; let best = 12 / view.s
  for (const p of places) { const d = Math.hypot(p[2] - x, p[3] - y); if (d < best) { best = d; name = p[1] } }
  return { x, y, sx, sy, name }
}
// (zoomed out no further than the whole level with a margin: past that the map is a speck in a blank screen)
function zoomBy(f, sx, sy) {
  const minS = state.info ? fitBox(view.w, view.h, state.info.box).s * 0.75 : 0.002
  view = zoomAt(view, f, sx, sy, minS)
}
function onWheel(e) {
  const r = cv.value.getBoundingClientRect()
  zoomBy(Math.pow(1.0015, -e.deltaY), e.clientX - r.left, e.clientY - r.top)
  pop.value = null; dirty = true
}
function onDbl(e) { const r = cv.value.getBoundingClientRect(); zoomBy(2, e.clientX - r.left, e.clientY - r.top); dirty = true }
function onContext(e) { pop.value = pointAt(e) }
function trackCursor(e) {
  if (!state.info || !cv.value) return
  const r = cv.value.getBoundingClientRect()
  const [x, y] = toLevel(view, e.clientX - r.left, e.clientY - r.top)
  cursorText.value = `${formatLatLng(latLngAt(state.info, x, y))}  (${x.toFixed(0)}, ${y.toFixed(0)})`
}

// ---- the pad (levelmap.lua sends the BigMap action map's moves) ------------------------------------------------------
const pad = { lr: 0, ud: 0, zin: 0, zout: 0, zaxis: 0, keys: [0, 0, 0, 0], last: 0 }
const padActive = () => Math.abs(pad.lr) > 0.05 || Math.abs(pad.ud) > 0.05 || pad.zin || pad.zout || Math.abs(pad.zaxis) > 0.05 || pad.keys.some(Boolean)
function padStep() {
  const t = performance.now(); const dt = Math.min(0.05, (t - (pad.last || t)) / 1000); pad.last = t
  if (!padActive()) return
  follow.value = false
  const speed = 600 / view.s * dt // (screen pixels a second, in metres)
  const kx = pad.keys[1] - pad.keys[0]; const ky = pad.keys[2] - pad.keys[3]
  view.cx += (pad.lr + kx) * speed; view.cy += (pad.ud + ky) * speed
  const z = pad.zin - pad.zout + pad.zaxis
  if (z) zoomBy(Math.pow(2, z * dt * 1.5), view.w / 2, view.h / 2)
  dirty = true
}
const events = useEvents()
function onPad(d) {
  if (!d) return
  const v = Number(d.v) || 0
  switch (d.kind) {
    case "move_lr": pad.lr = v; break
    case "move_ud": pad.ud = v; break
    case "zoom_trigger": if (d.dir) pad.zin = Math.abs(v); else pad.zout = Math.abs(v); break
    case "zoom_axis": pad.zaxis = -v; break
    case "move_key": { const i = { left: 0, right: 1, up: 2, down: 3 }[d.dir] ?? (Number(d.dir) - 1); if (i >= 0 && i < 4) pad.keys[i] = v; break }
    case "select": pop.value = { x: view.cx, y: view.cy, sx: view.w / 2, sy: view.h / 2, name: "" }; break
  }
}

// ---- routes -------------------------------------------------------------------------------------------------------
async function sendRoute(stops) {
  busy.value = true; error.value = ""
  const ans = await call(`uiRoute(${luaLiteral(stops.map(s => ({ x: s.x, y: s.y, name: s.name || "" })))})`)
  busy.value = false
  if (ans && ans.ok === false) error.value = { nograph: w.value.noGraph, nostart: w.value.noStart }[ans.error] || w.value.noWay
  await refresh()
}
function goTo(p, add) {
  pop.value = null
  const stops = add ? [...state.stops, p] : [p]
  sendRoute(stops)
}
function removeStop(i) {
  const stops = state.stops.filter((_, k) => k !== i)
  if (stops.length) sendRoute(stops); else clearRoute()
}
async function clearRoute() { error.value = ""; await call("uiClearRoute()"); await refresh() }
async function teleport(p) { pop.value = null; await call(`uiTeleport(${luaLiteral(p.x)},${luaLiteral(p.y)})`); follow.value = true; await refresh() }
function close() { call("uiClose()") }
function centre(x, y) { follow.value = false; view.cx = x; view.cy = y; if (view.s < 0.5) view.s = 0.8; dirty = true }

// ---- search -------------------------------------------------------------------------------------------------------
const results = computed(() => {
  const q = query.value
  if (!q.trim()) return []
  const pl = state.player
  return searchPlaces(places, q, { nx: pl?.x ?? view.cx, ny: pl?.y ?? view.cy, limit: 30 })
})
function pickResult(r) {
  if (!r) return
  query.value = ""
  centre(r.x, r.y)
  const [sx, sy] = toScreen(view, r.x, r.y)
  pop.value = { x: r.x, y: r.y, sx, sy, name: r.name }
}

// ---- the game's state ---------------------------------------------------------------------------------------------
async function refresh() {
  const s = await call("uiState()")
  if (!s) return
  const first = !state.info && s.info
  if (s.info) s.info = { ...s.info, images: list(s.info.images), attribution: list(s.info.attribution) }
  Object.assign(state, { active: s.active, info: s.info || null, player: s.player || null, route: s.route || null, stops: list(s.stops), lang: s.lang || "en", units: s.units || "metric", gameMap: !!s.gameMap })
  if (first) {
    roadNames = []
    if (!hasImages.value) style.value = "street"
    view = fitBox(view.w, view.h, s.info.box)
    // (opened on the car, about 2.5 km across, as a driver's map; the whole level a few wheel turns out)
    if (s.player) { view.cx = s.player.x; view.cy = s.player.y; view.s = Math.max(view.s, view.w / 2500) }
    await loadData()
  }
  if (s.rev !== routeRev) {
    routeRev = s.rev
    const line = await call("uiRouteLine()")
    const pts = list(line?.pts)
    routeLine = pts.length ? pts : null
  }
  dirty = true
}

watch(() => state.stops.length, () => { dirty = true })

onMounted(async () => {
  call("mapOpened(true)")
  events.on("MapnglmMapInput", onPad)
  window.addEventListener("resize", resize)
  window.addEventListener("mousemove", trackCursor)
  resize()
  await refresh()
  poll = setInterval(refresh, 500)
  raf = requestAnimationFrame(frame)
  rootEl.value?.focus()
})
onBeforeUnmount(() => {
  call("mapOpened(false)")
  events.off("MapnglmMapInput", onPad)
  window.removeEventListener("resize", resize)
  window.removeEventListener("mousemove", trackCursor)
  clearInterval(poll); cancelAnimationFrame(raf)
})
</script>

<style scoped>
.lm { position: absolute; inset: 0; background: #1c1f25; color: #f1f3f5; font-family: sans-serif; font-size: 13px; outline: none; overflow: hidden; }
.lm-canvas { position: absolute; inset: 0; width: 100%; height: 100%; cursor: grab; }
.lm button { background: rgba(30, 34, 42, 0.9); color: #f1f3f5; border: 1px solid #495057; border-radius: 4px; padding: 4px 9px; margin: 2px; cursor: pointer; }
.lm button.on { background: #1c7ed6; border-color: #1c7ed6; }
.lm button:disabled { opacity: 0.4; cursor: default; }
.lm-search { position: absolute; top: 14px; left: 14px; width: 340px; }
.lm-search input { width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 6px; border: 1px solid #495057; background: rgba(20, 22, 28, 0.95); color: #fff; font-size: 14px; }
.lm-results { margin-top: 4px; max-height: 50vh; overflow-y: auto; background: rgba(20, 22, 28, 0.95); border-radius: 6px; }
.lm-result { display: flex; gap: 8px; padding: 6px 10px; cursor: pointer; align-items: center; }
.lm-result:hover { background: #343a40; }
.lm-kind { font-size: 11px; padding: 1px 6px; border-radius: 3px; background: #495057; white-space: nowrap; }
.k-fuel { background: #e8590c; } .k-charging { background: #2b8a3e; } .k-bus_stop { background: #1971c2; } .k-place, .k-building { background: #862e9c; }
.lm-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lm-dist { color: #adb5bd; font-size: 11px; }
.lm-none { padding: 8px 10px; color: #adb5bd; }
.lm-tools { position: absolute; top: 56px; right: 14px; display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
.lm-group { background: rgba(20, 22, 28, 0.88); border-radius: 6px; padding: 4px 6px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; max-width: 420px; }
.lm-group label { margin: 0 4px; white-space: nowrap; }
.lm-label { color: #adb5bd; margin-right: 4px; }
.lm-route { position: absolute; left: 14px; bottom: 96px; width: 300px; background: rgba(20, 22, 28, 0.9); border-radius: 6px; padding: 8px 10px; }
.lm-title { font-weight: bold; margin-bottom: 4px; }
.lm-sum { font-size: 15px; margin: 4px 0; }
.lm-note { color: #adb5bd; }
.lm-note.err { color: #ff8787; }
.lm-stop { display: flex; align-items: center; gap: 6px; }
.lm-stop .lm-name { cursor: pointer; }
.lm-num { width: 18px; text-align: center; color: #74c0fc; }
.lm-x { padding: 0 6px !important; }
.lm-pop { position: absolute; transform: translate(-50%, calc(-100% - 12px)); background: rgba(20, 22, 28, 0.96); border-radius: 6px; padding: 6px; display: flex; flex-direction: column; min-width: 150px; }
.lm-popname { font-weight: bold; padding: 2px 4px 4px; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lm-foot { position: absolute; left: 0; right: 0; bottom: 64px; display: flex; gap: 16px; padding: 5px 12px; background: rgba(15, 17, 22, 0.85); font-size: 11px; color: #ced4da; }
.lm-help { flex: 1; text-align: center; color: #868e96; }
.lm-credit { color: #868e96; }
.lm-loading { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); background: rgba(20, 22, 28, 0.9); padding: 10px 16px; border-radius: 6px; }
</style>
