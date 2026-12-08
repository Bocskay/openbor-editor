/**
 * Cutscene files (data/scenes/*.txt) and select screen files (levels.txt `select`).
 * Formats from openbor.c playscene() and selectplayer():
 *   scene:  music {path} {loop} [{offset}] | animation {gif} {x} {y} {skipone} {noskip}
 *           | video {webm} {skipone} {noskip} | silence
 *   select: music {path} {loop} | background {image} | allowselect {name}... | load {name} {flag}
 */
import { TextDoc, tokenize, replaceLine, insertLine, deleteLine, rewriteArgs } from "./text";
import { scanCommands } from "./scan";

export interface SceneStep {
  command: "music" | "animation" | "video" | "silence" | "other";
  args: string[];
  line: number;
}

export function parseScene(doc: TextDoc): SceneStep[] {
  return scanCommands(doc).map((c) => ({
    command: (["music", "animation", "video", "silence"].includes(c.command) ? c.command : "other") as SceneStep["command"],
    args: c.args,
    line: c.line,
  }));
}

function sepOf(doc: TextDoc, line?: number) {
  if (line === undefined) return { indent: "", sep: " " };
  const t = doc.lines[line].text;
  const lt = tokenize(t);
  return { indent: lt.indent, sep: lt.tokens.length > 1 ? t.slice(lt.tokens[0].end, lt.tokens[1].start) : " " };
}

/** Insert a step after `after` (a line), or at the end. */
export function addSceneStep(doc: TextDoc, steps: SceneStep[], command: string, args: (string | number)[], after?: number): TextDoc {
  const st = sepOf(doc, steps[0]?.line);
  const at = after !== undefined ? after + 1 : steps.length ? steps[steps.length - 1].line + 1 : doc.lines.length;
  return insertLine(doc, at, `${st.indent}${command}${args.length ? st.sep + args.join(" ") : ""}`);
}

export function setStepArgs(doc: TextDoc, step: { line: number }, args: (string | number)[]): TextDoc {
  return replaceLine(doc, step.line, rewriteArgs(doc.lines[step.line].text, args));
}

/** Swap a step's line with its neighbour step's line. */
export function moveSceneStep(doc: TextDoc, steps: SceneStep[], i: number, dir: -1 | 1): TextDoc {
  const j = i + dir;
  if (j < 0 || j >= steps.length) return doc;
  const a = doc.lines[steps[i].line].text;
  const b = doc.lines[steps[j].line].text;
  return replaceLine(replaceLine(doc, steps[i].line, b), steps[j].line, a);
}

export function removeStepLine(doc: TextDoc, step: { line: number }): TextDoc {
  return deleteLine(doc, step.line);
}

export function newSceneText(o: { gif: string; music?: string; eol?: string }): string {
  const eol = o.eol ?? "\r\n";
  return [...(o.music ? [`music ${o.music} 0`] : []), `animation ${o.gif} 0 0 0 0`, "silence", ""].join(eol);
}

// ---------- select screen ----------

export interface SelectScreen {
  music: { args: string[]; line: number } | null;
  background: { args: string[]; line: number } | null;
  /** Each allowselect line lists names; all lines together are the allowed players. */
  allow: { names: string[]; line: number }[];
  loads: { name: string; flag: string; line: number }[];
}

export function parseSelect(doc: TextDoc): SelectScreen {
  const out: SelectScreen = { music: null, background: null, allow: [], loads: [] };
  for (const c of scanCommands(doc)) {
    if (c.command === "music") out.music = { args: c.args, line: c.line };
    else if (c.command === "background") out.background = { args: c.args, line: c.line };
    else if (c.command === "allowselect") out.allow.push({ names: c.args, line: c.line });
    else if (c.command === "load") out.loads.push({ name: c.args[0] ?? "", flag: c.args[1] ?? "", line: c.line });
  }
  return out;
}

/** Set or add a single-line command (music, background). null removes it. */
export function setSelectCommand(doc: TextDoc, cur: { line: number } | null, command: string, args: string[] | null): TextDoc {
  if (cur) return args ? replaceLine(doc, cur.line, rewriteArgs(doc.lines[cur.line].text, args)) : deleteLine(doc, cur.line);
  if (!args) return doc;
  return insertLine(doc, 0, `${command} ${args.join(" ")}`);
}

/** Rewrite the allowed players as one allowselect line (replacing all of them). */
export function setAllowed(doc: TextDoc, s: SelectScreen, names: string[]): TextDoc {
  let d = doc;
  const lines = s.allow.map((a) => a.line).sort((a, b) => b - a);
  const first = s.allow[0]?.line;
  for (const l of lines.slice(0, -1)) d = deleteLine(d, l);
  if (first !== undefined) return names.length ? replaceLine(d, first, rewriteArgs(d.lines[first].text, names)) : deleteLine(d, first);
  return names.length ? insertLine(d, d.lines.length, `allowselect ${names.join(" ")}`) : d;
}

export function newSelectText(o: { background?: string; music?: string; musicLoop?: string; players: string[]; loads?: string[]; eol?: string }): string {
  const eol = o.eol ?? "\r\n";
  return [
    ...(o.music ? [`music ${o.music} ${o.musicLoop ?? "1"}`] : []),
    ...(o.background ? [`background ${o.background}`] : []),
    // Loads must come before allowselect.
    ...(o.loads ?? []).map((n) => `load ${n} 1`),
    ...(o.players.length ? [`allowselect ${o.players.join(" ")}`] : []),
    "",
  ].join(eol);
}

/** Total play time of an animated GIF in centiseconds (sum of frame delays), or 0. */
export function gifDuration(b: Uint8Array): number {
  if (b.length < 13 || String.fromCharCode(b[0], b[1], b[2]) !== "GIF") return 0;
  let p = 13;
  if (b[10] & 0x80) p += 3 * (1 << ((b[10] & 7) + 1));
  let total = 0;
  const skipBlocks = () => {
    while (p < b.length && b[p] !== 0) p += b[p] + 1;
    p++;
  };
  while (p < b.length) {
    const t = b[p++];
    if (t === 0x21) {
      const label = b[p++];
      if (label === 0xf9 && b[p] === 4) total += b[p + 2] | (b[p + 3] << 8);
      skipBlocks();
    } else if (t === 0x2c) {
      const flags = b[p + 8];
      p += 9;
      if (flags & 0x80) p += 3 * (1 << ((flags & 7) + 1));
      p++; // LZW min code size
      skipBlocks();
    } else break;
  }
  return total;
}
