import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { streamZipToWritable, withZip64End, zip64EndFor } from '../services/beamngLevelZip.js';
import { zipIndexOfBlob } from '../services/zipIndex.js';

// A level of over 65,535 files went out through JSZip, whose end record's count wrapped (86,025 files read as
// 20,489): BeamNG saw only the first 20,489 entries, lost theLevelInfo and spawn_default (listed last), and the big
// map crashed. The single-piece export now writes ZIP64 end records past 65,535 files.
const FILES = 70000;
function bigZip() {
  const zip = new JSZip();
  for (let i = 0; i < FILES; i++) zip.file(`levels/t/main/g${i}/items.level.json`, `{"i":${i}}`);
  zip.file('levels/t/main/MissionGroup/sky_and_sun/items.level.json', '{"class":"LevelInfo","name":"theLevelInfo"}');
  return zip;
}

test('a streamed level ZIP of over 65,535 files lists every file (ZIP64 end records)', async () => {
  const zip = bigZip();
  const parts = [];
  await streamZipToWritable(zip, { write: (b) => { parts.push(b.slice()); } });
  const blob = new Blob(parts);
  const entries = await zipIndexOfBlob(blob);
  assert.equal(entries.length, Object.keys(zip.files).length);
  assert.ok(entries.some((e) => e.name.endsWith('sky_and_sun/items.level.json')));
  const back = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.equal(await back.file('levels/t/main/MissionGroup/sky_and_sun/items.level.json').async('string'), '{"class":"LevelInfo","name":"theLevelInfo"}');
});

test('the in-memory level ZIP of over 65,535 files lists every file too', async () => {
  const zip = bigZip();
  const blob = await withZip64End(zip, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', streamFiles: true }));
  const entries = await zipIndexOfBlob(blob);
  assert.equal(entries.length, Object.keys(zip.files).length);
});

test('a small level ZIP is left as JSZip wrote it', async () => {
  const zip = new JSZip();
  zip.file('levels/t/info.json', '{}');
  const plain = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', streamFiles: true });
  const parts = [];
  await streamZipToWritable(zip, { write: (b) => { parts.push(b.slice()); } });
  assert.deepEqual(new Uint8Array(await new Blob(parts).arrayBuffer()), plain);
  assert.equal(zip64EndFor(plain.subarray(plain.length - 22), plain.length - 22, 2), null);
});

test('a level ZIP past 4 GB is refused rather than written unreadable', () => {
  const end = new Uint8Array(22); new DataView(end.buffer).setUint32(0, 0x06054b50, true);
  assert.throws(() => zip64EndFor(end, 2 ** 32 + 10, 70000), /4 GB/);
});
