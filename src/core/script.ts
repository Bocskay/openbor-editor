/**
 * OpenBOR scripts: the hooks that run them, starter text for each hook,
 * #include/#import paths, and script errors reported in the engine log.
 *
 * Local variables per hook come from the engine's execute_*_script functions
 * (openbor.c), which set them with Script_Set_Local_Variant before running main().
 */
import { TextDoc, tokenize, replaceLine, insertLine, rewriteArgs } from "./text";
import { Entity } from "./entity";
import { scanCommands } from "./scan";
import api from "./schema/script-api.json";

export type HookWhere = "entity" | "level" | "global";

export interface Hook {
  /** Entity/level command, or global script file name. */
  name: string;
  where: HookWhere;
  doc: string;
  /** Values the engine hands the script through getlocalvar(). */
  vars: string[];
}

const HIT = ["attacker", "damage", "drop", "attacktype", "noblock", "guardcost", "jugglecost", "pauseadd", "tag"];

const ENTITY_HOOKS: Hook[] = [
  { name: "animationscript", where: "entity", doc: "Functions called from animation frames with @cmd. No main() needed.", vars: ["self", "animnum", "frame", "animhandle"] },
  { name: "onspawnscript", where: "entity", doc: "Runs once when the entity spawns.", vars: ["self"] },
  { name: "thinkscript", where: "entity", doc: "Runs each time the AI thinks (about every second tick).", vars: ["self"] },
  { name: "script", where: "entity", doc: "Runs every engine tick while the entity exists (the update script).", vars: ["self"] },
  { name: "didhitscript", where: "entity", doc: "Runs when this entity's attack hits something.", vars: ["self", "damagetaker", "damage", "drop", "attacktype", "noblock", "guardcost", "jugglecost", "pauseadd", "tag", "blocked"] },
  { name: "takedamagescript", where: "entity", doc: "Runs when this entity takes damage.", vars: ["self", ...HIT] },
  { name: "ondeathscript", where: "entity", doc: "Runs when this entity dies.", vars: ["self", ...HIT] },
  { name: "onfallscript", where: "entity", doc: "Runs when this entity is knocked down.", vars: ["self", ...HIT] },
  { name: "onpainscript", where: "entity", doc: "Runs when this entity plays a pain animation.", vars: ["self", "attacktype", "reset", "type"] },
  { name: "didblockscript", where: "entity", doc: "Runs when this entity blocks an attack.", vars: ["self", ...HIT] },
  { name: "ondoattackscript", where: "entity", doc: "Runs before an attack connects, for both attacker and target (which = 0 target, 1 attacker).", vars: ["self", "other", "which", "attack_id", "damage", "drop", "attacktype", "noblock", "guardcost", "jugglecost", "pauseadd", "tag"] },
  { name: "onkillscript", where: "entity", doc: "Runs when this entity is removed from play.", vars: ["self", "trigger"] },
  { name: "keyscript", where: "entity", doc: "Runs when the controlling player presses a key.", vars: ["self", "player"] },
  { name: "ondrawscript", where: "entity", doc: "Runs when the entity is drawn each frame.", vars: ["self"] },
  { name: "onmovexscript", where: "entity", doc: "Runs when the entity moves along x.", vars: ["self"] },
  { name: "onmovezscript", where: "entity", doc: "Runs when the entity moves along z.", vars: ["self"] },
  { name: "onmoveascript", where: "entity", doc: "Runs when the entity's altitude changes.", vars: ["self"] },
  { name: "onblockwscript", where: "entity", doc: "Runs when a wall blocks the entity.", vars: ["self", "plane", "height", "depth", "index", "type"] },
  { name: "onblockoscript", where: "entity", doc: "Runs when an obstacle blocks the entity.", vars: ["self", "obstacle", "plane"] },
  { name: "onblockpscript", where: "entity", doc: "Runs when a platform blocks the entity.", vars: ["self", "platform", "plane"] },
  { name: "onblocksscript", where: "entity", doc: "Runs when the screen edge blocks the entity.", vars: ["self"] },
  { name: "onblockzscript", where: "entity", doc: "Runs when the z boundary blocks the entity.", vars: ["self"] },
  { name: "onblockyscript", where: "entity", doc: "Runs when something above blocks the entity.", vars: ["self", "obstacle"] },
  { name: "inholescript", where: "entity", doc: "Runs when the entity is over a hole.", vars: ["self", "plane", "height", "depth", "index", "type"] },
  { name: "onmodelcopyscript", where: "entity", doc: "Runs after the entity changes model.", vars: ["self", "old"] },
];

const LEVEL_HOOKS: Hook[] = [
  { name: "levelscript", where: "level", doc: "Runs once when the stage starts.", vars: [] },
  { name: "endlevelscript", where: "level", doc: "Runs once when the stage ends.", vars: [] },
  { name: "updatescript", where: "level", doc: "Runs every tick during this stage, before drawing.", vars: [] },
  { name: "updatedscript", where: "level", doc: "Runs every tick during this stage, after drawing.", vars: [] },
  { name: "keyscript", where: "level", doc: "Runs on key presses during this stage.", vars: ["player"] },
];

const GLOBAL_DOCS: Record<string, [string, string[]]> = {
  "update.c": ["Every tick, before the screen is drawn.", []],
  "updated.c": ["Every tick, after the screen is drawn.", []],
  "updatelogic.c": ["Every logic tick, before entities update.", []],
  "updatedlogic.c": ["Every logic tick, after entities update.", []],
  "level.c": ["When any stage starts.", []],
  "endlevel.c": ["When any stage ends.", []],
  "keyall.c": ["On any player's key press.", ["player"]],
  "inputall.c": ["On any player's input.", ["player", "player_object"]],
  "scoreall.c": ["When any player's score changes.", ["playerindex", "score"]],
  "timetick.c": ["Every second of the stage timer.", ["time", "gotime"]],
  "loading.c": ["While the game loads (draw a loading screen).", ["value", "max"]],
  "modelload.c": ["When a model is loaded.", ["model", "modelindex", "modelname"]],
  "modelunload.c": ["When a model is unloaded.", ["model", "modelindex", "modelname"]],
  "joinall.c": ["When any player joins.", ["playerindex"]],
  "respawnall.c": ["When any player respawns.", ["playerindex"]],
  "dieall.c": ["When any player dies.", ["playerindex"]],
};

function globalHook(file: string): Hook {
  const m = /^(key|score|join|respawn|die)(\d)\.c$/.exec(file);
  if (m) {
    const what = { key: "presses a key", score: "scores", join: "joins", respawn: "respawns", die: "dies" }[m[1]];
    return { name: file, where: "global", doc: `When player ${m[2]} ${what}.`, vars: m[1] === "key" ? ["player"] : m[1] === "score" ? ["playerindex", "score"] : ["playerindex"] };
  }
  const [doc, vars] = GLOBAL_DOCS[file] ?? ["Run by the engine.", []];
  return { name: file, where: "global", doc, vars };
}

export const HOOKS: Hook[] = [...ENTITY_HOOKS, ...LEVEL_HOOKS, ...api.globalScripts.map(globalHook)];

export function hooksFor(where: HookWhere): Hook[] {
  return HOOKS.filter((h) => h.where === where);
}

export function findHook(where: HookWhere, name: string): Hook | undefined {
  return HOOKS.find((h) => h.where === where && h.name === name.toLowerCase());
}

/** Starter text for a new script file run by a hook. */
export function scriptStub(h: Hook, eol = "\r\n"): string {
  const vars = h.vars.map((v) => `    void ${v} = getlocalvar("${v}");`);
  const head = [`// ${h.where === "global" ? `data/scripts/${h.name}` : h.name}: ${h.doc}`];
  if (h.name === "animationscript") {
    return [
      ...head,
      "// Call these from an animation frame, e.g.  @cmd heal 10",
      "",
      "void heal(int amount)",
      "{",
      '    void self = getlocalvar("self");',
      '    int hp = getentityproperty(self, "health");',
      '    int max = getentityproperty(self, "maxhealth");',
      "    hp = hp + amount;",
      "    if (hp > max) {",
      "        hp = max;",
      "    }",
      '    changeentityproperty(self, "health", hp);',
      "}",
      "",
    ].join(eol);
  }
  return [...head, "", "void main()", "{", ...vars, ...(vars.length ? [""] : []), "}", ""].join(eol);
}

/** Starter text for a shared library file included by other scripts. */
export function libraryStub(name: string, eol = "\r\n"): string {
  const guard = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  return [`// ${name}: shared functions. Use it with  #import "data/scripts/${name}"`, `#ifndef ${guard}`, `#define ${guard} 1`, "", "", "#endif", ""].join(eol);
}

type Cmd = { command: string; line: number };

/** Add or replace a hook line (e.g. onspawnscript) in an entity's header. */
export function setEntityHook(doc: TextDoc, ent: Entity, hook: string, path: string): TextDoc {
  return setHookLine(doc, ent.header.commands, hook, path);
}

/** Add or replace a stage hook (levelscript...) among the commands before the first spawn entry. */
export function setLevelHook(doc: TextDoc, hook: string, path: string): TextDoc {
  const cmds = scanCommands(doc);
  const first = cmds.findIndex((c) => ENTRY_START.has(c.command));
  return setHookLine(doc, first < 0 ? cmds : cmds.slice(0, first), hook, path);
}

const ENTRY_START = new Set(["spawn", "wait", "group"]);

/** Hook commands (…script) in a header or stage, with their paths. */
export function hookLines(cmds: { command: string; args: string[]; line: number }[]): { hook: string; path: string; line: number }[] {
  return cmds.filter((c) => /script$/.test(c.command) && c.args[0]).map((c) => ({ hook: c.command, path: c.args[0], line: c.line }));
}

function setHookLine(doc: TextDoc, cmds: Cmd[], hook: string, path: string): TextDoc {
  const own = cmds.find((c) => c.command === hook);
  if (own) return replaceLine(doc, own.line, rewriteArgs(doc.lines[own.line].text, [path]));
  const scripts = cmds.filter((c) => /script$/.test(c.command));
  const after = scripts[scripts.length - 1] ?? cmds[cmds.length - 1];
  const t = after ? doc.lines[after.line].text : "";
  const lt = tokenize(t);
  const sep = lt.tokens.length > 1 ? t.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t";
  return insertLine(doc, after ? after.line + 1 : 0, `${lt.indent}${hook}${sep}${path}`);
}

export interface Include {
  line: number;
  path: string;
  /** 0-based columns of the path inside the line. */
  start: number;
  end: number;
}

export function findIncludes(text: string): Include[] {
  const out: Include[] = [];
  text.split(/\r?\n/).forEach((l, i) => {
    const m = /^(\s*#\s*(?:include|import)\s*")([^"]+)"/.exec(l);
    if (m) out.push({ line: i, path: m[2], start: m[1].length, end: m[1].length + m[2].length });
  });
  return out;
}

export interface ScriptError {
  file: string;
  line: number;
  message: string;
  severity: "error" | "warning";
}

/** "Script error: data/scripts/x.c, line 12: message" lines from OpenBorLog.txt. */
export function parseScriptErrors(log: string): ScriptError[] {
  const out: ScriptError[] = [];
  for (const l of log.split(/\r?\n/)) {
    const m = /Script ([\w ]+?): (\S[^,]*?), line (\d+): (.*)$/.exec(l);
    if (m) out.push({ file: m[2], line: parseInt(m[3], 10), message: m[4].replace(/\s*\(in production '[^']*'\)\s*$/, "").trim(), severity: /warn/i.test(m[1]) ? "warning" : "error" });
  }
  return out;
}

export const SCRIPT_API = api;
