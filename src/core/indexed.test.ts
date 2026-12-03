import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { decodeIndexed, withPalette, readPaletteOnly, remapPalette } from "./indexed";

const SANDBOX = "G:/OpenBOR/projects/template-sandbox/Data/Chars/Caine/";
const have = existsSync(SANDBOX + "idle01.gif");

describe.skipIf(!have)("indexed images (sandbox sprites)", () => {
  it("decodes a GIF sprite to palette indexes", async () => {
    const b = new Uint8Array(readFileSync(SANDBOX + "idle01.gif"));
    const img = (await decodeIndexed(b))!;
    expect(img.width).toBeGreaterThan(10);
    expect(img.pixels.length).toBe(img.width * img.height);
    expect(Math.max(...img.pixels)).toBeLessThan(img.palette.length);
    // Most of a sprite is background (index 0) and the rest are real colours.
    expect(new Set(img.pixels).size).toBeGreaterThan(5);
  });
  it("swaps the palette and nothing else", async () => {
    const b = new Uint8Array(readFileSync(SANDBOX + "idle01.gif"));
    const pal = readPaletteOnly(b)!;
    const red = pal.map((c, i) => (i === 5 ? ([255, 0, 0] as [number, number, number]) : c));
    const out = withPalette(b, red);
    expect(readPaletteOnly(out)![5]).toEqual([255, 0, 0]);
    expect(withPalette(b, pal)).toEqual(b);
    const a = (await decodeIndexed(b))!;
    const c = (await decodeIndexed(out))!;
    expect(c.pixels).toEqual(a.pixels);
  });
  it("decodes and re-palettes an indexed PNG", async () => {
    const b = new Uint8Array(readFileSync("G:/OpenBOR/projects/template-sandbox/Data/Chars/Bred/Fall1.png"));
    const img = await decodeIndexed(b);
    if (!img) return; // not indexed: nothing to check
    expect(Math.max(...img.pixels)).toBeLessThan(img.palette.length);
    // Same palette in = same bytes out, so the PLTE checksum is computed correctly.
    expect(withPalette(b, img.palette)).toEqual(b);
    const pal = img.palette.map((c, i) => (i === 3 ? ([1, 2, 3] as [number, number, number]) : c));
    expect(readPaletteOnly(withPalette(b, pal))![3]).toEqual([1, 2, 3]);
  });
  it("turns a legacy remap into a palette", async () => {
    const base = (await decodeIndexed(new Uint8Array(readFileSync(SANDBOX + "idle01.gif"))))!;
    const map = (await decodeIndexed(new Uint8Array(readFileSync(SANDBOX + "alt1.gif"))))!;
    const pal = remapPalette(base, map);
    expect(pal.length).toBe(base.palette.length);
    expect(pal.some((c, i) => c.join() !== base.palette[i].join())).toBe(true);
  });
});
