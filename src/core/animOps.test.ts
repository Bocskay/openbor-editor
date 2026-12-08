import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseText, serialize, TextDoc } from "./text";
import { parseEntity, Entity } from "./entity";
import { addAnim, deleteAnim, duplicateAnim, renameAnim, insertFrames, deleteFrame, moveFrame, duplicateFrame } from "./animOps";

const TEMPLATES = join(__dirname, "..", "..", "..", "downloads", "samples");

function entityFiles(): string[] {
  if (!existsSync(TEMPLATES)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { if (n !== ".git" && n !== "test-mods") walk(p); }
      else if (/\.txt$/i.test(n) && /chars/i.test(p)) out.push(p);
    }
  };
  walk(TEMPLATES);
  return out;
}

/** What the engine would see: each animation's frames as (image, state). */
function snapshot(e: Entity) {
  return e.anims.map((a) => ({ name: a.name, frames: a.frames.map((f) => JSON.stringify([f.path, f.state])) }));
}

// Entities with frames and no script blocks in anims, to keep the run quick.
const files = entityFiles()
  .map((p) => ({ p, doc: parseText(readFileSync(p, "latin1")) }))
  .filter(({ doc }) => parseEntity(doc).anims.some((a) => a.frames.length > 1))
  .slice(0, 12);

describe.skipIf(!existsSync(TEMPLATES))("animation edits keep every other frame unchanged", () => {
  it("has entity samples", () => expect(files.length).toBeGreaterThan(0));

  for (const { p, doc } of files) {
    const name = p.split(/[\/]/).slice(-2).join("/");
    const e = parseEntity(doc);
    const before = snapshot(e);

    it(`frames: ${name}`, () => {
      e.anims.forEach((a, ai) => {
        a.frames.forEach((_, fi) => {
          // delete
          if (a.frames.length > 1) {
            const want = structuredClone(before);
            want[ai].frames.splice(fi, 1);
            expect(snapshot(parseEntity(deleteFrame(doc, e, ai, fi)))).toEqual(want);
          }
          // duplicate
          {
            const want = structuredClone(before);
            want[ai].frames.splice(fi + 1, 0, before[ai].frames[fi]);
            expect(snapshot(parseEntity(duplicateFrame(doc, e, ai, fi)))).toEqual(want);
          }
          // move later
          if (fi + 1 < a.frames.length) {
            const want = structuredClone(before);
            [want[ai].frames[fi], want[ai].frames[fi + 1]] = [want[ai].frames[fi + 1], want[ai].frames[fi]];
            expect(snapshot(parseEntity(moveFrame(doc, e, ai, fi, 1)))).toEqual(want);
          }
        });
        // insert before the first frame takes the first frame's state
        const st = JSON.parse(before[ai].frames[0])[1];
        const want = structuredClone(before);
        want[ai].frames.unshift(JSON.stringify(["data/x.gif", st]));
        expect(snapshot(parseEntity(insertFrames(doc, e, ai, -1, ["data/x.gif"])))).toEqual(want);
      });
    });

    it(`animations: ${name}`, () => {
      e.anims.forEach((a, ai) => {
        const want = structuredClone(before);
        want.splice(ai, 1);
        expect(snapshot(parseEntity(deleteAnim(doc, e, ai)))).toEqual(want);

        const dup = snapshot(parseEntity(duplicateAnim(doc, e, ai, "copy")));
        expect(dup.slice(0, -1)).toEqual(before);
        expect(dup.at(-1)).toEqual({ name: "copy", frames: before[ai].frames });
      });
      const renamed = parseEntity(renameAnim(doc, e, 0, "walk"));
      expect(renamed.anims[0].name).toBe("walk");
    });
  }
});

describe("addAnim", () => {
  it("appends a self-contained animation and keeps the file's final newline", () => {
    const doc: TextDoc = parseText("name Hero\r\nanim idle\r\n\tdelay 7\r\n\tframe data/a.gif\r\n");
    const out = addAnim(doc, parseEntity(doc), {
      name: "walk",
      path: "data/b.gif",
      loop: true,
      state: { offset: { x: 5, y: 9 }, delay: 12, bbox: { x: 1, y: 2, w: 3, h: 4 }, attack: null },
    });
    expect(serialize(out)).toBe(
      "name Hero\r\nanim idle\r\n\tdelay 7\r\n\tframe data/a.gif\r\n\r\nanim walk\r\n\tloop 1\r\n\tdelay 12\r\n\toffset 5 9\r\n\tbbox 1 2 3 4\r\n\tframe data/b.gif\r\n",
    );
  });
});

import { newEntityText } from "./newEntity";

describe("new entity template", () => {
  it("makes a playable starter character the parser reads back", () => {
    const text = newEntityText({ name: "Ken", type: "player", image: "data/chars/ken/idle1.gif", width: 80, height: 100, starter: true });
    const e = parseEntity(parseText(text));
    expect(e.header).toMatchObject({ name: "Ken", type: "player" });
    expect(e.anims.map((a) => a.name)).toEqual(["idle", "walk", "jump", "attack1", "pain", "fall", "rise", "death"]);
    const atk = e.anims.find((a) => a.name === "attack1")!;
    expect(atk.frames[0].state.attack).toMatchObject({ x: 40, y: 25, w: 36, h: 25 });
    expect(atk.frames[1].state.attack).toBeNull();
    expect(e.anims[0].frames[0].state).toMatchObject({ offset: { x: 40, y: 98 }, delay: 20, bbox: { x: 24, y: 10, w: 32, h: 85 } });
    expect(text.endsWith("\r\n")).toBe(true);
  });
});

describe("frame references", () => {
  const src = "anim attack1\n\tloop 1 1 3\n\tjumpframe 2 3\n\tcounterrange 1 2 1 1\n\tframe a\n\tframe b\n\tframe c\n\tframe d\nanim idle\n\tjumpframe 2\n\tframe x\n";
  const doc = parseText(src);
  const e = parseEntity(doc);
  const lines = (d: TextDoc) => serialize(d).split("\n");
  it("shift on insert", () => {
    expect(lines(insertFrames(doc, e, 0, 0, ["n"])).slice(1, 4)).toEqual(["\tloop 1 2 4", "\tjumpframe 3 3", "\tcounterrange 2 3 1 1"]);
  });
  it("follow a deleted or moved frame, and stay inside their animation", () => {
    const del = lines(deleteFrame(doc, e, 0, 1));
    expect(del.slice(1, 4)).toEqual(["\tloop 1 1 2", "\tjumpframe 1 3", "\tcounterrange 1 1 1 1"]);
    expect(del).toContain("\tjumpframe 2");
    expect(lines(moveFrame(doc, e, 0, 1, 1)).slice(1, 4)).toEqual(["\tloop 1 1 3", "\tjumpframe 1 3", "\tcounterrange 1 2 1 1"]);
  });
});
