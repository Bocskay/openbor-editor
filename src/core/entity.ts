/**
 * Entity (character, enemy, item...) files: header commands plus `anim` blocks.
 *
 * Animation state works like the engine's loader (engine/openbor.c,
 * load_cached_model): property lines set the current state and every `frame`
 * line commits a frame with that state. `offset` and collision boxes reset at
 * each `anim`; `delay` carries over from the previous animation.
 */
import { TextDoc, tokenize, commandOf, replaceLine, insertLine, rewriteArgs } from "./text";
import { scanCommands, CommandLine } from "./scan";
import { analyzeAnim, setSlotValues, slotOf, boxValues, CollisionSlot, BoxStyle } from "./collision";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AttackBox extends Box {
  /** The command word as written (attack, attack3, blast, shock...). */
  command: string;
  /** All arguments as written, so damage, knockdown and the rest survive edits. */
  args: string[];
  /** Syntax of the line(s) setting this box, in animations that use the 4.0 collision properties. */
  style?: BoxStyle;
}

export interface FrameState {
  offset: { x: number; y: number };
  delay: number;
  bbox: Box | null;
  attack: AttackBox | null;
  /**
   * Every collision slot (collision.index) on this frame, in animations that
   * use the 4.0 collision properties. `bbox`/`attack` above are slot 0.
   */
  slots?: CollisionSlot[];
}

export type FrameProp = "offset" | "delay" | "bbox" | "attack";

export interface Frame {
  /** Line index of the `frame` command. */
  line: number;
  /** Image path as written (or "none"). */
  path: string;
  state: FrameState;
  /** Last line in this frame's own region that sets each property. */
  propLines: Partial<Record<FrameProp, number>>;
}

export interface Anim {
  name: string;
  line: number;
  /** Line index after the last line of this animation. */
  end: number;
  frames: Frame[];
  loop: string[] | null;
  /** Uses the 4.0 collision.index / attack.* / bbox.* commands (OpenBOR 4.0 only). Boxes then go through collision.ts. */
  advancedCollision: boolean;
}

export interface EntityHeader {
  name?: string;
  type?: string;
  commands: { command: string; args: string[]; line: number }[];
}

export interface Entity {
  header: EntityHeader;
  anims: Anim[];
}

const LEGACY_ATTACK = /^(attack\d*|shock|burn|steal|freeze|itembox|lose|blast)$/;
const ADVANCED = /^(attack|bbox|collision|body)\./;

export function isAttackCommand(cmd: string): boolean {
  return LEGACY_ATTACK.test(cmd);
}

function num(v: string | undefined): number {
  const n = parseInt(v ?? "", 10);
  return Number.isFinite(n) ? n : 0;
}

function parseBox(args: string[]): Box | null {
  if (!args.length || args[0].toLowerCase() === "none") return null;
  const b = { x: num(args[0]), y: num(args[1]), w: num(args[2]), h: num(args[3]) };
  // The engine treats an all-zero box as no box.
  if (b.x === 0 && b.y === 0 && b.w === 0 && b.h === 0) return null;
  return b;
}

function parseAttack(command: string, args: string[]): AttackBox | null {
  const b = parseBox(args);
  return b ? { ...b, command, args } : null;
}

function propOf(cmd: string): FrameProp | null {
  if (cmd === "offset" || cmd === "delay" || cmd === "bbox") return cmd;
  if (isAttackCommand(cmd)) return "attack";
  return null;
}

export function parseEntity(doc: TextDoc): Entity {
  const header: EntityHeader = { commands: [] };
  const anims: Anim[] = [];
  let anim: Anim | null = null;
  let delay = 0;
  let state: FrameState = { offset: { x: 0, y: 0 }, delay: 0, bbox: null, attack: null };
  let pending: Partial<Record<FrameProp, number>> = {};
  const commands = scanCommands(doc);
  const animCommands = new Map<Anim, typeof commands>();

  commands.forEach((c) => {
    const { line: i, command: cmd, args } = c;
    if (anim && cmd !== "anim") animCommands.get(anim)!.push(c);
    if (cmd === "anim") {
      if (anim) anim.end = i;
      anim = { name: args[0] ?? "", line: i, end: doc.lines.length, frames: [], loop: null, advancedCollision: false };
      anims.push(anim);
      animCommands.set(anim, []);
      state = { offset: { x: 0, y: 0 }, delay, bbox: null, attack: null };
      pending = {};
      return;
    }
    if (!anim) {
      header.commands.push({ command: cmd, args, line: i });
      if (cmd === "name") header.name = args[0];
      if (cmd === "type") header.type = args[0];
      return;
    }
    if (ADVANCED.test(cmd)) anim.advancedCollision = true;
    switch (cmd) {
      case "loop":
        anim.loop = args;
        break;
      case "delay":
        delay = num(args[0]);
        state = { ...state, delay };
        break;
      case "offset":
        state = { ...state, offset: { x: num(args[0]), y: num(args[1]) } };
        break;
      case "bbox":
        state = { ...state, bbox: parseBox(args) };
        break;
      case "frame":
        anim.frames.push({ line: i, path: args[0] ?? "", state, propLines: pending });
        pending = {};
        return;
      default:
        if (isAttackCommand(cmd)) state = { ...state, attack: parseAttack(cmd, args) };
    }
    const p = propOf(cmd);
    if (p) pending = { ...pending, [p]: i };
  });
  for (const a of anims) if (a.advancedCollision) applyCollision(doc, a, animCommands.get(a));
  return { header, anims };
}

/** Slot 0's attack as the AttackBox the editor shows (args synthesised for the property style). */
function slotAttack(s: CollisionSlot | undefined): AttackBox | null {
  if (!s?.box) return null;
  const v = s.values;
  if (s.style === "legacy" && s.legacy && s.legacy.args[0]?.toLowerCase() !== "none") {
    const args = s.legacy.args.slice();
    while (args.length < 6) args.push("0");
    [args[0], args[1], args[2], args[3], args[4]] = [v.x, v.y, v.w, v.h, v.damage].map(String);
    if (s.legacy.command !== "blast") args[5] = String(v.knockdown);
    return { ...s.box, command: s.legacy.command, args, style: s.style };
  }
  return { ...s.box, command: "attack", args: [v.x, v.y, v.w, v.h, v.damage, v.knockdown].map(String), style: s.style };
}

/** Any slot's attack box as an AttackBox (for the Inspector and canvas). */
export function attackOfSlot(slots: CollisionSlot[] | undefined, index: number): AttackBox | null {
  return slotAttack(slotOf(slots, "attack", index));
}

/** Any slot's body box. */
export function bodyOfSlot(slots: CollisionSlot[] | undefined, index: number): Box | null {
  return slotOf(slots, "body", index)?.box ?? null;
}

/**
 * Animations using the 4.0 collision properties: read boxes the engine's way
 * (per collision.index slot). Box lines there may set several slots or only
 * part of a box, so they are not tracked in propLines; edits go through
 * setSlotValues instead.
 */
function applyCollision(doc: TextDoc, anim: Anim, commands?: CommandLine[]): void {
  const ac = analyzeAnim(doc, anim, commands);
  anim.frames.forEach((f, i) => {
    const slots = ac.frames[i]?.slots ?? [];
    f.state = { ...f.state, slots, bbox: bodyOfSlot(slots, 0), attack: slotAttack(slotOf(slots, "attack", 0)) };
    const rest = { ...f.propLines };
    delete rest.bbox;
    delete rest.attack;
    f.propLines = rest;
  });
}

/** Set a box of any collision slot on one frame of an animation that uses the 4.0 collision properties. */
export function setFrameBox(
  doc: TextDoc,
  entity: Entity,
  animIndex: number,
  frameIndex: number,
  prop: "bbox" | "attack",
  index: number,
  value: Box | AttackBox | null,
): TextDoc {
  const anim = entity.anims[animIndex];
  const kind = prop === "bbox" ? "body" : "attack";
  const vals: Record<string, number> = { ...boxValues(value) };
  let command: string | undefined;
  if (prop === "attack" && value) {
    const a = value as AttackBox;
    if (a.args) {
      vals.damage = parseInt(a.args[4] ?? "0", 10) || 0;
      if (a.command !== "blast") vals.knockdown = parseInt(a.args[5] ?? "0", 10) || 0;
    }
    if (a.command) command = a.command;
  }
  return setSlotValues(doc, anim, frameIndex, kind, index, vals, command);
}

/** Arguments to write for a property value. */
function argsFor(prop: FrameProp, value: FrameState[FrameProp]): { command?: string; args: (string | number)[] } {
  switch (prop) {
    case "offset": {
      const o = value as FrameState["offset"];
      return { args: [o.x, o.y] };
    }
    case "delay":
      return { args: [value as number] };
    case "bbox": {
      const b = value as Box | null;
      return { args: b ? [b.x, b.y, b.w, b.h] : [0, 0, 0, 0] };
    }
    case "attack": {
      const a = value as AttackBox | null;
      if (!a) return { args: [0, 0, 0, 0, 0] };
      const rest = a.args.slice(4);
      return { command: a.command, args: [a.x, a.y, a.w, a.h, ...rest] };
    }
  }
}

function sameValue(prop: FrameProp, a: FrameState[FrameProp], b: FrameState[FrameProp]): boolean {
  return JSON.stringify(argsFor(prop, a)) === JSON.stringify(argsFor(prop, b));
}

/** Keep extra bbox args (z depth) when only the rectangle changes. */
function mergeExistingArgs(prop: FrameProp, existing: string, built: (string | number)[]): (string | number)[] {
  if (prop !== "bbox") return built;
  const old = tokenize(existing).tokens.slice(1).map((t) => t.value);
  if (old.length > 4 && old[0].toLowerCase() !== "none") return [...built, ...old.slice(4)];
  return built;
}

/**
 * Set one property of one frame, changing only the lines needed.
 *
 * If the frame already has its own line for the property, that line is
 * rewritten in place. Otherwise a line is inserted just before the frame. In
 * the second case the next frame would inherit the new value, so when it
 * relied on the old inherited value a line restoring it is inserted before
 * the next frame too.
 */
export function setFrameProp<P extends FrameProp>(
  doc: TextDoc,
  entity: Entity,
  animIndex: number,
  frameIndex: number,
  prop: P,
  value: FrameState[P],
): TextDoc {
  const anim = entity.anims[animIndex];
  if (anim.advancedCollision && (prop === "bbox" || prop === "attack")) {
    return setFrameBox(doc, entity, animIndex, frameIndex, prop as "bbox" | "attack", 0, value as Box | AttackBox | null);
  }
  const frame = anim.frames[frameIndex];
  let next: Frame | undefined = anim.frames[frameIndex + 1];
  // Delay is the one property that carries into the next animation.
  if (!next && prop === "delay") next = entity.anims[animIndex + 1]?.frames[0];
  const oldValue = frame.state[prop];
  if (sameValue(prop, oldValue, value)) return doc;

  // Work from the bottom up so earlier line indexes stay valid.
  if (next && next.propLines[prop] === undefined && !sameValue(prop, next.state[prop], value)) {
    doc = writeProp(doc, next, prop, next.state[prop]);
  }
  doc = writeProp(doc, frame, prop, value);
  return doc;
}

function writeProp<P extends FrameProp>(doc: TextDoc, frame: Frame, prop: P, value: FrameState[P]): TextDoc {
  const spec = argsFor(prop, value);
  const own = frame.propLines[prop];
  if (own !== undefined) {
    const text = doc.lines[own].text;
    return replaceLine(doc, own, rewriteArgs(text, mergeExistingArgs(prop, text, spec.args), spec.command));
  }
  const frameText = doc.lines[frame.line].text;
  const lt = tokenize(frameText);
  const sep = lt.tokens.length > 1 ? frameText.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t";
  const command = spec.command ?? prop;
  return insertLine(doc, frame.line, lt.indent + command + sep + spec.args.join(" "));
}

/** Default attack used when drawing a new hit box on a frame that has none. */
export function newAttack(box: Box): AttackBox {
  return { ...box, command: "attack", args: [box.x, box.y, box.w, box.h, 10, 0, 0, 0, 0, 0].map(String) };
}

/** Delay in seconds for display (delay is in centiseconds by default). */
export function delaySeconds(delay: number): number {
  return delay / 100;
}

export { commandOf };
