// Render asphalt on the same upper terrain triangles used by terrainLookup.drapeHeight.
// Only the level's own material is opaque. Stock decals still serve raised decks.
import { drapeHeight } from './terrainLookup.js';
import { compileMarkings } from './streamCdae.js';

const name = 'mapng_stream_asphalt';
export const asphaltMaterials = {
  [name]: {
    class: 'Material', name, mapTo: name, version: 1.5, annotation: 'ASPHALT',
    translucent: false, castShadows: false, materialTag0: 'RoadAndPath',
    Stages: [{
      baseColorFactor: [0.837, 0.837, 0.837, 1],
      baseColorMap: '/assets/materials/decalroad/asphalt/road_rubber_sticky/t_road_asphalt1_b.color.png',
      normalMap: '/assets/materials/tileable/road/road_asphalt_light/t_road_asphalt1_nm.normal.png',
      roughnessMap: '/assets/materials/decalroad/asphalt/road_rubber_sticky/t_asphalt1_r.data.png',
      ambientOcclusionMap: '/assets/materials/tileable/road/road_asphalt_light/t_road_asphalt1_ao.data.png',
      detailMap: '/assets/materials/tileable/road/road_asphalt_light/asphalt1_detail.data.png',
      detailScale: [5, 5],
    }, {}, {}, {}],
  },
};

// Clip the convex road section to one half-plane, interpolating both texture
// coordinates at each cut. Coordinates are in terrain squares until emission.
function clip(points, nx, ny, limit) {
  if (!points.length) return points;
  const out = [];
  let prev = points.at(-1);
  let a = nx * prev[0] + ny * prev[1] - limit;
  for (const point of points) {
    const b = nx * point[0] + ny * point[1] - limit;
    if (a * b < 0) {
      const t = a / (a - b);
      out.push(prev.map((v, k) => v + t * (point[k] - v)));
    }
    if (b >= 0) out.push(point);
    prev = point; a = b;
  }
  return out;
}

/** Split along the grid and its higher diagonal so a wide lane follows the
 * cross-slope under the lines. A planar quad across both verges buries paint. */
function* faces(rows, ground) {
  const { W, H, mpp, sample } = ground;
  const point = (r, k) => [r[k] / mpp + W / 2, r[k + 1] / mpp + H / 2, k / 3, 1 - r[6]];
  for (let s = 1; s < rows.length; s++) {
    const a = rows[s - 1]; const b = rows[s];
    const quad = [point(a, 0), point(a, 3), point(b, 3), point(b, 0)];
    const xs = quad.map(p => p[0]); const ys = quad.map(p => p[1]);
    const right = Math.ceil(Math.max(...xs)); const top = Math.ceil(Math.max(...ys));
    for (let i = Math.floor(Math.min(...xs)); i < right; i++) {
      const column = clip(clip(quad, 1, 0, i), -1, 0, -i - 1);
      for (let j = Math.floor(Math.min(...ys)); j < top; j++) {
        const square = clip(clip(column, 0, 1, j), 0, -1, -j - 1);
        if (square.length < 3) continue;
        const sw = sample(i, j); const ne = sample(i + 1, j + 1);
        const se = sample(i + 1, j); const nw = sample(i, j + 1);
        const lo = sw + ne; const hi = se + nw;
        if (!Number.isFinite(lo + hi)) continue;
        const ny = lo >= hi ? -1 : 1;
        const limit = ny === 1 ? i + j + 1 : i - j;
        for (const sign of [-1, 1]) {
          const face = clip(square, sign, sign * ny, sign * limit);
          if (face.length < 3) continue;
          for (const p of face) p[4] = drapeHeight(sw, se, nw, ne, p[0] - i, p[1] - j);
          yield face;
        }
      }
    }
  }
}

/** Compile one material per tile. Keep each part under BeamNG's 16-bit vertex limit. */
export async function* asphaltParts(strips, ground, ox, oy) {
  const { W, H, mpp } = ground;
  let positions = []; let uv = []; let indices = [];
  // Adjacent clipped polygons share their grid cuts. Reuse only identical
  // positions and texture coordinates within one continuous road strip.
  const shared = new Map();
  function vertex([i, j, u, v, z]) {
    const x = Math.fround((i - W / 2) * mpp - ox);
    const y = Math.fround((j - H / 2) * mpp - oy);
    const key = x + ',' + y;
    const old = shared.get(key);
    if (old !== undefined && Math.fround(u) === uv[old * 2] && Math.fround(v) === uv[old * 2 + 1]) return old;
    const index = positions.length / 3;
    shared.set(key, index);
    positions.push(x, y, z + 0.003);
    uv.push(Math.fround(u), Math.fround(v));
    return index;
  }
  function finish() {
    const result = compileMarkings(new Float32Array(positions), new Float32Array(uv),
      [{ material: name, indices, count: indices.length }]);
    positions = []; uv = []; indices = [];
    shared.clear();
    return result;
  }
  for await (const strip of strips) {
    shared.clear();
    for (const face of faces(strip.rows, ground)) {
      if (positions.length / 3 + face.length > 65535 && indices.length) yield finish();
      for (let n = 2; n < face.length; n++) {
        const [x, y] = face[0]; const a = face[n - 1]; const b = face[n];
        if ((a[0] - x) * (b[1] - y) - (a[1] - y) * (b[0] - x) > 1e-8) {
          const i = vertex(face[0]); const j = vertex(a); const k = vertex(b);
          const ax = positions[j * 3] - positions[i * 3]; const ay = positions[j * 3 + 1] - positions[i * 3 + 1];
          const bx = positions[k * 3] - positions[i * 3]; const by = positions[k * 3 + 1] - positions[i * 3 + 1];
          if (ax * by > ay * bx) indices.push(i, j, k);
        }
      }
    }
  }
  if (indices.length) yield finish();
}
