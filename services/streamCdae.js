// BeamNG Cached Collada v31, uncompressed static shapes only.
// https://documentation.beamng.com/modding/file_formats/cdae/
// Layout checked against 0.40.6 caches and TecnaGamer/BeamNG.Earth server/cdae.py.
import { Encoder } from '@msgpack/msgpack';
import { Box3, BufferAttribute, BufferGeometry, Vector3 } from 'three';

const encoder = new Encoder({ forceFloat32: true });
const version = 0x007c001f;
const empty = new Uint8Array();
const identity = '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1';
const requireTile = (ok, why) => { if (!ok) throw new Error(why); };

// Read only the indexed, single-offset, Z-up files produced by ColladaExporter.js.
// A different layout must keep its DAE, including any transforms we cannot bake.
function readTile(text, infrastructure = false) {
  requireTile(text.includes('<up_axis>Z_UP</up_axis>') && !/offset="(?!0")/.test(text), 'unsupported axes or indices');
  for (const [, m] of text.matchAll(/<matrix[^>]*>([^<]+)</g)) requireTile(m === identity, 'transformed node');
  const materials = new Map();
  for (const [, id, name] of text.matchAll(/<material id="([^"]+)" name="([^"]+)"/g)) materials.set(id, name);
  const geometries = new Map();
  for (const [, id, body] of text.matchAll(/<geometry id="([^"]+)"[^>]*>([\s\S]*?)<\/geometry>/g)) geometries.set(id, body);
  const meshes = [];
  for (const [, name, id, bindings] of text.matchAll(/<instance_geometry name="([^"]+)" url="#([^"]+)">([\s\S]*?)<\/instance_geometry>/g)) {
    const match = /^(bld[a-z]+|lite[a-z]+)(\d+)$/.exec(name);
    const collision = name === 'Colmesh-1';
    requireTile(match || collision || name === 'ground_a' || (infrastructure && /^[a-z_]+$/.test(name)), 'unsupported mesh ' + name);
    const body = geometries.get(id);
    requireTile(body && !body.includes('texcoord2'), 'unknown geometry or second UV set');
    const attrs = {};
    for (const [, key, count, values] of body.matchAll(/<float_array id="[^"]+-(\w+)-array" count="(\d+)">([^<]+)</g)) {
      const data = Float32Array.from(values.trim().split(/\s+/), Number);
      requireTile(data.length === +count && data.every(Number.isFinite), 'invalid ' + key);
      attrs[key] = data;
    }
    const nv = attrs.position?.length / 3;
    requireTile(Number.isInteger(nv) && nv > 0 && (infrastructure || nv <= 65535 || match?.[1].startsWith('bld')), 'vertex count ' + nv);
    requireTile(collision || (attrs.normal?.length === nv * 3 && attrs.texcoord?.length === nv * 2), 'missing normals or UVs');
    requireTile(!attrs.color || attrs.color.length === nv * 3, 'unexpected vertex colors');
    const symbols = new Map();
    for (const [, symbol, target] of bindings.matchAll(/<instance_material symbol="([^"]+)" target="#([^"]+)"/g)) {
      symbols.set(symbol, materials.get(target));
    }
    const groups = [];
    let total = 0;
    for (const [, symbol, count, indices] of body.matchAll(/<triangles material="([^"]+)" count="(\d+)">[^]*?<p>([^<]*)<\/p>/g)) {
      if (!+count) continue;
      const material = symbols.get(symbol);
      requireTile(material && !material.includes('&'), 'unresolved material');
      groups.push({ material, indices, count: +count * 3 });
      total += +count * 3;
    }
    requireTile(total > 0 && groups.length === (body.match(/<triangles /g) || []).length, 'unsupported triangle groups');
    meshes.push({ name: match ? match[1] : collision ? 'Colmesh' : name,
      size: match ? +match[2] : collision ? -1 : 2, attrs, nv, groups, total });
  }
  // With cloneLite off, a building can have just its close detail.
  const closeOnly = !infrastructure && meshes.length > 0 &&
    meshes.every(m => /^bld[a-z]+$/.test(m.name) && m.size === meshes[0].size && m.size > 2);
  requireTile(closeOnly || (meshes.some(m => m.size === 2) && meshes.some(m => m.size === -1)),
    'missing visible or collision mesh');
  return meshes;
}

// MessagePack scalar stream with raw little-endian vectors. The vector stride
// is part of the format even for absent animation channels and empty meshes.
function stream() {
  const parts = [];
  function put(...values) {
    for (const value of values) parts.push(encoder.encode(value));
  }
  function vector(stride, data = empty) {
    put(data.byteLength / stride, stride, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return { put, vector, parts };
}

function boundsOf(box) {
  const bounds = [...box.min.toArray(), ...box.max.toArray()];
  const center = [0, 1, 2].map(i => (bounds[i] + bounds[i + 3]) / 2);
  return { bounds, center };
}

// BeamNG weights each adjoining face equally for position-only collision meshes.
function collisionNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  const a = new Vector3(); const b = new Vector3(); const c = new Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    a.fromArray(positions, indices[i] * 3);
    b.fromArray(positions, indices[i + 1] * 3).sub(a);
    c.fromArray(positions, indices[i + 2] * 3).sub(a);
    b.cross(c).normalize();
    for (let j = i; j < i + 3; j++) {
      const k = indices[j] * 3;
      normals[k] += b.x; normals[k + 1] += b.y; normals[k + 2] += b.z;
    }
  }
  for (let i = 0; i < normals.length; i += 3) a.fromArray(normals, i).normalize().toArray(normals, i);
  return normals;
}

/** Convert one material-grouped mesh to TSShape winding, UVs and draw primitives. */
function writeMesh(out, mesh, materials, box) {
  const { attrs, nv, groups, total } = mesh;
  const indices = new Uint32Array(total);
  const primitives = new Uint32Array(groups.length * 3);
  let offset = 0;
  for (const [i, g] of groups.entries()) {
    const values = typeof g.indices === 'string' ? g.indices.trim().split(/\s+/) : g.indices;
    requireTile(values.length === g.count, 'triangle count mismatch');
    primitives.set([offset, g.count, 0x20000000 | materials.length], i * 3);
    materials.push(g.material);
    for (let j = 0; j < values.length; j++) {
      const index = +values[j];
      requireTile(Number.isInteger(index) && index >= 0 && index < nv, 'invalid vertex index');
      indices[offset++] = index;
    }
  }
  const geo = new BufferGeometry();
  geo.setIndex(new BufferAttribute(indices, 1));
  geo.setAttribute('position', new BufferAttribute(attrs.position, 3));
  geo.setAttribute('normal', new BufferAttribute(attrs.normal || collisionNormals(attrs.position, indices), 3));
  const uv = attrs.texcoord || new Float32Array(nv * 2);
  for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i];
  geo.setAttribute('uv', new BufferAttribute(uv, 2));
  geo.computeTangents();
  const tangent = geo.attributes.tangent.array;
  for (let i = 0; i < tangent.length; i += 4) {
    if (!tangent[i] && !tangent[i + 1] && !tangent[i + 2]) tangent[i + 2] = 1;
  }
  // The engine uses clockwise triangles. Normals use the source winding.
  for (let i = 0; i < total; i += 3) {
    const a = indices[i]; indices[i] = indices[i + 2]; indices[i + 2] = a;
  }
  const colors = attrs.color ? new Uint8ClampedArray(nv * 4) : empty;
  if (attrs.color) {
    for (let i = 0; i < nv; i++) {
      for (let j = 0; j < 3; j++) colors[i * 4 + j] = Math.trunc(attrs.color[i * 3 + j] * 255);
      colors[i * 4 + 3] = 255;
    }
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  box.union(geo.boundingBox);
  const { bounds, center } = boundsOf(geo.boundingBox);
  out.put(0, 1, 1, -1, bounds, center, geo.boundingSphere.radius);
  out.vector(12, attrs.position);
  out.vector(8, uv);
  out.vector(8);
  out.vector(4, colors);
  out.vector(12, geo.attributes.normal.array);
  out.vector(1);
  out.vector(12, primitives);
  out.vector(4, indices);
  out.vector(16, tangent);
  out.put(nv, 0);
}

/**
 * Compile a MapNG tile at merge time, after its material names are final.
 * Each object has null slots up to its own detail, so the lite building
 * replaces the full one and collision never appears in a visible detail.
 */
export function compileTile(text) {
  // Native caches keep every draw within one 64K vertex window, even with 32-bit indices.
  const meshes = readTile(text);
  if (meshes.every(m => m.nv <= 65535)) return encodeShape(meshes);
  const parts = meshes.flatMap(m => m.nv > 65535 ? splitBuildingMesh(m) : [m]);
  const tile = encodeShape(parts);
  tile.splitMeshes = parts.filter(m => m.size > 2).length;
  return tile;
}

/**
 * Keep a large facade in one shape so all the pieces switch to the same
 * distant model together. Split only between triangles, in material order.
 */
function splitBuildingMesh(mesh) {
  const parts = [];
  const used = new Set();
  let groups = [];
  function flush() {
    const part = compactMesh(mesh, groups);
    part.name = mesh.name + '_part' + parts.length;
    parts.push(part);
    groups = [];
    used.clear();
  }
  for (const group of mesh.groups) {
    const indices = group.indices.trim().split(/\s+/).map(Number);
    requireTile(indices.length === group.count, 'triangle count mismatch');
    requireTile(indices.every(i => Number.isInteger(i) && i >= 0 && i < mesh.nv), 'invalid vertex index');
    let start = 0;
    for (let i = 0; i < indices.length; i += 3) {
      // Reserve room for all three vertices before accepting the triangle.
      if (used.size + 3 > 65535) {
        if (i > start) groups.push({ material: group.material, indices: indices.slice(start, i) });
        flush();
        start = i;
      }
      used.add(indices[i]).add(indices[i + 1]).add(indices[i + 2]);
    }
    groups.push({ material: group.material, indices: indices.slice(start) });
  }
  flush();
  return parts;
}

// Re-index whole triangles without changing their coordinates, attributes or winding.
function compactMesh(mesh, groups) {
  const remap = new Map();
  let total = 0;
  for (const g of groups) {
    total += g.indices.length;
    g.count = g.indices.length;
    for (let i = 0; i < g.count; i++) {
      const old = g.indices[i];
      if (!remap.has(old)) remap.set(old, remap.size);
      g.indices[i] = remap.get(old);
    }
  }
  const attrs = {};
  for (const [key, data] of Object.entries(mesh.attrs)) {
    const stride = data.length / mesh.nv;
    const out = new Float32Array(remap.size * stride);
    for (const [old, index] of remap) {
      for (let j = 0; j < stride; j++) out[index * stride + j] = data[old * stride + j];
    }
    attrs[key] = out;
  }
  return { ...mesh, attrs, groups, total, nv: remap.size };
}

/**
 * Partition a bridge, sidewalk or track along its longest horizontal axis. Sort the
 * drawn and collision triangles by centre, keeping each detail under the
 * part budget. Each part retains the source pivot and its own combined bounds.
 */
export function compileInfrastructure(text, limit = 12000, onDeck = null) {
  const meshes = readTile(text, true);
  requireTile(Number.isInteger(limit) && limit > 0 && limit <= 21845, 'invalid triangle budget');
  const counts = [0, 0];
  const box = new Box3();
  for (const m of meshes) {
    requireTile(m.size === 2 || m.size === -1, 'unexpected infrastructure detail');
    counts[m.size === 2 ? 0 : 1] += m.total / 3;
    box.union(new Box3().setFromArray(m.attrs.position));
  }
  const parts = Math.ceil(Math.max(...counts) / limit);
  // Retain only the visible surface, before splitting it into independent streaming parts.
  function finish(encoded) {
    if (onDeck) for (const m of meshes) {
      if (m.size !== 2 || m.name !== 'bridge_deck') continue;
      for (const g of m.groups) {
        if (g.material !== 'mapng_bridge_asphalt') continue;
        const indices = typeof g.indices === 'string' ? g.indices.trim().split(/\s+/) : g.indices;
        onDeck(m.attrs.position, Uint32Array.from(indices));
      }
    }
    return encoded;
  }
  if (parts === 1 && meshes.every(m => m.nv <= 65535)) return finish([encodeShape(meshes)]);
  requireTile(Math.min(...counts) >= parts, 'insufficient triangles for paired parts');
  const axis = box.max.y - box.min.y > box.max.x - box.min.x ? 1 : 0;
  const output = Array.from({ length: parts }, () => []);
  for (const detail of [2, -1]) {
    const count = counts[detail === 2 ? 0 : 1];
    const centre = new Float64Array(count);
    const rank = new Uint32Array(count);
    const sources = meshes.filter(m => m.size === detail);
    let t = 0;
    for (const m of sources) {
      const p = m.attrs.position;
      for (const g of m.groups) {
        const indices = g.indices.trim().split(/\s+/).map(Number);
        requireTile(indices.length === g.count && indices.every(i => Number.isInteger(i) && i >= 0 && i < m.nv), 'invalid triangle indices');
        g.indices = indices;
        for (let i = 0; i < indices.length; i += 3) {
          centre[t] = p[indices[i] * 3 + axis] + p[indices[i + 1] * 3 + axis] + p[indices[i + 2] * 3 + axis];
          rank[t] = t;
          t++;
        }
      }
    }
    rank.sort((a, b) => centre[a] - centre[b]);
    const partOf = new Uint32Array(count);
    for (let i = 0; i < count; i++) partOf[rank[i]] = Math.floor(i * parts / count);
    t = 0;
    for (const m of sources) {
      const byPart = new Map();
      for (const g of m.groups) {
        const groups = new Map();
        for (let i = 0; i < g.count; i += 3) {
          const part = partOf[t++];
          if (!groups.has(part)) {
            const group = { material: g.material, indices: [] };
            groups.set(part, group);
            if (!byPart.has(part)) byPart.set(part, []);
            byPart.get(part).push(group);
          }
          groups.get(part).indices.push(g.indices[i], g.indices[i + 1], g.indices[i + 2]);
        }
      }
      for (const [part, groups] of byPart) output[part].push(compactMesh(m, groups));
    }
  }
  return finish(output.map(encodeShape));
}

/** A render-only tile with one indexed primitive per road marking material. */
export function compileMarkings(position, texcoord, groups) {
  const nv = position.length / 3;
  requireTile(nv > 0 && nv <= 65535 && texcoord.length === nv * 2, 'invalid marking vertex count');
  const total = groups.reduce((n, g) => n + g.count, 0);
  return encodeShape([{ name: 'markings', size: 2, attrs: { position, texcoord }, nv, total, groups }]);
}

function encodeShape(meshes) {
  const sizes = [...new Set(meshes.map(m => m.size))].sort((a, b) => b - a);
  const names = meshes.map(m => m.name);
  const materials = [];
  const body = stream();
  const box = new Box3();
  const objects = new Int32Array(6 * meshes.length);
  const states = new Float32Array(3 * meshes.length);
  const details = new Int32Array(13 * sizes.length);
  const floats = new Float32Array(details.buffer);
  let slots = 0;
  for (const [i, size] of sizes.entries()) {
    details[i * 13] = names.length;
    names.push(size < 0 ? 'Collision-1' : 'detail' + size);
    details[i * 13 + 2] = i;
    floats.set([size, -1, -1], i * 13 + 3);
  }
  for (const [i, mesh] of meshes.entries()) {
    const level = sizes.indexOf(mesh.size);
    details[level * 13 + 6] += mesh.total / 3;
    objects.set([i, level + 1, slots, 0, i + 1 < meshes.length ? i + 1 : -1, -1], i * 6);
    states[i * 3] = 1;
    for (let j = 0; j < level; j++) body.put(4);
    writeMesh(body, mesh, materials, box);
    slots += level + 1;
  }
  const { bounds, center } = boundsOf(box);
  const radius = box.min.distanceTo(box.max) / 2;
  const shape = stream();
  // BeamNG stores the smallest visible detail and its index, even on single-detail shapes.
  const lastVisible = sizes.findLastIndex(size => size > 0);
  shape.put(sizes[lastVisible], lastVisible, radius, radius, center, bounds);
  shape.vector(20, new Int32Array([0, -1, 0, -1, -1]));
  shape.vector(24, objects);
  for (const n of [0, 0, 1, meshes.length]) shape.vector(4, new Int32Array([n]));
  shape.vector(8, new Int16Array([0, 0, 0, 32767]));
  shape.vector(12, new Float32Array(3));
  for (const stride of [8, 12, 4, 12, 12, 8, 12, 8]) shape.vector(stride);
  shape.vector(12, states);
  shape.vector(8);
  shape.vector(52, details);
  shape.put(names.length, ...names, slots);
  shape.parts.push(...body.parts);
  shape.put(0, materials.length);
  for (const [i, name] of materials.entries()) shape.put(name, 3, i, 0xffffffff, 0xffffffff, 1, 1);

  const bodysize = shape.parts.reduce((n, part) => n + part.length, 0);
  const header = encoder.encode({ info: 'MapNG static tile', compression: false, bodysize, objectNames: names.slice(0, meshes.length) });
  const data = new Uint8Array(8 + header.length + bodysize);
  const view = new DataView(data.buffer);
  view.setUint32(0, version, true);
  view.setUint32(4, header.length, true);
  data.set(header, 8);
  let pos = 8 + header.length;
  for (const part of shape.parts) { data.set(part, pos); pos += part.length; }
  return { data, bounds, minDetail: sizes[lastVisible] };
}
