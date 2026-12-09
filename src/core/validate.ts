/**
 * Project checks: commands the 4.0 engine does not understand (usually from
 * older 3.x mods, or typos) and files that are referenced but missing.
 *
 * The command lists come from the engine source (see scripts/extract-commands.mjs).
 */
import { findIncludes } from "./script";
import { fixLine } from "./migrate";
import schema from "./schema/engine-commands.json";
import { TextDoc } from "./text";
import { scanCommands } from "./scan";
import { FileIndex, resolveRef } from "./paths";

export type Severity = "error" | "warning";

export interface Problem {
  file: string;
  /** 0-based line. */
  line: number;
  startCol: number;
  endCol: number;
  severity: Severity;
  message: string;
  code: "unknown-command" | "missing-file" | "script-error";
  /** A one-click 4.0 fix exists (see migrate.ts). */
  fixable?: boolean;
}

export type FileKind = "entity" | "models" | "levelorder" | "level" | "scene" | "select" | "video" | "other";

const LISTS: Partial<Record<FileKind, Set<string>>> = {
  entity: new Set(schema.lists.model),
  level: new Set(schema.lists.level),
  levelorder: new Set(schema.lists.levelorder),
};

/** Older commands with a known 4.0 replacement. */
export const LEGACY_HINTS: Record<string, string> = {
  counterframe: "4.0 replaced it with counterrange {start} {end} {condition} {damaged}.",
  dot: "4.0 replaced damage over time with the attack.damage.recursive.* properties (force, index, mode, rate, time, type).",
};

const FILE_ARG = /^data[\\/].+\.[a-z0-9]{2,4}$/i;

export function checkDoc(kind: FileKind, rel: string, doc: TextDoc, index: FileIndex): Problem[] {
  const out: Problem[] = [];
  if (/\.(c|h)$/i.test(rel)) {
    // Scripts: only check that #include / #import targets exist.
    for (const inc of findIncludes(doc.lines.map((l) => l.text).join("\n"))) {
      if (!resolveRef(index, inc.path).path)
        out.push({ file: rel, line: inc.line, startCol: inc.start, endCol: inc.end, severity: "error", code: "missing-file", message: `File not found: ${inc.path}` });
    }
    return out;
  }
  const known = LISTS[kind];
  for (const c of scanCommands(doc)) {
    const t0 = c.tokens[0];
    if (known && !known.has(c.command)) {
      const hint = Object.prototype.hasOwnProperty.call(LEGACY_HINTS, c.command) ? LEGACY_HINTS[c.command] : "";
      out.push({
        file: rel,
        line: c.line,
        startCol: t0.start,
        endCol: t0.end,
        severity: "warning",
        code: "unknown-command",
        fixable: !!fixLine(doc.lines[c.line].text, c.line),
        message:
          `OpenBOR 4.0 doesn't recognise "${t0.value}". ` +
          (hint ? hint : "It may come from an older engine version, or be a typo. The engine will skip this line."),
      });
    }
    // Any argument that looks like a file path inside the module.
    c.tokens.slice(1).forEach((t) => {
      if (!FILE_ARG.test(t.value)) return;
      const r = resolveRef(index, t.value);
      if (!r.path) {
        out.push({
          file: rel,
          line: c.line,
          startCol: t.start,
          endCol: t.end,
          severity: "error",
          code: "missing-file",
          message: `File not found: ${t.value}`,
        });
      }
      // Letter case is not checked: the engine corrects it itself on Linux
      // (casesearch() in engine/source/gamelib/packfile.c).
    });
  }
  return out;
}

/** Work out what kind of file each path is from models.txt and levels.txt. */
export function classifyFiles(
  index: FileIndex,
  models: TextDoc | null,
  levels: TextDoc | null,
): Map<string, FileKind> {
  const kinds = new Map<string, FileKind>();
  const mark = (ref: string, k: FileKind) => {
    const r = resolveRef(index, ref).path;
    if (r) kinds.set(r, k);
  };
  mark("data/models.txt", "models");
  mark("data/levels.txt", "levelorder");
  mark("data/video.txt", "video");
  mark("data/videopc.txt", "video");
  if (models)
    for (const c of scanCommands(models)) if ((c.command === "load" || c.command === "know") && c.args[1]) mark(c.args[1], "entity");
  // Cutscenes: everything in data/scenes (the engine also plays logo/intro/howto by name).
  for (const f of index.files) if (/^data\/scenes\/[^/]+\.txt$/i.test(f)) kinds.set(f, "scene");
  if (levels)
    for (const c of scanCommands(levels)) {
      if (c.command === "file" && c.args[0]) mark(c.args[0], "level");
      if (c.command === "scene" && c.args[0]) mark(c.args[0], "scene");
      if (c.command === "select" && c.args[0]) mark(c.args[0], "select");
    }
  return kinds;
}

export function kindOf(kinds: Map<string, FileKind>, rel: string): FileKind {
  return kinds.get(rel) ?? "other";
}
