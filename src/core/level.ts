/**
 * Stage (level) files. Semantics follow the engine's level loader (openbor.c,
 * load_level):
 *
 * - `background`, `bglayer`, `layer`, `fglayer`, `panel`, `frontpanel` add
 *   image layers; `order` lists panels by letter (a = first panel line).
 * - `wall` / `hole`: x z upperleft lowerleft upperright lowerright depth alt [type].
 *   The front edge runs along z, the back edge along z - depth; each corner is
 *   an x offset from x. `basemap`: x z xsize zsize miny maxy [xcont], covering
 *   x..x+xsize and z-zsize..z.
 * - A spawn entry is the run of entry commands (spawn, coords, health, wait,
 *   group...) closed by `at {scroll position}`. The engine walks entries in
 *   file order, so entries must stay sorted by `at`. An entity appears at
 *   x = scroll position + coords x, z = coords z, altitude coords a.
 */
import { TextDoc, tokenize, replaceLine, insertLine, deleteLine, rewriteArgs } from "./text";
import { scanCommands } from "./scan";

export type LayerKind = "background" | "bglayer" | "layer" | "fglayer" | "panel" | "frontpanel";

export interface Layer {
  kind: LayerKind;
  line: number;
  /** Image path (panel: the normal image). */
  path: string;
  args: string[];
}

export interface Shape {
  kind: "wall" | "hole";
  line: number;
  x: number;
  z: number;
  upperleft: number;
  lowerleft: number;
  upperright: number;
  lowerright: number;
  depth: number;
  alt: number;
  args: string[];
}

export interface Basemap {
  line: number;
  x: number;
  z: number;
  w: number;
  d: number;
  miny: number;
  maxy: number;
  args: string[];
}

export type EntryKind = "spawn" | "wait" | "group" | "music" | "other";

export interface SpawnEntry {
  kind: EntryKind;
  /** First line of the entry and the `at` line that closes it. */
  start: number;
  atLine: number;
  at: number;
  /** Entity name for spawns (or "wait", "group 3 3", ...). */
  name: string;
  coords: { x: number; z: number; a: number } | null;
  coordsLine: number | null;
  /** Every command in the entry except `at`, with its line. */
  commands: { command: string; args: string[]; line: number }[];
}

export interface Level {
  layers: Layer[];
  /** Panel order letters, all `order` lines joined. */
  order: string;
  orderLines: number[];
  walls: Shape[];
  holes: Shape[];
  basemaps: Basemap[];
  entries: SpawnEntry[];
  direction: string;
  /** Other level-wide commands (music, settime, scrollspeed...). */
  settings: { command: string; args: string[]; line: number }[];
}

/** Commands that belong to the spawn entry closed by the next `at`. */
const ENTRY = new Set([
  "spawn", "boss", "flip", "health", "mp", "score", "nolife", "alias", "map", "alpha", "dying", "item", "itemmap",
  "itemhealth", "itemalias", "weapon", "aggression", "credit", "itemtrans", "itemalpha", "coords", "spawnscript",
  "@script", "wait", "nojoin", "canjoin", "shadowcolor", "shadowalpha", "shadowopacity", "light", "scrollz", "scrollx",
  "blockade", "setpalette", "group", "musicfade", "faction_group_damage_direct", "faction_group_damage_indirect",
  "faction_group_hostile", "faction_group_member", "faction_type_damage_direct", "faction_type_damage_indirect",
  "faction_type_hostile",
]);
/** Entry commands that clear the pending spawn and make the entry a control entry instead. */
const CONTROL = new Set(["wait", "group", "nojoin", "canjoin", "shadowcolor", "light", "scrollz", "scrollx", "blockade", "setpalette"]);
const LAYERS = new Set<string>(["background", "bglayer", "layer", "fglayer", "panel", "frontpanel"]);

function num(v: string | undefined): number {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? n : 0;
}

export function parseLevel(doc: TextDoc): Level {
  const lv: Level = {
    layers: [],
    order: "",
    orderLines: [],
    walls: [],
    holes: [],
    basemaps: [],
    entries: [],
    direction: "right",
    settings: [],
  };
  const cmds = scanCommands(doc);
  let lastClose = -1; // index into cmds of the last `at` or non-entry command
  cmds.forEach((c, i) => {
    const { command, args, line } = c;
    if (command === "at") {
      // The entry is the run of entry commands just before this `at`.
      let s = i;
      while (s - 1 > lastClose) {
        const p = cmds[s - 1].command;
        // `music` right before `at` is a music change entry; elsewhere it is the stage music.
        if (ENTRY.has(p) || (p === "music" && s === i)) s--;
        else break;
      }
      const run = cmds.slice(s, i);
      const control = [...run].reverse().find((r) => CONTROL.has(r.command));
      const spawn = run.find((r) => r.command === "spawn");
      const coords = run.filter((r) => r.command === "coords").pop();
      let kind: EntryKind = "other";
      let name = "";
      if (control) {
        kind = control.command === "wait" ? "wait" : control.command === "group" ? "group" : "other";
        name = [control.command, ...control.args].join(" ");
      } else if (spawn) {
        kind = "spawn";
        name = spawn.args[0] ?? "";
      } else if (run.some((r) => r.command === "music" || r.command === "musicfade")) {
        kind = "music";
        name = run.map((r) => [r.command, ...r.args].join(" ")).join("; ");
      }
      lv.entries.push({
        kind,
        start: run.length ? run[0].line : line,
        atLine: line,
        at: num(args[0]),
        name,
        coords: coords ? { x: num(coords.args[0]), z: num(coords.args[1]), a: num(coords.args[2]) } : null,
        coordsLine: coords ? coords.line : null,
        commands: run.map((r) => ({ command: r.command, args: r.args, line: r.line })),
      });
      lastClose = i;
      return;
    }
    if (ENTRY.has(command)) return; // collected when its `at` arrives
    lastClose = i;
    if (LAYERS.has(command)) {
      lv.layers.push({ kind: command as LayerKind, line, path: args[0] ?? "", args });
    } else if (command === "order") {
      lv.order += args[0] ?? "";
      lv.orderLines.push(line);
    } else if (command === "wall" || command === "hole") {
      const s: Shape = {
        kind: command,
        line,
        x: num(args[0]),
        z: num(args[1]),
        upperleft: num(args[2]),
        lowerleft: num(args[3]),
        upperright: num(args[4]),
        lowerright: num(args[5]),
        depth: num(args[6]),
        alt: num(args[7]),
        args,
      };
      (command === "wall" ? lv.walls : lv.holes).push(s);
    } else if (command === "basemap") {
      lv.basemaps.push({ line, x: num(args[0]), z: num(args[1]), w: num(args[2]), d: num(args[3]), miny: num(args[4]), maxy: num(args[5]), args });
    } else {
      if (command === "direction") lv.direction = (args[0] ?? "right").toLowerCase();
      lv.settings.push({ command, args, line });
    }
  });
  return lv;
}

/** Corners of a wall or hole as (x, z): front-left, front-right, back-right, back-left. */
export function shapeCorners(s: Shape): [number, number][] {
  return [
    [s.x + s.lowerleft, s.z],
    [s.x + s.lowerright, s.z],
    [s.x + s.upperright, s.z - s.depth],
    [s.x + s.upperleft, s.z - s.depth],
  ];
}

/** Panels in play order: index into the panel layers for each `order` letter. */
export function panelSequence(lv: Level): Layer[] {
  const panels = lv.layers.filter((l) => l.kind === "panel");
  const out: Layer[] = [];
  for (const ch of lv.order.toLowerCase()) {
    const p = panels[ch.charCodeAt(0) - 97];
    if (p) out.push(p);
  }
  return out;
}

// ---------- edits ----------

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Rewrite a line's leading numeric args, keeping any args after them. */
function setNums(doc: TextDoc, line: number, values: number[], existing: string[]): TextDoc {
  const args = [...values.map(fmt), ...existing.slice(values.length)];
  return replaceLine(doc, line, rewriteArgs(doc.lines[line].text, args));
}

export function setShape(doc: TextDoc, s: Shape, v: Partial<Omit<Shape, "kind" | "line" | "args">>): TextDoc {
  const n = { ...s, ...v };
  return setNums(doc, s.line, [n.x, n.z, n.upperleft, n.lowerleft, n.upperright, n.lowerright, n.depth, n.alt], s.args);
}

export function setBasemap(doc: TextDoc, b: Basemap, v: Partial<Omit<Basemap, "line" | "args">>): TextDoc {
  const n = { ...b, ...v };
  return setNums(doc, b.line, [n.x, n.z, n.w, n.d, n.miny, n.maxy], b.args);
}

/** Style (indent and separator) of an existing line to copy for new lines. */
function styleNear(doc: TextDoc, line: number | undefined): { indent: string; sep: string } {
  if (line === undefined) return { indent: "", sep: "\t" };
  const t = doc.lines[line].text;
  const lt = tokenize(t);
  return { indent: lt.indent, sep: lt.tokens.length > 1 ? t.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t" };
}

/** Where geometry and layer lines go: after the last line of the same kind, else before the first spawn entry. */
function geometryInsertAt(doc: TextDoc, lv: Level, kind: string): number {
  const same = [...lv.walls, ...lv.holes, ...lv.basemaps.map((b) => ({ ...b, kind: "basemap" }))]
    .filter((s) => s.kind === kind)
    .map((s) => s.line);
  const any = [...lv.walls, ...lv.holes].map((s) => s.line).concat(lv.basemaps.map((b) => b.line));
  const pool = same.length ? same : any.length ? any : lv.layers.map((l) => l.line).concat(lv.orderLines);
  if (pool.length) return Math.max(...pool) + 1;
  return lv.entries.length ? lv.entries[0].start : doc.lines.length;
}

export function addShape(doc: TextDoc, lv: Level, kind: "wall" | "hole", v: Omit<Shape, "kind" | "line" | "args">): TextDoc {
  const at = geometryInsertAt(doc, lv, kind);
  const ref = [...lv.walls, ...lv.holes][0]?.line;
  const st = styleNear(doc, ref);
  const vals = [v.x, v.z, v.upperleft, v.lowerleft, v.upperright, v.lowerright, v.depth, v.alt].map(fmt);
  return insertLine(doc, at, `${st.indent}${kind}${st.sep}${vals.join(" ")}`);
}

export function addBasemap(doc: TextDoc, lv: Level, v: Omit<Basemap, "line" | "args">): TextDoc {
  const at = geometryInsertAt(doc, lv, "basemap");
  const st = styleNear(doc, lv.walls[0]?.line);
  return insertLine(doc, at, `${st.indent}basemap${st.sep}${[v.x, v.z, v.w, v.d, v.miny, v.maxy].map(fmt).join(" ")}`);
}

export function deleteLines(doc: TextDoc, lines: number[]): TextDoc {
  for (const l of [...lines].sort((a, b) => b - a)) doc = deleteLine(doc, l);
  return doc;
}

/** Remove a whole spawn entry, its `at` line included. */
export function deleteEntry(doc: TextDoc, e: SpawnEntry): TextDoc {
  const lines: number[] = [];
  for (let l = e.start; l <= e.atLine; l++) lines.push(l);
  return deleteLines(doc, lines);
}

/** Lines of an entry as text, from its first line to its `at` line. */
function entryText(doc: TextDoc, e: SpawnEntry): string[] {
  return doc.lines.slice(e.start, e.atLine + 1).map((l) => l.text);
}

/** Index of the entry before which an entry with this `at` belongs (keeps file order sorted by at). */
function sortedSlot(lv: Level, at: number, skip?: SpawnEntry): number | null {
  const next = lv.entries.find((e) => e !== skip && e.at > at);
  return next ? next.start : null;
}

/** Insert entry lines in `at` order. With no later entry, after the last entry, else at the end. */
function insertEntryLines(doc: TextDoc, lv: Level, at: number, texts: string[], skip?: SpawnEntry): TextDoc {
  let pos = sortedSlot(lv, at, skip);
  if (pos === null) {
    const rest = lv.entries.filter((e) => e !== skip);
    pos = rest.length ? rest[rest.length - 1].atLine + 1 : doc.lines.length;
  }
  return texts.reduceRight((d, t) => insertLine(d, pos!, t), doc);
}

export interface NewSpawn {
  name: string;
  at: number;
  x: number;
  z: number;
  a?: number;
  health?: number;
}

export function addSpawn(doc: TextDoc, lv: Level, s: NewSpawn): TextDoc {
  const ref = lv.entries.find((e) => e.kind === "spawn");
  const st = styleNear(doc, ref?.start);
  const L = (c: string, v: string) => `${st.indent}${c}${st.sep}${v}`;
  const lines = [L("spawn", s.name)];
  if (s.health !== undefined) lines.push(L("health", String(s.health)));
  lines.push(L("coords", [s.x, s.z, ...(s.a ? [s.a] : [])].map(fmt).join(" ")));
  lines.push(L("at", fmt(s.at)));
  // A blank line before the entry when the file separates entries that way.
  return insertEntryLines(doc, lv, s.at, lines);
}

/** Add a control entry such as `wait` or `group 2 3`, kept in `at` order. */
export function addControlEntry(doc: TextDoc, lv: Level, command: string, at: number): TextDoc {
  const st = styleNear(doc, lv.entries[0]?.start);
  return insertEntryLines(doc, lv, at, [`${st.indent}${command}`, `${st.indent}at${st.sep}${fmt(at)}`]);
}

/** Change an entry's `at`, moving the entry to keep the file sorted. */
export function setEntryAt(doc: TextDoc, lv: Level, e: SpawnEntry, at: number): TextDoc {
  if (at === e.at) return doc;
  if (e.kind === "spawn") return moveSpawn(doc, lv, e, { at });
  doc = replaceLine(doc, e.atLine, rewriteArgs(doc.lines[e.atLine].text, [fmt(at)]));
  const texts = entryText(doc, e);
  const without = deleteEntry(doc, e);
  return insertEntryLines(without, parseLevel(without), at, texts);
}

/** Set (or add) a single-value command inside an entry, e.g. health, alias, map. Empty value removes it. */
export function setEntryCommand(doc: TextDoc, e: SpawnEntry, command: string, args: string[] | null): TextDoc {
  const own = e.commands.filter((c) => c.command === command).pop();
  if (own) {
    if (!args) return deleteLine(doc, own.line);
    return replaceLine(doc, own.line, rewriteArgs(doc.lines[own.line].text, args));
  }
  if (!args) return doc;
  const st = styleNear(doc, e.start);
  // After the spawn line (or first line) so the entry still reads spawn-first.
  const spawnLine = e.commands.find((c) => c.command === "spawn")?.line ?? e.start - 1;
  return insertLine(doc, spawnLine + 1, `${st.indent}${command}${st.sep}${args.join(" ")}`);
}

/** Move an entity spawn: new coords and/or `at`. Changing `at` moves the entry to keep the file sorted. */
export function moveSpawn(doc: TextDoc, lv: Level, e: SpawnEntry, v: { x?: number; z?: number; a?: number; at?: number }): TextDoc {
  const c = e.coords ?? { x: 0, z: 0, a: 0 };
  const x = v.x ?? c.x;
  const z = v.z ?? c.z;
  const a = v.a ?? c.a;
  const coordsArgs = [x, z, ...(a ? [a] : [])].map(fmt);
  if (e.coordsLine !== null) {
    const existing = tokenize(doc.lines[e.coordsLine].text).tokens.slice(1).map((t) => t.value);
    // Keep a written altitude (even 0) and anything after it.
    const args = a || existing.length > 2 ? [fmt(x), fmt(z), fmt(a), ...existing.slice(3)] : [fmt(x), fmt(z)];
    doc = replaceLine(doc, e.coordsLine, rewriteArgs(doc.lines[e.coordsLine].text, args));
  } else if (v.x !== undefined || v.z !== undefined) {
    const st = styleNear(doc, e.atLine);
    doc = insertLine(doc, e.atLine, `${st.indent}coords${st.sep}${coordsArgs.join(" ")}`);
    e = { ...e, atLine: e.atLine + 1 };
  }
  if (v.at === undefined || v.at === e.at) return doc;
  // Rewrite `at`, then move the whole entry if it's now out of order.
  doc = replaceLine(doc, e.atLine, rewriteArgs(doc.lines[e.atLine].text, [fmt(v.at)]));
  const moved = { ...e, at: v.at };
  const prev = lv.entries[lv.entries.indexOf(lv.entries.find((x) => x.start === e.start)!) - 1];
  const next = lv.entries[lv.entries.indexOf(lv.entries.find((x) => x.start === e.start)!) + 1];
  if ((prev && prev.at > v.at) || (next && next.at < v.at)) {
    const texts = entryText(doc, moved);
    const without = deleteEntry(doc, moved);
    const lv2 = parseLevel(without);
    doc = insertEntryLines(without, lv2, v.at, texts);
  }
  return doc;
}

/** Set an image layer's path, keeping its other args. */
export function setLayerPath(doc: TextDoc, l: Layer, path: string): TextDoc {
  return replaceLine(doc, l.line, rewriteArgs(doc.lines[l.line].text, [path, ...l.args.slice(1)]));
}

/** Add an image layer next to others of its kind (panels before `order`). */
export function addLayer(doc: TextDoc, lv: Level, kind: LayerKind, path: string, extra: string[] = []): TextDoc {
  const same = lv.layers.filter((l) => l.kind === kind);
  let at: number;
  if (same.length) at = same[same.length - 1].line + 1;
  else if (kind === "panel" && lv.orderLines.length) at = lv.orderLines[0];
  else if (lv.layers.length) at = lv.layers[lv.layers.length - 1].line + 1;
  else at = geometryInsertAt(doc, lv, "wall");
  const st = styleNear(doc, lv.layers[0]?.line);
  return insertLine(doc, at, `${st.indent}${kind}${st.sep}${[path, ...extra].join(" ")}`);
}

/** Replace the panel order (one `order` line). */
export function setOrder(doc: TextDoc, lv: Level, order: string): TextDoc {
  if (!lv.orderLines.length) {
    const panels = lv.layers.filter((l) => l.kind === "panel");
    const at = panels.length ? panels[panels.length - 1].line + 1 : geometryInsertAt(doc, lv, "wall");
    return insertLine(doc, at, `order\t${order}`);
  }
  doc = replaceLine(doc, lv.orderLines[0], rewriteArgs(doc.lines[lv.orderLines[0]].text, [order]));
  return deleteLines(doc, lv.orderLines.slice(1));
}

// ---------- context from other files ----------

export interface ZBounds {
  min: number;
  max: number;
  bgheight: number;
}

/** The `z` in effect for a stage in levels.txt (the last `z` before its `file` line). */
export function zBoundsFor(levelsDoc: TextDoc, stageRel: string): ZBounds | null {
  let z: ZBounds | null = null;
  const want = stageRel.toLowerCase().replace(/\\/g, "/");
  for (const c of scanCommands(levelsDoc)) {
    if (c.command === "z") z = { min: num(c.args[0]), max: num(c.args[1]), bgheight: num(c.args[2]) };
    if (c.command === "file" && (c.args[0] ?? "").toLowerCase().replace(/\\/g, "/") === want) return z;
  }
  return null;
}

const VIDEO_MODES: Record<string, [number, number]> = {
  "0": [320, 240],
  "1": [480, 272],
  "2": [640, 480],
  "3": [720, 480],
  "4": [800, 480],
  "5": [800, 600],
  "6": [960, 540],
};

/** Game resolution from data/video.txt (`video 2` or `video 480x272`); 320x240 by default. */
export function screenSize(videoDoc: TextDoc | null): { w: number; h: number } {
  const v = videoDoc ? scanCommands(videoDoc).filter((c) => c.command === "video").pop() : undefined;
  const arg = v?.args[0] ?? "0";
  const m = /^(\d+)x(\d+)$/i.exec(arg);
  if (m) return { w: +m[1], h: +m[2] };
  const [w, h] = VIDEO_MODES[arg] ?? [320, 240];
  return { w, h };
}
