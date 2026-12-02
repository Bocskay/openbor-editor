/** data/models.txt: the registry of every entity (`load` or `know`) plus global settings. */
import { TextDoc, tokenize } from "./text";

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
