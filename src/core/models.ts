/** data/models.txt: the registry of every entity (`load` or `know`) plus global settings. */
import { TextDoc, tokenize, replaceLine, insertLine, deleteLine, rewriteArgs } from "./text";

export interface ModelEntry {
  mode: "load" | "know";
  name: string;
  path: string;
  line: number;
}

export interface ModelsFile {
  entries: ModelEntry[];
  settings: { command: string; args: string[]; line: number }[];
}

export function parseModels(doc: TextDoc): ModelsFile {
  const entries: ModelEntry[] = [];
  const settings: ModelsFile["settings"] = [];
  doc.lines.forEach((l, i) => {
    const t = tokenize(l.text).tokens.map((x) => x.value);
    if (!t.length) return;
    const cmd = t[0].toLowerCase();
    if ((cmd === "load" || cmd === "know") && t.length >= 3) {
      entries.push({ mode: cmd, name: t[1], path: t[2], line: i });
    } else {
      settings.push({ command: cmd, args: t.slice(1), line: i });
    }
  });
  return { entries, settings };
}

/** Change an entry's mode, name or path, keeping its spacing and comment. */
export function updateEntry(doc: TextDoc, e: ModelEntry, patch: Partial<Pick<ModelEntry, "mode" | "name" | "path">>): TextDoc {
  const next = { ...e, ...patch };
  const text = doc.lines[e.line].text;
  // Rewrite only the tokens that changed so column alignment stays as written.
  const lt = tokenize(text);
  const parts: [number, number, string][] = [];
  if (next.mode !== e.mode) parts.push([lt.tokens[0].start, lt.tokens[0].end, next.mode]);
  if (next.name !== e.name) parts.push([lt.tokens[1].start, lt.tokens[1].end, next.name]);
  if (next.path !== e.path) parts.push([lt.tokens[2].start, lt.tokens[2].end, next.path]);
  let out = text;
  for (const [s, end, v] of parts.sort((a, b) => b[0] - a[0])) out = out.slice(0, s) + v + out.slice(end);
  return replaceLine(doc, e.line, out);
}

/** Swap an entry with the previous (-1) or next (+1) entry. Order sets the select screen order. */
export function moveEntry(doc: TextDoc, m: ModelsFile, index: number, dir: -1 | 1): TextDoc {
  const a = m.entries[index];
  const b = m.entries[index + dir];
  if (!a || !b) return doc;
  const ta = doc.lines[a.line].text;
  const tb = doc.lines[b.line].text;
  return replaceLine(replaceLine(doc, a.line, tb), b.line, ta);
}

export function removeEntry(doc: TextDoc, e: ModelEntry): TextDoc {
  return deleteLine(doc, e.line);
}

/** Add an entry after the last entry with the same mode (or the last entry at all). */
export function addEntry(doc: TextDoc, m: ModelsFile, entry: Omit<ModelEntry, "line">): TextDoc {
  const same = m.entries.filter((e) => e.mode === entry.mode);
  const pool = same.length ? same : m.entries;
  const after = pool[pool.length - 1];
  const template = after ? doc.lines[after.line].text : "";
  const lt = tokenize(template);
  const sep1 = lt.tokens.length > 1 ? template.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t";
  const sep2 = lt.tokens.length > 2 ? template.slice(lt.tokens[1].end, lt.tokens[2].start) : "\t";
  const text = (lt.indent ?? "") + entry.mode + sep1 + entry.name + (sep2.includes("\t") ? "\t" : sep2) + entry.path;
  return insertLine(doc, after ? after.line + 1 : doc.lines.length, text);
}

/** Set a numeric setting such as maxattacks, adding the line before the first entry if missing. */
export function setSetting(doc: TextDoc, m: ModelsFile, command: string, value: string): TextDoc {
  const s = m.settings.find((x) => x.command === command);
  if (s) return replaceLine(doc, s.line, rewriteArgs(doc.lines[s.line].text, [value]));
  // After the other settings that come before the entries, else before the first entry.
  const first = m.entries[0]?.line ?? doc.lines.length;
  const before = m.settings.filter((x) => x.line < first);
  const prev = before[before.length - 1];
  return insertLine(doc, prev ? prev.line + 1 : first, `${command}\t${value}`);
}
