/**
 * Editor plugins: small JavaScript files in `<module>/.openbor-editor/plugins/`
 * that add commands to the Tools menu and react to editor events.
 *
 * A plugin is an ES module that exports `activate(editor)`:
 *
 *   export function activate(editor) {
 *     editor.addCommand("Count frames", async () => { ... });
 *     editor.on("save", (rel) => { ... });
 *   }
 *
 * Plugins run with the editor's own rights (they can read and write module
 * files), so they only load after the user trusts the exact code; any change
 * to a plugin asks again.
 */

export interface PluginFile {
  file: string;
  code: string;
}

export type PluginEvent = "open" | "save" | "play";

/** What a plugin sees as `editor`. */
export interface PluginHost {
  /** Module folder (absolute). */
  root: string;
  /** Module files, relative paths like "data/chars/ryu/ryu.txt". */
  files(): string[];
  readText(rel: string): Promise<string>;
  /** Write a module file now (a backup of the old one is kept). */
  writeText(rel: string, text: string): Promise<void>;
  /** The file open in the editor, with its current (maybe unsaved) text. */
  current(): { rel: string; text: string } | null;
  /** Replace the open file's text (undoable; not saved until the user saves). */
  setText(text: string): void;
  openFile(rel: string, line?: number): void;
  status(message: string): void;
}

export interface PluginCommand {
  plugin: string;
  title: string;
  run: () => unknown;
}

export interface LoadedPlugins {
  commands: PluginCommand[];
  handlers: { plugin: string; event: PluginEvent; fn: (rel?: string) => unknown }[];
  errors: { plugin: string; message: string }[];
}

/** Stable short hash of all plugin code, for remembering trust. */
export function pluginsHash(list: PluginFile[]): string {
  let h = 2166136261;
  for (const p of list) {
    const s = p.file + "\0" + p.code + "\0";
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  }
  return (h >>> 0).toString(16) + ":" + list.length;
}

export async function loadPlugins(list: PluginFile[], host: PluginHost): Promise<LoadedPlugins> {
  const out: LoadedPlugins = { commands: [], handlers: [], errors: [] };
  for (const p of list) {
    const name = p.file.replace(/\.js$/i, "");
    const url = URL.createObjectURL(new Blob([p.code], { type: "text/javascript" }));
    try {
      const mod = await import(/* @vite-ignore */ url);
      const activate = mod.activate ?? mod.default?.activate ?? (typeof mod.default === "function" ? mod.default : null);
      if (typeof activate !== "function") throw new Error("has no activate(editor) export");
      const api = {
        ...host,
        addCommand: (title: string, run: () => unknown) => out.commands.push({ plugin: name, title: String(title), run }),
        on: (event: PluginEvent, fn: (rel?: string) => unknown) => out.handlers.push({ plugin: name, event, fn }),
      };
      await activate(api);
    } catch (e) {
      out.errors.push({ plugin: name, message: e instanceof Error ? e.message : String(e) });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return out;
}

/** Run every handler for an event; a failing plugin only reports, never blocks the editor. */
export function emitPlugins(loaded: LoadedPlugins | null, event: PluginEvent, rel: string | undefined, report: (msg: string) => void) {
  for (const h of loaded?.handlers ?? []) {
    if (h.event !== event) continue;
    Promise.resolve()
      .then(() => h.fn(rel))
      .catch((e) => report(`Plugin ${h.plugin} (${event}): ${e instanceof Error ? e.message : e}`));
  }
}

export const EXAMPLE_PLUGIN = `// Example editor plugin. Files in .openbor-editor/plugins/*.js load into the
// Tools menu once you trust them (Tools > Plugins…). Edit and press Reload.
//
// editor.root                 module folder
// editor.files()              module files ("data/chars/x/x.txt", ...)
// editor.readText(rel)        read a file (Promise<string>)
// editor.writeText(rel, text) write a file now, keeping a backup
// editor.current()            { rel, text } of the open file, or null
// editor.setText(text)        replace the open file's text (undoable, unsaved)
// editor.openFile(rel, line)  open a file (optionally at a line)
// editor.status(message)      show a message in the status bar
// editor.addCommand(title, fn)  add a Tools menu entry
// editor.on("open" | "save" | "play", fn(rel))  react to editor events

export function activate(editor) {
  editor.addCommand("Count frames in this file", () => {
    const cur = editor.current();
    if (!cur) return editor.status("Open an entity first.");
    const frames = cur.text.split(/\\r?\\n/).filter((l) => /^\\s*frame\\s/i.test(l)).length;
    editor.status(\`\${cur.rel}: \${frames} frames.\`);
  });

  editor.addCommand("List entities without an idle animation", async () => {
    const txt = editor.files().filter((f) => /^data\\/chars\\/.+\\.txt$/i.test(f));
    const missing = [];
    for (const f of txt) {
      const t = await editor.readText(f);
      if (/^\\s*type\\s/im.test(t) && !/^\\s*anim\\s+idle\\b/im.test(t)) missing.push(f);
    }
    editor.status(missing.length ? "No idle: " + missing.join(", ") : "Every entity has an idle animation.");
  });

  editor.on("save", (rel) => console.log("saved", rel));
}
`;
