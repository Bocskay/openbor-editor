import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseText, serialize } from "./text";
import { parseEntity, setFrameProp, newAttack } from "./entity";
import { parseModels } from "./models";

/** Real modules used as the round-trip test set (see G:\OpenBOR\downloads\samples). */
const SAMPLES = join(__dirname, "..", "..", "..", "downloads", "samples");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) { if (name !== ".git") walk(p, out); }
    else if (/\.txt$/i.test(name)) out.push(p);
  }
  return out;
}

const sampleFiles = existsSync(SAMPLES) ? walk(SAMPLES) : [];

describe.skipIf(!existsSync(SAMPLES))("round trip on the sample modules", () => {
  it("finds sample files", () => {
    expect(sampleFiles.length).toBeGreaterThan(10);
  });

  it("parses and saves every file byte for byte", () => {
    for (const f of sampleFiles) {
      // latin1 maps each byte to one char, so this checks exact bytes.
      const src = readFileSync(f, "latin1");
      expect(serialize(parseText(src)), f).toBe(src);
    }
  });

  it("finds every frame line in entity files", () => {
    let frames = 0;
    for (const f of sampleFiles) {
      const doc = parseText(readFileSync(f, "latin1"));
      const ent = parseEntity(doc);
      frames += ent.anims.reduce((n, a) => n + a.frames.length, 0);
    }
    expect(frames).toBeGreaterThan(1000);
  });
});

const ENTITY = [
  "name\tHero",
  "type\tplayer",
  "",
  "anim idle",
  "\tloop 1",
  "\tdelay 10",
  "\toffset 40 90",
  "\tbbox 10 10 30 80",
  "\tframe data/chars/hero/idle1.gif",
  "\tframe data/chars/hero/idle2.gif  # second",
  "\tdelay 20",
  "\tframe data/chars/hero/idle3.gif",
  "",
  "anim attack1",
  "\toffset 40 90",
  "\tframe data/chars/hero/a1.gif",
  "\tattack 50 20 30 20 8 1 0 0 0 0",
  "\tframe data/chars/hero/a2.gif",
  "\tattack 0 0 0 0 0",
  "\tframe data/chars/hero/a3.gif",
  "",
].join("\r\n");

describe("entity model", () => {
  const doc = parseText(ENTITY);
  const ent = parseEntity(doc);

  it("reads header and animations", () => {
    expect(ent.header.name).toBe("Hero");
    expect(ent.anims.map((a) => a.name)).toEqual(["idle", "attack1"]);
    expect(ent.anims[0].frames.map((f) => f.state.delay)).toEqual([10, 10, 20]);
    // delay carries into the next animation; offset and boxes reset
    expect(ent.anims[1].frames[0].state.delay).toBe(20);
    expect(ent.anims[1].frames[0].state.bbox).toBeNull();
    expect(ent.anims[1].frames[1].state.attack).toMatchObject({ x: 50, y: 20, w: 30, h: 20, command: "attack" });
    expect(ent.anims[1].frames[2].state.attack).toBeNull();
  });

  it("rewrites a frame's own line in place", () => {
    const out = setFrameProp(doc, ent, 0, 2, "delay", 30);
    // The next animation inherited delay 20, so it gets its own line to keep it.
    expect(serialize(out)).toBe(
      ENTITY.replace("\tdelay 20", "\tdelay 30").replace(
        "\toffset 40 90\r\n\tframe data/chars/hero/a1.gif",
        "\toffset 40 90\r\n\tdelay 20\r\n\tframe data/chars/hero/a1.gif",
      ),
    );
  });

  it("inserts a line and protects the next frame's inherited value", () => {
    const out = setFrameProp(doc, ent, 0, 0, "offset", { x: 42, y: 91 });
    const after = parseEntity(out);
    expect(after.anims[0].frames.map((f) => f.state.offset)).toEqual([
      { x: 42, y: 91 },
      { x: 40, y: 90 },
      { x: 40, y: 90 },
    ]);
    // everything else is untouched
    expect(out.lines.length).toBe(doc.lines.length + 1);
  });

  it("keeps damage and other attack arguments when moving a hit box", () => {
    const out = setFrameProp(doc, ent, 1, 1, "attack", { ...ent.anims[1].frames[1].state.attack!, x: 55, y: 25 });
    expect(serialize(out)).toContain("\tattack 55 25 30 20 8 1 0 0 0 0");
  });

  it("adds a hit box to a frame that had none without changing the others", () => {
    const out = setFrameProp(doc, ent, 1, 0, "attack", newAttack({ x: 1, y: 2, w: 3, h: 4 }));
    const after = parseEntity(out);
    expect(after.anims[1].frames[0].state.attack).toMatchObject({ x: 1, y: 2, w: 3, h: 4 });
    expect(after.anims[1].frames[1].state.attack).toMatchObject({ x: 50, y: 20 });
    expect(after.anims[1].frames[2].state.attack).toBeNull();
  });

  it("protects the next animation when the last frame's delay changes", () => {
    const out = setFrameProp(doc, ent, 0, 2, "delay", 30);
    expect(parseEntity(out).anims[1].frames[0].state.delay).toBe(20);
    // anim attack1 has no own delay, so a delay 20 line is not needed only if inherited value unchanged
    const out2 = setFrameProp(parseText(ENTITY.replace("\tdelay 20\r\n", "")), parseEntity(parseText(ENTITY.replace("\tdelay 20\r\n", ""))), 0, 2, "delay", 5);
    const e2 = parseEntity(out2);
    expect(e2.anims[0].frames.map((f) => f.state.delay)).toEqual([10, 10, 5]);
    expect(e2.anims[1].frames[0].state.delay).toBe(10);
  });

  it("does not treat script blocks as frames", () => {
    const d = parseText("anim idle\n@script\nframe = 1;\n@end_script\nframe a.gif\n");
    expect(parseEntity(d).anims[0].frames.length).toBe(1);
  });
});

describe("models.txt", () => {
  it("reads load and know entries", () => {
    const m = parseModels(parseText("maxattacks 5\nload\tFlash\tdata/chars/misc/flash.txt\n#load X y\nknow Apple data/chars/misc/apple.txt # item\n"));
    expect(m.entries.map((e) => [e.mode, e.name])).toEqual([
      ["load", "Flash"],
      ["know", "Apple"],
    ]);
    expect(m.settings[0]).toMatchObject({ command: "maxattacks", args: ["5"] });
  });
});

import { checkDoc, classifyFiles } from "./validate";
import { buildIndex } from "./paths";

function moduleFiles(root: string): string[] {
  const out: string[] = [];
  const rec = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) rec(p);
      else out.push(p.slice(root.length + 1).split("\\").join("/"));
    }
  };
  rec(root);
  return out;
}

describe("project checks on the default template", () => {
  const root = join(SAMPLES, "openbor_template_default", "openbor_template_default");
  const run = () => {
    const index = buildIndex(moduleFiles(root));
    const read = (rel: string | undefined) => (rel ? parseText(readFileSync(join(root, rel), "latin1")) : null);
    const kinds = classifyFiles(index, read(index.byLower.get("data/models.txt")), read(index.byLower.get("data/levels.txt")));
    const problems = [...kinds].flatMap(([rel, kind]) => checkDoc(kind, rel, read(rel)!, index));
    return { kinds, problems };
  };

  it.skipIf(!existsSync(root))("classifies files and flags the 3.x counterframe command", () => {
    const { kinds, problems } = run();
    expect([...kinds.values()].filter((k) => k === "entity").length).toBeGreaterThan(20);
    expect([...kinds.values()]).toContain("level");
    const unknown = problems.filter((p) => p.code === "unknown-command");
    expect(unknown.map((p) => p.file.toLowerCase())).toContain("data/chars/f04/f04.txt");
    expect(unknown.every((p) => /counterframe/i.test(p.message))).toBe(true);
  });
});

describe("script blocks", () => {
  it("skips inline level scripts that start after a command", () => {
    const d = parseText("spawn Bob\nspawnscript @script\nvoid main() {\n}\n@end_script\nat 100\n");
    const ent = parseEntity(d);
    expect(ent.header.commands.map((c) => c.command)).toEqual(["spawn", "spawnscript", "at"]);
  });
});

import { updateEntry, moveEntry, removeEntry, addEntry, setSetting } from "./models";

describe("models.txt edits", () => {
  const src = "maxattacks 4\r\n# players\r\nload\tKen\tdata/chars/ken/ken.txt # main\r\nload\tRyu\tdata/chars/ryu/ryu.txt\r\nknow\tThug\tdata/chars/thug/thug.txt\r\n";
  const doc = parseText(src);
  const m = parseModels(doc);

  it("updates one field and keeps the comment", () => {
    const out = serialize(updateEntry(doc, m.entries[0], { mode: "know", name: "Kenny" }));
    expect(out.split("\r\n")[2]).toBe("know\tKenny\tdata/chars/ken/ken.txt # main");
  });
  it("moves, removes and adds entries", () => {
    expect(serialize(moveEntry(doc, m, 0, 1)).split("\r\n").slice(2, 4)).toEqual([
      "load\tRyu\tdata/chars/ryu/ryu.txt",
      "load\tKen\tdata/chars/ken/ken.txt # main",
    ]);
    expect(serialize(moveEntry(doc, m, 0, -1))).toBe(src);
    expect(parseModels(removeEntry(doc, m.entries[1])).entries.map((e) => e.name)).toEqual(["Ken", "Thug"]);
    const added = serialize(addEntry(doc, m, { mode: "load", name: "Chun", path: "data/chars/chun/chun.txt" }));
    expect(added.split("\r\n")[4]).toBe("load\tChun\tdata/chars/chun/chun.txt");
  });
  it("sets settings in place or adds them", () => {
    expect(serialize(setSetting(doc, m, "maxattacks", "6")).split("\r\n")[0]).toBe("maxattacks 6");
    expect(serialize(setSetting(doc, m, "maxfreespecials", "10")).split("\r\n")[1]).toBe("maxfreespecials\t10");
  });
});
