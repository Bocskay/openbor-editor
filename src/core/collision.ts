/**
 * Collision boxes written with OpenBOR 4.0's property commands
 * (collision.index, attack.position.x, bbox.size.y, attack.coordinates...).
 *
 * How the engine reads them (engine/openbor.c, load_cached_model):
 * - `collision.index {n}` picks the slot that the following box lines write
 *   to. Legacy `attack`/`bbox` lines write to that slot too. The index stays
 *   until changed and resets to 0 at each `anim`.
 * - Every slot keeps its values from frame to frame; each line only changes
 *   the values it names. All slots reset at each `anim`.
 * - A box whose x, y, width and height are all 0 is no box.
 *
 * This module reads that state for every frame and writes edits back in the
 * syntax the animation already uses: it rewrites the existing line where the
 * frame sets a value, and otherwise inserts lines in the file's own style.
 */
import { TextDoc, tokenize, replaceLine, insertLine, rewriteArgs } from "./text";
import { scanCommands, CommandLine } from "./scan";
import type { Anim, Box } from "./entity";

export type BoxKind = "body" | "attack";
/** legacy: `bbox` / `attack x y w h ...`; coordinates: `*.coordinates`; property: `*.position.x` etc. */
export type BoxStyle = "legacy" | "coordinates" | "property";
export type Comp = "x" | "y" | "w" | "h" | "damage" | "knockdown" | "zb" | "zf";
export type SlotValues = Record<Comp, number>;

export interface CollisionSlot {
  kind: BoxKind;
  /** collision.index slot. */
  index: number;
  /** null when x, y, w and h are all 0. */
  box: Box | null;
  values: SlotValues;
  /** Syntax of the last line that set this slot's box. */
  style: BoxStyle;
  /** Last legacy line for this slot (command and args as written), so a rewritten legacy line keeps its other settings. */
  legacy: { command: string; args: string[] } | null;
  /** This frame's own lines set something in this slot. */
  own: boolean;
}

const ZERO: SlotValues = { x: 0, y: 0, w: 0, h: 0, damage: 0, knockdown: 0, zb: 0, zf: 0 };
const BOX_COMPS: Comp[] = ["x", "y", "w", "h"];

const LEGACY_ATTACK = /^(attack\d*|shock|burn|steal|freeze|itembox|lose|blast)$/;
const PROP_STYLE = /^(attack|bbox|collision)\./;

/** Property commands and the value each one sets (argument 0). */
const PROPERTY: Record<string, [BoxKind, Comp]> = {
  "attack.position.x": ["attack", "x"],
  "attack.position.y": ["attack", "y"],
  "attack.size.x": ["attack", "w"],
  "attack.size.y": ["attack", "h"],
  "attack.size.z.1": ["attack", "zb"],
  "attack.size.z.background": ["attack", "zb"],
  "attack.size.z.2": ["attack", "zf"],
  "attack.size.z.foreground": ["attack", "zf"],
  "attack.damage.force": ["attack", "damage"],
  "attack.reaction.fall.force": ["attack", "knockdown"],
  "bbox.position.x": ["body", "x"],
  "bbox.position.y": ["body", "y"],
  "bbox.size.x": ["body", "w"],
  "bbox.size.y": ["body", "h"],
  "bbox.size.z.1": ["body", "zb"],
  "bbox.size.z.background": ["body", "zb"],
  "bbox.size.z.2": ["body", "zf"],
  "bbox.size.z.foreground": ["body", "zf"],
};

/** Command written for each value in property style. */
const PROPERTY_CMD: Record<BoxKind, Partial<Record<Comp, string>>> = {
  attack: {
    x: "attack.position.x",
    y: "attack.position.y",
    w: "attack.size.x",
    h: "attack.size.y",
    zb: "attack.size.z.background",
    zf: "attack.size.z.foreground",
    damage: "attack.damage.force",
    knockdown: "attack.reaction.fall.force",
  },
  body: {
    x: "bbox.position.x",
    y: "bbox.position.y",
    w: "bbox.size.x",
    h: "bbox.size.y",
    zb: "bbox.size.z.background",
    zf: "bbox.size.z.foreground",
  },
};

/** A line that sets slot values: which value comes from which argument. */
interface Writer {
  kind: BoxKind;
  style: BoxStyle;
  /** Argument position (0-based, after the command) for each value the line sets. */
  args: Partial<Record<Comp, number>>;
  none: boolean;
}

/** True for any of the 4.0 collision property commands (the ones this module exists for). */
export function isPropertyCollision(cmd: string): boolean {
  return PROP_STYLE.test(cmd);
}

function num(v: string | undefined): number {
  const n = parseInt(v ?? "", 10);
  return Number.isFinite(n) ? n : 0;
}

function writerOf(cmd: string, args: string[]): Writer | null {
  const none = (args[0] ?? "").toLowerCase() === "none";
  if (cmd === "bbox") {
    return { kind: "body", style: "legacy", none, args: none ? { x: 0, y: 0, w: 0, h: 0, zb: 0, zf: 0 } : { x: 0, y: 1, w: 2, h: 3, zb: 4, zf: 5 } };
  }
  if (cmd === "blast") return { kind: "attack", style: "legacy", none: false, args: { x: 0, y: 1, w: 2, h: 3, damage: 4, zb: 8, zf: 8 } };
  if (LEGACY_ATTACK.test(cmd)) {
    return {
      kind: "attack",
      style: "legacy",
      none,
      args: none ? { x: 0, y: 0, w: 0, h: 0, zb: 0, zf: 0 } : { x: 0, y: 1, w: 2, h: 3, damage: 4, knockdown: 5, zb: 9, zf: 9 },
    };
  }
  if (cmd === "attack.coordinates" || cmd === "bbox.coordinates") {
    return { kind: cmd === "bbox.coordinates" ? "body" : "attack", style: "coordinates", none: false, args: { x: 0, y: 1, w: 2, h: 3, zb: 4, zf: 5 } };
  }
  const p = PROPERTY[cmd];
  if (p) return { kind: p[0], style: "property", none: false, args: { [p[1]]: 0 } };
  return null;
}

/** Values a writer line sets, read the way the engine reads them. */
function valuesOfLine(cmd: string, w: Writer, args: string[]): Partial<SlotValues> {
  const out: Partial<SlotValues> = {};
  for (const [c, i] of Object.entries(w.args) as [Comp, number][]) out[c] = w.none ? 0 : num(args[i]);
  // Legacy bbox: a missing foreground depth takes the background one.
  if (cmd === "bbox" && !w.none && !/^-?\d+$/.test(args[5] ?? "")) out.zf = out.zb;
  return out;
}

const key = (kind: BoxKind, index: number) => `${kind}:${index}`;

interface SlotTrack {
  values: SlotValues;
  style: BoxStyle;
  legacy: { command: string; args: string[] } | null;
}

/** Per frame: where its own region sets each value of each slot. */
export interface FrameCollision {
  slots: CollisionSlot[];
  /** collision.index in effect at the frame line. */
  indexAtFrame: number;
  /** slot key -> value -> { line, arg } of the last line in the frame's region that sets it. */
  writers: Record<string, Partial<Record<Comp, { line: number; arg: number }>>>;
}

export interface AnimCollision {
  frames: FrameCollision[];
  /** Style for slots that have no history: the animation's dominant property style. */
  defaultStyle: BoxStyle;
  /** Separator between command and value on the animation's last box line, for inserted lines. */
  sep: string | null;
}

/** Read the collision state of every frame of an animation. */
export function analyzeAnim(doc: TextDoc, anim: Anim, commands?: CommandLine[]): AnimCollision {
  const tracks = new Map<string, SlotTrack>();
  let index = 0;
  let writers: FrameCollision["writers"] = {};
  let touched = new Set<string>();
  const frames: FrameCollision[] = [];
  const styles = { legacy: 0, coordinates: 0, property: 0 };
  const frameLines = new Set(anim.frames.map((f) => f.line));
  let sep: string | null = null;

  for (const { line, command: cmd, args, tokens } of commands ?? scanCommands(doc)) {
    if (line <= anim.line || line >= anim.end) continue;
    if ((cmd === "collision.index" || writerOf(cmd, args)) && tokens.length > 1) sep = doc.lines[line].text.slice(tokens[0].end, tokens[1].start);
    if (cmd === "collision.index") {
      index = num(args[0]);
      continue;
    }
    if (frameLines.has(line)) {
      const slots: CollisionSlot[] = [];
      for (const [k, t] of tracks) {
        const [kind, idx] = k.split(":");
        const v = t.values;
        const box = v.x || v.y || v.w || v.h ? { x: v.x, y: v.y, w: v.w, h: v.h } : null;
        slots.push({ kind: kind as BoxKind, index: +idx, box, values: { ...v }, style: t.style, legacy: t.legacy, own: touched.has(k) });
      }
      slots.sort((a, b) => a.index - b.index || (a.kind < b.kind ? 1 : -1));
      frames.push({ slots, indexAtFrame: index, writers });
      writers = {};
      touched = new Set();
      continue;
    }
    const w = writerOf(cmd, args);
    if (!w) continue;
    styles[w.style]++;
    const k = key(w.kind, index);
    const t = tracks.get(k) ?? { values: { ...ZERO }, style: w.style, legacy: null };
    const lv = valuesOfLine(cmd, w, args);
    Object.assign(t.values, lv);
    // A line that only switches the box off (attack 0, bbox none) says nothing about the style.
    const off = w.style === "legacy" && !lv.x && !lv.y && !lv.w && !lv.h;
    if (!off && BOX_COMPS.some((c) => w.args[c] !== undefined)) t.style = w.style;
    if (!off && w.style === "legacy") t.legacy = { command: cmd, args };
    tracks.set(k, t);
    touched.add(k);
    const fw = (writers[k] ??= {});
    for (const [c, i] of Object.entries(w.args) as [Comp, number][]) fw[c] = { line, arg: i };
  }
  const defaultStyle: BoxStyle =
    styles.coordinates + styles.property === 0 ? "legacy" : styles.coordinates > styles.property ? "coordinates" : "property";
  return { frames, defaultStyle, sep };
}

export function slotOf(slots: CollisionSlot[] | undefined, kind: BoxKind, index: number): CollisionSlot | undefined {
  return slots?.find((s) => s.kind === kind && s.index === index);
}

/** Slot indexes used anywhere in an animation, plus 0. */
export function slotIndexes(anim: Anim): number[] {
  const set = new Set<number>([0]);
  for (const f of anim.frames) for (const s of f.state.slots ?? []) set.add(s.index);
  return [...set].sort((a, b) => a - b);
}

function frameStyle(text: string): { indent: string; sep: string } {
  const lt = tokenize(text);
  const sep = lt.tokens.length > 1 ? text.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t";
  return { indent: lt.indent, sep };
}

/** Rewrite one line's arguments at the given positions (padding with 0 as the engine reads missing ones). */
function rewriteAt(text: string, changes: Map<number, number>, full: SlotValues, kind: BoxKind, command?: string): string {
  const toks = tokenize(text).tokens.map((t) => t.value);
  let args = toks.slice(1);
  const cmd = (toks[0] ?? "").toLowerCase();
  if ((args[0] ?? "").toLowerCase() === "none") {
    // "none" carries no numbers: write the whole box.
    args = kind === "body" ? [full.x, full.y, full.w, full.h].map(String) : [full.x, full.y, full.w, full.h, full.damage, full.knockdown].map(String);
    if (cmd === "blast") args = args.slice(0, 5);
  }
  for (const [i, v] of changes) {
    while (args.length <= i) args.push("0");
    args[i] = String(v);
  }
  return rewriteArgs(text, args, command);
}

/** A legacy line for this slot with the given values, keeping the other settings of its last legacy line. */
function legacyLine(kind: BoxKind, slot: CollisionSlot | undefined, v: SlotValues, command?: string): { command: string; args: string[] } {
  if (kind === "body") {
    const old = slot?.legacy && slot.legacy.args[0]?.toLowerCase() !== "none" ? slot.legacy.args : [];
    return { command: "bbox", args: [v.x, v.y, v.w, v.h].map(String).concat(old.slice(4)) };
  }
  const cmdWord = command ?? slot?.legacy?.command ?? "attack";
  const old = slot?.legacy && slot.legacy.args[0]?.toLowerCase() !== "none" ? slot.legacy.args.slice() : [];
  const args = old.length ? old : ["0", "0", "0", "0", "0", "0"];
  while (args.length < (cmdWord === "blast" ? 5 : 6)) args.push("0");
  args[0] = String(v.x);
  args[1] = String(v.y);
  args[2] = String(v.w);
  args[3] = String(v.h);
  args[4] = String(v.damage);
  if (cmdWord !== "blast") args[5] = String(v.knockdown);
  return { command: cmdWord, args };
}

/**
 * Write values into one frame's region: rewrite the lines that already set
 * them there, insert lines for the rest just before the frame line.
 */
function writeComps(
  doc: TextDoc,
  ac: AnimCollision,
  anim: Anim,
  frameIndex: number,
  kind: BoxKind,
  index: number,
  vals: Partial<SlotValues>,
  command?: string,
): TextDoc {
  const fc = ac.frames[frameIndex];
  const frame = anim.frames[frameIndex];
  const k = key(kind, index);
  const slot = slotOf(fc.slots, kind, index);
  const full: SlotValues = { ...(slot?.values ?? ZERO), ...vals };
  const writers = fc.writers[k] ?? {};
  const byLine = new Map<number, Map<number, number>>();
  const missing: Comp[] = [];
  for (const [c, v] of Object.entries(vals) as [Comp, number][]) {
    const w = writers[c];
    if (w) {
      if (!byLine.has(w.line)) byLine.set(w.line, new Map());
      byLine.get(w.line)!.set(w.arg, v);
    } else missing.push(c);
  }
  // A type change with no box line in this frame's region: write one.
  if (command && writers.x === undefined && !missing.includes("x")) missing.push("x");
  // A type change on a legacy line that already sets this frame's box.
  const boxLine = writers.x?.line;
  if (command && boxLine !== undefined && slot?.style === "legacy" && !byLine.has(boxLine)) byLine.set(boxLine, new Map());

  for (const [line, changes] of byLine) {
    const text = doc.lines[line].text;
    const isLegacyBox = command && line === boxLine && LEGACY_ATTACK.test((tokenize(text).tokens[0]?.value ?? "").toLowerCase());
    let next = rewriteAt(text, changes, full, kind, isLegacyBox ? command : undefined);
    if (isLegacyBox && command === "blast") {
      // blast has no knockdown argument: argument 6 is "no block".
      const t = tokenize(next).tokens.map((x) => x.value).slice(1);
      if (t.length > 5) t[5] = "0";
      next = rewriteArgs(next, t);
    }
    doc = replaceLine(doc, line, next);
  }
  if (!missing.length) return doc;

  const style = slot?.style ?? ac.defaultStyle;
  const st = frameStyle(doc.lines[frame.line].text);
  if (ac.sep !== null) st.sep = ac.sep;
  const out: string[] = [];
  const add = (cmd: string, args: (string | number)[]) => out.push(st.indent + cmd + st.sep + args.join(" "));
  const boxMissing = missing.some((c) => BOX_COMPS.includes(c));
  if (style === "legacy" && (kind === "body" ? boxMissing : true)) {
    const l = legacyLine(kind, slot, full, command);
    add(l.command, l.args);
  } else {
    let rest = missing;
    if (style === "coordinates" && boxMissing) {
      add(kind === "body" ? "bbox.coordinates" : "attack.coordinates", [full.x, full.y, full.w, full.h, full.zb, full.zf]);
      rest = missing.filter((c) => !BOX_COMPS.includes(c) && c !== "zb" && c !== "zf");
    }
    for (const c of rest) {
      const cmd = PROPERTY_CMD[kind][c];
      if (cmd) add(cmd, [full[c]]);
    }
  }
  if (!out.length) return doc;
  if (fc.indexAtFrame !== index) {
    out.unshift(st.indent + "collision.index" + st.sep + index);
    out.push(st.indent + "collision.index" + st.sep + fc.indexAtFrame);
  }
  for (const t of out.reverse()) doc = insertLine(doc, frame.line, t);
  return doc;
}

/**
 * Set values of one collision slot on one frame, changing only the lines
 * needed. When the next frame relied on inheriting a changed value, it gets
 * its own line keeping the old value, so only this frame changes.
 */
export function setSlotValues(
  doc: TextDoc,
  anim: Anim,
  frameIndex: number,
  kind: BoxKind,
  index: number,
  values: Partial<SlotValues>,
  command?: string,
): TextDoc {
  const ac = analyzeAnim(doc, anim);
  const fc = ac.frames[frameIndex];
  if (!fc) return doc;
  const slot = slotOf(fc.slots, kind, index);
  const cur = slot?.values ?? ZERO;
  const changed: Partial<SlotValues> = {};
  for (const [c, v] of Object.entries(values) as [Comp, number][]) if (v !== undefined && v !== cur[c]) changed[c] = v;
  const typeChange = kind === "attack" && command !== undefined && slot?.style === "legacy" && slot.legacy && slot.legacy.command !== command;
  if (!Object.keys(changed).length && !typeChange) return doc;

  // Bottom up: protect the next frame first so this frame's line numbers hold.
  const next = ac.frames[frameIndex + 1];
  if (next) {
    const nw = next.writers[key(kind, index)] ?? {};
    const keep: Partial<SlotValues> = {};
    for (const c of Object.keys(changed) as Comp[]) if (!nw[c]) keep[c] = cur[c];
    if (typeChange && !nw.x) {
      // The next frame inherits the legacy line's type with its box.
      for (const c of BOX_COMPS) if (!nw[c]) keep[c] = cur[c];
    }
    if (Object.keys(keep).length) doc = writeComps(doc, ac, anim, frameIndex + 1, kind, index, keep, typeChange ? slot!.legacy!.command : undefined);
  }
  return writeComps(doc, ac, anim, frameIndex, kind, index, changed, typeChange ? command : undefined);
}

/** Values for a box edit: the rectangle, or all zeros to remove it. */
export function boxValues(b: Box | null): Pick<SlotValues, "x" | "y" | "w" | "h"> {
  return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : { x: 0, y: 0, w: 0, h: 0 };
}
