/**
 * Character Portrait Pack: select-screen art for each player character, in the
 * style of the cyberpunk roster set (gunmetal frames, neon lines, glow).
 *
 * The engine's select screen (openbor.c selectplayer) has three states per player:
 *   inactive  not joined yet: only "Press Start" is drawn. In game, `icondie` is the HUD icon of a dead player.
 *   active    browsing: the model's `icon` is drawn at p{n}icon and `anim waiting` plays
 *             (with `selectin` / `selectout` around it in 4.0).
 *   selected  picked: `anim select` plays once, then "Ready!" shows.
 *
 * The pack writes, into <character folder>/select/:
 *   portrait.png, portrait_off.png, portrait_sel.png   roster cards (active, inactive, selected),
 *                                                       for menus and script-drawn select grids
 *   bust.png                                            unframed display bust
 *   icon.png, icondie.png                               HUD icons (`icon`, `icondie`)
 *   flash.png (display*.png when enlarged)              frames for `anim waiting` / `anim select`
 *
 * Cards, bust and icons are drawn with their own palette, so they can come from
 * any picture (quantised to 255 colours). The display frames are drawn with the
 * character's palette, so they are always made from its own sprites.
 */
import { Indexed, RGB } from "./indexed";
import { encodeIndexedPng } from "./figure";
import { Entity, Anim, parseEntity } from "./entity";
import { TextDoc, insertLine, replaceLine, deleteLine, rewriteArgs, tokenize } from "./text";

export type PortraitState = "active" | "inactive" | "selected";

/** Truecolour picture (RGBA, 8 bits per channel), as a canvas gives it. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** Region of the source picture (may reach past its edges: that part is see-through). */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FrameStyle = "neon" | "none";

export interface PackOptions {
  crop: Crop;
  /** Mirror the portrait (cards, bust and icons). */
  flip: boolean;
  /** Card height in pixels; the width is 3/4 of it. */
  cardSize: number;
  /** HUD icon size in pixels (square, from the top of the crop). */
  iconSize: number;
  /** Neon frame colour (active state). */
  accent: RGB;
  /** "none" when the picture already has its own frame. */
  frame: FrameStyle;
  /** Coloured glow behind the character inside the frame (otherwise see-through). */
  backdrop: boolean;
  /** Display frames (waiting / select) at 1× (reuse the sprites) or 2× (enlarged copies). */
  displayScale: 1 | 2;
}

/** Neon colours from the cyberpunk select UI set (blue, magenta, amber, green, violet). */
export const ACCENTS: { name: string; rgb: RGB }[] = [
  { name: "Blue", rgb: [40, 150, 255] },
  { name: "Magenta", rgb: [230, 60, 230] },
  { name: "Amber", rgb: [255, 170, 30] },
  { name: "Green", rgb: [60, 220, 80] },
  { name: "Violet", rgb: [150, 80, 255] },
  { name: "Teal", rgb: [60, 220, 210] },
  { name: "Red", rgb: [255, 60, 60] },
];
export const CARD_SIZES = [32, 40, 48, 64, 80, 96, 128];
export const ICON_SIZES = [16, 18, 20, 24, 32];
export const cardWidth = (h: number) => Math.round((h * 3) / 4);

export function defaultOptions(crop: Crop, accent: RGB = ACCENTS[0].rgb): PackOptions {
  return { crop, flip: false, cardSize: 48, iconSize: 18, accent, frame: "neon", backdrop: true, displayScale: 1 };
}

// ---------- colour ----------

const dist = (a: RGB, b: RGB) => {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return 2 * dr * dr + 4 * dg * dg + 3 * db * db;
};

/** Nearest colour in a palette (index 0, see-through, is never picked). */
export class Pal {
  private cache = new Map<number, number>();
  constructor(public colours: RGB[]) {}
  get(c: RGB): number {
    const key = (c[0] << 16) | (c[1] << 8) | c[2];
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    let best = 0;
    let bd = Infinity;
    for (let i = 1; i < this.colours.length; i++) {
      const d = dist(this.colours[i], c);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    this.cache.set(key, best);
    return best;
  }
}

const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * t)) as RGB;
const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/** Inactive look: grey, darker and a little cool. */
export function dimColour(c: RGB): RGB {
  const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  const g = l * 0.45 + 14;
  return [clamp8(g), clamp8(g), clamp8(g + 8)];
}

/** An indexed sprite as RGBA (colour 0 see-through). */
export function indexedToRgba(img: Indexed): Rgba {
  const data = new Uint8ClampedArray(img.width * img.height * 4);
  for (let i = 0; i < img.pixels.length; i++) {
    const p = img.pixels[i];
    if (!p) continue;
    const c = img.palette[p] ?? [0, 0, 0];
    data.set([c[0], c[1], c[2], 255], i * 4);
  }
  return { width: img.width, height: img.height, data };
}

/**
 * Truecolour to an 8-bit indexed image: colour 0 is see-through (alpha under
 * 128), up to 255 others. Exact when the picture has 255 colours or fewer,
 * otherwise a median-cut palette.
 */
export function quantize(img: Rgba, maxColours = 255): Indexed {
  const n = img.width * img.height;
  const counts = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    if (img.data[i * 4 + 3] < 128) continue;
    const k = (img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2];
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const rgb = (k: number): RGB => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  let colours: RGB[];
  if (counts.size <= maxColours) colours = [...counts.keys()].map(rgb);
  else {
    type Box = { cols: [number, number][] };
    const boxes: Box[] = [{ cols: [...counts.entries()] }];
    const range = (b: Box, ch: number) => {
      let lo = 255;
      let hi = 0;
      for (const [k] of b.cols) {
        const v = (k >> (16 - ch * 8)) & 255;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      return hi - lo;
    };
    while (boxes.length < maxColours) {
      // Split the box with the widest colour range (weighted by how many pixels it covers).
      let bi = -1;
      let bs = -1;
      let bch = 0;
      boxes.forEach((b, i) => {
        if (b.cols.length < 2) return;
        const w = Math.sqrt(b.cols.reduce((s, c) => s + c[1], 0));
        for (let ch = 0; ch < 3; ch++) {
          const sc = range(b, ch) * w;
          if (sc > bs) {
            bs = sc;
            bi = i;
            bch = ch;
          }
        }
      });
      if (bi < 0) break;
      const b = boxes[bi];
      const sh = 16 - bch * 8;
      b.cols.sort((x, y) => ((x[0] >> sh) & 255) - ((y[0] >> sh) & 255));
      const total = b.cols.reduce((s, c) => s + c[1], 0);
      let acc = 0;
      let cut = 1;
      for (let i = 0; i < b.cols.length - 1; i++) {
        acc += b.cols[i][1];
        if (acc >= total / 2) {
          cut = i + 1;
          break;
        }
        cut = i + 1;
      }
      boxes.splice(bi, 1, { cols: b.cols.slice(0, cut) }, { cols: b.cols.slice(cut) });
    }
    colours = boxes.map((b) => {
      let r = 0;
      let g = 0;
      let bl = 0;
      let t = 0;
      for (const [k, c] of b.cols) {
        r += ((k >> 16) & 255) * c;
        g += ((k >> 8) & 255) * c;
        bl += (k & 255) * c;
        t += c;
      }
      return [Math.round(r / t), Math.round(g / t), Math.round(bl / t)] as RGB;
    });
  }
  // Colour 0: see-through magenta, as OpenBOR artists use.
  const palette: RGB[] = [[255, 0, 255], ...colours];
  const pal = new Pal(palette);
  const exact = new Map<number, number>();
  if (counts.size <= maxColours) colours.forEach((c, i) => exact.set((c[0] << 16) | (c[1] << 8) | c[2], i + 1));
  const pixels = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (img.data[i * 4 + 3] < 128) continue;
    const c: RGB = [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]];
    pixels[i] = exact.get((c[0] << 16) | (c[1] << 8) | c[2]) ?? pal.get(c);
  }
  return { width: img.width, height: img.height, pixels, palette };
}

// ---------- sizing ----------

function opaque(img: Rgba, x: number, y: number) {
  return img.data[(y * img.width + x) * 4 + 3] >= 128;
}

/** Head-and-shoulders crop in the card's 3:4 shape: the top of the visible pixels, centred on them. */
export function autoCrop(img: Rgba): Crop {
  let x0 = img.width;
  let y0 = img.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      if (opaque(img, x, y)) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return fitCrop(img.width, img.height);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  // A picture that is mostly filled (a portrait, not a sprite): use all of it.
  if (bw > img.width * 0.9 && bh > img.height * 0.9) return fitCrop(img.width, img.height);
  const h = Math.max(4, Math.min(bh, Math.round(Math.max(bh * 0.45, (Math.min(bw, bh) * 0.8 * 4) / 3))));
  const w = Math.round((h * 3) / 4);
  const top = Math.max(0, y0 - 2);
  // Centre on the visible pixels in the crop's rows (the head, not an outstretched arm).
  let sx = 0;
  let n = 0;
  for (let y = top; y < Math.min(img.height, top + Math.round(h * 0.6)); y++)
    for (let x = x0; x <= x1; x++)
      if (opaque(img, x, y)) {
        sx += x;
        n++;
      }
  const cx = n ? sx / n : (x0 + x1) / 2;
  return { x: Math.round(cx - w / 2), y: top, w, h };
}

/** The biggest 3:4 crop that fits a picture, centred (top-aligned when tall). */
export function fitCrop(w: number, h: number): Crop {
  const ch = Math.min(h, Math.round((w * 4) / 3));
  const cw = Math.round((ch * 3) / 4);
  return { x: Math.round((w - cw) / 2), y: 0, w: cw, h: ch };
}

/**
 * Resample a crop into a w×h RGBA box. Shrinking averages the pixels it covers
 * (for big pictures), growing repeats them (keeps pixel art sharp).
 */
export function resample(img: Rgba, crop: Crop, w: number, h: number, flip: boolean): Rgba {
  const out = new Uint8ClampedArray(w * h * 4);
  const sx = crop.w / w;
  const sy = crop.h / h;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const fx = flip ? w - 1 - x : x;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let cnt = 0;
      const ax = crop.x + fx * sx;
      const ay = crop.y + y * sy;
      const xs = Math.max(1, Math.round(sx));
      const ys = Math.max(1, Math.round(sy));
      for (let j = 0; j < ys; j++)
        for (let i = 0; i < xs; i++) {
          const px = Math.floor(sx >= 1 ? ax + i : ax + sx / 2);
          const py = Math.floor(sy >= 1 ? ay + j : ay + sy / 2);
          cnt++;
          if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
          const o = (py * img.width + px) * 4;
          const al = img.data[o + 3];
          r += img.data[o] * al;
          g += img.data[o + 1] * al;
          b += img.data[o + 2] * al;
          a += al;
        }
      const o = (y * w + x) * 4;
      if (a) {
        out[o] = r / a;
        out[o + 1] = g / a;
        out[o + 2] = b / a;
      }
      out[o + 3] = a / cnt;
    }
  return { width: w, height: h, data: out };
}

// ---------- cards ----------

const METAL_HI: RGB = [118, 124, 138];
const METAL: RGB = [74, 79, 92];
const METAL_LO: RGB = [44, 47, 56];
const OUTLINE: RGB = [12, 13, 18];
const HAZARD: RGB = [240, 180, 30];

/**
 * A portrait card in one state, in the cyberpunk roster style: gunmetal frame
 * with cut corners, a neon inner line and a coloured glow behind the character.
 * Inactive is grey and dim, selected glows brighter and gets a corner marker.
 */
export function renderCardRgba(src: Rgba, o: PackOptions, state: PortraitState, h = o.cardSize, w = cardWidth(h), crop = o.crop): Rgba {
  const out = new Uint8ClampedArray(w * h * 4);
  const put = (x: number, y: number, c: RGB, a = 255) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    out.set([c[0], c[1], c[2], a], (y * w + x) * 4);
  };
  const neon: RGB = state === "inactive" ? [96, 100, 110] : state === "selected" ? mix(o.accent, [255, 255, 255], 0.45) : o.accent;
  const framed = o.frame === "neon";
  const m = framed ? Math.max(2, Math.round(Math.min(w, h) / 14)) : 0; // metal band
  const cut = framed ? Math.max(2, Math.round(Math.min(w, h) / 9)) : 0; // corner cut
  const inside = (x: number, y: number, inset: number) => {
    const c = Math.max(0, cut - inset);
    const X = Math.min(x - inset, w - 1 - inset - x);
    const Y = Math.min(y - inset, h - 1 - inset - y);
    return X >= 0 && Y >= 0 && X + Y >= c;
  };
  // Picture area.
  const iw = w - m * 2;
  const ih = h - m * 2;
  const face = resample(src, crop, iw, ih, o.flip);
  const cx = iw / 2;
  const cy = ih / 2;
  const maxR = Math.hypot(cx, cy);
  for (let y = 0; y < ih; y++)
    for (let x = 0; x < iw; x++) {
      const X = x + m;
      const Y = y + m;
      if (framed && !inside(X, Y, m)) continue;
      const fo = (y * iw + x) * 4;
      let c: RGB = [face.data[fo], face.data[fo + 1], face.data[fo + 2]];
      const a = face.data[fo + 3] / 255;
      let back: RGB | null = null;
      if (o.backdrop && framed) {
        const t = Math.min(1, Math.hypot(x - cx, (y - cy) * 0.8) / maxR);
        const glow = state === "inactive" ? ([40, 42, 50] as RGB) : mix(o.accent, [0, 0, 0], state === "selected" ? 0.35 : 0.5);
        back = mix(glow, [10, 11, 16], t);
      }
      if (a < 0.5 && !back) continue;
      if (state === "inactive") c = dimColour(c);
      else if (state === "selected") c = mix(c, [255, 255, 255], 0.08);
      put(X, Y, back ? mix(back, c, a) : c);
    }
  if (framed) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!inside(x, y, 0) || inside(x, y, m)) continue;
        // Gunmetal, lit from the top left; the outermost pixel is a dark outline.
        const edge = !inside(x, y, 1);
        const lit = y < h / 2;
        let c = edge ? OUTLINE : lit ? mix(METAL_HI, METAL, y / (h / 2)) : mix(METAL, METAL_LO, (y - h / 2) / (h / 2));
        if (state === "selected") c = mix(c, neon, 0.45);
        if (state === "inactive") c = dimColour(mix(c, [0, 0, 0], 0.1));
        put(x, y, c);
      }
    // Neon line along the inside of the band (2px when selected), with a soft glow inwards.
    const lw = state === "selected" ? 2 : 1;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!inside(x, y, m - lw) || inside(x, y, m)) continue;
        put(x, y, neon);
      }
    if (state !== "inactive")
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          if (!inside(x, y, m) || inside(x, y, m + 1)) continue;
          const o4 = (y * w + x) * 4;
          const under: RGB = out[o4 + 3] ? [out[o4], out[o4 + 1], out[o4 + 2]] : [10, 11, 16];
          put(x, y, mix(under, neon, 0.55));
        }
    // Hazard stripes on the bottom band of bigger cards.
    if (h >= 48 && m >= 3) {
      const y0 = h - m + 1;
      const x0 = Math.round(w * 0.45);
      const x1 = w - cut - 2;
      for (let y = y0; y < h - 1; y++)
        for (let x = x0; x < x1; x++) if (inside(x, y, 1)) put(x, y, Math.floor((x + y) / 2) % 2 ? (state === "inactive" ? [70, 70, 74] : HAZARD) : OUTLINE);
    }
    // Rivets.
    if (m >= 3)
      for (const [x, y] of [
        [cut + 1, Math.floor(m / 2)],
        [w - cut - 2, Math.floor(m / 2)],
        [Math.floor(m / 2), h - cut - 2],
        [w - 1 - Math.floor(m / 2), cut + 1],
      ])
        put(x, y, state === "inactive" ? [120, 120, 126] : [170, 176, 190]);
  } else if (state === "selected") {
    // Picture has its own frame: a 1px neon outline marks the pick.
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) if (x === 0 || y === 0 || x === w - 1 || y === h - 1) put(x, y, neon);
  }
  if (state === "selected" && h >= 24) {
    // Corner marker so "picked" reads even on a busy screen.
    const s = Math.max(3, Math.round(h / 9));
    const ox = w - m - 1;
    const oy = m;
    for (let y = 0; y < s; y++) for (let x = 0; x < s - y; x++) put(ox - x, oy + y, neon);
  }
  return { width: w, height: h, data: out };
}

export function renderCard(src: Rgba, o: PackOptions, state: PortraitState, h = o.cardSize, w = cardWidth(h)): Indexed {
  return quantize(renderCardRgba(src, o, state, h, w));
}

/** HUD icon: a square from the top of the crop (the face), framed like the cards. */
export function iconCrop(c: Crop): Crop {
  return { x: c.x, y: c.y, w: c.w, h: c.w };
}

export function renderIcon(src: Rgba, o: PackOptions, state: PortraitState): Indexed {
  const s = o.iconSize;
  // Small icons: a plain 1px neon frame reads better than the metal band.
  const rgba = renderCardRgba(src, { ...o, frame: "none" }, state, s, s, iconCrop(o.crop));
  if (o.frame === "neon") {
    const neon: RGB = state === "inactive" ? [96, 100, 110] : o.accent;
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) if (x === 0 || y === 0 || x === s - 1 || y === s - 1) rgba.data.set([...(x + y === 0 || x + y === 2 * s - 2 ? OUTLINE : neon), 255], (y * s + x) * 4);
  }
  return quantize(rgba);
}

/** Unframed bust for display (menus, script-drawn screens): the crop, twice the card size. */
export function renderBust(src: Rgba, o: PackOptions): Indexed {
  const h = o.cardSize * 2;
  return quantize(resample(src, o.crop, cardWidth(h), h, o.flip));
}

/** Copy of a frame with every colour pushed toward white (the "picked" flash), using only the frame's own colours. */
export function flashFrame(img: Indexed, amount = 0.55): Indexed {
  const pal = new Pal(img.palette);
  const map = img.palette.map((c, i) => (i === 0 ? 0 : pal.get(mix(c, [255, 255, 255], amount))));
  return { ...img, pixels: img.pixels.map((i) => (i ? map[i] ?? i : 0)), palette: img.palette };
}

export function scaleImage(img: Indexed, k: number): Indexed {
  if (k === 1) return img;
  const w = img.width * k;
  const h = img.height * k;
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = img.pixels[Math.floor(y / k) * img.width + Math.floor(x / k)];
  return { width: w, height: h, pixels: px, palette: img.palette };
}

export const png = (img: Indexed) => encodeIndexedPng(img.width, img.height, img.pixels, img.palette);

// ---------- the pack ----------

export interface PackFrame {
  /** Image path as written in the entity. */
  path: string;
  image: Indexed;
  offset: { x: number; y: number };
  delay: number;
}

export interface PackParts {
  /** HUD icon and icondie. */
  icons: boolean;
  /** anim waiting (active display). */
  waiting: boolean;
  /** anim select (selected display, played when picked). */
  pick: boolean;
  /** Replace waiting / select / icons the character already has. */
  replace: boolean;
}

export interface PackImage {
  /** Module-relative path ("data/..."). */
  rel: string;
  image: Indexed;
}

export interface Pack {
  dir: string;
  images: PackImage[];
  /** Lines to write into the entity. */
  icon: string;
  icondie: string;
  waiting: { path: string; offset: { x: number; y: number }; delay: number }[];
  pick: { path: string; offset: { x: number; y: number }; delay: number }[];
}

/** Folder the pack goes in: a "select" folder next to the entity file. */
export function packDir(entityRel: string): string {
  const i = entityRel.lastIndexOf("/");
  return `${i >= 0 ? entityRel.slice(0, i) : "data/chars"}/select`;
}

export const PACK_FILES = {
  active: "portrait.png",
  inactive: "portrait_off.png",
  selected: "portrait_sel.png",
  bust: "bust.png",
  icon: "icon.png",
  icondie: "icondie.png",
} as const;

/**
 * Build every image of the pack and the frames for the entity.
 * `source` is the portrait's picture (a sprite or an imported image); `idle`
 * are the character's frames the display animations are made from.
 */
export function buildPack(dir: string, source: Rgba, idle: PackFrame[], o: PackOptions): Pack {
  const images: PackImage[] = [
    { rel: `${dir}/${PACK_FILES.active}`, image: renderCard(source, o, "active") },
    { rel: `${dir}/${PACK_FILES.inactive}`, image: renderCard(source, o, "inactive") },
    { rel: `${dir}/${PACK_FILES.selected}`, image: renderCard(source, o, "selected") },
    { rel: `${dir}/${PACK_FILES.bust}`, image: renderBust(source, o) },
    { rel: `${dir}/${PACK_FILES.icon}`, image: renderIcon(source, o, "active") },
    { rel: `${dir}/${PACK_FILES.icondie}`, image: renderIcon(source, o, "inactive") },
  ];
  const k = o.displayScale;
  const frames = idle.slice(0, 8);
  const ref = (rel: string) => "data/" + rel.slice(5);
  // Display frames keep the character's own palette and pixels, so colour sets (remaps) still work.
  const waiting = frames.map((f, i) => {
    if (k === 1) return { path: f.path, offset: f.offset, delay: f.delay };
    const rel = `${dir}/display${frames.length > 1 ? i + 1 : ""}.png`;
    images.push({ rel, image: scaleImage(f.image, k) });
    return { path: ref(rel), offset: { x: f.offset.x * k, y: f.offset.y * k }, delay: f.delay };
  });
  const first = frames[0];
  const pick: Pack["pick"] = [];
  if (first) {
    const flashRel = `${dir}/${k === 1 ? "flash" : "display_flash"}.png`;
    images.push({ rel: flashRel, image: scaleImage(flashFrame(first.image), k) });
    const normal = waiting[0];
    const flash = { path: ref(flashRel), offset: normal.offset };
    // Flash twice, then hold: the engine shows "Ready!" once this ends.
    pick.push({ ...flash, delay: 6 }, { ...normal, delay: 6 }, { ...flash, delay: 6 }, { ...normal, delay: 40 });
  }
  return { dir, images, icon: ref(`${dir}/${PACK_FILES.icon}`), icondie: ref(`${dir}/${PACK_FILES.icondie}`), waiting, pick };
}

// ---------- entity edits ----------

function sepOf(text: string): { indent: string; sep: string } {
  const lt = tokenize(text);
  return { indent: lt.indent, sep: lt.tokens.length > 1 ? text.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t" };
}

/** Set a header command (the last one wins in the engine), or add it after the header's last command. */
export function setHeaderCommand(doc: TextDoc, ent: Entity, command: string, args: string[]): TextDoc {
  const cur = ent.header.commands.filter((c) => c.command === command).pop();
  if (cur) return replaceLine(doc, cur.line, rewriteArgs(doc.lines[cur.line].text, args));
  const last = ent.header.commands[ent.header.commands.length - 1];
  const st = last ? sepOf(doc.lines[last.line].text) : { indent: "", sep: "\t" };
  const at = last ? last.line + 1 : (ent.anims[0]?.line ?? doc.lines.length);
  return insertLine(doc, at, `${st.indent}${command}${st.sep}${args.join(" ")}`);
}

function animBlock(doc: TextDoc, ent: Entity, name: string, frames: Pack["waiting"], loop: boolean): string[] {
  const ref = ent.anims[0];
  const fst = ref?.frames[0] ? sepOf(doc.lines[ref.frames[0].line].text) : { indent: "\t", sep: "\t" };
  const i = fst.indent || "\t";
  const s = fst.sep;
  const animSep = ref ? sepOf(doc.lines[ref.line].text).sep : s;
  const out = [`anim${animSep}${name}`, `${i}loop${s}${loop ? 1 : 0}`];
  let delay = -1;
  let off = "";
  for (const f of frames) {
    if (f.delay !== delay) out.push(`${i}delay${s}${f.delay}`);
    delay = f.delay;
    const o = `${f.offset.x} ${f.offset.y}`;
    if (o !== off) out.push(`${i}offset${s}${o}`);
    off = o;
    out.push(`${i}frame${s}${f.path}`);
  }
  return out;
}

function appendBlock(doc: TextDoc, block: string[]): TextDoc {
  const last = doc.lines[doc.lines.length - 1];
  const endsWithNewline = doc.lines.length > 1 && last.text === "" && last.eol === "";
  const contentLast = endsWithNewline ? doc.lines[doc.lines.length - 2] : last;
  const out = contentLast && contentLast.text.trim() !== "" ? ["", ...block] : block;
  let d = doc;
  // Insert before the trailing empty line so the file still ends with a newline.
  let at = endsWithNewline ? d.lines.length - 1 : d.lines.length;
  for (const t of out) d = insertLine(d, at++, t);
  return d;
}

function removeAnim(doc: TextDoc, ent: Entity, a: Anim): TextDoc {
  // Keep the delay the next animation may inherit from this one.
  const idx = ent.anims.indexOf(a);
  const next = ent.anims[idx + 1]?.frames[0];
  if (next && next.propLines.delay === undefined) {
    const st = sepOf(doc.lines[next.line].text);
    doc = insertLine(doc, next.line, `${st.indent}delay${st.sep}${next.state.delay}`);
  }
  for (let l = a.end - 1; l >= a.line; l--) doc = deleteLine(doc, l);
  return doc;
}

/** What the pack would change in an entity, for the dialog's summary. */
export function packPlan(ent: Entity, parts: PackParts) {
  const has = (n: string) => ent.anims.some((a) => a.name.toLowerCase() === n);
  const hasIcon = ent.header.commands.some((c) => c.command === "icon");
  return {
    icons: parts.icons && (!hasIcon || parts.replace),
    waiting: parts.waiting && (!has("waiting") || parts.replace),
    pick: parts.pick && (!has("select") || parts.replace),
    keeps: [parts.icons && hasIcon && !parts.replace && "icon", parts.waiting && has("waiting") && !parts.replace && "waiting", parts.pick && has("select") && !parts.replace && "select"].filter(Boolean) as string[],
  };
}

/** Write the pack's icons and animations into an entity file. */
export function applyPack(doc: TextDoc, pack: Pack, parts: PackParts): TextDoc {
  let ent = parseEntity(doc);
  const plan = packPlan(ent, parts);
  if (plan.icons) {
    doc = setHeaderCommand(doc, ent, "icon", [pack.icon]);
    ent = parseEntity(doc);
    doc = setHeaderCommand(doc, ent, "icondie", [pack.icondie]);
    ent = parseEntity(doc);
  }
  const put = (name: string, frames: Pack["waiting"], loop: boolean) => {
    for (const a of [...ent.anims].reverse()) if (a.name.toLowerCase() === name) doc = removeAnim(doc, ent, a), (ent = parseEntity(doc));
    doc = appendBlock(doc, animBlock(doc, ent, name, frames, loop));
    ent = parseEntity(doc);
  };
  if (plan.waiting && pack.waiting.length) put("waiting", pack.waiting, true);
  if (plan.pick && pack.pick.length) put("select", pack.pick, false);
  return doc;
}

/** The frames a pack's display animations start from: idle, else the first animation with frames. */
export function displayAnim(ent: Entity): Anim | null {
  const byName = (n: string) => ent.anims.find((a) => a.name.toLowerCase() === n && a.frames.length);
  return byName("idle") ?? ent.anims.find((a) => a.frames.length && a.name.toLowerCase() !== "waiting" && a.name.toLowerCase() !== "select") ?? null;
}
