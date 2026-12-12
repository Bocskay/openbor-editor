/** Raw text view (Monaco). Text is the source of truth; visual edits show up here and vice versa. */
import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor/editor/editor.api";
// editor.api is the bare editor; this adds its features (autocomplete, hover, find, folding...).
import "monaco-editor/features/register.all";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import type { Problem, FileKind } from "../core/validate";
import { contexts, registerIntel } from "./textIntel";
import { registerScriptLanguage } from "./scriptIntel";

(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

let registered = false;
function registerLanguage() {
  if (registered) return;
  registered = true;
  monaco.languages.register({ id: "openbor" });
  monaco.languages.setMonarchTokensProvider("openbor", {
    ignoreCase: true,
    tokenizer: {
      root: [
        // \x40 is "@": a bare @ in a Monarch regex means an attribute reference.
        [/\x40script/, { token: "keyword.script", next: "@script" }],
        [/#.*$/, "comment"],
        [/^\s*anim\b/, "keyword.anim"],
        [/^\s*frame\b/, "keyword.frame"],
        [/^\s*(collision\.index|(attack|bbox)\.(coordinates|position\.[xy]|size\.[xy]))(?![\w.])/i, "keyword.box"],
        [/^\s*(bbox|attack\d*|blast|shock|burn|freeze|steal)\b/, "keyword.box"],
        [/^\s*(offset|delay|loop|move|movea|movez|sound)\b/, "keyword"],
        [/^\s*(load|know)\b/, "keyword"],
        [/^\s*[A-Za-z_][\w.]*/, "type"],
        [/-?\d+(\.\d+)?/, "number"],
        [/[^\s#]+/, "string"],
      ],
      script: [
        [/\x40end_script/, { token: "keyword.script", next: "@pop" }],
        [/\/\/.*$/, "comment"],
        [/"([^"\\]|\\.)*"/, "string"],
        [/\b(if|else|for|while|return|void|int|float|char|break|continue)\b/, "keyword"],
        [/-?\d+(\.\d+)?/, "number"],
        [/./, "source"],
      ],
    },
  });
  monaco.editor.defineTheme("openbor-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "keyword.anim", foreground: "facc15", fontStyle: "bold" },
      { token: "keyword.frame", foreground: "86efac" },
      { token: "keyword.box", foreground: "f87171" },
      { token: "keyword.script", foreground: "c084fc", fontStyle: "bold" },
      { token: "type", foreground: "93c5fd" },
      { token: "keyword.directive", foreground: "c084fc" },
      { token: "function", foreground: "fde68a" },
    ],
    colors: {},
  });
}

interface Props {
  path: string;
  text: string;
  onChange: (text: string) => void;
  revealLine?: { line: number; nonce: number } | null;
  problems?: Problem[];
  kind?: FileKind;
  files?: string[];
  /** Script files: getlocalvar names provided by the hooks that run it. */
  hookVars?: string[];
  /** Ctrl+click on a path (data/..., or an #include) asks to open it. */
  onOpenRef?: (ref: string) => void;
}

const NO_FILES: string[] = [];

const isScript = (p: string) => /\.(c|h)$/i.test(p);

/** The path under a column: a quoted #include path, or a data/... word. */
function refAt(line: string, col: number): string | null {
  for (const m of line.matchAll(/"([^"]+)"|(data[\\/][^\s"'#]+)/gi)) {
    const s = m.index! + 1;
    if (col >= s && col <= s + m[0].length) return m[1] ?? m[2];
  }
  return null;
}

export function TextEditor({ path, text, onChange, revealLine, problems = [], kind = "other", files = NO_FILES, hookVars, onOpenRef }: Props) {
  const openRef = useRef(onOpenRef);
  openRef.current = onOpenRef;
  const host = useRef<HTMLDivElement>(null);
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const applying = useRef(false);

  useEffect(() => {
    registerLanguage();
    registerIntel();
    registerScriptLanguage();
    const e = monaco.editor.create(host.current!, {
      value: text,
      language: isScript(path) ? "openborscript" : "openbor",
      theme: "openbor-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      renderWhitespace: "boundary",
      insertSpaces: false,
      tabSize: 4,
      // Our tokenizer marks arguments as strings; suggest there too.
      quickSuggestions: { other: true, strings: true, comments: false },
      wordBasedSuggestions: "off",
    });
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__obEditor = e;
    e.onDidChangeModelContent(() => {
      if (!applying.current) changeRef.current(e.getValue());
    });
    // Ctrl+click a path to open that file.
    e.onMouseDown((ev) => {
      if (!(ev.event.ctrlKey || ev.event.metaKey) || !ev.target.position) return;
      const p = ev.target.position;
      const ref = refAt(e.getModel()!.getLineContent(p.lineNumber), p.column);
      if (ref && openRef.current) {
        ev.event.preventDefault();
        openRef.current(ref);
      }
    });
    ed.current = e;
    const key = e.getModel()!.uri.toString();
    return () => {
      contexts.delete(key);
      e.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  useEffect(() => {
    const model = ed.current?.getModel();
    if (model) contexts.set(model.uri.toString(), { kind, files, hookVars });
  }, [kind, files, path, hookVars]);

  useEffect(() => {
    const e = ed.current;
    if (!e || e.getValue() === text) return;
    applying.current = true;
    const model = e.getModel()!;
    // pushEditOperations keeps Monaco's own undo stack and the cursor.
    e.pushUndoStop();
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
    e.pushUndoStop();
    applying.current = false;
  }, [text]);

  useEffect(() => {
    if (!revealLine || !ed.current) return;
    ed.current.revealLineInCenter(revealLine.line);
    ed.current.setPosition({ lineNumber: revealLine.line, column: 1 });
    ed.current.focus();
  }, [revealLine]);

  // Squiggles for compatibility and missing-file problems.
  useEffect(() => {
    const model = ed.current?.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      "openbor-check",
      problems.map((p) => ({
        severity: p.severity === "error" ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
        message: p.message,
        startLineNumber: p.line + 1,
        endLineNumber: p.line + 1,
        startColumn: p.startCol + 1,
        endColumn: p.endCol + 1,
      })),
    );
  }, [problems, path]);

  return <div className="text-editor" ref={host} />;
}
