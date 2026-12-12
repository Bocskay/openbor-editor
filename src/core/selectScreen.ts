/**
 * The player select screen, as the engine builds it from several files
 * (openbor.c selectplayer(), spawnexample(), load_levelorder(), load_models()):
 *
 *   levels.txt  p{n}smenu {x} {z} {readyX} {readyY}   where each player's character stands, and "Ready!"
 *               p{n}namej {nameX} {nameY} {heroX} {heroY} {startX} {startY} {font}
 *               maxplayers / single, nosame {char} {colour}, ifcomplete (secret players), noshare, unlockbg
 *               set steps: select {file}, skipselect [names...]
 *   models.txt  colourselect 1, spdirection {p1} {p2} {p3} {p4}, load/know order = cycle order
 *   select file music, background, load {name} {flag}, allowselect {names...}
 *   entity      type player, secret {1} {clearcount}, icon, anim waiting / select / selectin / selectout
 *
 * With no select file the engine uses data/bgs/select (data/bgs/unlockbg after
 * the game is beaten when `unlockbg` is on) and data/music/menu (or remix).
 */
import { TextDoc, tokenize, replaceLine, insertLine, deleteLine, rewriteArgs } from "./text";
import { scanCommands } from "./scan";
import { LevelOrder, LevelSet, parseLevelOrder } from "./levelOrder";
import { ModelEntry, ModelsFile } from "./models";
import { Entity } from "./entity";
import { SelectScreen } from "./scene";

export const MAX_PLAYERS = 4;
/** openbor.h P2_STATS_DIST. */
const P2_STATS_DIST = 180;

const int = (s: string | undefined, d = 0) => {
  const n = parseInt(s ?? "", 10);
  return Number.isFinite(n) ? n : d;
};

/** Last line in the file that uses a command (the engine keeps the last one it reads). */
function lastCommand(doc: TextDoc, command: string) {
  let hit: { args: string[]; line: number } | null = null;
  for (const c of scanCommands(doc)) if (c.command === command) hit = { args: c.args, line: c.line };
  return hit;
}

/** Engine screen shift for a resolution (openbor.c set_video_mode table). */
export function videoShift(screen: { w: number; h: number }): { h: number; v: number } {
  const table: Record<string, [number, number]> = {
    "320x240": [0, 0],
    "480x272": [80, 20],
    "640x480": [160, 35],
    "720x480": [200, 35],
    "800x480": [240, 35],
    "800x600": [240, 44],
    "960x540": [320, 40],
  };
  const t = table[`${screen.w}x${screen.h}`];
  if (t) return { h: t[0], v: t[1] };
  return { h: Math.max(0, Math.round((screen.w - 320) / 2)), v: Math.max(0, Math.round((screen.h - 240) / 6)) };
}

/** Engine default p{n}smenu (used when p1smenu is missing or 0 0). C integer maths. */
export function defaultSmenu(i: number, maxPlayers: number, shift: { h: number; v: number }): [number, number, number, number] {
  const mp = Math.max(1, maxPlayers);
  const t = (a: number, b: number) => Math.trunc(a / b);
  if (mp > 2) {
    const step = t(i * (320 - t(166, mp)), mp);
    return [111 - mp * 14 + step + shift.h, 230 + shift.v, 95 - mp * 14 + step + shift.h, 225 + shift.v];
  }
  return [83 + t(shift.h, 2) + i * (155 + shift.h), 230 + shift.v, 67 + t(shift.h, 2) + i * (155 + shift.h), 225 + shift.v];
}

export type Facing = "left" | "right";

export interface Slot {
  /** 0-based player index. */
  player: number;
  /** Where the character's anchor stands (z is the screen y). */
  x: number;
  z: number;
  /** Where "Ready!" is written once the player has picked. */
  readyX: number;
  readyY: number;
  /** True when levels.txt has a p{n}smenu line that the engine uses. */
  custom: boolean;
  /** The p{n}smenu line, if any. */
  line: number | null;
  facing: Facing;
  /** p{n}namej: player name, "Select Hero" and "Press Start"/credits text, and font number. */
  name: [number, number];
  hero: [number, number];
  start: [number, number];
  font: number;
  nameCustom: boolean;
  nameLine: number | null;
  /** p{n}icon: where the HUD draws the character's icon while picking. */
  icon: [number, number];
}

export interface Layout {
  slots: Slot[];
  /** p2..p4smenu lines the engine ignores because p1smenu is missing or 0 0. */
  ignoredSmenu: number[];
  /** spdirection from models.txt, as written (null when absent). */
  spdirection: { args: string[]; line: number } | null;
}

/** Read a direction argument the way 4.0 does: "left"/"right" words or the legacy number (0 = left, 1 = right). */
export function facingOf(arg: string | undefined, fallback: Facing): Facing {
  if (arg === undefined || arg === "") return fallback;
  const a = arg.toLowerCase();
  if (a === "left") return "left";
  if (a === "right") return "right";
  const n = parseInt(a, 10);
  if (n === 0) return "left";
  if (n === 1) return "right";
  return fallback;
}

/**
 * Where everything sits on the select screen. `maxPlayers` is the value the
 * engine uses for its default positions (it uses the last set's).
 */
export function selectLayout(levels: TextDoc | null, models: ModelsFile | null, screen: { w: number; h: number }, maxPlayers: number): Layout {
  const shift = videoShift(screen);
  const sm = Array.from({ length: MAX_PLAYERS }, (_, i) => (levels ? lastCommand(levels, `p${i + 1}smenu`) : null));
  const nj = Array.from({ length: MAX_PLAYERS }, (_, i) => (levels ? lastCommand(levels, `p${i + 1}namej`) : null));
  const life = Array.from({ length: MAX_PLAYERS }, (_, i) => (levels ? lastCommand(levels, `p${i + 1}life`) : null));
  const icon = Array.from({ length: MAX_PLAYERS }, (_, i) => (levels ? lastCommand(levels, `p${i + 1}icon`) : null));
  const p1 = sm[0]?.args ?? [];
  const useDefaults = !int(p1[0]) && !int(p1[1]);
  const spd = models?.settings.filter((s) => s.command === "spdirection").pop() ?? null;
  const facingDefault: Facing[] = ["right", "left", "right", "left"];
  const slots: Slot[] = [];
  const ignoredSmenu: number[] = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    let pos: [number, number, number, number];
    if (useDefaults) {
      pos = defaultSmenu(i, maxPlayers, shift);
      if (i > 0 && sm[i]) ignoredSmenu.push(i);
    } else {
      const a = sm[i]?.args ?? [];
      pos = [int(a[0]), int(a[1]), int(a[2]), int(a[3])];
    }
    // p{n}namej defaults follow the life bar and icon (load_levelorder, after reading the file).
    const lifeX = life[i] ? int(life[i]!.args[0]) : 20 + (i % 2 ? P2_STATS_DIST : 0);
    const iconY = icon[i] ? int(icon[i]!.args[1]) : i < 2 ? 2 : 202;
    const defJ = [lifeX + 1, iconY, lifeX + 1, 10 + iconY, lifeX + 1, iconY, 0];
    const ja = nj[i]?.args;
    // With a namej line, missing numbers stay 0 (the engine skips its defaults for that player).
    const j = defJ.map((d, k) => (ja ? int(ja[k], 0) : d));
    if (j[6] < 0) j[6] = 0;
    slots.push({
      player: i,
      x: pos[0],
      z: pos[1],
      readyX: pos[2],
      readyY: pos[3],
      custom: !useDefaults && !!sm[i],
      line: sm[i]?.line ?? null,
      facing: facingOf(spd?.args[i], facingDefault[i]),
      name: [j[0], j[1]],
      hero: [j[2], j[3]],
      start: [j[4], j[5]],
      font: j[6],
      nameCustom: !!nj[i],
      nameLine: nj[i]?.line ?? null,
      icon: [icon[i] ? int(icon[i]!.args[0]) : 2 + (i % 2 ? P2_STATS_DIST : 0), iconY],
    });
  }
  return { slots, ignoredSmenu, spdirection: spd ? { args: spd.args, line: spd.line } : null };
}

/** Where new global lines go in levels.txt: after the last global command, else before the first set. */
function globalInsertAt(doc: TextDoc, lo: LevelOrder): number {
  return lo.globals.length ? lo.globals[lo.globals.length - 1].line + 1 : (lo.sets[0]?.line ?? doc.lines.length);
}

function globalStyle(doc: TextDoc, lo: LevelOrder): { indent: string; sep: string } {
  const l = lo.globals[0]?.line;
  if (l === undefined) return { indent: "", sep: "\t" };
  const t = doc.lines[l].text;
  const lt = tokenize(t);
  return { indent: lt.indent, sep: lt.tokens.length > 1 ? t.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t" };
}

/** Write a whole global levels.txt command (replacing the last one, or adding it to the globals). */
export function setGlobal(doc: TextDoc, command: string, args: (string | number)[] | null): TextDoc {
  const cur = lastCommand(doc, command);
  if (cur) return args === null ? deleteLine(doc, cur.line) : replaceLine(doc, cur.line, rewriteArgs(doc.lines[cur.line].text, args));
  if (args === null) return doc;
  const lo = parseLevelOrder(doc);
  const st = globalStyle(doc, lo);
  return insertLine(doc, globalInsertAt(doc, lo), `${st.indent}${command}${args.length ? st.sep + args.join(" ") : ""}`);
}

/** Remove every line of a global flag such as noshare or unlockbg (any value turns them on). */
export function clearFlag(doc: TextDoc, command: string): TextDoc {
  const lines = scanCommands(doc)
    .filter((c) => c.command === command)
    .map((c) => c.line)
    .sort((a, b) => b - a);
  return lines.reduce((d, l) => deleteLine(d, l), doc);
}

/**
 * Move a slot's character (and optionally its "Ready!" text). When the engine
 * is using its defaults, every slot is written so the others stay where they are.
 */
export function setSlotPos(doc: TextDoc, layout: Layout, player: number, pos: { x?: number; z?: number; readyX?: number; readyY?: number }, players: number): TextDoc {
  const usingDefaults = !layout.slots[0].custom;
  let d = doc;
  for (const s of layout.slots) {
    if (s.player !== player && !(usingDefaults && s.player < players)) continue;
    const p = s.player === player ? { x: s.x, z: s.z, readyX: s.readyX, readyY: s.readyY, ...pos } : s;
    d = setGlobal(d, `p${s.player + 1}smenu`, [p.x, p.z, p.readyX, p.readyY]);
  }
  return d;
}

export function setSlotText(doc: TextDoc, slot: Slot, patch: Partial<Pick<Slot, "name" | "hero" | "start" | "font">>): TextDoc {
  const s = { ...slot, ...patch };
  return setGlobal(doc, `p${slot.player + 1}namej`, [...s.name, ...s.hero, ...s.start, s.font]);
}

/** Write spdirection with numbers (0 = left, 1 = right), which every engine version reads. */
export function setFacing(doc: TextDoc, models: ModelsFile, layout: Layout, player: number, facing: Facing): TextDoc {
  const vals = layout.slots.map((s) => (s.player === player ? facing : s.facing)).map((f) => (f === "left" ? "0" : "1"));
  const cur = models.settings.find((s) => s.command === "spdirection");
  if (cur) return replaceLine(doc, cur.line, rewriteArgs(doc.lines[cur.line].text, vals));
  return insertModelsSetting(doc, models, `spdirection\t${vals.join(" ")}`);
}

export function setColourSelect(doc: TextDoc, models: ModelsFile, on: boolean): TextDoc {
  const cur = models.settings.filter((s) => s.command === "colourselect");
  if (cur.length) {
    const last = cur[cur.length - 1];
    return replaceLine(doc, last.line, rewriteArgs(doc.lines[last.line].text, [on ? "1" : "0"]));
  }
  return on ? insertModelsSetting(doc, models, "colourselect\t1") : doc;
}

function insertModelsSetting(doc: TextDoc, models: ModelsFile, text: string): TextDoc {
  const first = models.entries[0]?.line ?? doc.lines.length;
  const before = models.settings.filter((x) => x.line < first);
  const prev = before[before.length - 1];
  return insertLine(doc, prev ? prev.line + 1 : first, text);
}

// ---------- game modes ----------

export interface ModeRules {
  set: LevelSet;
  /** Players in this mode (maxplayers/single in the set, else the global default, else 2). */
  maxPlayers: number;
  maxPlayersOwn: boolean;
  /** nosame: two players can't pick the same character / the same colours. */
  noSameChar: boolean;
  noSameColour: boolean;
  /** ifcomplete: secret players can be chosen (the mode is unlocked by beating the game). */
  ifcomplete: boolean;
  /** What players see when the mode starts. */
  start: StartScreen;
  /** select steps in the set, in order. */
  selects: { file: string; index: number; line: number }[];
}

export type StartScreen =
  | { kind: "default" }
  | { kind: "custom"; file: string }
  | { kind: "skipped"; names: string[] };

function opt(set: LevelSet, command: string) {
  return set.options.filter((o) => o.command === command).pop();
}

export function modeRules(lo: LevelOrder): ModeRules[] {
  const g = (c: string) => lo.globals.filter((s) => s.command === c).pop();
  const globalMax = g("single") ? 1 : g("maxplayers") ? int(g("maxplayers")!.args[0], 2) : 2;
  return lo.sets.map((set) => {
    const mp = opt(set, "maxplayers");
    const single = opt(set, "single");
    const ns = opt(set, "nosame");
    // skipselect is a level entry: it lives among the options in parseLevelOrder unless it's first.
    const skips = set.options.filter((o) => o.command === "skipselect");
    const firstStep = set.steps[0];
    const firstSkip = skips.find((s) => !firstStep || s.line < firstStep.line);
    let start: StartScreen = { kind: "default" };
    if (firstSkip) {
      if (firstSkip.args.length) start = { kind: "skipped", names: firstSkip.args };
      else {
        // A select step before the first stage is what players see first.
        const sel = set.steps.find((s) => s.kind === "select");
        const stage = set.steps.find((s) => s.kind === "file");
        start = sel && (!stage || sel.line < stage.line) ? { kind: "custom", file: sel.args[0] ?? "" } : { kind: "skipped", names: [] };
      }
    }
    return {
      set,
      maxPlayers: single ? 1 : mp ? int(mp.args[0], globalMax) : globalMax,
      maxPlayersOwn: !!(mp || single),
      noSameChar: !!ns && int(ns.args[0]) !== 0,
      noSameColour: !!ns && int(ns.args[1]) !== 0,
      ifcomplete: int(opt(set, "ifcomplete")?.args[0]) !== 0,
      start,
      selects: set.steps.map((s, index) => ({ s, index })).filter((x) => x.s.kind === "select").map((x) => ({ file: x.s.args[0] ?? "", index: x.index, line: x.s.line })),
    };
  });
}

/** Set nosame {char} {colour} in a set (removing the line when both are off). */
export function setNoSame(doc: TextDoc, set: LevelSet, char: boolean, colour: boolean): TextDoc {
  const own = opt(set, "nosame");
  if (!char && !colour) return own ? deleteLine(doc, own.line) : doc;
  const args = [char ? "1" : "0", colour ? "1" : "0"];
  if (own) return replaceLine(doc, own.line, rewriteArgs(doc.lines[own.line].text, args));
  return insertSetLine(doc, set, `nosame ${args.join(" ")}`);
}

/** Set maxplayers in a set (replacing `single`). */
export function setMaxPlayers(doc: TextDoc, set: LevelSet, n: number): TextDoc {
  let d = doc;
  const single = opt(set, "single");
  const own = opt(set, "maxplayers");
  if (own) return replaceLine(d, own.line, rewriteArgs(d.lines[own.line].text, [String(n)]));
  if (single) return replaceLine(d, single.line, rewriteArgs(d.lines[single.line].text, [String(n)], "maxplayers"));
  d = insertSetLine(d, set, `maxplayers ${n}`);
  return d;
}

export function setSetFlag(doc: TextDoc, set: LevelSet, command: string, on: boolean): TextDoc {
  const own = opt(set, command);
  if (own) return replaceLine(doc, own.line, rewriteArgs(doc.lines[own.line].text, [on ? "1" : "0"]));
  return on ? insertSetLine(doc, set, `${command} 1`) : doc;
}

function insertSetLine(doc: TextDoc, set: LevelSet, body: string): TextDoc {
  const ref = set.options[0]?.line ?? set.steps[0]?.line;
  let indent = "";
  let sep = "\t";
  if (ref !== undefined) {
    const t = doc.lines[ref].text;
    const lt = tokenize(t);
    indent = lt.indent;
    if (lt.tokens.length > 1) sep = t.slice(lt.tokens[0].end, lt.tokens[1].start);
  }
  const [cmd, ...rest] = body.split(" ");
  return insertLine(doc, set.line + 1, `${indent}${cmd}${rest.length ? sep + rest.join(" ") : ""}`);
}

/**
 * Make a mode start on a select file: `skipselect` (skip the engine's default
 * screen) followed by `select {file}`, before the mode's first step.
 * Replaces an existing start skipselect/select pair.
 */
export function setStartScreen(doc: TextDoc, lo: LevelOrder, mode: ModeRules, file: string | null): TextDoc {
  const set = mode.set;
  const firstStep = set.steps[0];
  const startSkip = set.options.find((o) => o.command === "skipselect" && (!firstStep || o.line < firstStep.line));
  const startSelect = mode.start.kind === "custom" ? set.steps.find((s) => s.kind === "select") : undefined;
  void lo;
  let d = doc;
  // Remove from the bottom up so line numbers stay valid.
  const remove = [startSelect?.line, startSkip?.line].filter((l): l is number => l !== undefined).sort((a, b) => b - a);
  for (const l of remove) d = deleteLine(d, l);
  if (file === null) return d;
  const fresh = parseLevelOrder(d).sets.find((s) => s.line === set.line) ?? set;
  const ref = fresh.steps[0]?.line ?? fresh.options[0]?.line;
  let indent = "";
  let sep = "\t";
  if (ref !== undefined) {
    const t = d.lines[ref].text;
    const lt = tokenize(t);
    indent = lt.indent;
    if (lt.tokens.length > 1) sep = t.slice(lt.tokens[0].end, lt.tokens[1].start);
  }
  const at = fresh.steps[0]?.line ?? (fresh.options.length ? fresh.options[fresh.options.length - 1].line + 1 : fresh.end);
  d = insertLine(d, at, `${indent}select${sep}${file}`);
  d = insertLine(d, at, `${indent}skipselect`);
  return d;
}

// ---------- characters ----------

export interface SelectChar {
  name: string;
  rel: string | null;
  mode: "load" | "know";
  type: string;
  /** secret {1} {clearcount}: hidden until a mode with ifcomplete; clearcount = times the game must be beaten. */
  secret: boolean;
  clearcount: number;
  icon: string | null;
  /** First frame of the pose shown on the select screen. */
  pose: { path: string; offset: { x: number; y: number }; anim: string } | null;
  hasWaiting: boolean;
  /** anim select: played once the player picks this character. */
  hasPick: boolean;
  /** Last frame of anim select (what stays on screen once picked). */
  pickPose: { path: string; offset: { x: number; y: number } } | null;
  hasSelectIn: boolean;
  hasSelectOut: boolean;
  /** Colour sets (the original + alternatepal / remap). */
  colours: number;
}

export function selectChar(entry: ModelEntry, rel: string | null, ent: Entity | null): SelectChar {
  const cmd = (c: string) => ent?.header.commands.filter((x) => x.command === c) ?? [];
  const secret = cmd("secret").pop();
  const names = new Map((ent?.anims ?? []).map((a) => [a.name.toLowerCase(), a]));
  const poseAnim = [names.get("waiting"), names.get("idle"), ent?.anims[0]].find((a) => a && a.frames.length);
  const f = poseAnim?.frames[0];
  return {
    name: ent?.header.name ?? entry.name,
    rel,
    mode: entry.mode,
    type: (ent?.header.type ?? "none").toLowerCase(),
    secret: !!secret && int(secret.args[0]) !== 0,
    clearcount: secret ? int(secret.args[1]) : 0,
    icon: cmd("icon").pop()?.args[0] ?? null,
    pose: f ? { path: f.path, offset: f.state.offset, anim: poseAnim!.name.toLowerCase() } : null,
    hasWaiting: names.has("waiting"),
    hasPick: names.has("select"),
    pickPose: (() => {
      const f = names.get("select")?.frames ?? [];
      const l = f[f.length - 1];
      return l ? { path: l.path, offset: l.state.offset } : null;
    })(),
    hasSelectIn: names.has("selectin"),
    hasSelectOut: names.has("selectout"),
    colours: 1 + cmd("alternatepal").length + cmd("remap").length,
  };
}

/** The allowselect list the engine ends up with: only the last allowselect line counts (each one resets the list). */
export function effectiveAllow(sel: SelectScreen | null): string[] | null {
  if (!sel || !sel.allow.length) return null;
  return sel.allow[sel.allow.length - 1].names;
}

/**
 * Characters players can cycle through, in the engine's order (models.txt
 * order), for a screen and mode. `bonus` = times the game was beaten (preview).
 */
export function roster(chars: SelectChar[], sel: SelectScreen | null, rules: { ifcomplete: boolean } | null, bonus = 0): SelectChar[] {
  const allow = effectiveAllow(sel);
  const allowed = allow ? new Set(allow.map((n) => n.toLowerCase())) : null;
  return chars.filter((c) => {
    if (c.type !== "player") return false;
    if (allowed && !allowed.has(c.name.toLowerCase())) return false;
    // With no allowselect the engine marks every player selectable; secret/clearcount still apply.
    if (c.secret && !rules?.ifcomplete) return false;
    if (c.clearcount > bonus) return false;
    // Without a `load` in the select file, only models loaded at startup can be chosen.
    if (c.mode === "know" && !(sel?.loads.some((l) => l.name.toLowerCase() === c.name.toLowerCase()) ?? false)) return false;
    return true;
  });
}

/** Add or update `load {name} 1` in a select file, before any allowselect line. */
export function setLoad(doc: TextDoc, sel: SelectScreen, name: string, on: boolean): TextDoc {
  const cur = sel.loads.filter((l) => l.name.toLowerCase() === name.toLowerCase());
  if (!on) return cur.map((l) => l.line).sort((a, b) => b - a).reduce((d, l) => deleteLine(d, l), doc);
  if (cur.length) return doc;
  const at = sel.allow[0]?.line ?? doc.lines.length;
  return insertLine(doc, at, `load ${name} 1`);
}

// ---------- checks ----------

export interface SelectIssue {
  severity: "error" | "warning" | "info";
  message: string;
  /** Which engines it concerns. */
  engine?: "4.0" | "3.x";
  /** A one-click fix, if there is one. */
  fix?: "merge-allow" | "load-know" | "move-loads" | "numeric-spdirection" | "noshare-off" | "unlockbg-off";
  name?: string;
}

export interface CheckInput {
  sel: SelectScreen | null;
  selDoc: TextDoc | null;
  chars: SelectChar[];
  models: ModelsFile | null;
  levels: TextDoc | null;
  layout: Layout;
  modes: ModeRules[];
  /** Does a module path exist? */
  exists: (ref: string) => boolean;
  /** The engine's default background / unlock background exists. */
  defaultBg: boolean;
  unlockBg: boolean;
}

export function selectIssues(c: CheckInput): SelectIssue[] {
  const out: SelectIssue[] = [];
  const byName = new Map(c.chars.map((x) => [x.name.toLowerCase(), x]));
  const entryByName = new Map((c.models?.entries ?? []).map((e) => [e.name.toLowerCase(), e]));

  if (c.sel) {
    if (c.sel.allow.length > 1)
      out.push({ severity: "warning", message: `This file has ${c.sel.allow.length} allowselect lines. The engine only uses the last one, so earlier names can't be picked.`, fix: "merge-allow" });
    const allow = effectiveAllow(c.sel) ?? [];
    const lastAllowLine = c.sel.allow[c.sel.allow.length - 1]?.line ?? Infinity;
    for (const n of allow) {
      const e = entryByName.get(n.toLowerCase());
      const ch = byName.get(n.toLowerCase());
      if (!e) {
        out.push({ severity: "error", message: `"${n}" is in allowselect but not in models.txt. The engine stops with "Player model '${n}' is not loaded".`, name: n });
        continue;
      }
      const loadedHere = c.sel.loads.find((l) => l.name.toLowerCase() === n.toLowerCase());
      if (e.mode === "know" && !loadedHere)
        out.push({ severity: "error", message: `"${n}" is only known (know) in models.txt and this screen doesn't load it. The engine stops with "Player model '${n}' is not loaded".`, fix: "load-know", name: n });
      else if (e.mode === "know" && loadedHere && loadedHere.line > lastAllowLine)
        out.push({ severity: "error", message: `"${n}" is loaded after the allowselect line. Loads must come first.`, fix: "move-loads", name: n });
      if (ch && ch.type !== "player") out.push({ severity: "warning", message: `"${n}" is a ${ch.type}, not a player, so it never shows on the select screen.`, name: n });
    }
    if (c.sel.background && !c.exists(c.sel.background.args[0] ?? "")) out.push({ severity: "error", message: `Background not found: ${c.sel.background.args[0]}` });
    if (c.sel.music && !c.exists(c.sel.music.args[0] ?? "")) out.push({ severity: "warning", message: `Music not found: ${c.sel.music.args[0]} (the screen plays in silence).` });
    if (c.selDoc)
      for (const cmd of scanCommands(c.selDoc))
        if (!["music", "background", "allowselect", "load"].includes(cmd.command))
          out.push({ severity: "warning", message: `Line ${cmd.line + 1}: "${cmd.command}" isn't a select file command, so the engine skips it.` });
  } else if (!c.defaultBg) {
    out.push({ severity: "warning", message: "No data/bgs/select image, so the default select screen has a black background." });
  }

  const players = c.chars.filter((x) => x.type === "player");
  if (!players.length) out.push({ severity: "error", message: "models.txt has no players (type player), so nobody can be picked." });
  const loadedPlayers = players.filter((p) => p.mode === "load" || c.sel?.loads.some((l) => l.name.toLowerCase() === p.name.toLowerCase()));
  if (players.length && !loadedPlayers.length) out.push({ severity: "error", message: "Every player is `know` in models.txt and nothing loads them, so the select screen is empty." });
  for (const p of players) {
    if (!p.hasWaiting) out.push({ severity: "info", message: `${p.name} has no waiting animation, so it stands in its first pose instead of a select-screen pose.`, name: p.name });
    if (p.hasSelectIn || p.hasSelectOut)
      out.push({ severity: "info", engine: "3.x", message: `${p.name} uses ${[p.hasSelectIn && "selectin", p.hasSelectOut && "selectout"].filter(Boolean).join(" and ")}. Only OpenBOR 4.0 plays these; 3.x engines skip them.`, name: p.name });
    if (p.secret && !c.modes.some((m) => m.ifcomplete)) out.push({ severity: "info", message: `${p.name} is secret, but no game mode has ifcomplete 1, so it can never be picked.`, name: p.name });
  }

  if (c.layout.ignoredSmenu.length)
    out.push({ severity: "warning", message: `${c.layout.ignoredSmenu.map((i) => `p${i + 1}smenu`).join(", ")} ${c.layout.ignoredSmenu.length > 1 ? "are" : "is"} ignored because p1smenu is missing or 0 0. The engine then uses its own positions for everyone.` });
  if (c.layout.spdirection?.args.some((a) => /^(left|right)$/i.test(a)))
    out.push({ severity: "warning", engine: "3.x", message: "spdirection uses the words left/right, which only OpenBOR 4.0 understands. 3.x reads them as 0 (facing left).", fix: "numeric-spdirection" });

  if (c.levels) {
    const flag = (cmd: string) => scanCommands(c.levels!).filter((x) => x.command === cmd).pop();
    const ns = flag("noshare");
    if (ns && ns.args[0] === "0") out.push({ severity: "warning", message: "levels.txt says noshare 0, but any noshare line turns separate credits on. Remove the line to share credits.", fix: "noshare-off" });
    const ub = flag("unlockbg");
    if (ub && ub.args[0] === "0") out.push({ severity: "warning", message: "levels.txt says unlockbg 0, but any unlockbg line turns it on. Remove the line to keep one background.", fix: "unlockbg-off" });
    if (ub && !c.unlockBg) out.push({ severity: "warning", message: "unlockbg is on but there's no data/bgs/unlockbg image." });
  }
  for (const m of c.modes) {
    if (m.maxPlayers > MAX_PLAYERS || m.maxPlayers < 1) out.push({ severity: "error", message: `${m.set.name}: maxplayers ${m.maxPlayers} is outside 1 to 4.` });
    if (m.noSameColour && !c.models?.settings.some((s) => s.command === "colourselect" && s.args[0] !== "0"))
      out.push({ severity: "info", message: `${m.set.name}: "different colours" only matters when colour select is on.` });
    if (m.start.kind === "skipped" && m.start.names.length)
      for (const n of m.start.names)
        if (!entryByName.has(n.toLowerCase())) out.push({ severity: "error", message: `${m.set.name}: skipselect names "${n}", which isn't in models.txt.` });
  }
  return out;
}

/** Merge every allowselect line into the last one (the one the engine uses), keeping names in order. */
export function mergeAllow(doc: TextDoc, sel: SelectScreen): TextDoc {
  const names: string[] = [];
  for (const a of sel.allow) for (const n of a.names) if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
  const last = sel.allow[sel.allow.length - 1];
  let d = replaceLine(doc, last.line, rewriteArgs(doc.lines[last.line].text, names));
  for (const a of sel.allow.slice(0, -1).sort((x, y) => y.line - x.line)) d = deleteLine(d, a.line);
  return d;
}

/** Move all load lines in front of the first allowselect line. */
export function moveLoadsFirst(doc: TextDoc, sel: SelectScreen): TextDoc {
  const first = sel.allow[0]?.line;
  if (first === undefined) return doc;
  const late = sel.loads.filter((l) => l.line > first).sort((a, b) => b.line - a.line);
  const texts = late.map((l) => doc.lines[l.line].text).reverse();
  let d = late.reduce((acc, l) => deleteLine(acc, l.line), doc);
  texts.forEach((t, k) => (d = insertLine(d, first + k, t)));
  return d;
}

/** spdirection with left/right words rewritten as 0/1. */
export function numericSpdirection(doc: TextDoc, models: ModelsFile): TextDoc {
  const s = models.settings.find((x) => x.command === "spdirection");
  if (!s) return doc;
  const def: Facing[] = ["right", "left", "right", "left"];
  return replaceLine(doc, s.line, rewriteArgs(doc.lines[s.line].text, s.args.map((a, i) => (facingOf(a, def[i]) === "left" ? "0" : "1"))));
}

/** First existing file among the engine's image extensions for a path without extension. */
export function findImage(files: string[], base: string): string | null {
  const lower = new Map(files.map((f) => [f.toLowerCase(), f]));
  for (const ext of ["png", "gif", "bmp", "pcx"]) {
    const hit = lower.get(`${base}.${ext}`.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

/** The music file the engine would play for a path without extension (.ogg, then .bor). */
export function findMusic(files: string[], base: string): string | null {
  const lower = new Map(files.map((f) => [f.toLowerCase(), f]));
  for (const ext of ["ogg", "bor"]) {
    const hit = lower.get(`${base}.${ext}`.toLowerCase());
    if (hit) return hit;
  }
  return null;
}
