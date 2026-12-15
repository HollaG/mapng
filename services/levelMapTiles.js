// The level map's pictures (docs/levelmap/design.md "Picture pyramid"): the base texture (north-up, the level's
// square) cut into 256 px JPEG tiles, z 0 its own pixels, each z half the last, the last one tile. Each tile is drawn
// straight from the decoded picture (no canvas the size of the level: 8192 px would be 256 MB), downscaled by the
// canvas with smoothing. Runs where the export runs (the browser, the desktop runner's window): needs
// createImageBitmap and a canvas.
import { MAP_TILE_PX, pyramidLevels } from './levelMapData.js';

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
async function toJpeg(canvas, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
}

export const canTileInThisEnvironment = () => typeof createImageBitmap === 'function' && (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined');

/**
 * Cut `blob` (the picture) into the pyramid. `crop`: [sx, sy, sw, sh] in the picture's pixels (a chunk's core;
 * default the whole picture, made square by its larger side). `put(rel, bytes)` gets each tile
 * ('<z>/<x>_<y>.jpg'). Returns { px (z 0's size), levels: [{ z, px, tiles }], tiles, bytes } or null (no picture).
 */
export async function buildMapTiles(blob, put, { crop = null, quality = 0.82, yieldEvery = 32, yield_ = null } = {}) {
  if (!blob || !canTileInThisEnvironment()) return null;
  const bmp = await createImageBitmap(blob);
  try {
    const [sx, sy, sw, sh] = crop || [0, 0, bmp.width, bmp.height];
    const size = Math.max(1, Math.round(Math.max(sw, sh)));
    const levels = pyramidLevels(size);
    const canvas = makeCanvas(MAP_TILE_PX, MAP_TILE_PX);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    let tiles = 0; let bytes = 0;
    for (const lv of levels) {
      // (source pixels per tile at this z)
      const span = (MAP_TILE_PX * size) / lv.px;
      for (let ty = 0; ty < lv.tiles; ty++) {
        for (let tx = 0; tx < lv.tiles; tx++) {
          const x0 = sx + tx * span; const y0 = sy + ty * span;
          const w = Math.min(span, sx + sw - x0); const h = Math.min(span, sy + sh - y0);
          if (w <= 0 || h <= 0) continue;
          ctx.fillStyle = '#1c1f25'; ctx.fillRect(0, 0, MAP_TILE_PX, MAP_TILE_PX);
          ctx.drawImage(bmp, x0, y0, w, h, 0, 0, (w / span) * MAP_TILE_PX, (h / span) * MAP_TILE_PX);
          const jpg = await toJpeg(canvas, quality);
          const data = new Uint8Array(await jpg.arrayBuffer());
          await put(`${lv.z}/${tx}_${ty}.jpg`, data);
          tiles++; bytes += data.length;
          if (yield_ && tiles % yieldEvery === 0) await yield_();
        }
      }
    }
    return { px: size, levels, tiles, bytes };
  } finally {
    bmp.close?.();
  }
}
