// Builds src/core/schema/engine-commands.json from the engine source's command tables
// (engine/source/openborscript/commands.c). Re-run after updating the engine source:
//   node scripts/extract-commands.mjs [path-to-commands.c]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src =
  process.argv[2] ??
  join(here, "..", "..", "downloads", "engine-source", "openbor-master", "openbor-master", "engine", "source", "openborscript", "commands.c");
const text = readFileSync(src, "utf8");

const lists = {
  createModelstxtCommandList: "modelstxt",
  createModelCommandList: "model",
  createLevelCommandList: "level",
  createLevelOrderCommandList: "levelorder",
};

const out = { source: "engine/source/openborscript/commands.c (OpenBOR master snapshot)", lists: {} };
for (const [fn, key] of Object.entries(lists)) {
  const start = text.indexOf(`List *${fn}(void)`);
  if (start < 0) throw new Error(`${fn} not found in ${src}`);
  const end = text.indexOf("return result;", start);
  const body = text.slice(start, end);
  const names = [...body.matchAll(/LIST_ADD\(\s*\w+\s*,\s*"([^"]+)"\s*\)/g)].map((m) => m[1].toLowerCase());
  // The model list also generates attack11..attack{amax} in a loop.
  const amax = /int\s+i\s*,\s*amax\s*=\s*(\d+)/.exec(body);
  if (key === "model" && amax) for (let i = 11; i <= +amax[1]; i++) names.push(`attack${i}`);
  out.lists[key] = [...new Set(names)].sort();
}

const dest = join(here, "..", "src", "core", "schema", "engine-commands.json");
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(dest, JSON.stringify(out, null, 1) + "\n");
console.log(Object.fromEntries(Object.entries(out.lists).map(([k, v]) => [k, v.length])), "->", dest);
