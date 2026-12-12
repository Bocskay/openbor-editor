import { describe, it, expect } from "vitest";
import * as P from "./portraits";
import { figurePng } from "./figure";
import { decodeIndexed, Indexed } from "./indexed";
import { parseText, serialize } from "./text";
import { parseEntity } from "./entity";
import { playerFiles } from "./newGame";

const figure = async () => (await decodeIndexed(figurePng("idle", 215, 1).png))!;

const entityText = [
  "name\tHero",
  "type\tplayer",
  "health\t100",
  "",
  "anim\tidle",
  "\tloop\t1",
  "\tdelay\t20",
  "\toffset\t32 90",
  "\tframe\tdata/chars/hero/idle1.png",
  "\tframe\tdata/chars/hero/idle2.png",
  "",
  "anim\tselect",
  "\tframe\tdata/chars/hero/old.png",
  "",
  "anim\twalk",
  "\tframe\tdata/chars/hero/walk.png",
  "",
].join("\r\n");

async function pack(img: Indexed, scale: 1 | 2 = 1) {
  const src = P.indexedToRgba(img);
  const frames: P.PackFrame[] = [
    { path: "data/chars/hero/idle1.png", image: img, offset: { x: 32, y: 90 }, delay: 20 },
    { path: "data/chars/hero/idle2.png", image: img, offset: { x: 32, y: 90 }, delay: 20 },
  ];
  return P.buildPack("data/chars/hero/select", src, frames, { ...P.defaultOptions(P.autoCrop(src)), displayScale: scale });
}

describe("portrait pack images", () => {
  it("quantises exactly when there are few colours, with colour 0 see-through", () => {
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 255, 255, 0, 0, 255]);
    const q = P.quantize({ width: 2, height: 2, data });
    expect(q.pixels[1]).toBe(0);
    expect(q.palette[q.pixels[0]]).toEqual([255, 0, 0]);
    expect(q.palette[q.pixels[2]]).toEqual([0, 255, 0]);
    expect(q.pixels[3]).toBe(q.pixels[0]);
  });

  it("keeps big pictures to 256 palette entries", () => {
    const w = 64;
    const data = new Uint8ClampedArray(w * w * 4);
    for (let i = 0; i < w * w; i++) data.set([i & 255, (i >> 4) & 255, (i * 7) & 255, 255], i * 4);
    const q = P.quantize({ width: w, height: w, data });
    expect(q.palette.length).toBeLessThanOrEqual(256);
    expect(q.pixels.every((p) => p > 0)).toBe(true);
  });

  it("crops a sprite to its head and shoulders in a 3:4 box", async () => {
    const img = await figure();
    const c = P.autoCrop(P.indexedToRgba(img));
    expect(c.w / c.h).toBeCloseTo(0.75, 1);
    expect(c.h).toBeLessThan(img.height);
    expect(c.y).toBeLessThan(img.height / 3);
  });

  it("draws the three card states at the chosen size, and they differ", async () => {
    const src = P.indexedToRgba(await figure());
    const o = P.defaultOptions(P.autoCrop(src));
    const [a, i, s] = (["active", "inactive", "selected"] as const).map((st) => P.renderCard(src, o, st));
    for (const c of [a, i, s]) {
      expect(c.width).toBe(36);
      expect(c.height).toBe(48);
      expect(c.palette.length).toBeLessThanOrEqual(256);
    }
    const rgb = (c: Indexed) => Array.from(c.pixels, (p) => c.palette[p].join()).join("|");
    expect(rgb(a)).not.toBe(rgb(i));
    expect(rgb(a)).not.toBe(rgb(s));
    // Cut corners are see-through.
    expect(a.pixels[0]).toBe(0);
    expect(P.renderIcon(src, o, "active").width).toBe(18);
  });

  it("makes the picked flash from the frame's own palette", async () => {
    const img = await figure();
    const f = P.flashFrame(img);
    expect(f.palette).toBe(img.palette);
    expect(f.pixels.length).toBe(img.pixels.length);
    expect(f.pixels.some((p, k) => p !== img.pixels[k])).toBe(true);
    // See-through stays see-through.
    img.pixels.forEach((p, k) => p === 0 && expect(f.pixels[k]).toBe(0));
  });

  it("lists every file of the pack in the character's select folder", async () => {
    const p = await pack(await figure());
    expect(p.images.map((i) => i.rel)).toEqual([
      "data/chars/hero/select/portrait.png",
      "data/chars/hero/select/portrait_off.png",
      "data/chars/hero/select/portrait_sel.png",
      "data/chars/hero/select/bust.png",
      "data/chars/hero/select/icon.png",
      "data/chars/hero/select/icondie.png",
      "data/chars/hero/select/flash.png",
    ]);
    // 1x: the choosing pose reuses the idle sprites.
    expect(p.waiting.map((f) => f.path)).toEqual(["data/chars/hero/idle1.png", "data/chars/hero/idle2.png"]);
    expect(p.pick.map((f) => f.path)).toEqual(["data/chars/hero/select/flash.png", "data/chars/hero/idle1.png", "data/chars/hero/select/flash.png", "data/chars/hero/idle1.png"]);
  });

  it("enlarges the select poses and their offsets at 2x", async () => {
    const img = await figure();
    const p = await pack(img, 2);
    const d = p.images.find((i) => i.rel.endsWith("display1.png"))!;
    expect(d.image.width).toBe(img.width * 2);
    expect(p.waiting[0]).toMatchObject({ path: "data/chars/hero/select/display1.png", offset: { x: 64, y: 180 } });
  });
});

describe("portrait pack in the entity", () => {
  it("adds icons and waiting, and keeps an existing select unless asked", async () => {
    const p = await pack(await figure());
    const doc = P.applyPack(parseText(entityText), p, { icons: true, waiting: true, pick: true, replace: false });
    const e = parseEntity(doc);
    const cmd = (c: string) => e.header.commands.find((x) => x.command === c)?.args[0];
    expect(cmd("icon")).toBe("data/chars/hero/select/icon.png");
    expect(cmd("icondie")).toBe("data/chars/hero/select/icondie.png");
    const waiting = e.anims.find((a) => a.name === "waiting")!;
    expect(waiting.loop?.[0]).toBe("1");
    expect(waiting.frames.map((f) => f.state.offset)).toEqual([{ x: 32, y: 90 }, { x: 32, y: 90 }]);
    expect(e.anims.find((a) => a.name === "select")!.frames[0].path).toBe("data/chars/hero/old.png");
    expect(serialize(doc).endsWith("\r\n")).toBe(true);
  });

  it("replaces select and icon when asked, without disturbing other animations", async () => {
    const p = await pack(await figure());
    let doc = P.applyPack(parseText(entityText), p, { icons: true, waiting: true, pick: true, replace: true });
    // Running it twice doesn't stack duplicates.
    doc = P.applyPack(doc, p, { icons: true, waiting: true, pick: true, replace: true });
    const e = parseEntity(doc);
    expect(e.header.commands.filter((c) => c.command === "icon")).toHaveLength(1);
    expect(e.anims.filter((a) => a.name === "select")).toHaveLength(1);
    expect(e.anims.filter((a) => a.name === "waiting")).toHaveLength(1);
    const sel = e.anims.find((a) => a.name === "select")!;
    expect(sel.loop?.[0]).toBe("0");
    expect(sel.frames.map((f) => f.state.delay)).toEqual([6, 6, 6, 40]);
    // walk inherited no delay from select before; it still gets the old value it had.
    const walk = e.anims.find((a) => a.name === "walk")!;
    expect(walk.frames[0].path).toBe("data/chars/hero/walk.png");
    expect(walk.frames[0].state.delay).toBe(20);
  });

  it("works on a New Game wizard character", async () => {
    const files = playerFiles({ name: "Kai", hue: 215, health: 100, speed: 10, jump: 4, run: true, combo: 3, jumpAttack: true, special: true, specials: [], grab: true, block: false } as never);
    const p = await pack(await figure());
    const doc = P.applyPack(parseText(files.text), p, { icons: true, waiting: true, pick: true, replace: true });
    const e = parseEntity(doc);
    expect(e.anims.filter((a) => a.name === "select")).toHaveLength(1);
    expect(e.header.commands.some((c) => c.command === "icon")).toBe(true);
    expect(e.anims.find((a) => a.name === "idle")!.frames.length).toBeGreaterThan(0);
  });
});
