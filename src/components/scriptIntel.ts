/** Monaco language, autocomplete and hover for OpenBOR script files (.c / .h). */
import * as monaco from "monaco-editor/editor/editor.api";
import { SCRIPT_API, HOOKS } from "../core/script";
import { contexts } from "./textIntel";

const KEYWORDS = ["if", "else", "for", "while", "do", "switch", "case", "default", "break", "continue", "return", "void", "int", "float", "char", "long", "const", "static", "NULL"];
const FN = new Set(SCRIPT_API.functions);

/** Short help for the functions people reach for first; the rest show their name only. */
const FN_DOCS: Record<string, [string, string]> = {
  getlocalvar: ["getlocalvar(name)", "A value the engine passed to this script, e.g. \"self\"."],
  setlocalvar: ["setlocalvar(name, value)", "Set a variable local to this script."],
  getglobalvar: ["getglobalvar(name)", "Read a variable shared by all scripts."],
  setglobalvar: ["setglobalvar(name, value)", "Set a variable shared by all scripts. Set it to NULL() to free it."],
  getentityvar: ["getentityvar(entity, key)", "Read a variable stored on an entity."],
  setentityvar: ["setentityvar(entity, key, value)", "Store a variable on an entity."],
  getindexedvar: ["getindexedvar(index)", "Read a numbered global variable."],
  setindexedvar: ["setindexedvar(index, value)", "Set a numbered global variable."],
  getentityproperty: ["getentityproperty(entity, \"property\", ...)", "Read an entity property such as \"health\", \"x\", \"animationid\"."],
  changeentityproperty: ["changeentityproperty(entity, \"property\", value, ...)", "Change an entity property."],
  getplayerproperty: ["getplayerproperty(playerindex, \"property\")", "Read a player property such as \"entity\", \"score\", \"lives\"."],
  changeplayerproperty: ["changeplayerproperty(playerindex, \"property\", value)", "Change a player property."],
  openborconstant: ["openborconstant(\"NAME\")", "An engine constant, e.g. \"ANI_IDLE\"."],
  openborvariant: ["openborvariant(\"name\")", "An engine value such as \"elapsed_time\", \"in_level\", \"xpos\"."],
  changeopenborvariant: ["changeopenborvariant(\"name\", value)", "Change an engine value."],
  performattack: ["performattack(entity, anim, resetable)", "Make the entity play an attack animation."],
  executeanimation: ["executeanimation(entity, anim, resetable)", "Play an animation on the entity."],
  updateframe: ["updateframe(entity, frame)", "Jump the entity's current animation to a frame."],
  spawn: ["spawn()", "Spawn the entity set up with clearspawnentry/setspawnentry. Returns it."],
  clearspawnentry: ["clearspawnentry()", "Reset the spawn entry before setspawnentry calls."],
  setspawnentry: ["setspawnentry(\"property\", value)", "Fill in the spawn entry: \"name\", \"coords\", \"health\", \"alias\"..."],
  projectile: ["projectile(...)", "Spawn a projectile."],
  killentity: ["killentity(entity)", "Remove an entity."],
  damageentity: ["damageentity(entity, other, force, drop, type)", "Deal damage to an entity."],
  playsample: ["playsample(id, priority, left, right, speed, loop)", "Play a sound loaded with loadsample."],
  loadsample: ["loadsample(\"data/sounds/x.wav\")", "Load a sound; returns its id."],
  drawstring: ["drawstring(x, y, font, text)", "Draw text this frame."],
  drawbox: ["drawbox(x, y, width, height, z, color, alpha)", "Draw a filled box this frame."],
  log: ["log(text)", "Write to Logs/OpenBorLog.txt."],
  settextobj: ["settextobj(index, x, y, font, z, text, time)", "Show text on screen until time."],
  rand: ["rand()", "Random integer (can be negative)."],
  findtarget: ["findtarget(entity)", "Nearest opponent of the entity."],
  getlevelproperty: ["getlevelproperty(\"property\")", "Read a property of the current stage."],
  jumptobranch: ["jumptobranch(name, immediate)", "Go to a branch in levels.txt."],
};

function isEntityPropCall(before: string) {
  return /\b(get|change)entityproperty\s*\([^,()]*,\s*"[\w]*$/i.test(before);
}

let registered = false;
export function registerScriptLanguage() {
  if (registered) return;
  registered = true;
  monaco.languages.register({ id: "openborscript", extensions: [".c", ".h"] });
  monaco.languages.setLanguageConfiguration("openborscript", {
    comments: { lineComment: "//", blockComment: ["/*", "*/"] },
    brackets: [["{", "}"], ["[", "]"], ["(", ")"]],
    autoClosingPairs: [
      { open: "{", close: "}" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: '"', close: '"', notIn: ["string"] },
    ],
    indentationRules: { increaseIndentPattern: /^.*\{[^}"']*$/, decreaseIndentPattern: /^\s*\}/ },
  });
  monaco.languages.setMonarchTokensProvider("openborscript", {
    keywords: KEYWORDS,
    tokenizer: {
      root: [
        [/^\s*#\s*\w+/, "keyword.directive"],
        [/\/\/.*$/, "comment"],
        [/\/\*/, "comment", "@comment"],
        [/"([^"\\]|\\.)*"/, "string"],
        [/'([^'\\]|\\.)*'/, "string"],
        [/0x[0-9a-fA-F]+|\d+(\.\d+)?/, "number"],
        [/[A-Za-z_]\w*(?=\s*\()/, { cases: { "@keywords": "keyword", "@default": "function" } }],
        [/[A-Za-z_]\w*/, { cases: { "@keywords": "keyword", "@default": "identifier" } }],
      ],
      comment: [
        [/\*\//, "comment", "@pop"],
        [/[^*]+/, "comment"],
        [/./, "comment"],
      ],
    },
  });

  const K = monaco.languages.CompletionItemKind;
  monaco.languages.registerCompletionItemProvider("openborscript", {
    triggerCharacters: ['"', "."],
    provideCompletionItems(model, position) {
      const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const list = (names: string[], kind: monaco.languages.CompletionItemKind) => ({
        suggestions: names.map((n) => ({ label: n, kind, insertText: n, range })),
      });
      // Inside a string argument: constant, variant or property names.
      if (/openborconstant\s*\(\s*"\w*$/i.test(before)) return list(SCRIPT_API.constants, K.Constant);
      if (/(change)?openborvariant\s*\(\s*"\w*$/i.test(before)) return list(SCRIPT_API.variants, K.Variable);
      if (isEntityPropCall(before)) return list(SCRIPT_API.entityProperties, K.Property);
      if (/getlocalvar\s*\(\s*"\w*$/i.test(before)) {
        const ctx = contexts.get(model.uri.toString());
        return list(ctx?.hookVars ?? [], K.Variable);
      }
      if (/"[^"]*$/.test(before.replace(/"[^"]*"/g, ""))) return { suggestions: [] };
      if (/\/\//.test(before)) return { suggestions: [] };
      // Code: engine functions, keywords, and words already in this file.
      const own = new Set<string>();
      for (const m of model.getValue().matchAll(/\b[A-Za-z_]\w{2,}\b/g)) if (!FN.has(m[0]) && !KEYWORDS.includes(m[0])) own.add(m[0]);
      own.delete(word.word);
      return {
        suggestions: [
          ...SCRIPT_API.functions.map((n) => ({
            label: n,
            kind: K.Function,
            insertText: n + "($0)",
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: FN_DOCS[n]?.[0] ?? "engine function",
            documentation: FN_DOCS[n]?.[1],
            sortText: (FN_DOCS[n] ? "1" : "2") + n,
            range,
          })),
          ...KEYWORDS.map((n) => ({ label: n, kind: K.Keyword, insertText: n, sortText: "0" + n, range })),
          ...[...own].map((n) => ({ label: n, kind: K.Text, insertText: n, sortText: "0" + n, range })),
        ],
      };
    },
  });

  monaco.languages.registerHoverProvider("openborscript", {
    provideHover(model, position) {
      const w = model.getWordAtPosition(position);
      if (!w) return null;
      const range = new monaco.Range(position.lineNumber, w.startColumn, position.lineNumber, w.endColumn);
      if (FN.has(w.word)) {
        const d = FN_DOCS[w.word];
        return { range, contents: d ? [{ value: "```c\n" + d[0] + "\n```" }, { value: d[1] }] : [{ value: `**${w.word}**: OpenBOR engine function` }] };
      }
      return null;
    },
  });
}

/** Header comment for a script: which hooks run it and what getlocalvar gives them. */
export function hookSummary(uses: { hook: string; by: string }[]): string {
  return uses
    .map((u) => {
      const h = HOOKS.find((x) => x.name === u.hook);
      return `${u.hook} of ${u.by}${h?.vars.length ? ` (getlocalvar: ${h.vars.join(", ")})` : ""}`;
    })
    .join("; ");
}
