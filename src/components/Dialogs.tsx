/** Small in-app dialogs (the Tauri webview has no reliable window.prompt). */
import { useEffect, useMemo, useRef, useState } from "react";
import { loadSprite } from "../images";
import type { NewEntityType } from "../core/newEntity";

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const back = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Escape closes only the topmost dialog.
    const h = (e: KeyboardEvent) => {
      const all = document.querySelectorAll(".modal-back");
      if (e.key === "Escape" && all[all.length - 1] === back.current) onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-back" ref={back} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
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

export interface NewEntityResult {
  name: string;
  type: NewEntityType;
  mode: "load" | "know";
  /** Folder for the new file, relative to the module root (e.g. data/chars/ken). */
  folder: string;
  /** Picked sprite as an index path. */
  image: string;
  starter: boolean;
}

/** Create a character, enemy or other entity from a starter template. */
export function NewEntityDialog({
  files,
  takenNames,
  absFor,
  onOk,
  onClose,
}: {
  files: string[];
  takenNames: string[];
  absFor: (rel: string) => string;
  onOk: (r: NewEntityResult) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<NewEntityType>("player");
  const [modeSet, setMode] = useState<"load" | "know" | null>(null);
  const [folderSet, setFolder] = useState<string | null>(null);
  const [image, setImage] = useState("");
  const [starter, setStarter] = useState(true);
  const [picking, setPicking] = useState(false);
  // Players are loaded at startup; others only when a level needs them.
  const mode = modeSet ?? (type === "player" ? "load" : "know");
  const folder = folderSet ?? (name ? `data/chars/${name.toLowerCase()}` : "data/chars/");
  const file = `${folder.replace(/\/+$/, "")}/${name.toLowerCase()}.txt`;
  const lower = new Set(files.map((f) => f.toLowerCase()));
  const clash = takenNames.some((t) => t.toLowerCase() === name.toLowerCase());
  const exists = lower.has(file.toLowerCase());
  const problem = !name
    ? "Give it a name."
    : /\s/.test(name + folder)
      ? "Names and folders can't contain spaces."
      : clash
        ? "An entity with this name is already in models.txt."
        : exists
          ? `${file} already exists.`
          : !/^data\//i.test(folder)
            ? "The folder must be inside data/."
            : !image
              ? "Pick a sprite for it (any frame will do; you can replace it later)."
              : null;
  const imgFolder = image ? image.slice(0, image.lastIndexOf("/")) : folder;

  return (
    <Modal title="New entity" onClose={onClose}>
      <div className="form">
        <label>
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value.trim())} spellCheck={false} />
        </label>
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as NewEntityType)}>
            <option value="player">Player character</option>
            <option value="enemy">Enemy</option>
            <option value="npc">NPC (ally)</option>
            <option value="item">Item</option>
            <option value="obstacle">Obstacle</option>
          </select>
        </label>
        <label title="load: kept in memory from startup (players, things spawned by scripts). know: loaded when a level needs it.">
          models.txt
          <select value={mode} onChange={(e) => setMode(e.target.value as "load" | "know")}>
            <option value="load">load</option>
            <option value="know">know</option>
          </select>
        </label>
        <label>
          Folder
          <input value={folder} onChange={(e) => setFolder(e.target.value.trim())} spellCheck={false} />
        </label>
        <label>
          Sprite
          <span className="pick-row">
            <button onClick={() => setPicking(true)}>{image ? "Change…" : "Pick…"}</button>
            <span className="muted ellipsis" title={image}>
              {image ? image.slice(image.lastIndexOf("/") + 1) : "none"}
            </span>
          </span>
        </label>
        <label className="check">
          <input type="checkbox" checked={starter} onChange={(e) => setStarter(e.target.checked)} />
          Starter animations ({type === "item" ? "idle" : type === "obstacle" ? "idle, pain, fall" : "idle, walk, attack1, pain, fall, rise, death" + (type === "player" ? ", jump" : "")})
        </label>
      </div>
      <div className="modal-note">Creates {file} and registers it in models.txt. Nothing is written until you save.</div>
      {problem && name && <div className="modal-note bad">{problem}</div>}
      <div className="modal-buttons">
        <button onClick={onClose}>Cancel</button>
        <button
          className="primary"
          disabled={!!problem}
          onClick={() => {
            onOk({ name, type, mode, folder: folder.replace(/\/+$/, ""), image, starter });
            onClose();
          }}
        >
          Create
        </button>
      </div>
      {picking && (
        <ImagePicker
          files={files}
          startDir={imgFolder}
          multi={false}
          absFor={absFor}
          title="Sprite for the new entity"
          onPick={([p]) => setImage(p)}
          onClose={() => setPicking(false)}
        />
      )}
    </Modal>
  );
}

export interface NewStageResult {
  name: string;
  /** Index paths (as in the file list). */
  panel: string;
  background: string;
  music: string;
  repeat: number;
  zmin: number;
  zmax: number;
}

/** Create a stage from a panel image and add it to a game mode. */
export function NewStageDialog({
  files,
  setName,
  zDefault,
  absFor,
  onOk,
  onClose,
}: {
  files: string[];
  setName: string;
  zDefault: [number, number];
  absFor: (rel: string) => string;
  onOk: (r: NewStageResult) => void;
  onClose: () => void;
}) {
  const [name, setName_] = useState("");
  const [panel, setPanel] = useState("");
  const [background, setBackground] = useState("");
  const [music, setMusic] = useState("");
  const [repeat, setRepeat] = useState(3);
  const [zmin, setZmin] = useState(zDefault[0]);
  const [zmax, setZmax] = useState(zDefault[1]);
  const [picking, setPicking] = useState<"panel" | "background" | null>(null);
  const file = `data/levels/${name.toLowerCase()}.txt`;
  const exists = files.some((f) => f.toLowerCase() === file.toLowerCase());
  const musicFiles = files.filter((f) => /^data\/music\/.+\.(bor|ogg)$/i.test(f));
  const problem = !name
    ? "Give it a name."
    : /[^\w-]/.test(name)
      ? "Use letters, digits, - and _ only."
      : exists
        ? `${file} already exists.`
        : !panel
          ? "Pick the stage image (panel). The engine needs at least one panel."
          : zmin >= zmax
            ? "The walk area's top must be above its bottom."
            : null;
  const short = (p: string) => (p ? p.slice(p.lastIndexOf("/") + 1) : "none");

  return (
    <Modal title={`New stage in ${setName}`} onClose={onClose}>
      <div className="form">
        <label>
          Name
          <input autoFocus value={name} onChange={(e) => setName_(e.target.value.trim())} spellCheck={false} />
        </label>
        <label title="The scrolling stage picture. It repeats in the panel order.">
          Stage image
          <span className="pick-row">
            <button onClick={() => setPicking("panel")}>{panel ? "Change…" : "Pick…"}</button>
            <span className="muted ellipsis">{short(panel)}</span>
          </span>
        </label>
        <label title="Optional sky or far scenery behind the panel; scrolls slower.">
          Background
          <span className="pick-row">
            <button onClick={() => setPicking("background")}>{background ? "Change…" : "Pick…"}</button>
            <span className="muted ellipsis">{short(background)}</span>
            {background && <button onClick={() => setBackground("")}>✕</button>}
          </span>
        </label>
        <label title="How many times the panel repeats: sets the stage length.">
          Length
          <span className="pick-row">
            <input type="number" min={1} max={40} value={repeat} onChange={(e) => setRepeat(Math.max(1, +e.target.value || 1))} style={{ width: 60 }} />
            <span className="muted">panels</span>
          </span>
        </label>
        <label title="Top and bottom of the area players can walk in (z), set in levels.txt.">
          Walk area
          <span className="pick-row">
            <input type="number" value={zmin} onChange={(e) => setZmin(+e.target.value)} style={{ width: 60 }} />
            <span className="muted">to</span>
            <input type="number" value={zmax} onChange={(e) => setZmax(+e.target.value)} style={{ width: 60 }} />
          </span>
        </label>
        <label>
          Music
          <select value={music} onChange={(e) => setMusic(e.target.value)}>
            <option value="">none</option>
            {musicFiles.map((f) => (
              <option key={f} value={f}>
                {short(f)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="modal-note">Creates {file} and adds it to the end of {setName}. Nothing is written until you save.</div>
      {problem && name && <div className="modal-note bad">{problem}</div>}
      <div className="modal-buttons">
        <button onClick={onClose}>Cancel</button>
        <button
          className="primary"
          disabled={!!problem}
          onClick={() => {
            onOk({ name, panel, background, music, repeat, zmin, zmax });
            onClose();
          }}
        >
          Create
        </button>
      </div>
      {picking && (
        <ImagePicker
          files={files}
          startDir={(picking === "panel" ? panel : background || panel).replace(/\/[^/]*$/, "") || "data/bgs"}
          multi={false}
          absFor={absFor}
          title={picking === "panel" ? "Stage image (panel)" : "Background"}
          onPick={([p]) => (picking === "panel" ? setPanel(p) : setBackground(p))}
          onClose={() => setPicking(null)}
        />
      )}
    </Modal>
  );
}
