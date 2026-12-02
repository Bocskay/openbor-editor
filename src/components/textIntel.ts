/** Autocomplete and hover help for OpenBOR files in the Monaco text view. */
import * as monaco from "monaco-editor/editor/editor.api";
import schema from "../core/schema/engine-commands.json";
import {
  CommandDoc,
  ENTITY_DOCS,
  MODELS_DOCS,
  LEVEL_DOCS,
  LEVELORDER_DOCS,
  ANIM_NAMES,
  ENTITY_TYPES,
} from "../core/schema/docs";
import type { FileKind } from "../core/validate";

export interface ModelContext {
  kind: FileKind;
  /** Module files as relative paths. */
  files: string[];
  /** Script files: the getlocalvar names the hooks running it provide. */
  hookVars?: string[];
}

/** Per-model context, keyed by model URI. */
export const contexts = new Map<string, ModelContext>();
if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__obIntel = { contexts, monaco };

function listFor(kind: FileKind): { names: string[]; docs: Record<string, CommandDoc> } {
  switch (kind) {
    case "entity":
      return { names: schema.lists.model, docs: ENTITY_DOCS };
    case "level":
      return { names: schema.lists.level, docs: LEVEL_DOCS };
    case "levelorder":
      return { names: schema.lists.levelorder, docs: LEVELORDER_DOCS };
    case "models":
      return { names: [...new Set([...Object.keys(MODELS_DOCS), ...schema.lists.modelstxt])], docs: MODELS_DOCS };
    default:
      return { names: [], docs: {} };
  }
}

const IMAGE = /\.(gif|png|bmp|pcx)$/i;
const SOUND = /\.(wav|ogg|bor)$/i;
const PATH_COMMANDS: Record<string, RegExp> = {
  frame: IMAGE,
  icon: IMAGE,
  icondie: IMAGE,
  iconpain: IMAGE,
  iconget: IMAGE,
  remap: IMAGE,
  palette: IMAGE,
  alternatepal: IMAGE,
  sound: SOUND,
  diesound: SOUND,
  hitfx: SOUND,
  music: SOUND,
  background: IMAGE,
  bglayer: IMAGE,
  fglayer: IMAGE,
  frontpanel: IMAGE,
  panel: IMAGE,
  load: /\.txt$/i,
  know: /\.txt$/i,
  file: /\.txt$/i,
  scene: /\.txt$/i,
  select: /\.txt$/i,
};
// Script hooks (animationscript, onspawnscript, levelscript...) take a .c path.
for (const c of [...schema.lists.model, ...schema.lists.level]) if (/script$/.test(c) && c !== "@script") PATH_COMMANDS[c] = /\.c$/i;

function docMarkdown(cmd: string, d: CommandDoc | undefined): monaco.IMarkdownString[] {
  if (!d) return [{ value: `**${cmd}**` }];
  return [{ value: "```\n" + `${cmd} ${d.args}`.trim() + "\n```" }, { value: d.doc }];
}

/** Find the comment start so we don't complete inside comments. */
function beforeComment(text: string): string {
  const i = text.indexOf("#");
  return i < 0 ? text : text.slice(0, i);
}

let registered = false;
export function registerIntel() {
  if (registered) return;
  registered = true;

  monaco.languages.registerCompletionItemProvider("openbor", {
    triggerCharacters: ["/", " ", "\t"],
    provideCompletionItems(model, position) {
      const ctx = contexts.get(model.uri.toString());
      if (!ctx) return { suggestions: [] };
      const line = model.getLineContent(position.lineNumber);
      const upto = line.slice(0, position.column - 1);
      if (upto.length !== beforeComment(upto).length) return { suggestions: [] };

      const tokens = upto.split(/[ \t]+/);
      if (tokens[0] === "") tokens.shift();
      const current = /[ \t]$/.test(upto) ? "" : (tokens[tokens.length - 1] ?? "");
      const argIndex = /[ \t]$/.test(upto) ? tokens.length : tokens.length - 1;
      const range = new monaco.Range(position.lineNumber, position.column - current.length, position.lineNumber, position.column);
      const cmd = (tokens[0] ?? "").toLowerCase();

      // First word: command names.
      if (argIndex <= 0) {
        const { names, docs } = listFor(ctx.kind);
        return {
          suggestions: names.map((n) => ({
            label: n,
            kind: docs[n] ? monaco.languages.CompletionItemKind.Keyword : monaco.languages.CompletionItemKind.Property,
            insertText: n + " ",
            detail: docs[n]?.args,
            documentation: docs[n]?.doc,
            // Documented (common) commands first.
            sortText: (docs[n] ? "0" : "1") + n,
            range,
          })),
        };
      }

      if (cmd === "anim" && argIndex === 1) {
        return {
          suggestions: ANIM_NAMES.map((n) => ({ label: n, kind: monaco.languages.CompletionItemKind.EnumMember, insertText: n, range })),
        };
      }
      if (cmd === "type" && argIndex === 1 && ctx.kind === "entity") {
        return {
          suggestions: ENTITY_TYPES.map((n) => ({ label: n, kind: monaco.languages.CompletionItemKind.EnumMember, insertText: n, range })),
        };
      }

      // File paths: after a command that takes one, or once the word starts with data/.
      const pathArg = (cmd === "load" || cmd === "know") ? argIndex === 2 : argIndex === 1;
      const filter = PATH_COMMANDS[cmd];
      if ((filter && pathArg) || /^data[\\/]/i.test(current)) {
        const want = current.toLowerCase().replace(/\\/g, "/");
        const hits = ctx.files
          .filter((f) => /^data\//i.test(f) && (!filter || filter.test(f)))
          .map((f) => "data/" + f.slice(5))
          .filter((f) => f.toLowerCase().startsWith(want) || (want === "" && true))
          .slice(0, 400);
        return {
          suggestions: hits.map((f) => ({
            label: f,
            kind: monaco.languages.CompletionItemKind.File,
            insertText: f,
            range,
            filterText: f,
          })),
        };
      }
      return { suggestions: [] };
    },
  });

  monaco.languages.registerHoverProvider("openbor", {
    provideHover(model, position) {
      const ctx = contexts.get(model.uri.toString());
      if (!ctx) return null;
      const line = model.getLineContent(position.lineNumber);
      const m = /^([ \t]*)(\S+)/.exec(line);
      if (!m) return null;
      const start = m[1].length + 1;
      const end = start + m[2].length;
      if (position.column < start || position.column > end) return null;
      const cmd = m[2].toLowerCase();
      const { names, docs } = listFor(ctx.kind);
      if (!docs[cmd] && !names.includes(cmd)) return null;
      return {
        range: new monaco.Range(position.lineNumber, start, position.lineNumber, end),
        contents: docMarkdown(cmd, docs[cmd]),
      };
    },
  });
}
