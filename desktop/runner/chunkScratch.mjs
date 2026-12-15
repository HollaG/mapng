import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createDeflateRaw } from 'node:zlib';
import { crc32 } from '../../services/zipStreamWriter.js';

/** One export's staging files. Archive paths are keys, never filesystem paths. */
export function createChunkScratch(dir, signal) {
  fs.mkdirSync(dir);
  const files = new Map();
  let nextFile = 0;
  let stagedBytes = 0;
  let peakBytes = 0;
  const packed = path.join(dir, 'entry.deflate');

  function append(key, text) {
    signal?.throwIfAborted();
    let file = files.get(key);
    if (!file) {
      file = { path: path.join(dir, String(nextFile++)), size: 0 };
      files.set(key, file);
    }
    const bytes = Buffer.from(text);
    const offset = file.size;
    fs.appendFileSync(file.path, bytes);
    file.size += bytes.length;
    stagedBytes += bytes.length;
    peakBytes = Math.max(peakBytes, stagedBytes);
    return { file, offset, length: bytes.length };
  }

  return {
    append,
    appendLines(key, lines) {
      let batch = '';
      for (const line of lines) {
        batch += line + '\n';
        if (batch.length < 64 * 1024) continue;
        append(key, batch);
        batch = '';
      }
      if (batch) append(key, batch);
    },
    remove(key) {
      const file = files.get(key);
      if (!file) return;
      fs.rmSync(file.path);
      stagedBytes -= file.size;
      files.delete(key);
    },
    read(ref) {
      return this.readBytes(ref).toString('utf8');
    },
    readBytes({ file, offset, length }) {
      signal?.throwIfAborted();
      const fd = fs.openSync(file.path, 'r');
      try {
        const bytes = Buffer.allocUnsafe(length);
        let read = 0;
        while (read < length) {
          const count = fs.readSync(fd, bytes, read, length - read, offset + read);
          if (!count) throw new Error('Incomplete staged road record');
          read += count;
        }
        return bytes;
      } finally {
        fs.closeSync(fd);
      }
    },
    async *lines(key) {
      const file = files.get(key);
      if (!file) return;
      const input = fs.createReadStream(file.path, { signal });
      const lines = createInterface({ input, crlfDelay: Infinity });
      try {
        for await (const line of lines) {
          signal?.throwIfAborted();
          yield line;
        }
      } finally {
        lines.close();
        input.destroy();
      }
    },
    async writeEntry(writer, name, parts) {
      if (writer.has(name)) return;
      let size = 0;
      let crc = 0;
      async function* inputBlocks() {
        let block = '';
        for await (const part of parts) {
          signal?.throwIfAborted();
          block += part;
          if (block.length < 64 * 1024) continue;
          yield encode(block);
          block = '';
        }
        if (block) yield encode(block);
      }
      function encode(text) {
        const bytes = Buffer.from(text);
        size += bytes.length;
        crc = crc32(bytes, crc);
        return bytes;
      }
      try {
        await pipeline(Readable.from(inputBlocks()), createDeflateRaw(), fs.createWriteStream(packed), { signal });
        const comp = fs.statSync(packed).size;
        peakBytes = Math.max(peakBytes, stagedBytes + comp);
        async function* packedBlocks() {
          yield* fs.createReadStream(packed, { signal });
        }
        await writer.addPrepared(name, { crc, method: 8, size, comp, blocks: packedBlocks() });
      } finally {
        fs.rmSync(packed, { force: true });
      }
    },
    stats: () => ({ stagedBytes, peakBytes }),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
