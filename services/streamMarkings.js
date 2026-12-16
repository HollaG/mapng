// Ground paint and asphalt. The virtual road graph still consumes the original drivable records.
// Reference: BeamNG.Earth server/roadmesh.py (draped ribbons, distance-based UVs).
import { compileMarkings } from './streamCdae.js';
import { drapeHeight } from './terrainLookup.js';
import { asphaltMaterials, asphaltParts } from './streamAsphalt.js';

const TILE = 256;
const paints = new Set([
  'm_line_white', 'm_line_white_discontinue', 'm_line_yellow', 'm_line_yellow_double',
  'm_line_yellow_discontinue', 'italy_road_markings_zebra', 'road_chevrons', 'gutter1',
  'm_road_asphalt_edge_grass', 'm_road_edge_dirt', 'm_road_edge_dirt_grass',
]);

/** Keep the terrain cells on disk for a desktop merge. A road can cross several chunk boundaries. */
export function markingGround({ W, H, mpp, cellPx, scratch, decode }) {
  const refs = new Map();
  const cache = new Map();
  const disk = scratch?.readBytes ? scratch : null;
  function sample(i, j) {
    const gy = H - 1 - j;
    if (i < 0 || i >= W || gy < 0 || gy >= H) return NaN;
    const key = Math.floor(i / cellPx) + '_' + Math.floor(gy / cellPx);
    let cell = cache.get(key);
    if (!cell) {
      const ref = refs.get(key);
      if (!ref) return NaN;
      cell = decode(disk ? disk.readBytes(ref) : ref);
      if (cache.size >= 48) cache.delete(cache.keys().next().value);
      cache.set(key, cell);
    }
    const offset = (cellPx - 1 - gy % cellPx) * cellPx + i % cellPx;
    return cell.layers[offset] === 255 ? NaN : cell.heightAt(offset);
  }
  return {
    W, H, mpp, sample,
    add(key, bytes) { refs.set(key, disk ? disk.append('paint heights', bytes) : bytes); },
    clear() { disk?.remove('paint heights'); refs.clear(); cache.clear(); },
    at(x, y) {
      const gx = x / mpp + W / 2; const gy = y / mpp + H / 2;
      const i = Math.floor(gx); const j = Math.floor(gy);
      return drapeHeight(sample(i, j), sample(i + 1, j), sample(i, j + 1), sample(i + 1, j + 1), gx - i, gy - j);
    },
  };
}

/** Join deck assets and placements in either ZIP order. Only translated MapNG decks qualify.
 * Index top triangles in 16 m bins so a sample only visits the nearby part of a long span. */
export function markingDecks() {
  const meshes = new Map(), origins = new Map(), bins = new Map();
  const cell = v => Math.floor(v / 16);
  return {
    mesh(path, positions, indices) {
      const key = path.toLowerCase();
      if (!meshes.has(key)) meshes.set(key, []);
      meshes.get(key).push({ positions, indices });
    },
    place(o) {
      if (!o.position || o.rotationMatrix || o.scale) return;
      origins.set(o.shapeName.replace(/^\/+/, '').toLowerCase(), o.position);
    },
    index() {
      for (const [path, origin] of origins) {
        for (const { positions: p, indices } of meshes.get(path) || []) {
          for (let i = 0; i < indices.length; i += 3) {
            const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
            const x = p[a] + origin[0], y = p[a + 1] + origin[1], z = p[a + 2] + origin[2];
            const bx = p[b] - p[a], by = p[b + 1] - p[a + 1];
            const cx = p[c] - p[a], cy = p[c + 1] - p[a + 1];
            const det = bx * cy - by * cx;
            if (det < 1e-7) continue; // vertical skirts and downward faces
            const tri = { x, y, z, bx, by, cx, cy, det, bz: p[b + 2] - p[a + 2], cz: p[c + 2] - p[a + 2] };
            for (let u = cell(x + Math.min(0, bx, cx)); u <= cell(x + Math.max(0, bx, cx)); u++) {
              for (let v = cell(y + Math.min(0, by, cy)); v <= cell(y + Math.max(0, by, cy)); v++) {
                const key = u + '_' + v;
                if (!bins.has(key)) bins.set(key, []);
                bins.get(key).push(tri);
              }
            }
          }
        }
      }
      meshes.clear(); origins.clear();
    },
    at(x, y, expected) {
      let best = NaN, gap = 0.35;
      for (const t of bins.get(cell(x) + '_' + cell(y)) || []) {
        const dx = x - t.x, dy = y - t.y;
        const u = (dx * t.cy - dy * t.cx) / t.det, v = (dy * t.bx - dx * t.by) / t.det;
        if (u < -1e-6 || v < -1e-6 || u + v > 1.000001) continue;
        const z = t.z + u * t.bz + v * t.cz;
        const error = Math.abs(z - expected);
        if (error < gap) { best = z; gap = error; }
      }
      return best;
    },
    clear() { bins.clear(); },
  };
}

// Check both triangle centres and the shared diagonal against the terrain. Refine
// only where the slope changes. A sharp cross-slope can still need a real decal.
function fits(a, b, ground) {
  const lx = b[0] - a[0]; const ly = b[1] - a[1];
  const rx = b[3] - a[3]; const ry = b[4] - a[4];
  if ((a[3] - a[0]) * ly <= (a[4] - a[1]) * lx ||
      (b[3] - b[0]) * ry <= (b[4] - b[1]) * rx) return false;
  const x = a[3] + b[0]; const y = a[4] + b[1]; const z = a[5] + b[2];
  const left = (z + a[2]) / 3 - ground.at((x + a[0]) / 3, (y + a[1]) / 3, (z + a[2]) / 3);
  const right = (z + b[5]) / 3 - ground.at((x + b[3]) / 3, (y + b[4]) / 3, (z + b[5]) / 3);
  const mid = z / 2 - ground.at(x / 2, y / 2, z / 2);
  return Math.min(left, right, mid) > 0.004 && Math.max(left, right, mid) < 0.045;
}

// Intersect neighbouring offsets for a continuous strip through bends. Tight reversals
// and holes keep their original decal, so a failed strip never removes part of a line.
function ribbon(o, ground, step, asphalt = false) {
  const nodes = o.nodes;
  if (!nodes || nodes.length < 2 || !(o.textureLength > 0)) return null;
  const edges = [];
  for (let i = 1; i < nodes.length; i++) {
    const dx = nodes[i][0] - nodes[i - 1][0]; const dy = nodes[i][1] - nodes[i - 1][1];
    const len = Math.hypot(dx, dy);
    if (!(len > 0.001)) return null;
    edges.push({ x: -dy / len, y: dx / len, len });
  }
  const lift = o.material.startsWith('m_road_') ? 0.012 : o.material === 'gutter1' ? 0.016 : 0.02;
  const strips = [];
  let previous, strip, distance = 0;
  function extend(row, depth) {
    if (previous && !asphalt && !fits(previous, row, ground)) {
      if (depth === 5) return false;
      const mid = row.map((value, k) => (previous[k] + value) / 2);
      mid[2] = ground.at(mid[0], mid[1], mid[2]) + lift;
      mid[5] = ground.at(mid[3], mid[4], mid[5]) + lift;
      return extend(mid, depth + 1) && extend(row, depth + 1);
    }
    if (previous) {
      const tx = Math.floor((row[0] + row[3] + previous[0] + previous[3]) / (4 * TILE));
      const ty = Math.floor((row[1] + row[4] + previous[1] + previous[4]) / (4 * TILE));
      if (!strip || strip.tx !== tx || strip.ty !== ty) {
        strip = { tx, ty, material: o.material, rows: [previous] };
        strips.push(strip);
      }
      strip.rows.push(row);
    }
    previous = row;
    return true;
  }
  let last;
  for (let i = 0; i < nodes.length; i++) {
    const [x, y, , width] = nodes[i];
    const a = edges[i - 1] || edges[0]; const b = edges[i] || a;
    const denom = 1 + a.x * b.x + a.y * b.y;
    if (denom < 0.5 || !(width > 0)) return null;
    const dx = (a.x + b.x) * width / (2 * denom);
    const dy = (a.y + b.y) * width / (2 * denom);
    const end = [x + dx, y + dy, x - dx, y - dy];
    const steps = i ? Math.ceil(a.len / step) : 1;
    for (let j = 1; j <= steps; j++) {
      const t = j / steps;
      const [lx, ly, rx, ry] = j === steps ? end : end.map((v, k) => last[k] + (v - last[k]) * t);
      const hint = o.overObjects && i ? nodes[i - 1][2] * (1 - t) + nodes[i][2] * t : nodes[i][2];
      const lz = ground.at(lx, ly, hint) + lift; const rz = ground.at(rx, ry, hint) + lift;
      if (!Number.isFinite(lz + rz)) return null;
      const v = (distance + (i ? a.len * t : 0)) / o.textureLength;
      const row = [lx, ly, lz, rx, ry, rz, v];
      if (asphalt) {
        // A hole inside a wide road also needs the original projected decal.
        for (let k = 1; k * ground.mpp < width; k++) {
          const u = k * ground.mpp / width;
          if (!Number.isFinite(ground.at(lx + (rx - lx) * u, ly + (ry - ly) * u))) return null;
        }
      }
      if (asphalt && previous) {
        // A tight inside bend can fold the quad. Keep the original projection there.
        const ex = previous[3] - previous[0]; const ey = previous[4] - previous[1];
        if (ex * (ly - previous[1]) <= ey * (lx - previous[0]) ||
            ex * (ry - previous[4]) <= ey * (rx - previous[3])) return null;
      }
      if (!extend(row, 0)) return null;
    }
    if (i) distance += a.len;
    last = end;
  }
  return strips;
}

function encode(strips, nv) {
  const position = new Float32Array(nv * 3); const uv = new Float32Array(nv * 2);
  const groups = new Map();
  let vertex = 0;
  for (const { rows, material, tx, ty } of strips) {
    if (!groups.has(material)) groups.set(material, []);
    const indices = groups.get(material);
    for (let i = 0; i < rows.length; i++) {
      const [lx, ly, lz, rx, ry, rz, v] = rows[i];
      position.set([lx - tx * TILE, ly - ty * TILE, lz, rx - tx * TILE, ry - ty * TILE, rz], vertex * 3);
      uv.set([0, 1 - v, 1, 1 - v], vertex * 2);
      if (i) indices.push(vertex - 2, vertex - 1, vertex, vertex, vertex - 1, vertex + 1);
      vertex += 2;
    }
  }
  return compileMarkings(position, uv, Array.from(groups, ([material, indices]) => ({ material, indices, count: indices.length })));
}

/** The projected surface renders above mesh paint. Omit it only over asphalt decks.
 * Keep the original nodes on either side and leave a long or ambiguous span live. */
function asphaltApproaches(nodes, decks) {
  const runs = [];
  let start = 0;
  for (let i = 1; i < nodes.length; i++) {
    const [x, y, z] = nodes[i - 1];
    const [x1, y1, z1] = nodes[i];
    if (Math.hypot(x1 - x, y1 - y) > 4) continue;
    if (!Number.isFinite(decks.at((x + x1) / 2, (y + y1) / 2, (z + z1) / 2))) continue;
    if (i - start >= 2) runs.push(nodes.slice(start, i));
    start = i;
  }
  if (!start) return null;
  if (nodes.length - start >= 2) runs.push(nodes.slice(start));
  return runs;
}

/**
 * Bake a deck end only if it shortens a live line without multiplying decals.
 * Retain the original start for dashed lines so BeamNG keeps its dash phase.
 */
export function deckEnd(o, decks, step) {
  const nodes = o.nodes;
  if (!nodes || nodes.length < 3 || !(o.textureLength > 0)) return null;
  const distances = [0];
  for (let i = 1; i < nodes.length; i++) {
    const [x,y] = nodes[i];
    distances.push(distances[i-1] + Math.hypot(x - nodes[i-1][0], y - nodes[i-1][1]));
  }
  const onDeck = ([x,y,z]) => Number.isFinite(decks.at(x,y,z));
  for (const suffix of [true, false]) {
    if (!suffix && o.material.includes('discontinue')) continue;
    let i = suffix ? nodes.length - 1 : 0;
    if (!onDeck(nodes[i])) continue;
    const dir = suffix ? -1 : 1;
    while (nodes[i + dir] && onDeck(nodes[i + dir])) i += dir;
    if (!i || i === nodes.length - 1) continue;
    const first = suffix ? i : 0, last = suffix ? nodes.length - 1 : i;
    if (distances[last] - distances[first] < 8) continue;
    const strips = ribbon({ ...o, nodes: nodes.slice(first, last + 1) }, decks, step);
    if (!strips) continue;
    // Adjacent tiles share the same seam row. Shift its UV only once.
    const seen = new Set();
    for (const strip of strips) for (const row of strip.rows) {
      if (!seen.has(row)) row[6] += distances[first] / o.textureLength;
      seen.add(row);
    }
    const live = suffix ? nodes.slice(0, i + 1) : nodes.slice(i);
    return { strips, live: { ...o, nodes: live, position: live[0].slice(0, 3), __b: undefined } };
  }
  return null;
}

/**
 * Replace complete ground strips. Stage rows by tile, retaining the
 * shared edge and the texture distance across tile and 16-bit mesh splits.
 */
export async function* bakeMarkings(lines, { ground, decks, mpp, base, put, log, scratch, stage, flush }) {
  const tiles = new Map();
  const asphaltTiles = new Map();
  let surfaces = 0; let navOnly = 0; let keptAsphalt = 0; let parts = 0;
  let baked = 0; let fallback = 0; let protectedCount = 0; let written = 0;
  let deckLines = 0, missedDecks = 0, partial = 0;
  let deckSurfaces = 0, approaches = 0;
  for await (const line of lines) {
    const o = JSON.parse(line);
    if (decks && o.class === 'DecalRoad' && o.overObjects && !o.looped && !o.__navOnly &&
        o.material === 'road_asphalt_2lane' && o.nodes?.length > 1) {
      const runs = asphaltApproaches(o.nodes, decks);
      if (runs) {
        deckSurfaces++;
        if (o.drivability > 0) { navOnly++; yield { ...o, __navOnly: true }; }
        for (const nodes of runs) {
          approaches++;
          yield { ...o, name: o.name + '_approach' + approaches, persistentId: undefined,
            nodes, position: nodes[0].slice(0, 3), drivability: -1, __b: undefined };
        }
        continue;
      }
    }
    if (o.class === 'DecalRoad' && !o.overObjects && !o.looped && !o.__navOnly) {
      if (o.material === 'road_invisible' && o.drivability > 0) {
        navOnly++;
        yield { ...o, __navOnly: true };
        continue;
      }
      if (o.material === 'road_asphalt_2lane') {
        const sections = ribbon(o, ground, Math.min(mpp * 2, 8), true);
        if (!sections) { keptAsphalt++; yield o; continue; }
        for (const strip of sections) {
          const key = strip.tx + '_' + strip.ty;
          if (!asphaltTiles.has(key)) asphaltTiles.set(key, []);
          if (scratch) stage('asphalt ' + key, JSON.stringify(strip));
          else asphaltTiles.get(key).push(strip);
        }
        surfaces++;
        if (o.drivability > 0) { navOnly++; yield { ...o, __navOnly: true }; }
        continue;
      }
    }
    if (o.class !== 'DecalRoad' || !paints.has(o.material)) { yield o; continue; }
    const deckLine = o.overObjects && decks && o.material.startsWith('m_line_');
    if ((o.overObjects && !deckLine) || o.drivability > 0 || o.looped || o.__navOnly) { protectedCount++; yield o; continue; }
    let strips = ribbon(o, deckLine ? decks : ground, Math.min(mpp, 2));
    if (!strips && deckLine) {
      const split = deckEnd(o, decks, Math.min(mpp, 2));
      if (split) {
        partial++;
        yield split.live;
        strips = split.strips;
      }
    }
    if (!strips) {
      if (deckLine) missedDecks++; else fallback++;
      yield o;
      continue;
    }
    if (deckLine) deckLines++; else baked++;
    for (const strip of strips) {
      const key = strip.tx + '_' + strip.ty;
      if (!tiles.has(key)) tiles.set(key, []);
      if (scratch) stage('paint ' + key, JSON.stringify(strip));
      else tiles.get(key).push(strip);
    }
  }
  decks?.clear();
  log(`stream: replaced deck portions of ${deckSurfaces} projected asphalt roads with textured tops, kept ${approaches} live approach sections`);
  log(`stream: baked ${deckLines} projected lane lines on bridge decks (including ${partial} partial ends), kept ${missedDecks} live where the complete strip did not fit`);
  if (asphaltTiles.size) await put(base + '/asphalt/main.materials.json', JSON.stringify(asphaltMaterials));
  for (const [key, memory] of asphaltTiles) {
    const file = 'asphalt ' + key;
    if (scratch) flush(file);
    async function* records() {
      for await (const record of scratch ? scratch.lines(file) : memory) yield scratch ? JSON.parse(record) : record;
    }
    const position = key.split('_').map(n => Number(n) * TILE);
    position.push(0);
    let part = 0;
    for await (const { data, bounds } of asphaltParts(records(), ground, position[0], position[1])) {
      const name = 'asphalt_' + key + '_' + part++;
      const path = base + '/asphalt/' + name + '.cdae';
      await put(path, data);
      parts++;
      yield { name, class: 'TSStatic', shapeName: '/' + path, position,
        collisionType: 'None', decalType: 'None', castShadows: false, useInstanceRenderData: true,
        __k: 'road', __b: bounds.map((v, i) => v + position[i % 3]) };
    }
    if (scratch) scratch.remove(file);
  }
  log(`stream: ${surfaces} asphalt decals baked into ${parts} opaque meshes. Kept ${keptAsphalt} terrain or bend fallbacks. ${navOnly} roads used only for navigation.`);
  ground.clear();
  for (const [key, memory] of tiles) {
    const file = 'paint ' + key;
    if (scratch) flush(file);
    let part = 0; let batch = []; let nv = 0;
    async function write() {
      const { data, bounds } = encode(batch, nv);
      const name = 'markings_' + key + '_' + part++;
      const path = base + '/markings/' + name + '.cdae';
      await put(path, data);
      written++;
      const position = [batch[0].tx * TILE, batch[0].ty * TILE, 0];
      batch = []; nv = 0;
      return { name, class: 'TSStatic', shapeName: '/' + path, position,
        collisionType: 'None', decalType: 'None', castShadows: false, useInstanceRenderData: true,
        __k: 'road', __b: bounds.map((v, i) => v + position[i % 3]) };
    }
    for await (const record of scratch ? scratch.lines(file) : memory) {
      const strip = scratch ? JSON.parse(record) : record;
      for (let start = 0; start < strip.rows.length - 1; start += 32766) {
        const rows = strip.rows.slice(start, start + 32767);
        if (nv + 2 * rows.length > 65535) yield await write();
        batch.push({ ...strip, rows }); nv += 2 * rows.length;
      }
    }
    if (nv) yield await write();
    if (scratch) scratch.remove(file);
  }
  log(`stream: ${baked} ground marking decals baked into ${written} render-only CDAE shapes across ${tiles.size} tiles of 256 m. Kept ${protectedCount} projected, drivable or looped decals and ${fallback} with missing terrain or unsupported geometry.`);
}
