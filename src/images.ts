/**
 * Sprite loading. OpenBOR draws palette colour 0 of indexed GIF/PNG sprites as
 * transparent, whatever the file's own transparency says, so previews clear
 * that colour the same way.
 */
import { api } from "./api";

export interface Sprite {
  bitmap: ImageBitmap;
  width: number;
  height: number;
}

const cache = new Map<string, Promise<Sprite | null>>();

export function clearSpriteCache() {
  cache.clear();
}

/** RGB of palette entry 0 for indexed GIF or PNG files, else null. */
export function paletteZero(bytes: Uint8Array): [number, number, number] | null {
  // GIF: global colour table follows the 13-byte header when flag 0x80 is set.
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    if (bytes[10] & 0x80) return [bytes[13], bytes[14], bytes[15]];
    return null;
  }
  // PNG: colour type 3 (indexed) has a PLTE chunk.
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    if (bytes[25] !== 3) return null;
    let p = 8;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    while (p + 8 <= bytes.length) {
      const len = view.getUint32(p);
      const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
      if (type === "PLTE") return [bytes[p + 8], bytes[p + 9], bytes[p + 10]];
      if (type === "IDAT") return null;
      p += 12 + len;
    }
  }
  return null;
}

async function load(absPath: string): Promise<Sprite | null> {
  try {
    const buf = await api.readBytes(absPath);
    const bytes = new Uint8Array(buf);
    const ext = absPath.split(".").pop()?.toLowerCase();
    const type = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : ext === "bmp" ? "image/bmp" : "";
    const bmp = await createImageBitmap(new Blob([bytes], { type }));
    const key = paletteZero(bytes);
    if (!key) return { bitmap: bmp, width: bmp.width, height: bmp.height };
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    const img = g.getImageData(0, 0, bmp.width, bmp.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] === key[0] && d[i + 1] === key[1] && d[i + 2] === key[2]) d[i + 3] = 0;
    }
    g.putImageData(img, 0, 0);
    const out = await createImageBitmap(c);
    return { bitmap: out, width: out.width, height: out.height };
  } catch (e) {
    console.warn("Couldn't load sprite", absPath, e);
    return null;
  }
}

export function loadSprite(absPath: string): Promise<Sprite | null> {
  let p = cache.get(absPath);
  if (!p) {
    p = load(absPath);
    cache.set(absPath, p);
  }
  return p;
}
