// A chunked level's overview map data, built from its chunks as they are generated (services/chunkedGenerate.js).
//
// The overview is a coarse Generate of the whole footprint for the previews and the export panel. It used to fetch
// and shape the whole footprint's map data at full detail: a 49 km city square was 1.78 million features (650,000
// buildings, 640,000 trees, 355,000 roads), 4.7 GB of JS heap, every road smoothed into a 12 m/px preview and painted
// into its textures, 17 minutes and an 11.4 GB peak, past what a 16 GB computer can give it. Every chunk already holds
// its own map data at full detail while it is generated, so the overview takes what it needs from each chunk as it
// goes, and the chunk is then dropped as before:
//   - counts (features by type, map points, the What to build tag counts), each feature counted once: by the chunk
//     whose core holds its anchor (a line's first point, anything else's box centre, kept to the level's box);
//   - a thinned set to draw and to plan the level's long tunnels from: every tunnel line at full detail; main roads,
//     railways and water lines cut exactly at the chunk's core and simplified to the overview's pixel; water, coast
//     and land use areas at least two overview pixels across, kept once (by their anchor), simplified the same way.
//     Buildings, trees, paths, service roads and point features are left out of the drawing; their counts stay exact.
// Memory: one chunk's features at a time, plus the thinned set (bounded by the overview's own pixels, not the level's).
import { levelLattice } from './chunkLayout.js';
import { metresPerDegree } from './mapFrame.js';
import { osmTagCounts } from './buildContent.js';

// roads drawn in the overview (the export panel's road mask leaves out the same foot ways)
export const OVERVIEW_ROAD_CLASSES = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'raceway',
]);
// map data drawn as lines: cut at the core's edge (footprintClip.js's line types)
const LINE_TYPES = new Set(['road', 'railway', 'barrier', 'power_line', 'waterway', 'path', 'cliff', 'wall', 'pier']);
// areas drawn when big enough
const AREA_TYPES = new Set(['water', 'landuse', 'vegetation', 'coastline', 'breakwater', 'pier']);
// an area is drawn when its box is at least this many overview pixels across
const MIN_AREA_PX = 2;

const isTunnel = (tags) => { const t = String(tags?.tunnel ?? '').toLowerCase(); return !!t && t !== 'no'; };

/**
 * Whether the overview draws a feature, and how: 'full' (a tunnel: the export plans the level's long tunnels from
 * these), 'line' (cut at the core and simplified), 'area' (kept once, simplified), or null (counted only).
 */
export function overviewKeep(f, minAreaM) {
  const g = f?.geometry; if (!Array.isArray(g) || !g.length) return null;
  const { type, tags = {} } = f;
  if ((type === 'road' || type === 'railway') && isTunnel(tags) && g.length >= 2) return 'full';
  if (type === 'road') return OVERVIEW_ROAD_CLASSES.has(tags.highway) && g.length >= 2 ? 'line' : null;
  if (type === 'railway') return g.length >= 2 ? 'line' : null;
  if (type === 'coastline') return g.length >= 2 ? 'line' : null;
  if (!AREA_TYPES.has(type) || g.length < 3) return null;
  const b = boxOf(g);
  const k = metresPerDegree((b.n + b.s) / 2);
  const across = Math.max((b.n - b.s) * k.lat, (b.e - b.w) * k.lng);
  return across >= minAreaM ? 'area' : null;
}

function boxOf(g) {
  let w = Infinity; let e = -Infinity; let s = Infinity; let n = -Infinity;
  for (const p of g) { if (p.lng < w) w = p.lng; if (p.lng > e) e = p.lng; if (p.lat < s) s = p.lat; if (p.lat > n) n = p.lat; }
  return { w, e, s, n };
}

/**
 * A polyline cut to a lat/lng box, exactly (Liang-Barsky per segment): the stretches inside, each with a point added
 * where it crosses the box's edge. Two neighbouring boxes cut a line at the same point, so the pieces meet end to end.
 */
export function clipLineToBox(g, box) {
  const out = []; let cur = null;
  const inside = (p) => p.lat <= box.north && p.lat >= box.south && p.lng >= box.west && p.lng <= box.east;
  for (let i = 0; i < g.length - 1; i++) {
    const a = g[i]; const b = g[i + 1];
    const dx = b.lng - a.lng; const dy = b.lat - a.lat;
    let t0 = 0; let t1 = 1; let ok = true;
    for (const [p, q] of [[-dx, a.lng - box.west], [dx, box.east - a.lng], [-dy, a.lat - box.south], [dy, box.north - a.lat]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; } else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok || t1 < t0) { if (cur) { out.push(cur); cur = null; } continue; }
    const at = (t) => (t === 0 ? a : t === 1 ? b : { lat: a.lat + dy * t, lng: a.lng + dx * t });
    const p0 = at(t0); const p1 = at(t1);
    if (!cur) cur = [p0];
    else if (t0 > 0) { out.push(cur); cur = [p0]; }
    if (p1 !== cur[cur.length - 1]) cur.push(p1);
    if (t1 < 1 || !inside(b)) { if (cur.length >= 2) out.push(cur); cur = null; }
  }
  if (cur && cur.length >= 2) out.push(cur);
  return out.filter((piece) => piece.length >= 2);
}

/** A line or ring simplified (Douglas-Peucker) to `tolM` metres; its ends kept. */
export function simplifyLine(g, tolM) {
  if (!(tolM > 0) || g.length <= 2) return g;
  const k = metresPerDegree(g[0].lat);
  const x = (p) => p.lng * k.lng; const y = (p) => p.lat * k.lat;
  const keep = new Uint8Array(g.length); keep[0] = 1; keep[g.length - 1] = 1;
  const stack = [[0, g.length - 1]]; const tol2 = tolM * tolM;
  while (stack.length) {
    const [i, j] = stack.pop();
    const ax = x(g[i]); const ay = y(g[i]); const dx = x(g[j]) - ax; const dy = y(g[j]) - ay; const len2 = dx * dx + dy * dy;
    let worst = -1; let at = -1;
    for (let m = i + 1; m < j; m++) {
      const px = x(g[m]) - ax; const py = y(g[m]) - ay;
      let d2;
      if (len2 === 0) d2 = px * px + py * py;
      else { const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2)); const ex = px - t * dx; const ey = py - t * dy; d2 = ex * ex + ey * ey; }
      if (d2 > worst) { worst = d2; at = m; }
    }
    if (worst > tol2) { keep[at] = 1; stack.push([i, at], [at, j]); }
  }
  const out = []; for (let m = 0; m < g.length; m++) if (keep[m]) out.push(g[m]);
  return out;
}

/**
 * The collector for one chunked level: add(chunk, osmFeatures) after each chunk's Generate, then result():
 * { features (the thinned set), stats: { features, byType, mapPoints, chunkMapPointsMax, tagCounts, drawn, chunks } }.
 * chunkMapPointsMax: the most map points any one chunk held (its overlap included): what one chunk's export reads.
 * chunk: chunkLayout's { key, core: [cx0, cy0, cx1, cy1] } on the level's global grid (W x H at mpp).
 */
export function overviewCollector({ center, W, H, mpp, overviewMpp }) {
  const L = levelLattice(center, mpp, W, H);
  const level = { north: L.latOf(0), south: L.latOf(H), west: L.lngOf(0), east: L.lngOf(W) };
  const tolM = (Number(overviewMpp) || mpp) / 2;
  const minAreaM = MIN_AREA_PX * (Number(overviewMpp) || mpp);
  const kept = [];
  const byType = {}; let count = 0; let mapPoints = 0; let chunks = 0; let chunkMapPointsMax = 0;
  const tagCounts = {};   // item id -> Map(tag -> count)
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const anchorOf = (f) => {
    const g = f.geometry;
    let lat; let lng;
    if (LINE_TYPES.has(f.type)) ({ lat, lng } = g[0]);
    else { const b = boxOf(g); lat = (b.n + b.s) / 2; lng = (b.e + b.w) / 2; }
    return { lat: clamp(lat, level.south, level.north), lng: clamp(lng, level.west, level.east) };
  };
  return {
    add(chunk, features) {
      chunks++;
      const [cx0, cy0, cx1, cy1] = chunk.core;
      const core = { north: L.latOf(cy0), south: L.latOf(cy1), west: L.lngOf(cx0), east: L.lngOf(cx1) };
      // (the cores tile the level: [west, east) x (south, north], so a point on a shared edge has one owner; the
      // level's own outer edges belong to the chunks along them)
      const owns = ({ lat, lng }) => lat <= core.north && (lat > core.south || cy1 >= H) && lng >= core.west && (lng < core.east || cx1 >= W);
      const counted = [];
      let chunkPoints = 0;
      for (const f of features || []) {
        const g = f?.geometry; if (!Array.isArray(g) || !g.length) continue;
        chunkPoints += g.length;
        const mine = owns(anchorOf(f));
        if (mine) { counted.push(f); count++; byType[f.type] = (byType[f.type] || 0) + 1; mapPoints += g.length; }
        const how = overviewKeep(f, minAreaM);
        if (!how) continue;
        if (how === 'area') {
          if (!mine) continue;
          const s = simplifyLine(g, tolM);
          kept.push({ ...f, geometry: s.length >= 4 ? s : g });
          continue;
        }
        const pieces = clipLineToBox(g, core);
        pieces.forEach((piece, k) => kept.push({ ...f, id: `${f.id}~${chunk.key}~${k}`, geometry: how === 'full' ? piece : simplifyLine(piece, tolM) }));
      }
      for (const [id, list] of Object.entries(osmTagCounts(counted))) {
        const m = (tagCounts[id] ||= new Map());
        for (const { tag, count: n } of list) m.set(tag, (m.get(tag) || 0) + n);
      }
      chunkMapPointsMax = Math.max(chunkMapPointsMax, chunkPoints);
    },
    result() {
      const tags = {};
      for (const [id, m] of Object.entries(tagCounts)) tags[id] = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([tag, n]) => ({ tag, count: n }));
      return { features: kept, stats: { features: count, byType, mapPoints, chunkMapPointsMax, tagCounts: tags, drawn: kept.length, chunks } };
    },
  };
}
