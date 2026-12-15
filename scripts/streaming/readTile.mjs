// Independent reader for MapNG's uncompressed v31 tiles, used by package checks and tests.
import { decodeMulti } from '@msgpack/msgpack';
import assert from 'node:assert/strict';

export function readTile(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x007c001f);
  const fields = decodeMulti(bytes.subarray(8));
  const take = () => fields.next().value;
  const header = take();
  assert.equal(header.compression, false);
  assert.equal(header.bodysize, bytes.length - 8 - view.getUint32(4, true));
  const list = n => Array.from({ length: n }, take);
  function vector(stride, Type = Uint8Array) {
    const count = take();
    assert.equal(take(), stride);
    const data = take();
    assert.equal(data.length, count * stride);
    return new Type(new Uint8Array(data).buffer);
  }
  const [size, level, radius, tube, center, bounds] = list(6);
  vector(20);
  const objects = vector(24, Int32Array);
  for (const stride of [4, 4, 4, 4, 8, 12, 8, 12, 4, 12, 12, 8, 12, 8, 12, 8]) vector(stride);
  const details = vector(52, Float32Array);
  const names = list(take());
  const meshes = Array.from({ length: take() }, () => {
    const kind = take();
    if (kind === 4) return null;
    assert.equal(kind, 0);
    list(6);
    const positions = vector(12, Float32Array);
    const uv = vector(8, Float32Array);
    vector(8);
    const colors = vector(4);
    const normals = vector(12, Float32Array);
    vector(1);
    const primitives = vector(12, Uint32Array);
    const indices = vector(4, Uint32Array);
    const tangents = vector(16, Float32Array);
    assert.equal(take(), positions.length / 3);
    assert.equal(take(), 0);
    return { positions, uv, colors, normals, primitives, indices, tangents };
  });
  assert.equal(take(), 0);
  const materials = Array.from({ length: take() }, () => list(7)[0]);
  assert.equal(fields.next().done, true);
  return { header, size, level, radius, tube, center, bounds, objects, details, names, meshes, materials };
}
