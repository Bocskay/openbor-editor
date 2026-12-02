/**
 * data/levels.txt: game modes ("sets"), each a sequence of stages, cutscenes
 * and select screens played in order. Commands before the first `set` are
 * global. Inside a set, `z` sets the walkable band for the stages after it.
 */
import { TextDoc, tokenize, replaceLine, insertLine, deleteLine, rewriteArgs } from "./text";
import { scanCommands } from "./scan";

export type StepKind = "file" | "scene" | "select" | "next" | "z" | "branch" | "other";

export interface Step {
  kind: StepKind;
  command: string;
  args: string[];
  line: number;
}

export interface LevelSet {
  name: string;
  line: number;
  /** Line after the set's last line. */
  end: number;
  /** Set-wide options such as lives, credits, maxplayers, cansave. */
  options: Step[];
  /** Stages, scenes, select screens and z changes in play order. */
  steps: Step[];
}

export interface LevelOrder {
  globals: Step[];
  sets: LevelSet[];
}

const STEP: Record<string, StepKind> = { file: "file", scene: "scene", select: "select", next: "next", z: "z", branch: "branch" };

export function parseLevelOrder(doc: TextDoc): LevelOrder {
  const out: LevelOrder = { globals: [], sets: [] };
  let cur: LevelSet | null = null;
  for (const c of scanCommands(doc)) {
    const step: Step = { kind: STEP[c.command] ?? "other", command: c.command, args: c.args, line: c.line };
    if (c.command === "set") {
      if (cur) cur.end = c.line;
      cur = { name: c.args.join(" "), line: c.line, end: doc.lines.length, options: [], steps: [] };
      out.sets.push(cur);
    } else if (!cur) out.globals.push(step);
    else if (step.kind === "other") cur.options.push(step);
    else cur.steps.push(step);
  }
  return out;
}

/** Walkable band in effect at each step (the last `z` before it in the set). */
export function zAt(set: LevelSet, stepIndex: number): [number, number, number] | null {
  for (let i = stepIndex; i >= 0; i--) {
    const s = set.steps[i];
    if (s.kind === "z") return [Number(s.args[0]) || 0, Number(s.args[1]) || 0, Number(s.args[2]) || 0];
  }
  return null;
}

function style(doc: TextDoc, line: number | undefined): { indent: string; sep: string } {
  if (line === undefined) return { indent: "", sep: "\t" };
  const t = doc.lines[line].text;
  const lt = tokenize(t);
  return { indent: lt.indent, sep: lt.tokens.length > 1 ? t.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t" };
}

/** Last non-blank line of a set, so new steps go right after its content. */
function lastContentLine(doc: TextDoc, set: LevelSet): number {
  let l = set.end - 1;
  while (l > set.line && !tokenize(doc.lines[l].text).tokens.length) l--;
  return l;
}

/** Append a stage to a set. Adds a `z` line first when the band differs from the one in effect. */
export function addStage(doc: TextDoc, set: LevelSet, path: string, z?: [number, number, number]): TextDoc {
  const st = style(doc, set.steps[0]?.line ?? set.options[0]?.line);
  const lines: string[] = [];
  const cur = zAt(set, set.steps.length - 1);
  if (z && (!cur || cur[0] !== z[0] || cur[1] !== z[1] || cur[2] !== z[2])) lines.push(`${st.indent}z${st.sep}${z.join(" ")}`);
  lines.push(`${st.indent}file${st.sep}${path}`);
  const at = lastContentLine(doc, set) + 1;
  return lines.reduceRight((d, t) => insertLine(d, at, t), doc);
}

/** Append a scene, select screen or `next` to a set. */
export function addStep(doc: TextDoc, set: LevelSet, command: "scene" | "select" | "next", path?: string): TextDoc {
  const st = style(doc, set.steps[0]?.line);
  const at = lastContentLine(doc, set) + 1;
  return insertLine(doc, at, `${st.indent}${command}${path ? st.sep + path : ""}`);
}

/** Swap a step with its neighbour. A stage moves together with a `z` line directly in front of it. */
export function moveStep(doc: TextDoc, set: LevelSet, index: number, dir: -1 | 1): TextDoc {
  const blocks: Step[][] = [];
  for (const s of set.steps) {
    const last = blocks[blocks.length - 1];
    if (last && last.length === 1 && last[0].kind === "z" && s.kind !== "z") last.push(s);
    else blocks.push([s]);
  }
  const bi = blocks.findIndex((b) => b.some((s) => s === set.steps[index]));
  const bj = bi + dir;
  if (bi < 0 || bj < 0 || bj >= blocks.length) return doc;
  const [a, b] = dir < 0 ? [blocks[bj], blocks[bi]] : [blocks[bi], blocks[bj]];
  // Rewrite the text of a's and b's lines in swapped order (they are adjacent blocks).
  const lines = [...a, ...b].map((s) => s.line);
  const texts = [...b, ...a].map((s) => doc.lines[s.line].text);
  // Only safe when the blocks occupy consecutive command lines; blank/comment lines between stay put.
  lines.forEach((l, k) => (doc = replaceLine(doc, l, texts[k])));
  return doc;
}

export function removeStep(doc: TextDoc, step: Step): TextDoc {
  return deleteLine(doc, step.line);
}

/** Set (or add) a set option such as lives 3. */
export function setOption(doc: TextDoc, set: LevelSet, command: string, value: string | null): TextDoc {
  const own = set.options.filter((o) => o.command === command).pop();
  if (own) return value === null ? deleteLine(doc, own.line) : replaceLine(doc, own.line, rewriteArgs(doc.lines[own.line].text, [value]));
  if (value === null) return doc;
  const st = style(doc, set.options[0]?.line ?? set.steps[0]?.line);
  return insertLine(doc, set.line + 1, `${st.indent}${command}${st.sep}${value}`);
}

export function renameSet(doc: TextDoc, set: LevelSet, name: string): TextDoc {
  return replaceLine(doc, set.line, rewriteArgs(doc.lines[set.line].text, [name]));
}

/** Add a new set at the end of the file. */
export function addSet(doc: TextDoc, name: string): TextDoc {
  const block = ["", `set\t${name}`];
  return block.reduce((d, t) => insertLine(d, d.lines.length, t), doc);
}

/** Starter stage file: one panel repeated `repeat` times, optional sky background and music. */
export function newStageText(o: { panel: string; background?: string; music?: string; repeat: number; eol?: string }): string {
  const lines: string[] = [];
  if (o.music) lines.push(`music\t\t${o.music}`);
  if (o.background) lines.push(`background\t${o.background}`);
  lines.push(`panel\t\t${o.panel}\tnone\tnone`, `order\t\t${"a".repeat(Math.max(1, o.repeat))}`, "");
  lines.push("# Spawns: place them in the editor's stage view.");
  return lines.join(o.eol ?? "\r\n") + (o.eol ?? "\r\n");
}

// ---------- HUD ----------

export interface HudItem {
  command: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** True when levels.txt sets it; false = engine default. */
  custom: boolean;
  line: number | null;
  color: string;
}

/** Player 2 stats sit this far right of player 1 (openbor.h P2_STATS_DIST). */
const P2 = 180;

/**
 * HUD elements placed by levels.txt, with the engine's defaults
 * (openbor.c load_levelorder) when a command is absent.
 */
export function hudItems(lo: LevelOrder): HudItem[] {
  const g = (cmd: string) => lo.globals.filter((s) => s.command === cmd).pop();
  const nums = (cmd: string) => g(cmd)?.args.map((a) => parseInt(a, 10));
  const bar = nums("lbarsize");
  const mpBar = nums("mpbarsize");
  const lw = bar?.[0] || 100;
  const lh = bar?.[1] || 5;
  const mw = mpBar?.[0] || 100;
  const mh = mpBar?.[1] || 3;
  const item = (command: string, label: string, dx: number, dy: number, w: number, h: number, color: string): HudItem => {
    const s = g(command);
    const v = s?.args.map((a) => parseInt(a, 10)) ?? [];
    return {
      command,
      label,
      x: Number.isFinite(v[0]) ? v[0] : dx,
      y: Number.isFinite(v[1]) ? v[1] : dy,
      w,
      h,
      custom: !!s,
      line: s?.line ?? null,
      color,
    };
  };
  const out: HudItem[] = [];
  for (const p of [1, 2]) {
    const off = p === 1 ? 0 : P2;
    const icon = item(`p${p}icon`, `P${p} icon`, 2 + off, 2, 16, 16, "#facc15");
    const life = item(`p${p}life`, `P${p} life`, 20 + off, 10, lw, lh, "#22c55e");
    out.push(icon, life, item(`p${p}mp`, `P${p} MP`, 20 + off, 18, mw, mh, "#3b82f6"));
    // Name/score text defaults to just right of the life bar start, at icon height.
    out.push(item(`p${p}score`, `P${p} name/score`, life.x + 1, icon.y, 90, 8, "#e5e7eb"));
    out.push(item(`e${p}icon`, `Enemy ${p} icon`, 2 + off, 19, 16, 16, "#fb923c"));
    out.push(item(`e${p}life`, `Enemy ${p} life`, 20 + off, 27, lw, lh, "#ef4444"));
  }
  const t = nums("timeloc");
  out.push({ ...item("timeloc", "Timer", 149, 4, t?.[2] || 21, t?.[3] || 20, "#c084fc") });
  return out;
}

/** Move a HUD element: rewrite its first two args, or add the command before the first set. */
export function setHudXY(doc: TextDoc, lo: LevelOrder, it: HudItem, x: number, y: number): TextDoc {
  if (it.line !== null) {
    const toks = tokenize(doc.lines[it.line].text).tokens.slice(1).map((t) => t.value);
    return replaceLine(doc, it.line, rewriteArgs(doc.lines[it.line].text, [String(x), String(y), ...toks.slice(2)]));
  }
  const extra = it.command === "timeloc" ? [String(it.w), String(it.h)] : [];
  const at = lo.globals.length ? lo.globals[lo.globals.length - 1].line + 1 : (lo.sets[0]?.line ?? doc.lines.length);
  const st = style(doc, lo.globals[0]?.line);
  return insertLine(doc, at, `${st.indent}${it.command}${st.sep}${[x, y, ...extra].join(" ")}`);
}
