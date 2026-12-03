/**
 * Placeholder art for new games: simple posed figures and level panels,
 * written as 8-bit indexed PNGs (palette colour 0 is see-through in OpenBOR).
 * They make a new game playable straight away; swap them for real sprites in
 * the animation editor.
 */
import { crc32, RGB } from "./indexed";

// ---------- PNG ----------

function adler32(b: Uint8Array): number {
  let a = 1;
  let s = 0;
  for (let i = 0; i < b.length; i++) {
    a = (a + b[i]) % 65521;
    s = (s + a) % 65521;
  }
  return ((s << 16) | a) >>> 0;
}

/** zlib stream using stored (uncompressed) blocks: simple and always valid. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let o = 2;
  for (let i = 0; i < blocks; i++) {
    const part = raw.subarray(i * 65535, Math.min(raw.length, (i + 1) * 65535));
    out[o++] = i === blocks - 1 ? 1 : 0;
    out[o++] = part.length & 255;
    out[o++] = part.length >> 8;
    out[o++] = ~part.length & 255;
    out[o++] = (~part.length >> 8) & 255;
    out.set(part, o);
    o += part.length;
  }
  new DataView(out.buffer).setUint32(o, adler32(raw));
  return out;
}

export function encodeIndexedPng(width: number, height: number, pixels: Uint8Array, palette: RGB[]): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const b = new Uint8Array(12 + data.length);
    const v = new DataView(b.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
    b.set(data, 8);
    v.setUint32(8 + data.length, crc32(b.subarray(4, 8 + data.length)));
    return b;
  };
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr.set([8, 3, 0, 0, 0], 8);
  const plte = new Uint8Array(256 * 3);
  palette.slice(0, 256).forEach((c, i) => plte.set(c, i * 3));
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    // Colour 0 see-through in other programs too (OpenBOR always treats it so).
    chunk("tRNS", new Uint8Array([0])),
    chunk("IDAT", zlibStored(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------- drawing ----------

class Canvas8 {
  px: Uint8Array;
  constructor(
    public w: number,
    public h: number,
  ) {
    this.px = new Uint8Array(w * h);
  }
  set(x: number, y: number, c: number) {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c;
  }
  disc(cx: number, cy: number, r: number, c: number) {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r) this.set(cx + x, cy + y, c);
  }
  line(x0: number, y0: number, x1: number, y1: number, r: number, c: number) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    for (let i = 0; i <= n; i++) this.disc(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, r, c);
  }
  rect(x: number, y: number, w: number, h: number, c: number) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
  }
  /** Outline every filled pixel that touches see-through with colour c. */
  outline(c: number) {
    const src = this.px.slice();
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (src[y * this.w + x]) continue;
        const near = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].some(([dx, dy]) => {
          const X = x + dx;
          const Y = y + dy;
          return X >= 0 && Y >= 0 && X < this.w && Y < this.h && src[Y * this.w + X] > 1;
        });
        if (near) this.px[y * this.w + x] = c;
      }
  }
}

function hsl(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/** Colour choices for figures (hues). */
export const FIGURE_COLOURS = [
  { name: "Blue", hue: 215 },
  { name: "Red", hue: 0 },
  { name: "Green", hue: 130 },
  { name: "Yellow", hue: 48 },
  { name: "Purple", hue: 280 },
  { name: "Orange", hue: 25 },
  { name: "Teal", hue: 175 },
  { name: "Grey", hue: -1 },
];

function figurePalette(hue: number): RGB[] {
  const pal: RGB[] = Array.from({ length: 16 }, () => [0, 0, 0] as RGB);
  pal[0] = [255, 0, 255]; // see-through
  pal[1] = [20, 20, 28]; // outline
  pal[2] = hue < 0 ? [150, 150, 160] : hsl(hue, 0.65, 0.5); // clothes
  pal[3] = hue < 0 ? [100, 100, 110] : hsl(hue, 0.6, 0.33); // clothes shade
  pal[4] = [236, 188, 150]; // skin
  pal[5] = [60, 40, 30]; // hair / shoes
  pal[6] = [255, 255, 255];
  return pal;
}

type P = [number, number];
interface Pose {
  head: P;
  neck: P;
  hip: P;
  /** Near (front) and far arm: elbow, hand. */
  arm: [P, P];
  arm2: [P, P];
  /** Near and far leg: knee, foot. */
  leg: [P, P];
  leg2: [P, P];
}

// Poses on a 64x96 grid, facing right, feet on y=92.
const POSES: Record<string, Pose> = {
  idle: { head: [33, 14], neck: [32, 25], hip: [32, 54], arm: [[38, 38], [42, 48]], arm2: [[26, 38], [24, 50]], leg: [[36, 72], [37, 91]], leg2: [[28, 72], [27, 91]] },
  walk1: { head: [34, 14], neck: [33, 25], hip: [32, 54], arm: [[36, 39], [34, 51]], arm2: [[30, 38], [36, 48]], leg: [[40, 71], [44, 91]], leg2: [[27, 72], [20, 91]] },
  walk2: { head: [34, 15], neck: [33, 26], hip: [32, 55], arm: [[30, 39], [26, 50]], arm2: [[37, 38], [42, 48]], leg: [[32, 72], [30, 91]], leg2: [[34, 72], [36, 91]] },
  run1: { head: [40, 18], neck: [37, 28], hip: [31, 54], arm: [[42, 40], [48, 34]], arm2: [[28, 40], [20, 46]], leg: [[42, 66], [50, 82]], leg2: [[24, 70], [12, 80]] },
  run2: { head: [40, 17], neck: [37, 27], hip: [31, 53], arm: [[30, 40], [22, 46]], arm2: [[42, 40], [48, 34]], leg: [[36, 70], [32, 91]], leg2: [[38, 66], [30, 76]] },
  jump: { head: [33, 10], neck: [32, 21], hip: [32, 50], arm: [[40, 28], [46, 18]], arm2: [[24, 28], [18, 18]], leg: [[40, 62], [34, 76]], leg2: [[26, 64], [24, 80]] },
  attack1: { head: [35, 14], neck: [33, 25], hip: [31, 54], arm: [[46, 28], [60, 28]], arm2: [[27, 36], [30, 30]], leg: [[40, 72], [44, 91]], leg2: [[26, 72], [20, 91]] },
  attack2: { head: [35, 14], neck: [33, 25], hip: [31, 54], arm: [[30, 34], [36, 30]], arm2: [[44, 24], [58, 20]], leg: [[40, 72], [44, 91]], leg2: [[26, 72], [20, 91]] },
  attack3: { head: [26, 15], neck: [27, 26], hip: [30, 54], arm: [[22, 38], [16, 34]], arm2: [[34, 36], [38, 30]], leg: [[46, 52], [62, 50]], leg2: [[28, 72], [26, 91]] },
  jumpattack: { head: [28, 12], neck: [29, 23], hip: [32, 50], arm: [[24, 32], [18, 26]], arm2: [[36, 32], [42, 26]], leg: [[46, 58], [62, 62]], leg2: [[28, 64], [26, 78]] },
  special: { head: [32, 12], neck: [32, 23], hip: [32, 52], arm: [[46, 22], [58, 12]], arm2: [[18, 22], [6, 12]], leg: [[42, 70], [50, 91]], leg2: [[22, 70], [14, 91]] },
  freespecial: { head: [36, 14], neck: [34, 25], hip: [31, 54], arm: [[46, 32], [60, 34]], arm2: [[44, 36], [58, 40]], leg: [[42, 72], [48, 91]], leg2: [[24, 72], [16, 91]] },
  grab: { head: [36, 15], neck: [34, 26], hip: [31, 54], arm: [[44, 36], [54, 40]], arm2: [[40, 40], [50, 46]], leg: [[38, 72], [40, 91]], leg2: [[26, 72], [22, 91]] },
  throw: { head: [28, 14], neck: [29, 25], hip: [31, 54], arm: [[24, 18], [20, 6]], arm2: [[36, 18], [40, 6]], leg: [[38, 72], [42, 91]], leg2: [[24, 72], [18, 91]] },
  block: { head: [32, 15], neck: [32, 26], hip: [32, 55], arm: [[40, 34], [36, 22]], arm2: [[38, 38], [42, 26]], leg: [[38, 73], [40, 91]], leg2: [[26, 73], [24, 91]] },
  pain: { head: [24, 16], neck: [27, 27], hip: [32, 55], arm: [[22, 38], [16, 46]], arm2: [[34, 38], [38, 46]], leg: [[38, 72], [40, 91]], leg2: [[28, 72], [24, 91]] },
  fall: { head: [8, 84], neck: [17, 84], hip: [40, 86], arm: [[24, 78], [30, 74]], arm2: [[22, 90], [28, 92]], leg: [[50, 82], [61, 88]], leg2: [[50, 89], [61, 91]] },
  rise: { head: [36, 38], neck: [34, 48], hip: [30, 72], arm: [[40, 60], [44, 72]], arm2: [[26, 60], [22, 74]], leg: [[42, 76], [44, 91]], leg2: [[24, 86], [14, 91]] },
};
POSES.death = POSES.fall;
POSES.select = POSES.idle;
POSES.land = POSES.rise;
POSES.get = POSES.rise;
POSES.jumpland = POSES.rise;

export const POSE_NAMES = Object.keys(POSES);

/** One placeholder sprite. `scale` 1 = 64x96; bosses use more. */
export function figurePng(pose: string, hue: number, scale = 1): { png: Uint8Array; width: number; height: number } {
  const p = POSES[pose] ?? POSES.idle;
  const W = Math.round(64 * scale);
  const H = Math.round(96 * scale);
  const c = new Canvas8(W, H);
  const s = (q: P): P => [q[0] * scale, q[1] * scale];
  const r = (n: number) => Math.max(1, Math.round(n * scale));
  const limb = (from: P, [mid, end]: [P, P], col: number, rad: number, tip: number) => {
    c.line(...s(from), ...s(mid), r(rad), col);
    c.line(...s(mid), ...s(end), r(rad), col);
    c.disc(...s(end), r(tip), tip === 3 ? 5 : 4);
  };
  // Far limbs first (shaded), then body, then near limbs.
  limb(p.hip, p.leg2, 3, 3, 3);
  limb(p.neck, p.arm2, 3, 2.5, 2.5);
  c.line(...s(p.neck), ...s(p.hip), r(6), 2);
  c.line(...s(p.hip), ...s(p.hip), r(5), 3);
  c.disc(...s(p.head), r(7), 4);
  // Hair on the back of the head, eye at the front.
  c.disc(p.head[0] * scale - r(3), p.head[1] * scale - r(3), r(4), 5);
  c.set(p.head[0] * scale + r(3), p.head[1] * scale - r(1), 1);
  limb(p.hip, p.leg, 2, 3, 3);
  limb(p.neck, p.arm, 2, 2.5, 2.5);
  c.outline(1);
  return { png: encodeIndexedPng(W, H, c.px, figurePalette(hue)), width: W, height: H };
}

/** Anchor (offset) for figures: centre bottom. */
export function figureAnchor(scale = 1): [number, number] {
  return [Math.round(32 * scale), Math.round(92 * scale)];
}

/** A plain level panel: sky, a wall with windows, and a floor from `floorY` down. */
export function panelPng(width: number, height: number, floorY: number, hue: number): Uint8Array {
  const pal: RGB[] = Array.from({ length: 32 }, () => [0, 0, 0] as RGB);
  pal[0] = [255, 0, 255];
  for (let i = 0; i < 8; i++) pal[1 + i] = hsl((hue + 200) % 360, 0.45, 0.25 + i * 0.06); // sky gradient
  pal[10] = hsl(hue, 0.25, 0.3); // wall
  pal[11] = hsl(hue, 0.25, 0.22); // wall shade
  pal[12] = hsl((hue + 40) % 360, 0.6, 0.65); // lit window
  pal[13] = hsl(hue, 0.15, 0.42); // floor
  pal[14] = hsl(hue, 0.15, 0.36); // floor line
  pal[15] = hsl(hue, 0.1, 0.18); // kerb
  const c = new Canvas8(width, height);
  const wallTop = Math.round(floorY * 0.35);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let col: number;
      if (y < wallTop) col = 1 + Math.min(7, Math.floor((y / wallTop) * 8));
      else if (y < floorY) {
        const wx = x % 48;
        const wy = (y - wallTop) % 40;
        col = wx > 10 && wx < 30 && wy > 8 && wy < 28 ? (((x / 48) | 0) + ((y / 40) | 0)) % 3 ? 11 : 12 : 10;
      } else if (y < floorY + 3) col = 15;
      else col = (y - floorY) % 16 === 0 || (x + (y - floorY) * 2) % 64 === 0 ? 14 : 13;
      c.px[y * width + x] = col;
    }
  return encodeIndexedPng(width, height, c.px, pal);
}
