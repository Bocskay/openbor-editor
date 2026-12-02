/** Raw text view (Monaco). Text is the source of truth; visual edits show up here and vice versa. */
import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor/editor/editor.api";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import type { Problem } from "../core/validate";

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
}

export function TextEditor({ path, text, onChange, revealLine, problems = [] }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const applying = useRef(false);

  useEffect(() => {
    registerLanguage();
    const e = monaco.editor.create(host.current!, {
      value: text,
      language: "openbor",
      theme: "openbor-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      renderWhitespace: "boundary",
      insertSpaces: false,
    });
    e.onDidChangeModelContent(() => {
      if (!applying.current) changeRef.current(e.getValue());
    });
    ed.current = e;
    return () => e.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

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
