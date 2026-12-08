/** Small in-app dialogs (the Tauri webview has no reliable window.prompt). */
import { useEffect, useMemo, useRef, useState } from "react";
import { loadSprite } from "../images";
import type { NewEntityType } from "../core/newEntity";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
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
  /** Module-relative entity file to copy instead of the starter template. */
  copyOf?: string;
}

/** Create a character, enemy or other entity from a starter template. */
export function NewEntityDialog({
  files,
  takenNames,
  entities = [],
  modeOf,
  absFor,
  onOk,
  onClose,
  initialType,
  title,
}: {
  initialType?: NewEntityType;
  title?: string;
  files: string[];
  takenNames: string[];
  /** [name, module-relative file] of existing entities, to copy from. */
  entities?: [string, string][];
  /** models.txt mode of an existing entity file, so a copy loads the same way. */
  modeOf?: (rel: string) => "load" | "know" | undefined;
  absFor: (rel: string) => string;
  onOk: (r: NewEntityResult) => void;
  onClose: () => void;
}) {
  const [copyOf, setCopyOf] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState<NewEntityType>(initialType ?? "player");
  const [modeSet, setMode] = useState<"load" | "know" | null>(null);
  const [folderSet, setFolder] = useState<string | null>(null);
  const [image, setImage] = useState("");
  const [starter, setStarter] = useState(true);
  const [picking, setPicking] = useState(false);
  // Players are loaded at startup; others only when a level needs them.
  const mode = modeSet ?? (copyOf ? modeOf?.(copyOf) : undefined) ?? (type === "player" ? "load" : "know");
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
            : !image && !copyOf
              ? "Pick a sprite for it (any frame will do; you can replace it later)."
              : null;
  const imgFolder = image ? image.slice(0, image.lastIndexOf("/")) : folder;

  return (
    <Modal title={title ?? "New entity"} onClose={onClose}>
      <div className="form">
        {entities.length > 0 && (
          <label title="Copy an existing entity's animations, boxes and settings. The copy keeps using the original sprites until you replace its frames.">
            Start from
            <select value={copyOf} onChange={(e) => setCopyOf(e.target.value)}>
              <option value="">Starter template</option>
              {entities.map(([n, f]) => (
                <option key={f} value={f}>
                  Copy of {n}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value.trim())} spellCheck={false} />
        </label>
        {!copyOf && (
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
        )}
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
        {!copyOf && (<>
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
        </>)}
      </div>
      <div className="modal-note">
        Creates {file}
        {copyOf ? ` as a copy of ${entities.find((e) => e[1] === copyOf)?.[0]} (same sprites, scripts and moves)` : ""} and registers it in models.txt. Nothing is written until you save.
      </div>
      {problem && name && <div className="modal-note bad">{problem}</div>}
      <div className="modal-buttons">
        <button onClick={onClose}>Cancel</button>
        <button
          className="primary"
          disabled={!!problem}
          onClick={() => {
            onOk({ name, type, mode, folder: folder.replace(/\/+$/, ""), image, starter, copyOf: copyOf || undefined });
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

export type ScriptTarget = "entity" | "level" | "global" | "library";

export interface NewScriptResult {
  target: ScriptTarget;
  /** Entity or stage file (module-relative) that gets the hook line. */
  owner: string | null;
  hook: string | null;
  /** Module-relative path of the script, e.g. Data/scripts/x.c */
  path: string;
  /** False when linking an existing script instead of creating one. */
  create: boolean;
}

export function NewScriptDialog({
  files,
  entities,
  stages,
  hooks,
  initial,
  onOk,
  onClose,
}: {
  files: string[];
  /** [name, module-relative file] */
  entities: [string, string][];
  stages: string[];
  hooks: Record<"entity" | "level" | "global", { name: string; doc: string; vars: string[] }[]>;
  initial?: { target: ScriptTarget; owner?: string };
  onOk: (r: NewScriptResult) => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<ScriptTarget>(initial?.target ?? "entity");
  const [owner, setOwner] = useState(initial?.owner ?? (initial?.target === "level" ? stages[0] : entities[0]?.[1]) ?? "");
  const hookList = target === "library" ? [] : hooks[target];
  const [hook, setHook] = useState(hookList[0]?.name ?? "");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  // Keep the module's own spelling of the folder (e.g. Data/scripts).
  const scriptsDir =
    /^(data\/scripts)\//i.exec(files.find((f) => /^data\/scripts\//i.test(f)) ?? "")?.[1] ??
    (/^(data)\//i.exec(files.find((f) => /^data\//i.test(f)) ?? "")?.[1] ?? "data") + "/scripts";
  const ownerName = target === "entity" ? (entities.find((e) => e[1] === owner)?.[0] ?? "") : target === "level" ? owner.replace(/^.*\//, "").replace(/\.txt$/i, "") : "";
  const short = hook.replace(/script$/, "").replace(/^on/, "") || "script";
  const suggested = target === "global" ? hook : target === "library" ? "library.h" : `${ownerName.toLowerCase()}_${short}.c`;
  const fileName = nameTouched ? name : suggested;
  const path = target === "global" ? `${scriptsDir}/${hook}` : `${scriptsDir}/${fileName}`;
  const existing = files.find((f) => f.toLowerCase() === path.toLowerCase());
  const h = hookList.find((x) => x.name === hook);
  const globalsTaken = new Set(files.filter((f) => /^data\/scripts\/[^/]+\.c$/i.test(f)).map((f) => f.replace(/^.*\//, "").toLowerCase()));
  const problem = !fileName
    ? "Give the file a name."
    : !/^[\w.-]+\.(c|h)$/i.test(fileName)
      ? "Use a name like boss_spawn.c (letters, digits, - and _), ending in .c or .h."
      : (target === "entity" || target === "level") && !owner
        ? "Pick what this script belongs to."
        : target === "library" && existing
          ? `${existing} already exists.`
          : target === "global" && existing
            ? `${existing} already exists; open it from the Scripts list.`
            : null;

  const switchTarget = (t: ScriptTarget) => {
    setTarget(t);
    setNameTouched(false);
    const list = t === "library" ? [] : hooks[t];
    const free = t === "global" ? list.find((x) => !globalsTaken.has(x.name)) : list[0];
    setHook(free?.name ?? "");
    if (t === "entity") setOwner(entities[0]?.[1] ?? "");
    if (t === "level") setOwner(stages[0] ?? "");
  };

  return (
    <Modal title="New script" onClose={onClose}>
      <div className="form">
        <label>
          Runs for
          <select value={target} onChange={(e) => switchTarget(e.target.value as ScriptTarget)}>
            <option value="entity">a character, enemy or item</option>
            <option value="level">a stage</option>
            <option value="global">the whole game</option>
            <option value="library">nothing yet (shared functions)</option>
          </select>
        </label>
        {target === "entity" && (
          <label>
            Entity
            <select value={owner} onChange={(e) => setOwner(e.target.value)}>
              {entities.map(([n, f]) => (
                <option key={f} value={f}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        {target === "level" && (
          <label>
            Stage
            <select value={owner} onChange={(e) => setOwner(e.target.value)}>
              {stages.map((f) => (
                <option key={f} value={f}>
                  {f.replace(/^data\/levels\//i, "")}
                </option>
              ))}
            </select>
          </label>
        )}
        {target !== "library" && (
          <label>
            When
            <select value={hook} onChange={(e) => (setHook(e.target.value), setNameTouched(false))}>
              {hookList.map((x) => (
                <option key={x.name} value={x.name} disabled={target === "global" && globalsTaken.has(x.name)}>
                  {x.name}
                  {target === "global" && globalsTaken.has(x.name) ? " (exists)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {target !== "global" && (
          <label>
            File
            <input
              value={fileName}
              spellCheck={false}
              onChange={(e) => (setName(e.target.value.trim()), setNameTouched(true))}
            />
          </label>
        )}
      </div>
      {h && (
        <div className="modal-note">
          {h.doc}
          {h.vars.length > 0 && (
            <>
              {" "}
              The engine passes <code>{h.vars.join(", ")}</code> (read them with getlocalvar).
            </>
          )}
        </div>
      )}
      <div className="modal-note">
        {target === "global"
          ? `Creates ${path}. The engine finds it by its name; nothing else to set up.`
          : target === "library"
            ? `Creates ${path}. Use it from other scripts with #import "${"data/" + path.slice(5)}".`
            : existing
              ? `${existing} exists: it will be linked as ${hook}, not changed.`
              : `Creates ${path} and adds "${hook}" to ${ownerName}. Nothing is written until you save.`}
      </div>
      {problem && <div className="modal-note bad">{problem}</div>}
      <div className="modal-buttons">
        <button onClick={onClose}>Cancel</button>
        <button
          className="primary"
          disabled={!!problem}
          onClick={() => {
            onOk({ target, owner: target === "entity" || target === "level" ? owner : null, hook: target === "library" ? null : hook, path: existing ?? path, create: !existing });
            onClose();
          }}
        >
          {existing && target !== "library" && target !== "global" ? "Link" : "Create"}
        </button>
      </div>
    </Modal>
  );
}

export interface ReleaseRequest {
  name: string;
  folder: string;
  engine: string;
}

/** Build a playable game folder: engine + Paks/<name>.pak. */
export function ReleaseDialog({
  defaultName,
  defaultParent,
  engines,
  engine,
  errors,
  browseFolder,
  onBuild,
  onTest,
  onReveal,
  onClose,
}: {
  defaultName: string;
  /** Folder the release folder goes in by default. */
  defaultParent: string;
  engines: string[];
  engine: string;
  /** Number of problems marked as errors (missing files etc.). */
  errors: number;
  browseFolder?: () => Promise<string | null>;
  onBuild: (r: ReleaseRequest) => Promise<{ folder: string; engine: string; pak: string; files: number; bytes: number }>;
  onTest: (folder: string, engine: string) => void;
  onReveal: (folder: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(defaultName);
  const [parent, setParent] = useState(defaultParent);
  const [eng, setEng] = useState(engine);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ folder: string; engine: string; pak: string; files: number; bytes: number } | null>(null);
  const sep = parent.includes("\\") ? "\\" : "/";
  const folder = `${parent.replace(/[\\/]+$/, "")}${sep}${name}`;
  const problem = !name ? "Give the game a name." : /[<>:"/\\|?*]/.test(name) ? 'The name can\'t contain < > : " / \\ | ? *' : !eng ? "Pick the engine to ship with." : null;
  const mb = (n: number) => (n / 1048576).toFixed(1) + " MB";

  return (
    <Modal title="Build a release" onClose={onClose}>
      {!done ? (
        <>
          <div className="form">
            <label title="Used for the folder and the .pak file name; the engine shows it when several paks are installed.">
              Game name
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
            </label>
            <label>
              Put it in
              <span className="pick-row">
                <input value={parent} onChange={(e) => setParent(e.target.value)} spellCheck={false} style={{ flex: 1 }} />
                {browseFolder && (
                  <button
                    onClick={async () => {
                      const f = await browseFolder();
                      if (f) setParent(f);
                    }}
                  >
                    Browse…
                  </button>
                )}
              </span>
            </label>
            <label>
              Engine
              <select value={eng} onChange={(e) => setEng(e.target.value)}>
                {[...new Set([eng, ...engines].filter(Boolean))].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="modal-note">
            Saves your changes, then creates <code>{folder}</code> with {eng.replace(/^.*[\\/]/, "") || "the engine"}, <code>{`Paks${sep}${name || "game"}.pak`}</code> and empty Logs, Saves and
            ScreenShots folders. Zip that folder to share the game. Your module is not changed.
          </div>
          {errors > 0 && <div className="modal-note bad">{errors} problem{errors > 1 ? "s" : ""} marked as errors (see Problems). The game may stop when it reaches them.</div>}
          {(error || (problem && name)) && <div className="modal-note bad">{error ?? problem}</div>}
          <div className="modal-buttons">
            <button onClick={onClose}>Cancel</button>
            <button
              className="primary"
              disabled={!!problem || busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  setDone(await onBuild({ name, folder, engine: eng }));
                } catch (e) {
                  setError(String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Packing…" : "Build"}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="modal-note">
            Built <code>{done.folder}</code>: {done.files} files packed into {done.pak.replace(/^.*[\\/]/, "")} ({mb(done.bytes)}).
          </div>
          <div className="modal-buttons">
            <button onClick={() => onReveal(done.folder)}>Show folder</button>
            <button onClick={() => (onTest(done.folder, done.engine), onClose())} className="primary">
              ▶ Test the release
            </button>
            <button onClick={onClose}>Close</button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Plugins in this module, and whether they are trusted to run. */
export function PluginsDialog({
  files,
  trusted,
  loaded,
  errors,
  onTrust,
  onUntrust,
  onReload,
  onExample,
  onReveal,
  onClose,
}: {
  files: { file: string; code: string }[];
  trusted: boolean;
  loaded: { plugin: string; title: string }[];
  errors: { plugin: string; message: string }[];
  onTrust: () => void;
  onUntrust: () => void;
  onReload: () => void;
  onExample: () => void;
  onReveal: () => void;
  onClose: () => void;
}) {
  const [peek, setPeek] = useState<string | null>(null);
  return (
    <Modal title="Plugins" onClose={onClose} wide>
      <p className="modal-note">
        Plugins are JavaScript files in <code>.openbor-editor/plugins/</code> inside this module. They add entries to the Tools menu and can read and write your
        module's files, so only trust code you wrote or have read.
      </p>
      {files.length ? (
        <ul className="plugin-list">
          {files.map((f) => {
            const name = f.file.replace(/\.js$/i, "");
            const cmds = loaded.filter((c) => c.plugin === name);
            const err = errors.find((e) => e.plugin === name);
            return (
              <li key={f.file}>
                <b>{f.file}</b>{" "}
                <button className="link" onClick={() => setPeek(peek === f.file ? null : f.file)}>
                  {peek === f.file ? "hide code" : "view code"}
                </button>
                <div className="muted small">
                  {err ? <span className="bad">Failed: {err.message}</span> : trusted ? (cmds.length ? cmds.map((c) => c.title).join(" · ") : "Loaded (no menu entries).") : "Not running."}
                </div>
                {peek === f.file && <pre className="plugin-code">{f.code}</pre>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">No plugins yet. Create the example to see how one works.</p>
      )}
      {files.length > 0 && !trusted && <div className="modal-note bad">These plugins are not running. Trust them to load them; any later change to the code asks again.</div>}
      <div className="modal-buttons">
        <button onClick={onExample}>Create example plugin</button>
        <button onClick={onReveal}>Show folder</button>
        <span className="spacer" />
        {trusted && files.length > 0 && <button onClick={onUntrust}>Stop trusting</button>}
        <button onClick={onReload}>Reload</button>
        {!trusted && files.length > 0 && (
          <button className="primary" onClick={onTrust}>
            Trust and run
          </button>
        )}
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
