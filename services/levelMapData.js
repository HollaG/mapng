// The level map's data (docs/levelmap/design.md): what the in-game map draws (roads, railways), routes on (the drivable
// roads as a graph) and searches (streets, fuel, charging, bus stops, named places), built from the export's OSM
// features in level metres. One export makes a part (buildLevelMapPart); the level's files come from all its parts
// (finishLevelMap): one part for a level made whole, one per chunk for a level built in pieces (services/chunkMerge.js).
// Pure: no canvas, no zip. The map's pictures are services/levelMapTiles.js.
import { frameUV, frameLatLngAt } from './mapFrame.js';
import { isOneWayRoad } from './roadWidth.js';
import { isReverseOneWayRoad } from './beamngRoadStyles.js';
import { parseMaxspeedMps } from './beamngMapNavigation.js';

export const LEVEL_MAP_VERSION = 1;
export const LEVEL_MAP_DIR = 'mapng_map';

// Drawing classes (index = the class number in roads.json), widest first in the map's legend
export const MAP_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'path', 'rail'];
const CLASS_OF_HIGHWAY = {
  motorway: 'motorway', motorway_link: 'motorway', trunk: 'trunk', trunk_link: 'trunk',
  primary: 'primary', primary_link: 'primary', secondary: 'secondary', secondary_link: 'secondary',
  tertiary: 'tertiary', tertiary_link: 'tertiary',
  unclassified: 'minor', residential: 'minor', living_street: 'minor', road: 'minor', busway: 'minor',
  service: 'service', track: 'service', raceway: 'service',
  footway: 'path', path: 'path', cycleway: 'path', pedestrian: 'path', steps: 'path', bridleway: 'path', corridor: 'path',
};
// Routable for a car, and the speed assumed without a mapped maxspeed (km/h; links a little slower)
const DEFAULT_KMH = {
  motorway: 90, motorway_link: 50, trunk: 80, trunk_link: 45, primary: 60, primary_link: 40, secondary: 50,
  secondary_link: 35, tertiary: 45, tertiary_link: 30, unclassified: 40, residential: 30, road: 30, living_street: 15,
  service: 20, track: 15,
};
// (private, gated or a driveway: routed through only when nothing else gets there: its time counted this many times)
export const PRIVATE_COST = 5;
export const FLAG_ONEWAY = 1;
export const FLAG_PRIVATE = 2;

const DM = 10; // stored as decimetres
const q = (v) => Math.round(v * DM);

/** The drawing class of a road's tags, or null (not drawn). */
export function mapClassOf(tags = {}) {
  return CLASS_OF_HIGHWAY[String(tags.highway || '')] || null;
}

/** A road's routing facts, or null (not for cars): { kmh, oneway: 1 forward / -1 backward / 0, private }. */
export function routingOf(tags = {}) {
  const hw = String(tags.highway || '');
  if (!(hw in DEFAULT_KMH)) return null;
  const access = String(tags.motor_vehicle || tags.motorcar || tags.vehicle || tags.access || '').toLowerCase();
  if (access === 'no') return null;
  if (String(tags.area || '') === 'yes') return null;
  const mps = parseMaxspeedMps(tags);
  const kmh = mps ? mps * 3.6 : DEFAULT_KMH[hw];
  const oneway = isOneWayRoad(tags) ? (isReverseOneWayRoad(tags) ? -1 : 1) : 0;
  const service = String(tags.service || '').toLowerCase();
  const priv = access === 'private' || access === 'customers' || service === 'driveway' || hw === 'track';
  return { kmh: Math.max(5, kmh), oneway, private: !!priv };
}

/** A road's label: its name, with the ref for numbered roads ("Ring Road (A1)"); '' without either. */
export function roadLabel(tags = {}) {
  const name = String(tags.name || '').trim();
  const ref = String(tags.ref || '').trim();
  if (name && ref && name !== ref) return `${name} (${ref})`;
  return name || ref;
}

/**
 * The level box and its geography: { worldSize, toXY(lat, lng) -> [x, y] (level metres, unclamped), corners }.
 * `bounds` as terrainData.bounds (a turned map's frame too).
 */
export function levelFrame(bounds, worldSize) {
  const toXY = (lat, lng) => { const { u, v } = frameUV(bounds, lat, lng); return [(u - 0.5) * worldSize, (0.5 - v) * worldSize]; };
  const c = (u, v) => { const p = frameLatLngAt(bounds, u, v); return [Math.round(p.lat * 1e7) / 1e7, Math.round(p.lng * 1e7) / 1e7]; };
  return { worldSize, toXY, corners: { nw: c(0, 0), ne: c(1, 0), sw: c(0, 1), se: c(1, 1) } };
}

// Liang-Barsky: the part of segment a-b inside box [x0, y0, x1, y1], as [t0, t1] or null
function clipSeg(ax, ay, bx, by, box) {
  let t0 = 0; let t1 = 1; const dx = bx - ax; const dy = by - ay;
  const p = [-dx, dx, -dy, dy]; const qv = [ax - box[0], box[2] - ax, ay - box[1], box[3] - ay];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (qv[i] < 0) return null; continue; }
    const r = qv[i] / p[i];
    if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [t0, t1];
}

/** A polyline [[x, y, z?], ...] cut to the box: the runs inside it, each [[x, y, z], ...] (2 points or more). */
export function clipPolyline(points, box) {
  const runs = []; let cur = null;
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * t];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]; const b = points[i + 1];
    const c = clipSeg(a[0], a[1], b[0], b[1], box);
    if (!c) { if (cur) { runs.push(cur); cur = null; } continue; }
    const pa = c[0] === 0 ? [a[0], a[1], a[2] ?? 0] : lerp(a, b, c[0]);
    const pb = c[1] === 1 ? [b[0], b[1], b[2] ?? 0] : lerp(a, b, c[1]);
    if (!cur) cur = [pa];
    cur.push(pb);
    if (c[1] < 1) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  return runs.filter((r) => r.length >= 2);
}

/**
 * Heights for the route's points from the level's drivable DecalRoads: a lookup (x, y, tags) -> z or null. Within
 * `radius` m, a bridge takes the highest road, a tunnel the lowest, any other the one nearest the ground (`groundAt`).
 */
export function decalHeightLookup(decalRoads, groundAt = () => null, { cell = 16, radius = 4 } = {}) {
  const grid = new Map();
  for (const d of decalRoads || []) {
    if (!(Number(d?.drivability) > 0) || !Array.isArray(d.nodes)) continue;
    for (const n of d.nodes) {
      const k = `${Math.floor(n[0] / cell)},${Math.floor(n[1] / cell)}`;
      let list = grid.get(k); if (!list) grid.set(k, (list = []));
      list.push(n[0], n[1], n[2]);
    }
  }
  return (x, y, tags = {}) => {
    const gx = Math.floor(x / cell); const gy = Math.floor(y / cell); const r2 = radius * radius;
    const zs = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = grid.get(`${gx + i},${gy + j}`); if (!list) continue;
      for (let k = 0; k < list.length; k += 3) { const dx = list[k] - x; const dy = list[k + 1] - y; if (dx * dx + dy * dy <= r2) zs.push(list[k + 2]); }
    }
    if (!zs.length) return null;
    const bridge = tags.bridge && tags.bridge !== 'no'; const tunnel = tags.tunnel && tags.tunnel !== 'no';
    if (bridge) return Math.max(...zs);
    if (tunnel) return Math.min(...zs);
    const g = groundAt(x, y);
    if (!Number.isFinite(g)) return zs[0];
    return zs.reduce((best, z) => (Math.abs(z - g) < Math.abs(best - g) ? z : best), zs[0]);
  };
}

const PLACE_KINDS = ['street', 'fuel', 'charging', 'bus_stop', 'place', 'building'];
export { PLACE_KINDS };

/**
 * One export's share of the level map. `features`: the OSM features (lat/lng); `frame` from levelFrame; `core`: the
 * box [x0, y0, x1, y1] this export owns (the whole level, or a chunk's core); `heightAt(x, y, tags)` the road height or
 * null; `groundAt(x, y)` the terrain height. Returns { core, roads: [{ c, n, p: [[x, y], ...] }], segs: [{ p: [[x, y, z]],
 * kmh, oneway, priv, c, n }], places: [[kind, name, x, y]], stats }.
 */
export function buildLevelMapPart(features, frame, core, { heightAt = () => null, groundAt = () => 0 } = {}) {
  const roads = []; const segs = []; const places = [];
  const stats = { roads: 0, drawn: 0, routed: 0, cut: 0, outside: 0, places: {} };
  const toPts = (g) => g.map((p) => frame.toXY(p.lat, p.lng));
  const inCore = (x, y) => x >= core[0] && x <= core[2] && y >= core[1] && y <= core[3];
  const addPlace = (kind, name, x, y) => {
    if (!name || !inCore(x, y)) return;
    places.push([kind, name, Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    stats.places[kind] = (stats.places[kind] || 0) + 1;
  };
  const middle = (pts) => { const p = pts[Math.floor(pts.length / 2)]; return p; };
  const centroid = (pts) => { let x = 0; let y = 0; for (const p of pts) { x += p[0]; y += p[1]; } return [x / pts.length, y / pts.length]; };
  for (const f of features || []) {
    const g = f?.geometry;
    if (!Array.isArray(g) || !g.length) continue;
    const tags = f.tags || {};
    if (f.type === 'road' || f.type === 'railway') {
      if (g.length < 2) continue;
      stats.roads++;
      const cls = f.type === 'railway' ? 'rail' : mapClassOf(tags);
      if (!cls) continue;
      const pts = toPts(g);
      const runs = clipPolyline(pts, core);
      if (!runs.length) { stats.outside++; continue; }
      if (runs.length > 1 || runs[0].length !== pts.length) stats.cut++;
      const name = f.type === 'railway' ? String(tags.name || '') : roadLabel(tags);
      for (const r of runs) roads.push({ c: cls, n: name, p: r.map((p) => [p[0], p[1]]) });
      stats.drawn++;
      if (f.type === 'road') {
        const rt = routingOf(tags);
        if (rt) {
          for (const r of runs) {
            const p3 = r.map(([x, y]) => { const z = heightAt(x, y, tags); return [x, y, Number.isFinite(z) ? z : (groundAt(x, y) ?? 0)]; });
            segs.push({ p: rt.oneway === -1 ? p3.reverse() : p3, kmh: rt.kmh, oneway: rt.oneway !== 0, priv: rt.private, c: cls, n: name });
          }
          stats.routed++;
          // (each run's middle; finishLevelMap keeps one per name and 400 m, so a long road is found where it is)
          if (name) for (const r of runs) addPlace('street', name, ...middle(r));
        }
      }
      continue;
    }
    if (f.type === 'fuel_station') {
      const [x, y] = g.length > 2 ? centroid(toPts(g)) : toPts(g)[0];
      const charging = tags.amenity === 'charging_station';
      addPlace(charging ? 'charging' : 'fuel', String(tags.name || tags.brand || tags.operator || (charging ? 'Charging' : 'Fuel')).trim(), x, y);
      continue;
    }
    if (f.type === 'tag_object' && tags.highway === 'bus_stop') {
      const [x, y] = toPts(g)[0];
      const label = [String(tags.name || '').trim(), String(tags.ref || '').trim()].filter(Boolean).join(' · ');
      addPlace('bus_stop', label || 'Bus stop', x, y);
      continue;
    }
    if (f.type === 'business' || (f.type === 'building' && tags.name)) {
      const pts = toPts(g); const [x, y] = pts.length > 2 ? centroid(pts) : pts[0];
      addPlace(f.type === 'building' ? 'building' : 'place', String(tags.name || '').trim(), x, y);
    }
  }
  stats.placesAll = places.length;
  return { core, roads, segs, places, stats };
}

// ---- the level's files from its parts ---------------------------------------------------------------------------

const key = (x, y) => `${q(x)},${q(y)}`;

/**
 * The level map's files from its parts (each moved by its offset: { part, dx, dy, dz }). `header` goes into map.json
 * (level, corners, pictures ...). Returns { map, roads, graph, places, log: [lines] }: plain objects for JSON.
 */
export function finishLevelMap(parts, header = {}) {
  const log = [];
  // roads.json: names indexed, lines quantised
  const names = []; const nameIx = new Map();
  const nameOf = (n) => { if (!n) return -1; let i = nameIx.get(n); if (i === undefined) { i = names.length; names.push(n); nameIx.set(n, i); } return i; };
  const lines = [];
  for (const { part, dx = 0, dy = 0 } of parts) {
    for (const r of part.roads) {
      const flat = [MAP_CLASSES.indexOf(r.c), nameOf(r.n)];
      for (const [x, y] of r.p) flat.push(q(x + dx), q(y + dy));
      lines.push(flat);
    }
  }
  // graph: every point a node by its place (0.1 m), so ways sharing a node (and pieces cut at a chunk's seam) join
  const nodeIx = new Map(); const nx = []; const ny = []; const nz = []; const deg = [];
  const nodeAt = (x, y, z) => {
    const k = key(x, y); let i = nodeIx.get(k);
    if (i === undefined) { i = nx.length; nodeIx.set(k, i); nx.push(x); ny.push(y); nz.push(z); deg.push(0); }
    return i;
  };
  // raw links between consecutive points: [a, b, kmh, oneway, priv, cls, name]
  const raw = [];
  for (const { part, dx = 0, dy = 0, dz = 0 } of parts) {
    for (const s of part.segs) {
      let prev = -1;
      for (const [x, y, z] of s.p) {
        const i = nodeAt(x + dx, y + dy, z + dz);
        if (prev >= 0 && prev !== i) { raw.push([prev, i, s.kmh, s.oneway ? 1 : 0, s.priv ? 1 : 0, MAP_CLASSES.indexOf(s.c), nameOf(s.n)]); deg[prev]++; deg[i]++; }
        prev = i;
      }
    }
  }
  // drop a link given twice (one way mapped twice, or a seam point repeated)
  const seen = new Set(); const links = [];
  for (const l of raw) {
    const k = l[3] ? `${l[0]}>${l[1]}` : (l[0] < l[1] ? `${l[0]}-${l[1]}` : `${l[1]}-${l[0]}`);
    if (seen.has(k)) { deg[l[0]]--; deg[l[1]]--; continue; }
    seen.add(k); links.push(l);
  }
  // contract: a node is kept when it ends a road, joins three or more links, or the road's facts change there
  const adj = Array.from({ length: nx.length }, () => []);
  links.forEach((l, i) => { adj[l[0]].push(i); adj[l[1]].push(i); });
  const same = (a, b) => a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[6] === b[6];
  const keep = new Uint8Array(nx.length);
  for (let i = 0; i < nx.length; i++) {
    const e = adj[i];
    if (e.length !== 2) { keep[i] = 1; continue; }
    const a = links[e[0]]; const b = links[e[1]];
    // (a one-way chain passes through only head to tail)
    if (!same(a, b) || (a[3] && !((a[1] === i && b[0] === i) || (b[1] === i && a[0] === i)))) keep[i] = 1;
  }
  const used = new Uint8Array(links.length);
  const outIx = new Map(); const nodes = []; const edges = []; const geom = [];
  const out = (i) => { let o = outIx.get(i); if (o === undefined) { o = nodes.length / 3; outIx.set(i, o); nodes.push(q(nx[i]), q(ny[i]), q(nz[i])); } return o; };
  const walk = (start, li) => {
    // follow from kept node `start` along link li until the next kept node
    const facts = links[li];
    let at = start; let cur = li; const mid = []; let len = 0;
    for (;;) {
      used[cur] = 1;
      const l = links[cur]; const next = l[0] === at ? l[1] : l[0];
      len += Math.hypot(nx[next] - nx[at], ny[next] - ny[at], nz[next] - nz[at]);
      at = next;
      if (keep[at]) break;
      mid.push(q(nx[at]), q(ny[at]), q(nz[at]));
      const e = adj[at]; cur = e[0] === cur ? e[1] : e[0];
      if (used[cur]) break;
    }
    // (a one-way chain walked against its direction: turned round, so a -> b is the way it is driven)
    let a = start; let b = at; let pts = mid;
    if (facts[3] && facts[0] !== start) {
      a = at; b = start; const rev = [];
      for (let k = mid.length - 3; k >= 0; k -= 3) rev.push(mid[k], mid[k + 1], mid[k + 2]);
      pts = rev;
    }
    const time = (len / (facts[2] / 3.6)) * (facts[4] ? PRIVATE_COST : 1);
    edges.push(out(a), out(b), Math.max(1, Math.round(len * DM)), Math.max(1, Math.round(time * 10)), (facts[3] ? FLAG_ONEWAY : 0) | (facts[4] ? FLAG_PRIVATE : 0), facts[5], facts[6]);
    geom.push(pts);
  };
  for (let i = 0; i < nx.length; i++) if (keep[i]) for (const li of adj[i]) if (!used[li]) walk(i, li);
  // (a closed loop with no kept node: a roundabout on its own; walked from its first node)
  for (let li = 0; li < links.length; li++) if (!used[li]) { keep[links[li][0]] = 1; walk(links[li][0], li); }
  // places: one per kind, name and 400 m (the same street cut into many ways, or by chunks)
  const placeSeen = new Set(); const places = [];
  for (const { part, dx = 0, dy = 0 } of parts) {
    for (const [kind, name, x, y] of part.places) {
      const k = `${kind}|${name}|${Math.round((x + dx) / 400)},${Math.round((y + dy) / 400)}`;
      if (placeSeen.has(k)) continue;
      placeSeen.add(k); places.push([kind, name, Math.round((x + dx) * 10) / 10, Math.round((y + dy) * 10) / 10]);
    }
  }
  const edgeCount = edges.length / 7;
  const counts = { lines: lines.length, names: names.length, nodes: nodes.length / 3, edges: edgeCount, places: places.length, rawLinks: raw.length, duplicateLinks: raw.length - links.length };
  log.push(`map data: ${counts.lines} road/railway line(s) to draw, ${counts.names} name(s); routing graph ${counts.edges} edge(s) between ${counts.nodes} node(s), contracted from ${links.length} link(s) (${counts.duplicateLinks} given twice dropped); ${counts.places} place(s) to search`);
  return {
    map: { ...header, version: LEVEL_MAP_VERSION, counts },
    roads: { version: LEVEL_MAP_VERSION, classes: MAP_CLASSES, names, lines },
    graph: { version: LEVEL_MAP_VERSION, classes: MAP_CLASSES, names, nodes, edges, geom },
    places: { version: LEVEL_MAP_VERSION, kinds: PLACE_KINDS, places },
    log,
  };
}

// ---- the picture pyramid's layout ---------------------------------------------------------------------------------

export const MAP_TILE_PX = 256;

/** The levels of a size x size picture in 256 px tiles: [{ z, px, tiles }] from z 0 (full size) to one tile. */
export function pyramidLevels(size, tile = MAP_TILE_PX) {
  const out = [];
  let px = size; let z = 0;
  for (;;) {
    const n = Math.ceil(px / tile);
    out.push({ z, px, tiles: n });
    if (n <= 1) break;
    px = Math.ceil(px / 2); z++;
  }
  return out;
}
