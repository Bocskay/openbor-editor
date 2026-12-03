import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, statSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { generateGame, buildNewGame, defaultPlayer, defaultBoss, defaultLevel, GameSpec, GameStyle, badInput, GameIO } from "./newGame";
import { parseText } from "./text";
import { parseEntity } from "./entity";
import { parseLevel } from "./level";
import { decodeIndexed } from "./indexed";
import { checkDoc } from "./validate";
import { buildIndex } from "./paths";

function spec(style: GameStyle): GameSpec {
  const bosses = [defaultBoss(0, style)];
  return {
    name: "Test Game",
    style,
    players: [defaultPlayer(0, style), defaultPlayer(1, style)],
    bosses,
    enemy: { name: "Grunt", hue: 120, health: 30 },
    levels: [defaultLevel(0, style, ""), defaultLevel(1, style, bosses[0].name)],
    screen: { w: 320, h: 240 },
    lives: 3,
    credits: 3,
    music: null,
  };
}

describe("new game generation", () => {
  for (const style of ["beatemup", "sidescroller", "fighter"] as GameStyle[]) {
    it(`makes playable files for a ${style}`, async () => {
      const g = generateGame(spec(style));
      const players = g.texts.filter((t) => g.models.find((m) => m.path === t.rel && m.mode === "load"));
      expect(players).toHaveLength(2);
      for (const t of g.texts.filter((x) => x.rel.startsWith("data/chars/"))) {
        const e = parseEntity(parseText(t.text));
        expect(e.anims.find((a) => a.name === "idle")).toBeTruthy();
        // Every frame image is generated.
        for (const a of e.anims) for (const f of a.frames) expect(g.images.some((im) => im.rel === f.path)).toBe(true);
      }
      const lv = parseLevel(parseText(g.texts.find((t) => t.rel === "data/levels/level2.txt")!.text));
      expect(lv.entries.some((en) => en.name === "Boss1" || en.name === "Rival1")).toBe(true);
      // Only commands the engine knows, and no missing files.
      const index = buildIndex([...g.texts.map((t) => t.rel), ...g.images.map((i) => i.rel)]);
      for (const t of g.texts) {
        const ps = checkDoc(t.rel.startsWith("data/levels/") ? "level" : "entity", t.rel, parseText(t.text), index);
        expect(ps.map((p) => `${t.rel}:${p.line + 1} ${p.message}`)).toEqual([]);
      }
      const img = await decodeIndexed(g.images[0].bytes);
      expect(img?.width).toBe(64);
    });
  }
  it("checks special move inputs", () => {
    expect(badInput("D F A")).toBeNull();
    expect(badInput("D F")).toMatch(/button/);
    expect(badInput("D X A")).toMatch(/X/i);
  });
});

const TEMPLATES = "G:/OpenBOR/downloads/samples";
const nodeIO: GameIO = {
  async listFiles(root) {
    const out: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else out.push(p.slice(root.length + 1).split("\\").join("/"));
      }
    };
    walk(root);
    return out;
  },
  async readText(abs) {
    return readFileSync(abs, "latin1");
  },
  async writeText(root, rel, text) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text, "utf8");
  },
  async writeBytes(root, rel, bytes) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), bytes);
  },
  async copyTree(from, to, skip) {
    let n = 0;
    const go = (s: string, d: string, rel: string) => {
      mkdirSync(d, { recursive: true });
      for (const name of readdirSync(s)) {
        const r = rel ? `${rel}/${name}` : name;
        if (skip.includes(r.toLowerCase())) continue;
        if (statSync(join(s, name)).isDirectory()) go(join(s, name), join(d, name), r);
        else (copyFileSync(join(s, name), join(d, name)), n++);
      }
    };
    go(from, to, "");
    return n;
  },
};

describe.skipIf(!existsSync(TEMPLATES))("new game folders from the templates", () => {
  const cases: [GameStyle, string][] = [
    ["beatemup", `${TEMPLATES}/openbor_template_default/openbor_template_default`],
    ["sidescroller", `${TEMPLATES}/openbor_template_2D/openbor_template_2D`],
    ["fighter", `${TEMPLATES}/openbor_template_2D/openbor_template_2D`],
  ];
  for (const [style, tpl] of cases)
    it(`builds a ${style} game folder`, async () => {
      const dest = join(process.env.NEWGAME_OUT ?? tmpdir(), `openbor-newgame-${style}`);
      rmSync(dest, { recursive: true, force: true });
      await buildNewGame(spec(style), tpl, dest, nodeIO);
      const models = readFileSync(join(dest, "data/models.txt"), "utf8");
      expect(models).toMatch(/load\s+Player1/);
      // Template characters are gone, helpers stay.
      expect(models).not.toMatch(/\bCaine\b|\bCyclops\b/);
      expect(models).toMatch(/\bFlash\b/);
      const levels = readFileSync(join(dest, "data/levels.txt"), "utf8");
      expect(levels).toMatch(/file\s+data\/levels\/level1\.txt/);
      // Every load/know path exists.
      const files = (await nodeIO.listFiles(dest)).map((f) => f.toLowerCase());
      for (const m of models.matchAll(/^\s*(?:load|know)\s+\S+\s+(\S+)/gim)) expect(files).toContain(m[1].toLowerCase());
    }, 60000);
});
