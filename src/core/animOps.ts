/**
 * Structural edits to an entity's animations: add, rename, duplicate and
 * delete animations; add, duplicate, reorder and delete frames.
 *
 * Every operation keeps the state (offset, delay, boxes) of the frames it does
 * not touch exactly as it was, following the carry-over rules described in
 * entity.ts: frame state is cumulative inside an animation and delay also
 * carries into the next animation.
 */
import { TextDoc, tokenize, replaceLine, insertLine, deleteLine, rewriteArgs } from "./text";
import { Entity, Frame, FrameProp, FrameState, parseEntity, setFrameProp, setFrameBox, attackOfSlot, bodyOfSlot } from "./entity";

const PROPS: FrameProp[] = ["offset", "delay", "bbox", "attack"];
/** Commands that apply to the next frame only, so they belong to that frame. */
const ONE_SHOT = new Set(["sound", "@cmd"]);

function deleteRange(doc: TextDoc, from: number, to: number): TextDoc {
  const lines = doc.lines.slice();
  lines.splice(from, to - from);
  return { ...doc, lines };
}

/** Indentation and separator used by a frame line, to match new lines to it. */
function styleOf(text: string): { indent: string; sep: string } {
  const lt = tokenize(text);
  const sep = lt.tokens.length > 1 ? text.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t";
  return { indent: lt.indent, sep };
}

/** First line of a frame's own region (just after the previous frame, or after the anim line). */
function regionStart(entity: Entity, animIndex: number, frameIndex: number): number {
  const anim = entity.anims[animIndex];
  return frameIndex > 0 ? anim.frames[frameIndex - 1].line + 1 : anim.line + 1;
}

// ---------- animations ----------

export function renameAnim(doc: TextDoc, entity: Entity, animIndex: number, name: string): TextDoc {
  const a = entity.anims[animIndex];
  return replaceLine(doc, a.line, rewriteArgs(doc.lines[a.line].text, [name]));
}

/** Lines of an animation without the blank or comment lines that trail it. */
function animBody(doc: TextDoc, entity: Entity, animIndex: number): string[] {
  const a = entity.anims[animIndex];
  let end = a.end;
  while (end > a.line + 1 && !tokenize(doc.lines[end - 1].text).tokens.length) end--;
  return doc.lines.slice(a.line, end).map((l) => l.text);
}

/** Append lines as a new block at the end of the file, separated by a blank line. */
function appendBlock(doc: TextDoc, block: string[]): TextDoc {
  const last = doc.lines[doc.lines.length - 1];
  // A file ending in a newline has an empty last "line"; fill it so the file still ends with one.
  const endsWithNewline = doc.lines.length > 1 && last.text === "" && last.eol === "";
  const contentLast = endsWithNewline ? doc.lines[doc.lines.length - 2] : last;
  const out = contentLast && contentLast.text.trim() !== "" ? ["", ...block] : block;
  let d = doc;
  for (const t of out) d = insertLine(d, d.lines.length, t);
  return d;
}

export interface NewAnim {
  name: string;
  /** First frame's image. */
  path: string;
  state: FrameState;
  loop?: boolean;
}

/** Add an animation at the end of the file. It states its own delay so it doesn't depend on what comes before. */
export function addAnim(doc: TextDoc, entity: Entity, a: NewAnim): TextDoc {
  const ref = entity.anims[0];
  const style = ref?.frames[0] ? styleOf(doc.lines[ref.frames[0].line].text) : { indent: "\t", sep: "\t" };
  const i = style.indent || "\t";
  const s = style.sep;
  const animSep = ref ? styleOf(doc.lines[ref.line].text).sep : s;
  const block = [`anim${animSep}${a.name}`];
  if (a.loop) block.push(`${i}loop${s}1`);
  block.push(`${i}delay${s}${a.state.delay}`);
  block.push(`${i}offset${s}${a.state.offset.x} ${a.state.offset.y}`);
  if (a.state.bbox) block.push(`${i}bbox${s}${[a.state.bbox.x, a.state.bbox.y, a.state.bbox.w, a.state.bbox.h].join(" ")}`);
  block.push(`${i}frame${s}${a.path}`);
  return appendBlock(doc, block);
}

/** Copy an animation to the end of the file under a new name. */
export function duplicateAnim(doc: TextDoc, entity: Entity, animIndex: number, name: string): TextDoc {
  const a = entity.anims[animIndex];
  const body = animBody(doc, entity, animIndex);
  body[0] = rewriteArgs(body[0], [name]);
  // The original may inherit its delay from the animation before it; the copy must not.
  const f0 = a.frames[0];
  if (f0 && f0.propLines.delay === undefined) {
    const st = styleOf(doc.lines[f0.line].text);
    body.splice(f0.line - a.line, 0, `${st.indent}delay${st.sep}${f0.state.delay}`);
  }
  return appendBlock(doc, body);
}

export function deleteAnim(doc: TextDoc, entity: Entity, animIndex: number): TextDoc {
  const a = entity.anims[animIndex];
  // The next animation may have inherited its delay from this one.
  const nextFirst = entity.anims[animIndex + 1]?.frames[0];
  if (nextFirst && nextFirst.propLines.delay === undefined) doc = writeOwn(doc, nextFirst, "delay", nextFirst.state.delay);
  return deleteRange(doc, a.line, a.end);
}

/** Give a frame its own line for a property, with the value it already has. Inserts at or after frame.line. */
function writeOwn(doc: TextDoc, frame: Frame, prop: "delay", value: number): TextDoc {
  const st = styleOf(doc.lines[frame.line].text);
  return insertLine(doc, frame.line, `${st.indent}${prop}${st.sep}${value}`);
}

// ---------- frames ----------

/** Insert frames after `afterFrame` (-1 = before the first). They take that frame's state. */
function insertFramesRaw(doc: TextDoc, entity: Entity, animIndex: number, afterFrame: number, paths: string[]): TextDoc {
  const anim = entity.anims[animIndex];
  const ref = anim.frames[Math.max(afterFrame, 0)];
  if (!ref) return doc;
  const st = styleOf(doc.lines[ref.line].text);
  const lines = paths.map((p) => `${st.indent}frame${st.sep}${p}`);
  const put = (d: TextDoc, at: number, texts: string[]) => texts.reduceRight((acc, t) => insertLine(acc, at, t), d);
  // After a frame line: the next frame's region still starts after the new lines, so nothing else changes.
  if (afterFrame >= 0) return put(doc, ref.line + 1, lines);
  // Before the first frame: insert right above it so the new frames get its state,
  // and keep its one-shot lines (sound) with it rather than the new first frame.
  const t = takeOneShots(doc, entity, animIndex, 0);
  const at = parseEntity(t.doc).anims[animIndex].frames[0].line;
  return put(put(t.doc, at, lines), at + lines.length, t.lines);
}

function commandAt(doc: TextDoc, line: number): string {
  const t = tokenize(doc.lines[line].text).tokens;
  return t.length ? t[0].value.toLowerCase() : "";
}

/** Change a frame's image. */
export function setFramePath(doc: TextDoc, entity: Entity, animIndex: number, frameIndex: number, path: string): TextDoc {
  const f = entity.anims[animIndex].frames[frameIndex];
  return replaceLine(doc, f.line, rewriteArgs(doc.lines[f.line].text, [path]));
}

/**
 * Delete a frame. The next frame already holds the state this frame set, so
 * removing the `frame` line alone keeps every other frame as it was. Lines in
 * the frame's region that become pointless are removed too.
 */
function deleteFrameRaw(doc: TextDoc, entity: Entity, animIndex: number, frameIndex: number): TextDoc {
  const anim = entity.anims[animIndex];
  const f = anim.frames[frameIndex];
  if (anim.frames.length <= 1) return doc;
  const next = anim.frames[frameIndex + 1];
  const start = regionStart(entity, animIndex, frameIndex);
  const drop = new Set<number>([f.line]);
  for (let l = start; l < f.line; l++) if (ONE_SHOT.has(commandAt(doc, l))) drop.add(l);
  for (const p of PROPS) {
    const own = f.propLines[p];
    if (own === undefined) continue;
    if (next) {
      // Overridden by the next frame's own line.
      if (next.propLines[p] !== undefined) drop.add(own);
    } else if (p !== "delay") {
      // Last frame: offset and boxes reset at the next anim, so these lines do nothing now.
      drop.add(own);
    }
  }
  for (const l of [...drop].sort((a, b) => b - a)) doc = deleteLine(doc, l);
  return doc;
}

/** Duplicate a frame right after itself. */
export function duplicateFrame(doc: TextDoc, entity: Entity, animIndex: number, frameIndex: number): TextDoc {
  return insertFrames(doc, entity, animIndex, frameIndex, [entity.anims[animIndex].frames[frameIndex].path]);
}

/** Give frame `index` the image and state of `src`, re-parsing between steps. */
export function assignFrame(doc: TextDoc, animIndex: number, frameIndex: number, src: { path: string; state: FrameState }): TextDoc {
  for (const p of PROPS) doc = setFrameProp(doc, parseEntity(doc), animIndex, frameIndex, p, src.state[p] as never);
  // 4.0 collision slots beyond slot 0 (set above as bbox/attack).
  const target = parseEntity(doc).anims[animIndex];
  if (target?.advancedCollision) {
    const keys = new Set<string>();
    for (const s of [...(src.state.slots ?? []), ...(target.frames[frameIndex].state.slots ?? [])]) if (s.index > 0) keys.add(`${s.kind}:${s.index}`);
    for (const k of keys) {
      const [kind, idx] = k.split(":");
      const index = +idx;
      const prop = kind === "body" ? "bbox" : "attack";
      const value = kind === "body" ? bodyOfSlot(src.state.slots, index) : attackOfSlot(src.state.slots, index);
      doc = setFrameBox(doc, parseEntity(doc), animIndex, frameIndex, prop, index, value);
    }
  }
  return setFramePath(doc, parseEntity(doc), animIndex, frameIndex, src.path);
}

/** Collect and remove a frame's one-shot lines (sound, @cmd), returning their text. */
function takeOneShots(doc: TextDoc, entity: Entity, animIndex: number, frameIndex: number): { doc: TextDoc; lines: string[] } {
  const f = entity.anims[animIndex].frames[frameIndex];
  const lines: number[] = [];
  for (let l = regionStart(entity, animIndex, frameIndex); l < f.line; l++) if (ONE_SHOT.has(commandAt(doc, l))) lines.push(l);
  const texts = lines.map((l) => doc.lines[l].text);
  for (const l of lines.reverse()) doc = deleteLine(doc, l);
  return { doc, lines: texts };
}

/** Swap a frame with its neighbour (dir -1 = earlier, +1 = later). */
function moveFrameRaw(doc: TextDoc, entity: Entity, animIndex: number, frameIndex: number, dir: -1 | 1): TextDoc {
  const anim = entity.anims[animIndex];
  const a = Math.min(frameIndex, frameIndex + dir);
  const b = a + 1;
  if (a < 0 || b >= anim.frames.length) return doc;
  const fa = { path: anim.frames[a].path, state: anim.frames[a].state };
  const fb = { path: anim.frames[b].path, state: anim.frames[b].state };

  // Lift the one-shot lines off both frames first (later frame first, so indexes hold).
  const tb = takeOneShots(doc, entity, animIndex, b);
  const ta = takeOneShots(tb.doc, parseEntity(tb.doc), animIndex, a);
  doc = ta.doc;

  // Swap image and state. setFrameProp protects the frame after each one.
  doc = assignFrame(doc, animIndex, a, fb);
  doc = assignFrame(doc, animIndex, b, fa);

  // Put the one-shots back in front of the frame they now belong to.
  const e = parseEntity(doc);
  const lb = e.anims[animIndex].frames[b].line;
  for (const t of [...ta.lines].reverse()) doc = insertLine(doc, lb, t);
  const la = e.anims[animIndex].frames[a].line;
  for (const t of [...tb.lines].reverse()) doc = insertLine(doc, la, t);
  return doc;
}


// ---------- frame references ----------

/**
 * Commands whose arguments are frame numbers, and which arguments (1-based).
 * From the engine's model loader (GET_FRAME_ARG in openbor.c) plus `loop`
 * start/end and the 3.x `counterframe`.
 */
export const FRAME_REFS: Record<string, number[]> = {
  loop: [2, 3],
  jumpframe: [1],
  landframe: [1],
  dropframe: [1],
  flipframe: [1],
  quakeframe: [1],
  shootframe: [1],
  throwframe: [1],
  pshotframe: [1],
  pshotframew: [1],
  pshotframeno: [1],
  tossframe: [1],
  pbombframe: [1],
  spawnframe: [1],
  summonframe: [1],
  unsummonframe: [1],
  weaponframe: [1],
  counterrange: [1, 2],
  counterframe: [1],
};

/** Rewrite every frame number inside one animation through `map`. */
const RANGES = new Set(["loop", "counterrange"]);

export function remapFrameRefs(doc: TextDoc, animIndex: number, map: (frame: number) => number, pointsOnly = false): TextDoc {
  const anim = parseEntity(doc).anims[animIndex];
  if (!anim) return doc;
  for (let l = anim.line + 1; l < anim.end; l++) {
    const text = doc.lines[l].text;
    const toks = tokenize(text).tokens.map((t) => t.value);
    const cmd = toks[0]?.toLowerCase() ?? "";
    const pos = FRAME_REFS[cmd];
    if (!pos || (pointsOnly && RANGES.has(cmd))) continue;
    const args = toks.slice(1);
    let changed = false;
    for (const p of pos) {
      const v = args[p - 1];
      if (v === undefined || !/^\d+$/.test(v)) continue;
      const n = String(map(parseInt(v, 10)));
      if (n !== v) {
        args[p - 1] = n;
        changed = true;
      }
    }
    if (changed) doc = replaceLine(doc, l, rewriteArgs(text, args));
  }
  return doc;
}

/** Insert frames after `afterFrame` (-1 = before the first). They take that frame's state; frame references follow their frames. */
export function insertFrames(doc: TextDoc, entity: Entity, animIndex: number, afterFrame: number, paths: string[]): TextDoc {
  const out = insertFramesRaw(doc, entity, animIndex, afterFrame, paths);
  return out === doc ? doc : remapFrameRefs(out, animIndex, (i) => (i > afterFrame ? i + paths.length : i));
}

/** Delete a frame (see deleteFrameRaw). References to later frames shift down; references to it move to its successor. */
export function deleteFrame(doc: TextDoc, entity: Entity, animIndex: number, frameIndex: number): TextDoc {
  const out = deleteFrameRaw(doc, entity, animIndex, frameIndex);
  if (out === doc) return doc;
  const last = entity.anims[animIndex].frames.length - 2;
  // loop's end frame may equal the frame count, so only clamp point references below.
  return remapFrameRefs(out, animIndex, (i) => (i > frameIndex ? i - 1 : i === frameIndex ? Math.min(i, last) : i));
}

/** Swap a frame with its neighbour; single-frame references follow the frames, ranges stay as they are. */
export function moveFrame(doc: TextDoc, entity: Entity, animIndex: number, frameIndex: number, dir: -1 | 1): TextDoc {
  const out = moveFrameRaw(doc, entity, animIndex, frameIndex, dir);
  if (out === doc) return doc;
  const a = Math.min(frameIndex, frameIndex + dir);
  return remapFrameRefs(out, animIndex, (i) => (i === a ? a + 1 : i === a + 1 ? a : i), true);
}
