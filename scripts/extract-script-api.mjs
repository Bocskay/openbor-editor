// Builds src/core/schema/script-api.json from the engine source: native script
// functions, openborconstant names, openborvariant names, entity property names
// and the global script files the engine looks for. Re-run after updating the source:
//   node scripts/extract-script-api.mjs [path-to-engine-folder]
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const eng = process.argv[2] ?? join(here, "..", "..", "downloads", "engine-source", "openbor-master", "openbor-master", "engine");
const read = (...p) => readFileSync(join(eng, ...p), "utf8");
const uniq = (a) => [...new Set(a)].sort((x, y) => x.localeCompare(y));

// Native functions: List_InsertAfter(&theFunctionList, (void *)fn, "name");
const index = read("source", "openborscript", "index.c");
const functions = uniq([...index.matchAll(/List_InsertAfter\(\s*&theFunctionList\s*,[^"]*"([^"]+)"\s*\)/g)].map((m) => m[1]));

// openborconstant("NAME"): ICMPCONST(NAME) and friends; numbered families as NAME1..
const consts = read("source", "openborscript", "constants.c");
const constants = uniq([
  ...[...consts.matchAll(/^\s*I?ICMPCONST(?:U64)?\(\s*(\w+)\s*\)/gm)].map((m) => m[1]),
  ...[...consts.matchAll(/^\s*ICMPSCONST[ABC]\(\s*(\w+)/gm)].map((m) => m[1] + "1"),
]);

// String lists in openborscript.c, by array name.
const obs = read("openborscript.c");
const strList = (name) => {
  const s = obs.indexOf(`static const char *${name}[] =`);
  if (s < 0) throw new Error(`${name} not found`);
  const e = obs.indexOf("};", s);
  return uniq([...obs.slice(s, e).matchAll(/"([^"]+)"/g)].map((m) => m[1]));
};

// Global scripts the engine loads by fixed path.
const globals = new Set();
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.c$/.test(n)) for (const m of readFileSync(p, "utf8").matchAll(/"data\/scripts\/([a-z0-9_]+\.c)"/g)) globals.add(m[1]);
  }
};
walk(eng);
globals.delete("somefile.c");

const out = {
  source: "OpenBOR engine source (master snapshot): source/openborscript/index.c, constants.c, openborscript.c",
  functions,
  constants,
  variants: strList("svlist"),
  entityProperties: strList("eplist"),
  globalScripts: uniq([...globals]),
};
const dest = join(here, "..", "src", "core", "schema", "script-api.json");
writeFileSync(dest, JSON.stringify(out, null, 1) + "\n");
console.log(Object.fromEntries(Object.entries(out).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])), "->", dest);
