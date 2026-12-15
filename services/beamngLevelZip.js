// Writing the level's zip: entry dates, streaming to a file, and the browser's private file system.
// Moved out of exportBeamNGLevel.js unchanged.
import { BEAMNG_EXPORT_SERVICE_LOG } from './beamngExportBase.js';

/**
 * The time to stamp the level ZIP's entries with: the local clock, as ZIP
 * times are read (by BeamNG too), written through JSZip, which stores a
 * Date's UTC fields. Stamped with the UTC clock, west of Greenwich every mesh
 * stood hours newer than the shape cache the game writes at load
 * (temp/levels/<level>/…/*.cdae): until that wore off, all ~800 meshes were
 * imported again on every load (an 8 km level: 134 s, not 51 s).
 */
export function zipEntryDate(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000);
}

const SIG_END = 0x06054b50;
const END_LEN = 22;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;

/**
 * JSZip cannot write ZIP64: past 65,535 files its end record's file count wraps (86,025 files came out as 20,489),
 * and BeamNG, which trusts that count, saw only the first 20,489 entries. The scene files listed last (sky_and_sun
 * with theLevelInfo, PlayerDropPoints with spawn_default) were "Path not found", and the big map crashed on the
 * missing theLevelInfo (ecp_nus, 2026-12-13). Given JSZip's end record (no comment) and the bytes before it, this
 * returns the ZIP64 end record, its locator and a plain end record pointing at them, or null when the plain record
 * is right as it is. Past 4 GB JSZip's entry offsets wrap too, which no end record can mend: that throws.
 */
export function zip64EndFor(end, bytesBefore, entryCount) {
  if (!end || end.length !== END_LEN) return null;
  const dv = new DataView(end.buffer, end.byteOffset, END_LEN);
  if (dv.getUint32(0, true) !== SIG_END) return null;
  const cdSize = dv.getUint32(12, true);
  const cdStart = bytesBefore - cdSize;
  if (bytesBefore > U32_MAX) {
    throw new Error(`The level ZIP passes 4 GB (${(bytesBefore / 2 ** 30).toFixed(2)} GiB), which this writer (JSZip) cannot store: the game could not read it. Export the level in pieces (chunked export), which writes ZIP64.`);
  }
  if (entryCount < U16_MAX) return null;
  const out = new Uint8Array(56 + 20 + END_LEN);
  const w = new DataView(out.buffer);
  const u64 = (o, v) => { w.setUint32(o, v % 2 ** 32, true); w.setUint32(o + 4, Math.floor(v / 2 ** 32), true); };
  // ZIP64 end of central directory record
  w.setUint32(0, 0x06064b50, true); u64(4, 44); w.setUint16(12, 45, true); w.setUint16(14, 45, true);
  w.setUint32(16, 0, true); w.setUint32(20, 0, true); u64(24, entryCount); u64(32, entryCount); u64(40, cdSize); u64(48, cdStart);
  // its locator: the record sits where the old end record began
  w.setUint32(56, 0x07064b50, true); w.setUint32(60, 0, true); u64(64, bytesBefore); w.setUint32(72, 1, true);
  // the plain end record, its count saying "see ZIP64"
  const e = 76;
  w.setUint32(e, SIG_END, true); w.setUint16(e + 4, 0, true); w.setUint16(e + 6, 0, true);
  w.setUint16(e + 8, U16_MAX, true); w.setUint16(e + 10, U16_MAX, true);
  w.setUint32(e + 12, cdSize, true); w.setUint32(e + 16, cdStart, true); w.setUint16(e + 20, 0, true);
  return out;
}

/** How many entries JSZip writes for this zip (files and folders alike). */
function zipEntryCount(zip) {
  return Object.keys(zip.files).length;
}

/** A blob from JSZip's generateAsync, with the ZIP64 end records when it has 65,535 files or more. */
export function withZip64End(zip, blob) {
  if (!blob || blob.size < END_LEN) return blob;
  return blob.slice(blob.size - END_LEN).arrayBuffer().then((buf) => {
    const tail = zip64EndFor(new Uint8Array(buf), blob.size - END_LEN, zipEntryCount(zip));
    return tail ? new Blob([blob.slice(0, blob.size - END_LEN), tail], { type: blob.type || 'application/zip' }) : blob;
  });
}

/**
 * Pump a JSZip internal stream into a writable stream with backpressure:
 * pause the zip stream while each chunk write is in flight so only one
 * chunk lives in the heap at a time. The last chunk is held back until the
 * stream ends, so its end record can be swapped for ZIP64 ones (zip64EndFor).
 */
export async function streamZipToWritable(zip, writable, onPercent) {
  const stream = zip.generateInternalStream({
    type: 'uint8array',
    compression: 'DEFLATE',
    streamFiles: true,
  });
  let held = null;
  let written = 0;
  const put = async (bytes) => { if (bytes.length) { await writable.write(bytes); written += bytes.length; } };
  await new Promise((resolve, reject) => {
    let chain = Promise.resolve();
    stream.on('data', (chunk, metadata) => {
      stream.pause();
      const prev = held;
      held = chunk;
      chain = chain
        .then(() => (prev ? put(prev) : undefined))
        .then(() => {
          onPercent?.(metadata?.percent, metadata?.currentFile);
          stream.resume();
        })
        .catch(reject);
    });
    stream.on('error', reject);
    stream.on('end', () => {
      chain = chain.then(async () => {
        if (!held) return;
        const cut = held.length - END_LEN;
        const tail = cut >= 0 ? zip64EndFor(held.subarray(cut), written + cut, zipEntryCount(zip)) : null;
        if (tail) { await put(held.subarray(0, cut)); await put(tail); } else await put(held);
        held = null;
      });
      chain.then(resolve, reject);
    });
    stream.resume();
  });
}

const OPFS_EXPORT_DIR = 'beamng_exports';

/**
 * Stream the level zip into the Origin Private File System and return the
 * resulting disk-backed File (a Blob subclass — drop-in for the in-memory
 * path, including URL.createObjectURL downloads). Returns null when OPFS is
 * unavailable or anything fails, so the caller can fall back to the
 * in-memory generateAsync path.
 *
 * Earlier exports are cleaned up on a 1-hour TTL rather than immediately:
 * a File handed to the UI reads from the OPFS entry lazily, so deleting an
 * entry too eagerly could break a download still in progress.
 */
export async function generateZipToOPFS(zip, filename, onPercent) {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_EXPORT_DIR, { create: true });

    for await (const [name, handle] of dir.entries()) {
      if (name === filename) continue; // truncated by createWritable below
      try {
        const file = handle.kind === 'file' ? await handle.getFile() : null;
        if (!file || Date.now() - file.lastModified > 60 * 60 * 1000) {
          await dir.removeEntry(name, { recursive: true });
        }
      } catch { /* best-effort cleanup */ }
    }

    const fileHandle = await dir.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await streamZipToWritable(zip, writable, onPercent);
      await writable.close();
    } catch (e) {
      try { await writable.abort(); } catch { /* already failed */ }
      throw e;
    }
    return await fileHandle.getFile();
  } catch (e) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} OPFS zip streaming unavailable/failed — using in-memory zip:`, e?.message || e);
    return null;
  }
}
