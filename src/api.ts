/** Typed wrappers around the Rust commands in src-tauri/src/lib.rs. */
import { invoke as tauriInvoke } from "@tauri-apps/api/core";

export interface TextFile {
  text: string;
  encoding: string;
}

/** True inside the Tauri window; false in a plain browser during `vite dev` (see devBridge.ts). */
export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (inTauri) return tauriInvoke<T>(cmd, args);
  if (cmd === "read_bytes") {
    const r = await fetch(`/__dev/bytes?path=${encodeURIComponent(String(args.path))}`);
    if (!r.ok) throw new Error(await r.text());
    return (await r.arrayBuffer()) as T;
  }
  const r = await fetch("/__dev/invoke", { method: "POST", body: JSON.stringify({ cmd, args }) });
  const j = await r.json();
  if (j.err) throw new Error(j.err);
  return j.ok as T;
}

export interface PakEntry {
  name: string;
  offset: number;
  size: number;
}
export interface Release {
  folder: string;
  engine: string;
  pak: string;
  files: number;
  bytes: number;
}

export const api = {
  findModuleRoot: (path: string) => invoke<string>("find_module_root", { path }),
  listFiles: (root: string) => invoke<string[]>("list_files", { root }),
  readText: (path: string) => invoke<TextFile>("read_text", { path }),
  /** Returns the backup path, or null when nothing changed or the file is new. */
  writeText: (root: string, rel: string, text: string, encoding: string) =>
    invoke<string | null>("write_text", { root, rel, text, encoding }),
  /** Binary save with backup; returns the backup path or null. */
  writeBytes: (root: string, rel: string, data: Uint8Array) => invoke<string | null>("write_bytes", { root, rel, data: Array.from(data) }),
  readBytes: (path: string) => invoke<ArrayBuffer>("read_bytes", { path }),
  guessEngine: (root: string) => invoke<string | null>("guess_engine", { root }),
  findEngines: (root: string) => invoke<string[]>("find_engines", { root }),
  play: (root: string, engine: string) => invoke<number>("play", { root, engine }),
  /** Close the engine started by play (true if one was running). */
  stopEngine: () => invoke<boolean>("stop_engine", {}),
  /** Modified times (ms) of module files, null where missing. */
  statFiles: (root: string, rels: string[]) => invoke<(number | null)[]>("stat_files", { root, rels }),
  packModule: (root: string, out: string) => invoke<{ files: number; bytes: number }>("pack_module", { root, out }),
  listPak: (path: string) => invoke<PakEntry[]>("list_pak", { path }),
  unpackPak: (path: string, dest: string) => invoke<number>("unpack_pak", { path, dest }),
  exportRelease: (root: string, engine: string, dest: string, name: string) => invoke<Release>("export_release", { root, engine, dest, name }),
  copyFile: (root: string, from: string, to: string) => invoke<void>("copy_file", { root, from, to }),
  reveal: (path: string) => invoke<void>("reveal", { path }),
  dirState: (path: string) => invoke<"missing" | "empty" | "used">("dir_state", { path }),
  /** Copy a template's data folder; `skip` = lower-case relative paths to leave out. */
  copyTree: (from: string, to: string, skip: string[]) => invoke<number>("copy_tree", { from, to, skip }),
  /** Template module folders (openbor_template_*) found near a path. */
  findTemplates: (start: string) => invoke<string[]>("find_templates", { start }),
  /** Plugin scripts in <module>/.openbor-editor/plugins. */
  listPlugins: (root: string) => invoke<{ file: string; code: string }[]>("list_plugins", { root }),
};
