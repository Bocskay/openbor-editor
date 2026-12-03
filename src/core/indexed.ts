/**
 * Indexed (palette) images: decode GIF/PNG to palette indexes, and swap a
 * file's palette in place without touching its pixels. OpenBOR sprites are
 * 8-bit indexed; colour 0 is drawn transparent. Alternate palettes
 * (`alternatepal`) are images whose palette the engine borrows.
 */

export type RGB = [number, number, number];

export interface Indexed {
  width: number;
  height: number;
  /** One palette index per pixel. */
  pixels: Uint8Array;
  palette: RGB[];
}

function readPalette(b: Uint8Array, at: number, count: number): RGB[] {
  const out: RGB[] = [];
  for (let i = 0; i < count; i++) out.push([b[at + i * 3], b[at + i * 3 + 1], b[at + i * 3 + 2]]);
  return out;
}

// ---------- GIF ----------

function lzw(data: Uint8Array, minSize: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  const clear = 1 << minSize;
  const end = clear + 1;
  let size = minSize + 1;
  let mask = (1 << size) - 1;
  let next = end + 1;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  for (let i = 0; i < clear; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    first[i] = i;
  }
  const stack = new Uint8Array(4097);
  let o = 0;
  let prev = -1;
  let bits = 0;
  let acc = 0;
  for (let p = 0; p < data.length && o < count; ) {
    while (bits < size && p < data.length) {
      acc |= data[p++] << bits;
      bits += 8;
    }
    if (bits < size) break;
    const code = acc & mask;
    acc >>>= size;
    bits -= size;
    if (code === clear) {
      size = minSize + 1;
      mask = (1 << size) - 1;
      next = end + 1;
      prev = -1;
      continue;
    }
    if (code === end) break;
    let c = code;
    let sp = 0;
    if (code >= next) {
      if (prev < 0) break;
      stack[sp++] = first[prev];
      c = prev;
    }
    while (c >= clear) {
      stack[sp++] = suffix[c];
      c = prefix[c];
    }
    stack[sp++] = c;
    const head = c;
    while (sp && o < count) out[o++] = stack[--sp];
    if (prev >= 0 && next < 4096) {
      prefix[next] = prev;
      suffix[next] = head;
      first[next] = first[prev];
      next++;
      if (next > mask && size < 12) {
        size++;
        mask = (1 << size) - 1;
      }
    }
    prev = code;
  }
  return out;
}

function decodeGif(b: Uint8Array): Indexed | null {
  const width = b[6] | (b[7] << 8);
  const height = b[8] | (b[9] << 8);
  let p = 13;
  let palette: RGB[] = [];
  if (b[10] & 0x80) {
    const n = 1 << ((b[10] & 7) + 1);
    palette = readPalette(b, 13, n);
    p += n * 3;
  }
  while (p < b.length) {
    const t = b[p++];
    if (t === 0x21) {
      p++;
      while (p < b.length && b[p]) p += b[p] + 1;
      p++;
    } else if (t === 0x2c) {
      const x = b[p] | (b[p + 1] << 8);
      const y = b[p + 2] | (b[p + 3] << 8);
      const w = b[p + 4] | (b[p + 5] << 8);
      const h = b[p + 6] | (b[p + 7] << 8);
      const flags = b[p + 8];
      p += 9;
      if (flags & 0x80) {
        const n = 1 << ((flags & 7) + 1);
        palette = readPalette(b, p, n);
        p += n * 3;
      }
      const min = b[p++];
      const chunks: number[] = [];
      while (p < b.length && b[p]) {
        for (let i = 1; i <= b[p]; i++) chunks.push(b[p + i]);
        p += b[p] + 1;
      }
      const raw = lzw(Uint8Array.from(chunks), min, w * h);
      const pixels = new Uint8Array(width * height);
      const rows = flags & 0x40 ? interlacedRows(h) : [...Array(h).keys()];
      rows.forEach((row, i) => {
        for (let c = 0; c < w; c++) if (x + c < width && y + row < height) pixels[(y + row) * width + x + c] = raw[i * w + c];
      });
      return { width, height, pixels, palette };
    } else break;
  }
  return null;
}

function interlacedRows(h: number): number[] {
  const rows: number[] = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = start; r < h; r += step) rows.push(r);
  return rows;
}

// ---------- PNG ----------

interface Chunk {
  type: string;
  at: number;
  len: number;
}

function chunks(b: Uint8Array): Chunk[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Chunk[] = [];
  for (let p = 8; p + 8 <= b.length; ) {
    const len = v.getUint32(p);
    out.push({ type: String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]), at: p, len });
    p += 12 + len;
  }
  return out;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate");
  const buf = await new Response(new Blob([data as BlobPart]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}

async function decodePng(b: Uint8Array): Promise<Indexed | null> {
  const cs = chunks(b);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ihdr = cs.find((c) => c.type === "IHDR");
  const plte = cs.find((c) => c.type === "PLTE");
  if (!ihdr || !plte) return null;
  const width = v.getUint32(ihdr.at + 8);
  const height = v.getUint32(ihdr.at + 12);
  const depth = b[ihdr.at + 16];
  const ctype = b[ihdr.at + 17];
  const interlace = b[ihdr.at + 20];
  if (ctype !== 3 || interlace) return null;
  const idat = cs.filter((c) => c.type === "IDAT");
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.len, 0));
  let o = 0;
  for (const c of idat) {
    joined.set(b.subarray(c.at + 8, c.at + 8 + c.len), o);
    o += c.len;
  }
  const raw = await inflate(joined);
  const stride = Math.ceil((width * depth) / 8);
  const bpp = 1;
  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const up = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let val = line[i];
      if (f === 1) val += a;
      else if (f === 2) val += up;
      else if (f === 3) val += (a + up) >> 1;
      else if (f === 4) {
        const pa = Math.abs(up - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + up - 2 * c);
        val += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      cur[i] = val & 255;
    }
    for (let x = 0; x < width; x++) {
      const bit = x * depth;
      const byte = cur[bit >> 3];
      pixels[y * width + x] = depth === 8 ? byte : (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
    }
    prev.set(cur);
  }
  return { width, height, pixels, palette: readPalette(b, plte.at + 8, plte.len / 3) };
}

export async function decodeIndexed(b: Uint8Array): Promise<Indexed | null> {
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return decodeGif(b);
  if (b[0] === 0x89 && b[1] === 0x50) return decodePng(b);
  return null;
}

/** The palette alone (cheap: no pixel decoding). */
export function readPaletteOnly(b: Uint8Array): RGB[] | null {
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return b[10] & 0x80 ? readPalette(b, 13, 1 << ((b[10] & 7) + 1)) : null;
  if (b[0] === 0x89 && b[1] === 0x50) {
    const p = chunks(b).find((c) => c.type === "PLTE");
    return p ? readPalette(b, p.at + 8, p.len / 3) : null;
  }
  return null;
}

// ---------- writing ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * A copy of the file with its palette replaced (pixels untouched). Colours
 * beyond the file's palette size are dropped. GIF: global table (and the first
 * frame's local table, if any). PNG: the PLTE chunk, with its checksum redone.
 */
export function withPalette(src: Uint8Array, pal: RGB[]): Uint8Array {
  const b = src.slice();
  const put = (at: number, n: number) => {
    for (let i = 0; i < n && i < pal.length; i++) b.set(pal[i], at + i * 3);
  };
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    if (!(b[10] & 0x80)) throw new Error("This GIF has no global palette.");
    const n = 1 << ((b[10] & 7) + 1);
    put(13, n);
    let p = 13 + n * 3;
    while (p < b.length) {
      const t = b[p++];
      if (t === 0x21) {
        p++;
        while (p < b.length && b[p]) p += b[p] + 1;
        p++;
      } else if (t === 0x2c) {
        const flags = b[p + 8];
        if (flags & 0x80) put(p + 9, 1 << ((flags & 7) + 1));
        break;
      } else break;
    }
    return b;
  }
  if (b[0] === 0x89 && b[1] === 0x50) {
    const p = chunks(b).find((c) => c.type === "PLTE");
    if (!p) throw new Error("This PNG has no palette (it isn't indexed).");
    put(p.at + 8, p.len / 3);
    const crc = crc32(b.subarray(p.at + 4, p.at + 8 + p.len));
    new DataView(b.buffer).setUint32(p.at + 8 + p.len, crc);
    return b;
  }
  throw new Error("Only GIF and PNG images have palettes.");
}

/** Colours a legacy `remap {base} {map}` produces: palette[i] = base[map[i]] (openbor.c load_colourmap). */
export function remapPalette(base: Indexed, map: Indexed): RGB[] {
  const idx = base.palette.map((_, i) => i);
  for (let y = 0; y < Math.min(base.height, map.height); y++)
    for (let x = 0; x < Math.min(base.width, map.width); x++) idx[base.pixels[y * base.width + x]] = map.pixels[y * map.width + x];
  return idx.map((j) => base.palette[j] ?? [0, 0, 0]);
}

export const hex = (c: RGB) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
