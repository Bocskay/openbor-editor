/** Small in-app dialogs (the Tauri webview has no reliable window.prompt). */
import { useEffect, useMemo, useRef, useState } from "react";
import { loadSprite } from "../images";

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-label={title}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** Ask for a name. `suggestions` fill a datalist; `taken` names are refused. */
export function NameDialog({
  title,
  initial = "",
  suggestions = [],
  taken = [],
  okLabel = "OK",
  onOk,
  onClose,
}: {
  title: string;
  initial?: string;
  suggestions?: string[];
  taken?: string[];
  okLabel?: string;
  onOk: (name: string) => void;
  onClose: () => void;
}) {
  const [v, setV] = useState(initial);
  const name = v.trim();
  const clash = taken.some((t) => t.toLowerCase() === name.toLowerCase()) && name.toLowerCase() !== initial.toLowerCase();
  const bad = !name || /\s/.test(name) || clash;
  const submit = () => !bad && (onOk(name), onClose());
  return (
    <Modal title={title} onClose={onClose}>
      <input
        autoFocus
        list="name-dialog-list"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        spellCheck={false}
      />
      <datalist id="name-dialog-list">
        {suggestions
          .filter((s) => !taken.some((t) => t.toLowerCase() === s.toLowerCase()))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
      {clash && <div className="modal-note bad">That name is already used in this file.</div>}
      {/\s/.test(name) && <div className="modal-note bad">Names can't contain spaces.</div>}
      <div className="modal-buttons">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={bad} onClick={submit}>
          {okLabel}
        </button>
      </div>
    </Modal>
  );
}

const IMAGE = /\.(gif|png|bmp|pcx)$/i;
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

function Thumb({ abs }: { abs: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    loadSprite(abs).then((s) => {
      const c = ref.current;
      if (!live || !s || !c) return;
      const k = Math.min(1, 72 / Math.max(s.width, s.height));
      c.width = Math.max(1, Math.round(s.width * k));
      c.height = Math.max(1, Math.round(s.height * k));
      const g = c.getContext("2d")!;
      g.imageSmoothingEnabled = false;
      g.drawImage(s.bitmap, 0, 0, c.width, c.height);
    });
    return () => {
      live = false;
    };
  }, [abs]);
  return <canvas ref={ref} width={1} height={1} />;
}

/**
 * Pick sprite images from the module. Opens in the folder of the current frame.
 * Picked images are returned in name order, which matches numbered sprite sequences.
 */
export function ImagePicker({
  files,
  startDir,
  multi,
  absFor,
  title,
  onPick,
  onClose,
}: {
  files: string[];
  startDir: string;
  multi: boolean;
  absFor: (rel: string) => string;
  title: string;
  onPick: (paths: string[]) => void;
  onClose: () => void;
}) {
  const images = useMemo(() => files.filter((f) => IMAGE.test(f) && /^data\//i.test(f)), [files]);
  const dirs = useMemo(() => [...new Set(images.map((f) => f.slice(0, f.lastIndexOf("/"))))].sort(natural), [images]);
  const [dir, setDir] = useState(dirs.find((d) => d.toLowerCase() === startDir.toLowerCase()) ?? dirs[0] ?? "");
  const [picked, setPicked] = useState<string[]>([]);
  const [last, setLast] = useState<number | null>(null);
  const shown = useMemo(() => images.filter((f) => f.slice(0, f.lastIndexOf("/")) === dir).sort(natural), [images, dir]);

  const click = (i: number, shift: boolean) => {
    const f = shown[i];
    if (!multi) return setPicked([f]);
    if (shift && last !== null) {
      const [a, b] = [Math.min(last, i), Math.max(last, i)];
      setPicked((p) => [...new Set([...p, ...shown.slice(a, b + 1)])]);
    } else setPicked((p) => (p.includes(f) ? p.filter((x) => x !== f) : [...p, f]));
    setLast(i);
  };
  const ok = () => {
    if (!picked.length) return;
    onPick([...picked].sort(natural));
    onClose();
  };

  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="picker-bar">
        <select value={dir} onChange={(e) => (setDir(e.target.value), setLast(null))}>
          {dirs.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        {multi && <span className="muted">Click to pick, Shift+click for a range. Frames are added in name order.</span>}
      </div>
      <div className="picker-grid">
        {shown.map((f, i) => (
          <button
            key={f}
            className={`thumb ${picked.includes(f) ? "on" : ""}`}
            onClick={(e) => click(i, e.shiftKey)}
            onDoubleClick={() => !multi && (onPick([f]), onClose())}
            title={f}
          >
            <Thumb abs={absFor(f)} />
            <small>{f.slice(f.lastIndexOf("/") + 1)}</small>
          </button>
        ))}
        {!shown.length && <div className="muted">No images in this folder.</div>}
      </div>
      <div className="modal-buttons">
        <span className="muted">{picked.length ? `${picked.length} picked` : ""}</span>
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!picked.length} onClick={ok}>
          {multi ? "Add frames" : "Use image"}
        </button>
      </div>
    </Modal>
  );
}
