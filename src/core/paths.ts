/**
 * Path lookup inside a module. Files reference each other with paths like
 * "data/chars/donovan/idle1.gif". Windows does not care about case, but Linux
 * and Android builds of the engine do, so lookups are case-insensitive and
 * report when the case on disk differs from what the file says.
 */

export interface FileIndex {
  /** Relative paths with forward slashes, exactly as on disk. */
  files: string[];
  byLower: Map<string, string>;
}

export function buildIndex(files: string[]): FileIndex {
  const byLower = new Map<string, string>();
  for (const f of files) byLower.set(f.toLowerCase(), f);
  return { files, byLower };
}

export function normalizeRef(ref: string): string {
  return ref.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/{2,}/g, "/");
}

export interface Resolved {
  /** Path as it exists on disk, or null if missing. */
  path: string | null;
  /** True when the file exists but the reference uses different letter case. */
  caseMismatch: boolean;
}

export function resolveRef(index: FileIndex, ref: string): Resolved {
  const norm = normalizeRef(ref);
  const hit = index.byLower.get(norm.toLowerCase());
  if (!hit) return { path: null, caseMismatch: false };
  // The top folder is often "Data" while files say "data"; only flag differences below it.
  const below = (p: string) => p.slice(p.indexOf("/") + 1);
  return { path: hit, caseMismatch: below(hit) !== below(norm) };
}

export function joinPath(root: string, rel: string): string {
  const sep = root.includes("\\") ? "\\" : "/";
  return root.replace(/[\\/]+$/, "") + sep + rel.split("/").join(sep);
}
