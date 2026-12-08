import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseText, serialize } from "./text";
import { scanCommands } from "./scan";
import { parseLevel, addSpawn, moveSpawn, setShape, addShape, deleteEntry, setEntryCommand, shapeCorners, panelSequence, setOrder, addLayer } from "./level";

const SAMPLES = join(__dirname, "..", "..", "..", "downloads", "samples");
function levelFiles(): string[] {
  if (!existsSync(SAMPLES)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { if (n !== ".git") walk(p); }
      else if (/[\\/]levels[\\/][^\\/]+\.txt$/i.test(p) && !/levels\.txt$/i.test(n)) out.push(p);
    }
  };
  walk(SAMPLES);
  return out;
}

describe.skipIf(!existsSync(SAMPLES))("level model on the sample stages", () => {
  const files = levelFiles();
  it("finds stages", () => expect(files.length).toBeGreaterThan(5));
  it("closes every entry with its own at line, entries don't overlap", () => {
    let entries = 0, walls = 0;
    for (const p of files) {
      const doc = parseText(readFileSync(p, "latin1"));
      const lv = parseLevel(doc);
      const ats = scanCommands(doc).filter((c) => c.command === "at").length;
      expect(lv.entries.length, p).toBe(ats);
      lv.entries.forEach((e, i) => {
        expect(e.start <= e.atLine, p).toBe(true);
        if (i) expect(e.start > lv.entries[i - 1].atLine, p).toBe(true);
      });
      entries += lv.entries.length;
      walls += lv.walls.length;
    }
    expect(entries).toBeGreaterThan(100);
    expect(walls).toBeGreaterThan(10);
  });
});

const STAGE = [
  "music\tdata/music/a.bor",
  "background\tdata/bgs/b.gif",
  "panel\tdata/bgs/p1.gif\tnone\tnone",
  "panel\tdata/bgs/p2.gif\tnone\tnone",
  "order\tab",
  "wall 0 182 0 0 61 5 15 3000",
  "spawn\tSherry",
  "coords\t490 210",
  "at\t10",
  "group 3 3",
  "at 288",
  "spawn\tQbee",
  "health\t30",
  "coords\t-30 190",
  "at\t300",
  "",
].join("\r\n");

describe("level edits", () => {
  const doc = parseText(STAGE);
  const lv = parseLevel(doc);
  const L = (d: typeof doc) => serialize(d).split("\r\n");

  it("reads layers, order, walls and entries", () => {
    expect(panelSequence(lv).map((p) => p.path)).toEqual(["data/bgs/p1.gif", "data/bgs/p2.gif"]);
    expect(lv.entries.map((e) => [e.kind, e.name, e.at])).toEqual([["spawn", "Sherry", 10], ["group", "group 3 3", 288], ["spawn", "Qbee", 300]]);
    expect(lv.settings.map((s) => s.command)).toEqual(["music"]);
    expect(shapeCorners(lv.walls[0])).toEqual([[0, 182], [5, 182], [61, 167], [0, 167]]);
  });
  it("adds a spawn in at order", () => {
    const out = L(addSpawn(doc, lv, { name: "Advol", at: 100, x: 400, z: 200 }));
    expect(out.slice(9, 12)).toEqual(["spawn\tAdvol", "coords\t400 200", "at\t100"]);
    expect(L(addSpawn(doc, lv, { name: "Boss", at: 999, x: 1, z: 2 })).slice(-4)).toEqual(["spawn\tBoss", "coords\t1 2", "at\t999", ""]);
  });
  it("moves a spawn and re-sorts it when at passes another entry", () => {
    expect(L(moveSpawn(doc, lv, lv.entries[0], { x: 100, z: 200 })).slice(7, 9)).toEqual(["coords\t100 200", "at\t10"]);
    const out = parseLevel(moveSpawn(doc, lv, lv.entries[0], { at: 400 }));
    expect(out.entries.map((e) => [e.name, e.at])).toEqual([["group 3 3", 288], ["Qbee", 300], ["Sherry", 400]]);
  });
  it("edits shapes and entry commands", () => {
    expect(L(setShape(doc, lv.walls[0], { x: 10, depth: 20.5 }))[5]).toBe("wall 10 182 0 0 61 5 20.5 3000");
    expect(L(addShape(doc, lv, "hole", { x: 1, z: 2, upperleft: 0, lowerleft: 0, upperright: 50, lowerright: 50, depth: 30, alt: 0 }))[6]).toBe("hole 1 2 0 0 50 50 30 0");
    expect(L(setEntryCommand(doc, lv.entries[2], "health", ["45"]))[12]).toBe("health\t45");
    expect(L(setEntryCommand(doc, lv.entries[0], "alias", ["Boss_Sherry"]))[7]).toBe("alias\tBoss_Sherry");
    expect(L(setEntryCommand(doc, lv.entries[2], "health", null))).not.toContain("health\t30");
    expect(parseLevel(deleteEntry(doc, lv.entries[1])).entries.map((e) => e.at)).toEqual([10, 300]);
  });
  it("edits layers and order", () => {
    const d = addLayer(doc, lv, "panel", "data/bgs/p3.gif", ["none", "none"]);
    const lv2 = parseLevel(d);
    expect(L(setOrder(d, lv2, "abcab"))[5]).toBe("order\tabcab");
    expect(panelSequence(parseLevel(setOrder(d, lv2, "abcab"))).length).toBe(5);
  });
});

import { zBoundsFor, screenSize } from "./level";
describe("stage context", () => {
  it("z bounds and screen size", () => {
    const lv = parseText("set A\nz 176 244 160\nfile data/levels/s1.txt\nz 162 244 160\nfile data/levels/S2.txt\n");
    expect(zBoundsFor(lv, "data/levels/s2.txt")).toEqual({ min: 162, max: 244, bgheight: 160 });
    expect(screenSize(parseText("# video 3\nvideo   0\n"))).toEqual({ w: 320, h: 240 });
    expect(screenSize(parseText("video 480x272"))).toEqual({ w: 480, h: 272 });
  });
});
