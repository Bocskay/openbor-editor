/**
 * New Game: turns the wizard's answers (style, players, bosses, levels) into
 * module files on top of a starter template. Characters get placeholder
 * figures for every move so the game runs at once; levels get plain panels.
 */
import { figurePng, figureAnchor, panelPng } from "./figure";
import { parseText } from "./text";
import { parseModels } from "./models";
import { BOSS_MARK } from "./catalog";

export type GameStyle = "beatemup" | "sidescroller" | "fighter";

/** Game styles. `hidden` ones still generate (and are tested) but aren't offered in the wizard. */
export const STYLES: { id: GameStyle; title: string; blurb: string; template: RegExp; hidden?: boolean }[] = [
  {
    id: "beatemup",
    title: "Beat 'em up",
    blurb: "Walk through streets fighting groups of enemies. Characters move left, right, up and down the screen. Up to 4 players together.",
    template: /template_default/i,
  },
  {
    id: "sidescroller",
    title: "Side-scroller",
    blurb: "Run and jump left and right only, like a platform action game. Enemies come from the sides.",
    template: /template_2d/i,
  },
  {
    id: "fighter",
    title: "One-on-one fighter",
    blurb: "Pick a fighter and face rivals one at a time in single-screen arenas, with special moves done by joystick motions.",
    template: /template_2d/i,
    // Taken out of the New Game wizard at Nathan's request (2026-12-06).
    hidden: true,
  },
];

export interface SpecialMove {
  /** Joystick motion and button, e.g. "D F A" (Down, Forward, Attack). */
  input: string;
  name: string;
}

export interface PlayerSpec {
  name: string;
  hue: number;
  health: number;
  speed: number;
  /** Jump height (engine units; 4 is normal). */
  jump: number;
  run: boolean;
  grab: boolean;
  block: boolean;
  /** Hits in the basic attack combo (1 to 3). */
  combo: number;
  jumpAttack: boolean;
  /** Attack+Jump screen-clearing special. */
  special: boolean;
  specials: SpecialMove[];
}

export interface BossSpec {
  name: string;
  hue: number;
  health: number;
  /** Size compared to players (1 = same). */
  size: number;
}

export interface LevelSpec {
  name: string;
  /** Length in screens (fighter arenas are one screen). */
  screens: number;
  enemies: number;
  /** Boss name or "" for none. */
  boss: string;
  hue: number;
}

export interface GameSpec {
  name: string;
  style: GameStyle;
  players: PlayerSpec[];
  bosses: BossSpec[];
  /** The standard enemy that fills levels. */
  enemy: { name: string; hue: number; health: number };
  levels: LevelSpec[];
  screen: { w: number; h: number };
  lives: number;
  credits: number;
  music: string | null;
}

export function defaultPlayer(i: number, style: GameStyle): PlayerSpec {
  const fighter = style === "fighter";
  return {
    name: `Player${i + 1}`,
    hue: [215, 0, 130, 48, 280, 25, 175, -1][i % 8],
    health: fighter ? 120 : 100,
    speed: 10,
    jump: 4,
    run: style !== "fighter",
    grab: style === "beatemup",
    block: fighter,
    combo: 3,
    jumpAttack: true,
    special: style !== "fighter",
    specials: fighter
      ? [
          { input: "D F A", name: "Fireball" },
          { input: "F D F A", name: "Rising strike" },
        ]
      : [],
  };
}

export function defaultBoss(i: number, style: GameStyle): BossSpec {
  return { name: style === "fighter" ? `Rival${i + 1}` : `Boss${i + 1}`, hue: [0, 280, 25, 130, 48][i % 5], health: style === "fighter" ? 120 : 200 + i * 50, size: style === "fighter" ? 1 : 1.3 };
}

export function defaultLevel(i: number, style: GameStyle, boss: string): LevelSpec {
  return { name: `Level${i + 1}`, screens: style === "fighter" ? 1 : 4, enemies: style === "fighter" ? 0 : 6, boss, hue: [210, 30, 120, 270, 0, 60][i % 6] };
}

/** Moves a special can be: joystick words and buttons, for checking typed inputs. */
const INPUT_KEYS = new Set(["u", "d", "f", "b", "a", "j", "s", "k", "a2", "a3", "a4"]);
export function badInput(input: string): string | null {
  const t = input.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!t.length) return "Type a motion, e.g. D F A";
  const bad = t.find((x) => !INPUT_KEYS.has(x));
  if (bad) return `"${bad}" isn't a direction (U D F B) or button (A J S K)`;
  if (!["a", "j", "s", "k", "a2", "a3", "a4"].includes(t[t.length - 1])) return "End with a button (A attack, J jump, S special)";
  return null;
}

// ---------- characters ----------

interface Hit {
  frame: number;
  box: [number, number, number, number];
  damage: number;
  knockdown: boolean;
}
interface AnimDef {
  name: string;
  frames: { pose: string; delay: number }[];
  loop?: boolean;
  hit?: Hit;
  noBody?: boolean;
  extra?: string[];
}

const A = (name: string, poses: string[], delay: number, more: Partial<AnimDef> = {}): AnimDef => ({ name, frames: poses.map((pose) => ({ pose, delay })), ...more });

function playerAnims(p: PlayerSpec): AnimDef[] {
  const out: AnimDef[] = [A("idle", ["idle"], 20, { loop: true }), A("walk", ["walk1", "walk2"], 12, { loop: true })];
  if (p.run) out.push(A("run", ["run1", "run2"], 8, { loop: true }));
  out.push(A("jump", ["jump"], 10));
  const combo: [string, Hit][] = [
    ["attack1", { frame: 1, box: [44, 22, 20, 12], damage: 6, knockdown: false }],
    ["attack2", { frame: 1, box: [42, 14, 22, 12], damage: 8, knockdown: false }],
    ["attack3", { frame: 1, box: [42, 42, 22, 16], damage: 12, knockdown: true }],
  ];
  for (const [name, hit] of combo.slice(0, Math.max(1, Math.min(3, p.combo)))) out.push(A(name, ["idle", name, name], 8, { hit }));
  if (p.jumpAttack) out.push(A("jumpattack", ["jumpattack", "jumpattack"], 10, { hit: { frame: 0, box: [44, 50, 20, 18], damage: 10, knockdown: true } }));
  if (p.special) out.push(A("special", ["special", "special"], 12, { hit: { frame: 0, box: [0, 0, 64, 96], damage: 15, knockdown: true } }));
  p.specials.forEach((_, i) => out.push(A(`freespecial${i ? i + 1 : ""}`, ["idle", "freespecial", "freespecial"], 10, { hit: { frame: 1, box: [44, 20, 20, 24], damage: 14, knockdown: true } })));
  if (p.grab) out.push(A("grab", ["grab"], 20, { loop: true }), A("throw", ["grab", "throw", "throw"], 12));
  if (p.block) out.push(A("block", ["block"], 10, { loop: true }));
  out.push(...painAnims(), A("select", ["select"], 20, { loop: true }));
  return out;
}

function painAnims(): AnimDef[] {
  return [A("pain", ["pain"], 20), A("fall", ["pain", "fall"], 20, { noBody: true }), A("rise", ["rise"], 20, { noBody: true }), A("death", ["fall", "fall"], 60, { noBody: true })];
}

function enemyAnims(strong: boolean): AnimDef[] {
  const out = [
    A("idle", ["idle"], 20, { loop: true }),
    A("walk", ["walk1", "walk2"], 14, { loop: true }),
    A("attack1", ["idle", "attack1", "attack1"], 10, { hit: { frame: 1, box: [44, 22, 20, 12], damage: strong ? 10 : 5, knockdown: false } }),
  ];
  if (strong)
    out.push(
      A("attack2", ["idle", "attack3", "attack3"], 12, { hit: { frame: 1, box: [42, 42, 22, 16], damage: 15, knockdown: true } }),
      A("jump", ["jump"], 10),
      A("jumpattack", ["jumpattack", "jumpattack"], 10, { hit: { frame: 0, box: [44, 50, 20, 18], damage: 12, knockdown: true } }),
    );
  return [...out, ...painAnims()];
}

/** Rivals in a fighter play like players. */
function rivalAnims(): AnimDef[] {
  const p = { ...defaultPlayer(0, "fighter"), grab: false };
  return playerAnims(p).filter((a) => a.name !== "select");
}

interface CharOut {
  rel: string;
  text: string;
  images: { rel: string; bytes: Uint8Array }[];
}

function charFiles(o: { name: string; header: string[]; anims: AnimDef[]; hue: number; scale: number }): CharOut {
  const dir = `data/chars/${o.name.toLowerCase()}`;
  const ref = (pose: string) => `${dir}/${pose}.png`;
  const poses = [...new Set(o.anims.flatMap((a) => a.frames.map((f) => f.pose)))];
  const images = poses.map((pose) => ({ rel: ref(pose), bytes: figurePng(pose, o.hue, o.scale).png }));
  const s = (v: number) => Math.round(v * o.scale);
  const [ax, ay] = figureAnchor(o.scale);
  const body = [s(20), s(8), s(24), s(84)].join(" ");
  const out = [...o.header, "", "# Placeholder figures: replace each animation's frames with your own sprites in the editor."];
  for (const a of o.anims) {
    out.push("", `anim\t${a.name}`);
    if (a.loop) out.push("\tloop\t1");
    out.push(`\toffset\t${ax} ${ay}`, `\tbbox\t${a.noBody ? "0 0 0 0" : body}`);
    a.extra?.forEach((l) => out.push(`\t${l}`));
    let delay = -1;
    a.frames.forEach((f, i) => {
      if (f.delay !== delay) out.push(`\tdelay\t${f.delay}`);
      delay = f.delay;
      if (a.hit && i === a.hit.frame) out.push(`\tattack\t${a.hit.box.map(s).join(" ")} ${a.hit.damage} ${a.hit.knockdown ? 1 : 0} 0 0 0 0`);
      if (a.hit && i === a.hit.frame + 1) out.push("\tattack\t0 0 0 0 0 0");
      out.push(`\tframe\t${ref(f.pose)}`);
    });
  }
  return { rel: `${dir}/${o.name.toLowerCase()}.txt`, text: out.join("\r\n") + "\r\n", images };
}

export function playerFiles(p: PlayerSpec): CharOut {
  const header = [`name\t${p.name}`, "type\tplayer", `health\t${p.health}`, `speed\t${p.speed}`, `jumpheight\t${p.jump}`, "shadow\t3"];
  if (p.run) header.push(`running\t${Math.round(p.speed * 1.8)} ${p.jump} 2 1 0`);
  header.push(`atchain\t${Array.from({ length: Math.max(1, Math.min(3, p.combo)) }, (_, i) => i + 1).join(" ")}`);
  p.specials.forEach((m, i) => header.push(`com\t${m.input.trim().toLowerCase().split(/\s+/).join(" ")} freespecial${i ? i + 1 : ""}\t# ${m.name}`));
  return charFiles({ name: p.name, header, anims: playerAnims(p), hue: p.hue, scale: 1 });
}

export function enemyFiles(e: { name: string; hue: number; health: number }): CharOut {
  return charFiles({ name: e.name, header: [`name\t${e.name}`, "type\tenemy", `health\t${e.health}`, "speed\t8", "shadow\t3"], anims: enemyAnims(false), hue: e.hue, scale: 1 });
}

export function bossFiles(b: BossSpec, style: GameStyle): CharOut {
  const header = [`name\t${b.name}`, "type\tenemy", BOSS_MARK, `health\t${b.health}`, "speed\t9", "shadow\t3"];
  if (style === "fighter") header.push("jumpheight\t4", "aggression\t20");
  return charFiles({ name: b.name, header, anims: style === "fighter" ? rivalAnims() : enemyAnims(true), hue: b.hue, scale: b.size });
}

// ---------- levels ----------

/** Where the floor is, and the walkable z band, for each style. */
export function floorFor(style: GameStyle, screen: { w: number; h: number }) {
  if (style === "beatemup") {
    const top = Math.round(screen.h * 0.62);
    return { floorY: top - 10, z: [top, screen.h - 6, top] as [number, number, number] };
  }
  const y = Math.round(screen.h * 0.85);
  return { floorY: y - 4, z: [y, y, y] as [number, number, number] };
}

export function levelFiles(l: LevelSpec, spec: GameSpec): { rel: string; text: string; images: { rel: string; bytes: Uint8Array }[] } {
  const { w, h } = spec.screen;
  const { floorY, z } = floorFor(spec.style, spec.screen);
  const fighter = spec.style === "fighter";
  const screens = fighter ? 1 : Math.max(1, l.screens);
  const panelRel = `data/bgs/${l.name.toLowerCase()}/panel.png`;
  const lines: string[] = [];
  if (spec.music) lines.push(`music\t\t${spec.music}`);
  lines.push(`panel\t\t${panelRel}\tnone\tnone`, `order\t\t${"a".repeat(screens)}`);
  if (fighter) lines.push("settime\t\t99");
  lines.push("", "# Spawns: drag them around in the editor's stage view.");
  const zMid = (i: number) => (z[0] === z[1] ? z[0] : Math.round(z[0] + ((z[1] - z[0]) * ((i * 37) % 100)) / 100));
  const length = screens * w;
  for (let i = 0; i < l.enemies; i++) {
    const at = Math.round((i * Math.max(0, length - w)) / Math.max(1, l.enemies));
    lines.push("", `spawn\t${spec.enemy.name}`, `coords\t${Math.round(w * (i % 2 ? 0.15 : 0.85))} ${zMid(i)}`, `at\t${at}`);
  }
  if (l.boss) lines.push("", `spawn\t${l.boss}`, "boss\t1", `coords\t${Math.round(w * 0.8)} ${zMid(7)}`, `at\t${Math.max(0, length - w)}`);
  return { rel: `data/levels/${l.name.toLowerCase()}.txt`, text: lines.join("\r\n") + "\r\n", images: [{ rel: panelRel, bytes: panelPng(w, h, floorY, l.hue < 0 ? 0 : l.hue) }] };
}

// ---------- registry files ----------

/**
 * The template's models.txt without the template's own characters, plus the
 * new game's. `drop` = lower-case module paths of entity files left out.
 */
export function newModelsText(templateModels: string, drop: Set<string>, add: { mode: "load" | "know"; name: string; path: string }[]): string {
  const doc = parseText(templateModels);
  const eol = doc.eol || "\r\n";
  const m = parseModels(doc);
  const gone = new Set(m.entries.filter((e) => drop.has(e.path.toLowerCase().replace(/\\/g, "/"))).map((e) => e.line));
  const kept = doc.lines.filter((_, i) => !gone.has(i)).map((l) => l.text);
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  const width = Math.max(8, ...add.map((a) => a.name.length + 1));
  return [...kept, "", "# Made by the New Game wizard", ...add.map((a) => `${a.mode}\t${a.name.padEnd(width)}\t${a.path}`), ""].join(eol);
}

/** Template levels.txt settings before its first set, then one game mode with the new levels. */
export function newLevelsText(templateLevels: string, spec: GameSpec, levelRels: string[]): string {
  const doc = parseText(templateLevels);
  const eol = doc.eol || "\r\n";
  const first = doc.lines.findIndex((l) => /^\s*set\s/i.test(l.text));
  const globals = (first < 0 ? doc.lines : doc.lines.slice(0, first)).map((l) => l.text);
  while (globals.length && !globals[globals.length - 1].trim()) globals.pop();
  const { z } = floorFor(spec.style, spec.screen);
  const out = [...globals, "", `set\t${spec.name.replace(/\s+/g, "_")}`, `lives\t${spec.lives}`, `credits\t${spec.credits}`];
  if (spec.style === "fighter") out.push("maxplayers\t1");
  out.push(`z\t${z.join(" ")}`);
  for (const r of levelRels) out.push(`file\t${r}`);
  return [...out, ""].join(eol);
}

export interface GeneratedGame {
  /** Text files (module-relative). */
  texts: { rel: string; text: string }[];
  images: { rel: string; bytes: Uint8Array }[];
  models: { mode: "load" | "know"; name: string; path: string }[];
  levelRels: string[];
}

export function generateGame(spec: GameSpec): GeneratedGame {
  const texts: GeneratedGame["texts"] = [];
  const images: GeneratedGame["images"] = [];
  const models: GeneratedGame["models"] = [];
  const add = (c: CharOut, mode: "load" | "know", name: string) => {
    texts.push({ rel: c.rel, text: c.text });
    images.push(...c.images);
    models.push({ mode, name, path: c.rel });
  };
  for (const p of spec.players) add(playerFiles(p), "load", p.name);
  if (spec.levels.some((l) => l.enemies > 0)) add(enemyFiles(spec.enemy), "know", spec.enemy.name);
  for (const b of spec.bosses) add(bossFiles(b, spec.style), "know", b.name);
  const levelRels: string[] = [];
  for (const l of spec.levels) {
    const f = levelFiles(l, spec);
    texts.push({ rel: f.rel, text: f.text });
    images.push(...f.images);
    levelRels.push(f.rel);
  }
  return { texts, images, models, levelRels };
}

/** Names must be single words the engine accepts, and unique. */
export function nameProblem(name: string, taken: string[]): string | null {
  if (!name) return "Needs a name.";
  if (!/^[A-Za-z][\w-]*$/.test(name)) return "Use letters and numbers only, no spaces, starting with a letter.";
  if (taken.filter((t) => t.toLowerCase() === name.toLowerCase()).length > 1) return "Another character already has this name.";
  return null;
}

// ---------- assembling the folder ----------

export interface GameIO {
  listFiles(root: string): Promise<string[]>;
  readText(abs: string): Promise<string>;
  writeText(root: string, rel: string, text: string): Promise<unknown>;
  writeBytes(root: string, rel: string, bytes: Uint8Array): Promise<unknown>;
  copyTree(from: string, to: string, skip: string[]): Promise<number>;
}

const join = (a: string, b: string) => a.replace(/[\\/]+$/, "") + "/" + b;

/**
 * Build a new game in `dest` (an empty folder): copy the template's data
 * folder without its characters and levels, then write the new game's files.
 */
export async function buildNewGame(spec: GameSpec, templateRoot: string, dest: string, io: GameIO, progress: (s: string) => void = () => {}) {
  progress("Reading the template…");
  const tFiles = await io.listFiles(templateRoot);
  const find = (rel: string) => tFiles.find((f) => f.toLowerCase() === rel.toLowerCase());
  const dataDir = tFiles.find((f) => /^data\//i.test(f))?.split("/")[0] ?? "data";
  const modelsRel = find("data/models.txt");
  const levelsRel = find("data/levels.txt");
  if (!modelsRel || !levelsRel) throw new Error("The template has no data/models.txt or data/levels.txt.");
  const modelsText = await io.readText(join(templateRoot, modelsRel));
  const levelsText = await io.readText(join(templateRoot, levelsRel));
  // Which template entities are characters (left out) and which are helpers (kept).
  const entries = parseModels(parseText(modelsText)).entries;
  const fwd = (p: string) => p.split(String.fromCharCode(92)).join("/");
  const dirOf = (p: string) => fwd(p.toLowerCase()).replace(/\/[^/]*$/, "");
  const charDirs = new Set<string>();
  const keepDirs = new Set<string>();
  const missing = new Set<string>();
  for (const e of entries) {
    const rel = find(fwd(e.path));
    // The template's own broken entries (file missing) are left out too.
    if (!rel) {
      missing.add(fwd(e.path.toLowerCase()));
      continue;
    }
    let type = "none";
    try {
      type = /^\s*type\s+(\S+)/im.exec(await io.readText(join(templateRoot, rel)))?.[1]?.toLowerCase() ?? "none";
    } catch {
      /* unreadable: keep */
    }
    const d = dirOf(e.path);
    if (["player", "enemy", "npc"].includes(type)) {
      // Character folders (data/chars/x...) go with everything in them; a file loose in data/chars only drops itself.
      // A folder named after the character (chars/maria/maria.txt) goes whole, with its projectiles and effects.
      // Otherwise (a shared folder such as chars/misc) only the entry is dropped.
      const file = fwd(e.path.toLowerCase()).replace(/^.*\//, "").replace(/\.txt$/, "");
      if (d.split("/").length >= 3 && d.split("/").pop() === file) charDirs.add(d);
      else missing.add(fwd(e.path.toLowerCase()));
    } else keepDirs.add(d);
  }
  // A folder goes if it only holds characters (and no kept helper lives inside it).
  // A character's folder goes with its projectiles and effects (helpers inside it).
  const skipDirs = [...charDirs].filter((d) => ![...charDirs].some((o) => o !== d && d.startsWith(o + "/")));
  const under = (p: string, dirs: string[]) => dirs.some((d) => p === d || p.startsWith(d + "/"));
  const drop = new Set(entries.map((e) => fwd(e.path.toLowerCase())).filter((p) => missing.has(p) || under(dirOf(p), skipDirs)));
  // Paths in the data folder, relative to it, for copyTree.
  const skip = [...skipDirs, "data/levels", "data/models.txt", "data/levels.txt"].map((p) => p.replace(/^data\//, ""));
  // Level art lives in data/bgs/<stage>/; keep loose files there (title, select screen) but not stage folders.
  const bgSub = new Set(tFiles.filter((f) => /^data\/bgs\/[^/]+\//i.test(f)).map((f) => f.split("/")[2].toLowerCase()));
  const keptBg = new Set([...keepDirs].filter((d) => d.startsWith("data/bgs/")).map((d) => d.split("/")[2]));
  for (const b of bgSub) if (!keptBg.has(b)) skip.push(`bgs/${b}`);
  progress("Copying the template…");
  const n = await io.copyTree(join(templateRoot, dataDir), join(dest, "data"), skip.map((s) => s.toLowerCase()));
  progress(`Copied ${n} template files. Making characters and levels…`);
  const g = generateGame(spec);
  for (const im of g.images) await io.writeBytes(dest, im.rel, im.bytes);
  for (const t of g.texts) await io.writeText(dest, t.rel, t.text);
  await io.writeText(dest, "data/models.txt", newModelsText(modelsText, drop, g.models));
  await io.writeText(dest, "data/levels.txt", newLevelsText(levelsText, spec, g.levelRels));
  // An empty Paks/bor.pak makes the engine play the data folder directly (as the templates ship).
  await io.writeBytes(dest, "Paks/bor.pak", new Uint8Array(0));
  progress("Done.");
  return { copied: n, made: g.texts.length + g.images.length + 2 };
}
