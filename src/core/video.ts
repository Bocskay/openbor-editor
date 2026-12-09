/**
 * data/video.txt (and data/videopc.txt) settings, following openbor.c init_videomodes():
 * - On Windows and Linux the engine reads data/videopc.txt instead of data/video.txt when it exists.
 * - `video N` picks one of the built-in modes 0-6; `video WxH` is a custom "debug video mode".
 *   Any other number stops the engine with "Invalid video mode".
 * - `scenes` / `backgrounds` are folder prefixes (data/…/ with a trailing slash);
 *   `levels` / `models` are file names under data/.
 * - `colourdepth` and `forcemode` are read but ignored (4.0 and 3.0 Build 6391 always draw in 32-bit).
 * The engine keeps the last line it reads for each command.
 */
import { TextDoc, replaceLine, insertLine, deleteLine, rewriteArgs } from "./text";
import { scanCommands } from "./scan";

export interface VideoMode {
  value: string;
  w: number;
  h: number;
  name: string;
  note: string;
}

/** Built-in modes (openbor.c init_videomodes switch). Same list in 4.0 and 3.0 Build 6391. */
export const VIDEO_MODES: VideoMode[] = [
  { value: "0", w: 320, h: 240, name: "QVGA", note: "Classic 4:3. The size most older mods use." },
  { value: "1", w: 480, h: 272, name: "WQVGA", note: "PSP screen, widescreen." },
  { value: "2", w: 640, h: 480, name: "VGA", note: "4:3, twice the classic size." },
  { value: "3", w: 720, h: 480, name: "DVD", note: "3:2." },
  { value: "4", w: 800, h: 480, name: "WVGA", note: "Widescreen 5:3." },
  { value: "5", w: 800, h: 600, name: "SVGA", note: "4:3." },
  { value: "6", w: 960, h: 540, name: "qHD", note: "16:9 widescreen." },
];

/** Common sizes offered for the custom (debug) mode. */
export const CUSTOM_SIZES: [number, number][] = [
  [400, 224],
  [424, 240],
  [640, 360],
  [854, 480],
  [1024, 576],
  [1024, 768],
  [1280, 720],
];

export const PATH_SETTINGS = [
  { cmd: "scenes", label: "Scenes folder", def: "data/scenes/", kind: "folder", help: "Where gameover, logo, intro and howto scenes are looked for." },
  { cmd: "backgrounds", label: "Backgrounds folder", def: "data/bgs/", kind: "folder", help: "Where title, select, loading and other screens are looked for." },
  { cmd: "levels", label: "Level order file", def: "levels.txt", kind: "file", help: "File under data/ that lists game modes and stages." },
  { cmd: "models", label: "Entity list file", def: "models.txt", kind: "file", help: "File under data/ that lists the characters to load." },
] as const;
export type PathCmd = (typeof PATH_SETTINGS)[number]["cmd"];

export interface VideoSettings {
  /** Raw value of the last `video` line, or null when absent (engine uses mode 0). */
  video: string | null;
  videoLine: number | null;
  /** Built-in mode, custom size, or invalid value. */
  mode: VideoMode | null;
  custom: { w: number; h: number } | null;
  invalid: boolean;
  paths: Record<PathCmd, { value: string; line: number } | null>;
  /** Ignored lines that are still in the file. */
  ignored: { cmd: string; line: number; args: string[] }[];
  /** Lines the engine does not understand. */
  unknown: { cmd: string; line: number }[];
}

const KNOWN = new Set(["video", "scenes", "backgrounds", "levels", "models", "colourdepth", "forcemode"]);

export function parseVideo(doc: TextDoc): VideoSettings {
  const s: VideoSettings = {
    video: null,
    videoLine: null,
    mode: null,
    custom: null,
    invalid: false,
    paths: { scenes: null, backgrounds: null, levels: null, models: null },
    ignored: [],
    unknown: [],
  };
  for (const c of scanCommands(doc)) {
    if (c.command === "video") {
      s.video = c.args[0] ?? "";
      s.videoLine = c.line;
    } else if (c.command in s.paths) s.paths[c.command as PathCmd] = { value: c.args[0] ?? "", line: c.line };
    else if (c.command === "colourdepth" || c.command === "forcemode") s.ignored.push({ cmd: c.command, line: c.line, args: c.args });
    else if (!KNOWN.has(c.command)) s.unknown.push({ cmd: c.command, line: c.line });
  }
  const v = s.video ?? "0";
  const x = v.toLowerCase().indexOf("x");
  if (x >= 0) {
    // Engine: atoi() of the text before and after the x.
    const w = parseInt(v, 10) || 0;
    const h = parseInt(v.slice(x + 1), 10) || 0;
    s.custom = { w, h };
    s.invalid = w <= 0 || h <= 0;
  } else {
    // Engine: GET_INT_ARG (atoi), so "2abc" is mode 2.
    const n = parseInt(v, 10) || 0;
    s.mode = VIDEO_MODES.find((m) => +m.value === n) ?? null;
    s.invalid = !s.mode;
  }
  return s;
}

/** Set a command on its last line, or add it (after the last command line, or at the end). */
export function setCommand(doc: TextDoc, cmd: string, value: string): TextDoc {
  const cmds = scanCommands(doc);
  const hit = [...cmds].reverse().find((c) => c.command === cmd);
  if (hit) return replaceLine(doc, hit.line, rewriteArgs(doc.lines[hit.line].text, [value]));
  if (doc.lines.length === 1 && doc.lines[0].text.trim() === "") return replaceLine(doc, 0, `${cmd}\t${value}`);
  const after = cmds.length ? cmds[cmds.length - 1].line + 1 : doc.lines.length;
  return insertLine(doc, after, `${cmd}\t${value}`);
}

/** Remove every line of a command (so the engine default applies). */
export function removeCommand(doc: TextDoc, cmd: string): TextDoc {
  const lines = scanCommands(doc)
    .filter((c) => c.command === cmd)
    .map((c) => c.line)
    .sort((a, b) => b - a);
  let d = doc;
  for (const l of lines) d = deleteLine(d, l);
  return d;
}

/** Screen size the engine will use. */
export function videoSize(s: VideoSettings): { w: number; h: number } {
  if (s.custom && !s.invalid) return s.custom;
  return s.mode ? { w: s.mode.w, h: s.mode.h } : { w: 320, h: 240 };
}

/** Folders under data/ (with trailing slash) and .txt files directly in data/, for the path pickers. */
export function pathChoices(files: string[]): { folders: string[]; dataFiles: string[] } {
  const folders = new Set<string>();
  const dataFiles: string[] = [];
  for (const f of files) {
    const parts = f.split("/");
    if (parts[0].toLowerCase() !== "data") continue;
    for (let i = 2; i < parts.length; i++) folders.add(parts.slice(0, i).join("/") + "/");
    if (parts.length === 2 && /\.txt$/i.test(parts[1])) dataFiles.push(parts[1]);
  }
  return { folders: [...folders].sort(), dataFiles: dataFiles.sort() };
}
