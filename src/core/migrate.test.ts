import { describe, it, expect } from "vitest";
import { parseText, serialize } from "./text";
import { findFixes, applyFixes } from "./migrate";

describe("4.0 migration", () => {
  it("rewrites counterframe and dot", () => {
    const doc = parseText("anim attack1\r\n\tcounterframe 2 1 0 # keep\r\n\tattack1 10 10 20 20 5\r\n\tdot 0 1000 1 6 100\r\n\tframe a.gif\r\n");
    const fx = findFixes(doc);
    expect(fx.map((f) => f.line)).toEqual([1, 3]);
    const out = serialize(applyFixes(doc, fx)).split("\r\n");
    expect(out[1]).toBe("\tcounterrange 2 2 1 0 # keep");
    expect(out.slice(3, 8)).toEqual([
      "\tattack.damage.recursive.index 0",
      "\tattack.damage.recursive.time 1000",
      "\tattack.damage.recursive.mode 1",
      "\tattack.damage.recursive.force 6",
      "\tattack.damage.recursive.rate 100",
    ]);
    expect(out[8]).toBe("\tframe a.gif");
  });
});
