/**
 * Select Screen editor: the player select screen as players see it, put
 * together from the select file (or the engine's default screen), levels.txt
 * (positions, text, game mode rules) and models.txt (cycle order, facing,
 * colour select). Drag characters and text on the preview; edit who can be
 * picked and the rules on the right. Every edit goes to the file that owns it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { TextDoc, replaceLine } from "../core/text";
import { ModelsFile } from "../core/models";
import { parseLevelOrder } from "../core/levelOrder";
import { parseEntity } from "../core/entity";
import * as Sc from "../core/scene";
import * as S from "../core/selectScreen";
import { loadSprite, Sprite } from "../images";
import { MusicField, useBlobUrl } from "./SceneView";
import { api } from "../api";
import { clearSpriteCache } from "../images";
import * as PP from "../core/portraits";
import { PortraitPackDialog, PackTarget, defaultPack } from "./PortraitPack";

export interface SelectScreenProps {
  /** Select file being edited (module-relative), or null for the engine's default screen. */
  screenRel: string | null;
  /** Opened as a file: no screen picker. */
  fixed: boolean;
  onPickScreen: (rel: string | null) => void;
  selectFiles: string[];
  selDoc: TextDoc | null;
  levels: TextDoc | null;
  levelsRel: string | null;
  modelsDoc: TextDoc | null;
  models: ModelsFile | null;
  modelsRel: string | null;
  /** Apply an edit to a module file (undoable from this editor). */
  apply: (rel: string, doc: TextDoc) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  files: string[];
  screen: { w: number; h: number };
  resolve: (ref: string) => string | null;
  absFor: (ref: string) => string | null;
  readDoc: (rel: string) => Promise<TextDoc | null>;
  pickImage: (title: string, dir: string, then: (rel: string) => void) => void;
  onNewSelectFile: (setLine: number | null) => void;
  openText: (rel: string) => void;
  openFile: (rel: string) => void;
  /** Module folder (absolute), for writing portrait pack images. */
  root: string | null;
  /** Edit any module file through the undo history (loads it if it isn't open). */
  editFile: (rel: string, fn: (doc: TextDoc) => TextDoc) => Promise<void>;
  onFilesWritten: (rels: string[]) => void;
  onStatus: (msg: string) => void;
}

const asRef = (rel: string) => "data/" + rel.slice(5);
const short = (p: string) => p.replace(/^.*[\\/]/, "").replace(/\.txt$/i, "");
const SLOT_COLOURS = ["#facc15", "#38bdf8", "#4ade80", "#f472b6"];

type DragKind = "char" | "ready" | "name" | "hero" | "start";
interface Drag {
  kind: DragKind;
  player: number;
  dx: number;
  dy: number;
  x: number;
  y: number;
  moved: boolean;
}

/** Load the select screen info of every models.txt entry that could be a player. */
function useChars(models: ModelsFile | null, resolve: SelectScreenProps["resolve"], readDoc: SelectScreenProps["readDoc"], ver: number) {
  const [chars, setChars] = useState<S.SelectChar[]>([]);
  useEffect(() => {
    let live = true;
    (async () => {
      const out: S.SelectChar[] = [];
      for (const e of models?.entries ?? []) {
        const rel = resolve(e.path);
        const doc = rel ? await readDoc(rel) : null;
        out.push(S.selectChar(e, rel, doc ? parseEntity(doc) : null));
      }
      if (live) setChars(out);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, ver]);
  return chars;
}

/** A sprite, null while loading or when there's none, false when the image can't be read. */
function useSprite(abs: string | null) {
  const [s, setS] = useState<Sprite | null | false>(null);
  useEffect(() => {
    let live = true;
    setS(null);
    if (abs)
      loadSprite(abs)
        .then((x) => live && setS(x ?? false))
        .catch(() => live && setS(false));
    return () => {
      live = false;
    };
  }, [abs]);
  return s;
}

function SpriteCanvas({ sprite, flip, style, className, title }: { sprite: Sprite; flip?: boolean; style?: React.CSSProperties; className?: string; title?: string }) {
  return (
    <canvas
      className={className}
      title={title}
      width={sprite.width}
      height={sprite.height}
      style={{ ...style, transform: flip ? "scaleX(-1)" : undefined }}
      ref={(c) => {
        if (!c) return;
        const g = c.getContext("2d")!;
        g.clearRect(0, 0, c.width, c.height);
        g.drawImage(sprite.bitmap, 0, 0);
      }}
    />
  );
}

function Icon({ abs, size = 20 }: { abs: string | null; size?: number }) {
  const s = useSprite(abs) || null;
  if (!s) return <span className="ss-icon none" style={{ width: size, height: size }} />;
  const k = Math.min(size / s.width, size / s.height, 2);
  return <SpriteCanvas sprite={s} className="ss-icon" style={{ width: s.width * k, height: s.height * k }} />;
}

export function SelectScreenEditor(p: SelectScreenProps) {
  const lo = useMemo(() => (p.levels ? parseLevelOrder(p.levels) : null), [p.levels]);
  const modes = useMemo(() => (lo ? S.modeRules(lo) : []), [lo]);
  const sel = useMemo(() => (p.selDoc ? Sc.parseSelect(p.selDoc) : null), [p.selDoc]);
  const [modeIdx, setModeIdx] = useState(0);
  // Default to a mode that uses this screen.
  useEffect(() => {
    const i = modes.findIndex((m) => (p.screenRel ? usesFile(m, p.screenRel, p.resolve) : m.start.kind === "default"));
    if (i >= 0) setModeIdx(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.screenRel, modes.length]);
  const mode = modes[Math.min(modeIdx, modes.length - 1)] ?? null;
  const maxPlayers = Math.max(1, Math.min(S.MAX_PLAYERS, mode?.maxPlayers ?? 2));
  const lastMax = modes.length ? modes[modes.length - 1].maxPlayers : 2;
  const layout = useMemo(() => S.selectLayout(p.levels, p.models, p.screen, lastMax), [p.levels, p.models, p.screen, lastMax]);
  const [charVer, setCharVer] = useState(0);
  const chars = useChars(p.models, p.resolve, p.readDoc, charVer);
  const [packFor, setPackFor] = useState<PackTarget | null>(null);
  const [packBusy, setPackBusy] = useState(false);
  const [afterWin, setAfterWin] = useState(false);
  const roster = useMemo(() => S.roster(chars, sel, mode, afterWin ? 99 : 0), [chars, sel, mode, afterWin]);
  const colourSelect = !!p.models?.settings.some((s) => s.command === "colourselect" && s.args[0] !== "0");
  const unlockOn = !!(p.levels && scanHas(p.levels, "unlockbg"));
  const noshareOn = !!(p.levels && scanHas(p.levels, "noshare"));

  // Preview state: who has joined, which character each player is on, who is ready.
  const [joined, setJoined] = useState<boolean[]>([true, false, false, false]);
  const [pick, setPick] = useState<number[]>([0, 1, 2, 3]);
  const [ready, setReady] = useState<boolean[]>([false, false, false, false]);
  const [selSlot, setSelSlot] = useState(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  // Background: the select file's, else the engine's default.
  const defaultBg = S.findImage(p.files, "data/bgs/select");
  const unlockBg = S.findImage(p.files, "data/bgs/unlockbg");
  const bgRel = sel ? (sel.background ? p.resolve(sel.background.args[0] ?? "") : null) : afterWin && unlockOn && unlockBg ? unlockBg : defaultBg;
  const bgAbs = bgRel ? p.absFor(asRef(bgRel)) : null;
  const { url: bgUrl } = useBlobUrl(bgAbs, /\.png$/i.test(bgAbs ?? "") ? "image/png" : /\.bmp$/i.test(bgAbs ?? "") ? "image/bmp" : "image/gif");

  const zoom = Math.max(1, Math.min(3, Math.floor(Math.min(760 / p.screen.w, 560 / p.screen.h))));

  const charFor = (i: number) => (roster.length ? roster[(((pick[i] ?? 0) % roster.length) + roster.length) % roster.length] : null);

  const applyLevels = (d: TextDoc) => p.levelsRel && p.apply(p.levelsRel, d);
  const applyModels = (d: TextDoc) => p.modelsRel && p.apply(p.modelsRel, d);
  const applySel = (d: TextDoc) => p.screenRel && p.apply(p.screenRel, d);

  const issues = useMemo(
    () =>
      S.selectIssues({
        sel,
        selDoc: p.selDoc,
        chars,
        models: p.models,
        levels: p.levels,
        layout,
        modes,
        exists: (ref) => !!p.resolve(ref),
        defaultBg: !!defaultBg,
        unlockBg: !!unlockBg,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sel, p.selDoc, chars, p.models, p.levels, layout, modes, defaultBg, unlockBg],
  );

  const fix = (it: S.SelectIssue) => {
    if (it.fix === "merge-allow" && p.selDoc && sel) applySel(S.mergeAllow(p.selDoc, sel));
    else if (it.fix === "move-loads" && p.selDoc && sel) applySel(S.moveLoadsFirst(p.selDoc, sel));
    else if (it.fix === "load-know" && p.selDoc && sel && it.name) applySel(S.setLoad(p.selDoc, sel, it.name, true));
    else if (it.fix === "numeric-spdirection" && p.modelsDoc && p.models) applyModels(S.numericSpdirection(p.modelsDoc, p.models));
    else if (it.fix === "noshare-off" && p.levels) applyLevels(S.clearFlag(p.levels, "noshare"));
    else if (it.fix === "unlockbg-off" && p.levels) applyLevels(S.clearFlag(p.levels, "unlockbg"));
  };

  // ---------- dragging on the preview ----------
  const posOf = (kind: DragKind, s: S.Slot): [number, number] =>
    kind === "char" ? [s.x, s.z] : kind === "ready" ? [s.readyX, s.readyY] : kind === "name" ? s.name : kind === "hero" ? s.hero : s.start;
  const startDrag = (e: React.PointerEvent, kind: DragKind, player: number) => {
    e.stopPropagation();
    const scr = (e.currentTarget as HTMLElement).closest(".ss-screen") as HTMLElement;
    scr.setPointerCapture(e.pointerId);
    const r = scr.getBoundingClientRect();
    const [x, y] = posOf(kind, layout.slots[player]);
    setSelSlot(player);
    setDrag({ kind, player, dx: (e.clientX - r.left) / zoom - x, dy: (e.clientY - r.top) / zoom - y, x, y, moved: false });
  };
  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.round((e.clientX - r.left) / zoom - d.dx);
    const y = Math.round((e.clientY - r.top) / zoom - d.dy);
    if (x !== d.x || y !== d.y) setDrag({ ...d, x, y, moved: true });
  };
  const onUp = () => {
    const d = dragRef.current;
    setDrag(null);
    if (!d || !d.moved || !p.levels) return;
    commitPos(d.kind, d.player, d.x, d.y);
  };
  const commitPos = (kind: DragKind, player: number, x: number, y: number) => {
    if (!p.levels) return;
    const s = layout.slots[player];
    if (kind === "char") applyLevels(S.setSlotPos(p.levels, layout, player, { x, z: y }, maxPlayers));
    else if (kind === "ready") applyLevels(S.setSlotPos(p.levels, layout, player, { readyX: x, readyY: y }, maxPlayers));
    else applyLevels(S.setSlotText(p.levels, s, { [kind]: [x, y] }));
  };
  const live = (kind: DragKind, s: S.Slot): [number, number] => (drag && drag.kind === kind && drag.player === s.player ? [drag.x, drag.y] : posOf(kind, s));

  // Keyboard: arrows nudge the selected character, Ctrl+Z / Ctrl+Y undo and redo here.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, select, textarea, .monaco-editor, .modal")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.shiftKey ? p.redo() : p.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        e.stopImmediatePropagation();
        p.redo();
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [p]);

  const usedBy = modes.filter((m) => (p.screenRel ? usesFile(m, p.screenRel, p.resolve) : m.start.kind === "default"));
  const allow = S.effectiveAllow(sel);
  const allowLower = new Set((allow ?? []).map((n) => n.toLowerCase()));
  const players = chars.filter((c) => c.type === "player");
  const extraAllowed = (allow ?? []).filter((n) => !chars.some((c) => c.name.toLowerCase() === n.toLowerCase()));

  const setAllowedList = (names: string[] | null) => {
    if (!p.selDoc || !sel) return;
    let d = p.selDoc;
    let s = sel;
    // `know` players need a load line before the allowselect line.
    for (const n of names ?? []) {
      const c = chars.find((x) => x.name.toLowerCase() === n.toLowerCase());
      if (c?.mode === "know" && !s.loads.some((l) => l.name.toLowerCase() === n.toLowerCase())) {
        d = S.setLoad(d, s, c.name, true);
        s = Sc.parseSelect(d);
      }
    }
    applySel(Sc.setAllowed(d, s, names ?? []));
  };

  const movePlayer = (c: S.SelectChar, dir: -1 | 1) => {
    if (!p.modelsDoc || !p.models) return;
    const order = players.map((x) => p.models!.entries.find((e) => e.name.toLowerCase() === x.name.toLowerCase() || e.path === x.rel));
    const i = players.indexOf(c);
    const a = order[i];
    const b = order[i + dir];
    if (!a || !b) return;
    const ta = p.modelsDoc.lines[a.line].text;
    const tb = p.modelsDoc.lines[b.line].text;
    applyModels(replaceLine(replaceLine(p.modelsDoc, a.line, tb), b.line, ta));
  };

  // ---------- portrait packs ----------
  const accentFor = (c: S.SelectChar) => PP.ACCENTS[Math.max(0, players.indexOf(c)) % PP.ACCENTS.length].rgb;
  const packFile = (c: S.SelectChar, f: string) => {
    if (!c.rel) return null;
    const rel = `${PP.packDir(c.rel)}/${f}`;
    return p.files.some((x) => x.toLowerCase() === rel.toLowerCase()) ? rel : null;
  };
  const writePack = async (c: { name: string; rel: string }, pack: PP.Pack, parts: PP.PackParts) => {
    if (!p.root) throw new Error("Open a game folder first.");
    for (const im of pack.images) await api.writeBytes(p.root, im.rel, PP.png(im.image));
    clearSpriteCache();
    p.onFilesWritten(pack.images.map((i) => i.rel));
    await p.editFile(c.rel, (d) => PP.applyPack(d, pack, parts));
    setCharVer((v) => v + 1);
  };
  const makeAllPacks = async () => {
    const todo = players.filter((c) => c.rel && !packFile(c, PP.PACK_FILES.active));
    setPackBusy(true);
    let made = 0;
    const failed: string[] = [];
    for (const c of todo) {
      try {
        const doc = await p.readDoc(c.rel!);
        const pack = doc ? await defaultPack({ name: c.name, rel: c.rel! }, parseEntity(doc), p.absFor, accentFor(c)) : null;
        if (!pack) throw new Error("no frames");
        await writePack({ name: c.name, rel: c.rel! }, pack, { icons: true, waiting: true, pick: true, replace: false });
        made++;
      } catch {
        failed.push(c.name);
      }
    }
    setPackBusy(false);
    p.onStatus(`Made ${made} portrait pack${made === 1 ? "" : "s"}${failed.length ? `; couldn't for ${failed.join(", ")}` : ""}. Save to keep the character changes.`);
  };

  const slot = layout.slots[selSlot];
  const counts = { error: issues.filter((i) => i.severity === "error").length, warning: issues.filter((i) => i.severity === "warning").length };

  return (
    <div className="ss-view">
      {packFor && (
        <PortraitPackDialog
          target={packFor}
          readDoc={p.readDoc}
          absFor={p.absFor}
          accent={accentFor(players.find((c) => c.rel === packFor.rel) ?? players[0])}
          onMake={async (pack, parts) => {
            await writePack(packFor, pack, parts);
            p.onStatus(`Made ${packFor.name}'s portrait pack in ${pack.dir}. Save to keep the character changes.`);
          }}
          onClose={() => setPackFor(null)}
        />
      )}
      <div className="tools">
        {!p.fixed && (
          <label className="ss-pick">
            Screen{" "}
            <select value={p.screenRel ?? ""} onChange={(e) => p.onPickScreen(e.target.value || null)}>
              <option value="">Engine default (start of game)</option>
              {p.selectFiles.map((f) => (
                <option key={f} value={f}>
                  {f.replace(/^data\//i, "")}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className={p.selectFiles.length ? "" : "primary"} onClick={() => p.onNewSelectFile(mode?.set.line ?? null)} title="Make a select screen with its own background, music and players">
          + Add select screen
        </button>
        {p.screenRel && <button onClick={() => p.openText(p.screenRel!)}>Text</button>}
        <button onClick={p.undo} disabled={!p.canUndo} title="Undo (Ctrl+Z)">
          ↶ Undo
        </button>
        <button onClick={p.redo} title="Redo (Ctrl+Y)">
          ↷
        </button>
        <span className="spacer" />
        <span className="hint">Drag characters and text. Positions and text are shared by every select screen (levels.txt).</span>
      </div>
      <div className="ss-body">
        <div className="ss-left">
          <div className="ss-preview-bar">
            {Array.from({ length: maxPlayers }, (_, i) => {
              const c = charFor(i);
              return (
                <div key={i} className={`ss-slot-ctl ${selSlot === i ? "on" : ""}`} style={{ borderColor: SLOT_COLOURS[i] }} onClick={() => setSelSlot(i)}>
                  <b style={{ color: SLOT_COLOURS[i] }}>P{i + 1}</b>
                  <label className="check" title="Has this player pressed Start?">
                    <input type="checkbox" checked={joined[i]} onChange={(e) => setJoined((j) => j.map((v, k) => (k === i ? e.target.checked : v)))} /> in
                  </label>
                  <button disabled={!joined[i] || roster.length < 2} onClick={() => setPick((pk) => pk.map((v, k) => (k === i ? v - 1 : v)))}>
                    ◀
                  </button>
                  <span className="ss-slot-name">{joined[i] ? (c?.name ?? "nobody") : "—"}</span>
                  <button disabled={!joined[i] || roster.length < 2} onClick={() => setPick((pk) => pk.map((v, k) => (k === i ? v + 1 : v)))}>
                    ▶
                  </button>
                  <label className="check" title="Show the Ready! text">
                    <input type="checkbox" checked={ready[i]} disabled={!joined[i]} onChange={(e) => setReady((r) => r.map((v, k) => (k === i ? e.target.checked : v)))} /> ready
                  </label>
                </div>
              );
            })}
            {(unlockOn || players.some((c) => c.secret || c.clearcount)) && (
              <label className="check" title="Preview after the game has been beaten: unlock background and secret players">
                <input type="checkbox" checked={afterWin} onChange={(e) => setAfterWin(e.target.checked)} /> after beating the game
              </label>
            )}
          </div>
          <div className="ss-screen" style={{ width: p.screen.w * zoom, height: p.screen.h * zoom }} onPointerMove={onMove} onPointerUp={onUp} onPointerDown={() => setSelSlot(selSlot)}>
            {bgUrl && <img className="ss-bg" src={bgUrl} style={{ width: p.screen.w * zoom, height: p.screen.h * zoom }} alt="" />}
            {!bgUrl && <div className="ss-nobg">{sel ? "No background in this select file" : "No data/bgs/select image: black background"}</div>}
            {layout.slots.slice(0, maxPlayers).map((s) => (
              <SlotView
                key={s.player}
                s={s}
                zoom={zoom}
                joined={joined[s.player]}
                ready={ready[s.player]}
                ch={charFor(s.player)}
                on={selSlot === s.player}
                live={live}
                startDrag={startDrag}
                absFor={p.absFor}
              />
            ))}
          </div>
          <p className="muted ss-note">
            Screen {p.screen.w}×{p.screen.h}. Players press ◀ ▶ to change character{colourSelect ? ", ▲ ▼ to change colour" : ""} and Attack to pick. The engine shows one
            character per player and cycles through them in models.txt order; picture grids need scripts.
          </p>
          <Issues issues={issues} fix={fix} counts={counts} />
        </div>

        <div className="ss-side">
          {!p.fixed && !p.selectFiles.length && (
            <section className="ss-empty">
              <b>No select screens yet</b>
              <p className="small">
                Your game uses OpenBOR's built-in select screen, shown here. Add your own to give it a background, music and a list of players.
              </p>
              <button className="primary" onClick={() => p.onNewSelectFile(null)}>
                + Add a select screen
              </button>
            </section>
          )}
          <section>
            <h4>{p.screenRel ? short(p.screenRel) : "Engine default screen"}</h4>
            <p className="muted small">
              {usedBy.length ? (
                <>Shown {p.screenRel ? "in" : "at the start of"}: {usedBy.map((m) => m.set.name).join(", ")}.</>
              ) : p.screenRel ? (
                "Not used by any game mode yet."
              ) : (
                "No game mode starts with it: each one uses its own select file or skips selection."
              )}
            </p>
            {sel && p.selDoc ? (
              <div className="form">
                <label>
                  Background
                  <span className="pick-row">
                    <button onClick={() => p.pickImage("Select screen background", "data/bgs", (rel) => applySel(Sc.setSelectCommand(p.selDoc!, sel.background, "background", [asRef(rel)])))}>
                      {sel.background ? "Change…" : "Pick…"}
                    </button>
                    <span className="muted ellipsis">{sel.background?.args[0] ?? "none"}</span>
                  </span>
                </label>
                <label>
                  Music
                  <MusicField
                    files={p.files}
                    value={sel.music?.args[0] ?? ""}
                    loop={sel.music?.args[1] ?? "1"}
                    onChange={(m, loop) => applySel(Sc.setSelectCommand(p.selDoc!, sel.music, "music", m ? [m, loop] : null))}
                  />
                </label>
              </div>
            ) : (
              <div className="form">
                <label>
                  Background
                  <span className="muted ellipsis">{defaultBg ?? "data/bgs/select (missing)"}</span>
                </label>
                <label>
                  Music
                  <span className="muted ellipsis">{S.findMusic(p.files, "data/music/menu") ?? S.findMusic(p.files, "data/music/remix") ?? "data/music/menu (missing)"}</span>
                </label>
                <label className="check" title="levels.txt unlockbg: after the game is beaten, the default screen uses data/bgs/unlockbg">
                  <input
                    type="checkbox"
                    checked={unlockOn}
                    onChange={(e) => p.levels && applyLevels(e.target.checked ? S.setGlobal(p.levels, "unlockbg", ["1"]) : S.clearFlag(p.levels, "unlockbg"))}
                  />{" "}
                  Different background after beating the game {unlockOn && !unlockBg && <span className="warn-text">(add data/bgs/unlockbg)</span>}
                </label>
                <p className="muted small">The default screen always offers every loaded player. For your own background, music or player list, make a select screen.</p>
              </div>
            )}
          </section>

          <section>
            <h4>Who can be picked</h4>
            {sel && (
              <label className="check">
                <input type="checkbox" checked={!allow} onChange={(e) => setAllowedList(e.target.checked ? null : roster.map((c) => c.name))} /> Every player
                <span className="muted small"> (no allowselect)</span>
              </label>
            )}
            <ul className="ss-roster">
              {players.map((c, i) => {
                const picked = roster.includes(c);
                const ticked = allow ? allowLower.has(c.name.toLowerCase()) : true;
                return (
                  <li key={c.name + i} className={picked ? "" : "off"}>
                    {sel && allow && (
                      <input
                        type="checkbox"
                        checked={ticked}
                        onChange={(e) => setAllowedList(e.target.checked ? [...allow, c.name] : allow.filter((n) => n.toLowerCase() !== c.name.toLowerCase()))}
                      />
                    )}
                    <Icon abs={c.icon ? p.absFor(c.icon) : null} />
                    <span className="ss-cname" title={c.rel ?? ""} onClick={() => c.rel && p.openFile(c.rel)}>
                      {c.name}
                    </span>
                    {c.mode === "know" && <span className="ss-tag" title="Only 'know' in models.txt: a select file must load it">know</span>}
                    {c.secret && <span className="ss-tag" title="secret: only in game modes with ifcomplete 1">secret</span>}
                    {c.clearcount > 0 && <span className="ss-tag" title={`Unlocked after beating the game ${c.clearcount} time(s)`}>×{c.clearcount}</span>}
                    {!c.hasWaiting && <span className="ss-tag dim" title="No waiting animation (the select screen pose)">no pose</span>}
                    {(c.hasSelectIn || c.hasSelectOut) && <span className="ss-tag v4" title="selectin/selectout: OpenBOR 4.0 only">4.0</span>}
                    {colourSelect && c.colours > 1 && <span className="ss-tag dim">{c.colours} colours</span>}
                    <span className="spacer" />
                    <button disabled={i === 0} onClick={() => movePlayer(c, -1)} title="Earlier in the cycle (models.txt order)">
                      ↑
                    </button>
                    <button disabled={i === players.length - 1} onClick={() => movePlayer(c, 1)} title="Later in the cycle (models.txt order)">
                      ↓
                    </button>
                  </li>
                );
              })}
              {extraAllowed.map((n) => (
                <li key={n} className="off">
                  <input type="checkbox" checked onChange={() => setAllowedList((allow ?? []).filter((x) => x !== n))} /> {n} <span className="warn-text">not in models.txt</span>
                </li>
              ))}
              {!players.length && <li className="muted">No players in models.txt.</li>}
            </ul>
            <p className="muted small">↑ ↓ change the order players cycle through (models.txt). Greyed players can't be picked on this screen.</p>
            {sel && sel.loads.length > 0 && (
              <p className="muted small">
                Loads: {sel.loads.map((l) => l.name).join(", ")}
              </p>
            )}
          </section>

          <section>
            <h4>Portrait pack</h4>
            <ul className="ss-roster pp-list">
              {players.map((c, i) => {
                const cards = [PP.PACK_FILES.active, PP.PACK_FILES.inactive, PP.PACK_FILES.selected].map((f) => packFile(c, f));
                return (
                  <li key={c.name + i}>
                    {cards[0] ? (
                      cards.map((r, k) => <Icon key={k} abs={r ? p.absFor(r) : null} size={28} />)
                    ) : (
                      <span className="muted small pp-none">no pack</span>
                    )}
                    <span className="ss-cname" title={c.rel ?? ""}>
                      {c.name}
                    </span>
                    <span className="spacer" />
                    <button disabled={!c.rel || !p.root} onClick={() => c.rel && setPackFor({ name: c.name, rel: c.rel })} title="Make or redo this character's portrait pack">
                      {cards[0] ? "Redo…" : "Make…"}
                    </button>
                  </li>
                );
              })}
            </ul>
            {players.some((c) => c.rel && !packFile(c, PP.PACK_FILES.active)) && (
              <button disabled={packBusy || !p.root} onClick={makeAllPacks} title="Neon-framed cards from each character's idle sprite, one colour each">
                {packBusy ? "Making…" : "Make the rest from sprites"}
              </button>
            )}
            <p className="muted small">
              Roster cards in three states (active, inactive, selected), a bust and HUD icons, saved in each character's <code>select</code> folder. The choosing pose (waiting) and picked flash
              (select) play on this screen.
            </p>
          </section>

          {mode && p.levels && lo && (
            <section>
              <h4>
                Game mode{" "}
                <select value={modeIdx} onChange={(e) => setModeIdx(+e.target.value)}>
                  {modes.map((m, i) => (
                    <option key={m.set.line} value={i}>
                      {m.set.name}
                    </option>
                  ))}
                </select>
              </h4>
              <div className="form">
                <label>
                  Players
                  <span className="pick-row">
                    {[1, 2, 3, 4].map((n) => (
                      <button key={n} className={maxPlayers === n ? "on" : ""} onClick={() => applyLevels(S.setMaxPlayers(p.levels!, mode.set, n))}>
                        {n}
                      </button>
                    ))}
                  </span>
                </label>
                <label className="check" title="nosame (first number)">
                  <input type="checkbox" checked={mode.noSameChar} onChange={(e) => applyLevels(S.setNoSame(p.levels!, mode.set, e.target.checked, mode.noSameColour))} /> Two players can't pick the
                  same character
                </label>
                <label className="check" title="nosame (second number): with colour select, the same character gets a different colour set">
                  <input type="checkbox" checked={mode.noSameColour} onChange={(e) => applyLevels(S.setNoSame(p.levels!, mode.set, mode.noSameChar, e.target.checked))} /> Same character must use a
                  different colour
                </label>
                <label className="check" title="ifcomplete 1: the mode appears after beating the game, and secret players can be picked">
                  <input type="checkbox" checked={mode.ifcomplete} onChange={(e) => applyLevels(S.setSetFlag(p.levels!, mode.set, "ifcomplete", e.target.checked))} /> Unlocked by beating the game
                  (secret players allowed)
                </label>
                <div className="ss-start">
                  <span className="muted">At the start:</span>{" "}
                  {mode.start.kind === "default" ? (
                    <b>engine default screen</b>
                  ) : mode.start.kind === "custom" ? (
                    <b>{short(mode.start.file)}</b>
                  ) : mode.start.names.length ? (
                    <b>no select (players are {mode.start.names.join(", ")})</b>
                  ) : (
                    <b>no select screen</b>
                  )}
                  <div className="pick-row">
                    {p.screenRel && !(mode.start.kind === "custom" && p.resolve(mode.start.file) === p.screenRel) && (
                      <button onClick={() => applyLevels(S.setStartScreen(p.levels!, lo, mode, asRef(p.screenRel!)))}>Use this screen at the start</button>
                    )}
                    {mode.start.kind !== "default" && <button onClick={() => applyLevels(S.setStartScreen(p.levels!, lo, mode, null))}>Use the engine default</button>}
                  </div>
                </div>
                {mode.selects.length > 0 && (
                  <p className="muted small">
                    Select screens in this mode:{" "}
                    {mode.selects.map((s, k) => (
                      <a key={k} className="link" onClick={() => p.resolve(s.file) && p.onPickScreen(p.resolve(s.file))}>
                        {short(s.file)}
                        {k < mode.selects.length - 1 ? ", " : ""}
                      </a>
                    ))}
                  </p>
                )}
              </div>
            </section>
          )}

          <section>
            <h4>Whole game</h4>
            <div className="form">
              <label className="check" title="models.txt colourselect 1: Up/Down picks a colour set">
                <input type="checkbox" checked={colourSelect} disabled={!p.modelsDoc} onChange={(e) => p.modelsDoc && p.models && applyModels(S.setColourSelect(p.modelsDoc, p.models, e.target.checked))} />{" "}
                Players can pick a colour (Up/Down)
              </label>
              <label className="check" title="levels.txt noshare: each player has their own continues">
                <input
                  type="checkbox"
                  checked={noshareOn}
                  disabled={!p.levels}
                  onChange={(e) => p.levels && applyLevels(e.target.checked ? S.setGlobal(p.levels, "noshare", ["1"]) : S.clearFlag(p.levels, "noshare"))}
                />{" "}
                Each player has their own continues
              </label>
            </div>
          </section>

          {slot && (
            <section>
              <h4 style={{ color: SLOT_COLOURS[slot.player] }}>Player {slot.player + 1} layout</h4>
              <div className="form ss-nums">
                <NumPair label="Character" v={[slot.x, slot.z]} onChange={(v) => commitPos("char", slot.player, v[0], v[1])} hint={slot.custom ? "" : "engine default"} />
                <NumPair label="Ready!" v={[slot.readyX, slot.readyY]} onChange={(v) => commitPos("ready", slot.player, v[0], v[1])} />
                <NumPair label="Name" v={slot.name} onChange={(v) => commitPos("name", slot.player, v[0], v[1])} hint={slot.nameCustom ? "" : "default"} />
                <NumPair label="Select Hero" v={slot.hero} onChange={(v) => commitPos("hero", slot.player, v[0], v[1])} />
                <NumPair label="Press Start" v={slot.start} onChange={(v) => commitPos("start", slot.player, v[0], v[1])} />
                <label>
                  Font
                  <input
                    type="number"
                    min={0}
                    max={9}
                    defaultValue={slot.font}
                    key={`f${slot.player}${slot.font}`}
                    onBlur={(e) => +e.target.value !== slot.font && p.levels && applyLevels(S.setSlotText(p.levels, slot, { font: Math.max(0, +e.target.value || 0) }))}
                    style={{ width: 60 }}
                  />
                </label>
                <label>
                  Faces
                  <span className="pick-row">
                    {(["left", "right"] as const).map((f) => (
                      <button key={f} className={slot.facing === f ? "on" : ""} disabled={!p.modelsDoc} onClick={() => p.modelsDoc && p.models && applyModels(S.setFacing(p.modelsDoc, p.models, layout, slot.player, f))}>
                        {f === "left" ? "◀ left" : "right ▶"}
                      </button>
                    ))}
                  </span>
                </label>
                <label className="check" title="Move the text off screen, as many games do">
                  <input
                    type="checkbox"
                    checked={slot.name[0] < -100 && slot.hero[0] < -100 && slot.start[0] < -100}
                    onChange={(e) =>
                      p.levels &&
                      applyLevels(
                        e.target.checked
                          ? S.setSlotText(p.levels, slot, { name: [-1000, -1000], hero: [-1000, -1000], start: [-1000, -1000] })
                          : S.setGlobal(p.levels, `p${slot.player + 1}namej`, null),
                      )
                    }
                  />{" "}
                  Hide name and prompts
                </label>
              </div>
              <p className="muted small">Character is where its anchor (offset) stands. Text positions are the top-left of the text. The HUD icon is moved in the levels.txt HUD tab.</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function SlotView({
  s,
  zoom,
  joined,
  ready,
  ch,
  on,
  live,
  startDrag,
  absFor,
}: {
  s: S.Slot;
  zoom: number;
  joined: boolean;
  ready: boolean;
  ch: S.SelectChar | null;
  on: boolean;
  live: (k: DragKind, s: S.Slot) => [number, number];
  startDrag: (e: React.PointerEvent, k: DragKind, player: number) => void;
  absFor: (ref: string) => string | null;
}) {
  // Once picked, the last frame of anim select stays on screen.
  const pose = ready && ch?.pickPose ? { ...ch.pickPose, anim: "select" } : ch?.pose;
  const poseAbs = joined && pose ? absFor(pose.path) : null;
  const loaded = useSprite(poseAbs);
  const sprite = loaded || null;
  const iconSprite = useSprite(joined && ch?.icon ? absFor(ch.icon) : null) || null;
  // No picture (missing image or no frames): a placeholder figure so the slot can still be placed.
  const missing = joined && !!ch && (!pose || !poseAbs || loaded === false);
  const col = SLOT_COLOURS[s.player];
  const [cx, cz] = live("char", s);
  const [rx, ry] = live("ready", s);
  const flip = s.facing === "left";
  const off = pose?.offset ?? { x: 0, y: 0 };
  const text = (k: DragKind, label: string, title: string) => {
    const [x, y] = live(k, s);
    return (
      <div
        className={`ss-text ${on ? "on" : ""}`}
        style={{ left: x * zoom, top: y * zoom, fontSize: 8 * zoom, borderColor: col }}
        title={`${title}: ${x}, ${y}`}
        onPointerDown={(e) => startDrag(e, k, s.player)}
      >
        {label}
      </div>
    );
  };
  return (
    <>
      {joined && sprite && (
        <SpriteCanvas
          sprite={sprite}
          flip={flip}
          className={`ss-char ${on ? "on" : ""}`}
          title={`P${s.player + 1}: ${ch?.name} (${pose?.anim}) at ${cx}, ${cz}`}
          style={{
            left: (flip ? cx - (sprite.width - off.x) : cx - off.x) * zoom,
            top: (cz - off.y) * zoom,
            width: sprite.width * zoom,
            height: sprite.height * zoom,
            outlineColor: col,
          }}
        />
      )}
      {missing && (
        <div
          className="ss-missing"
          style={{ left: (cx - 16) * zoom, top: (cz - 64) * zoom, width: 32 * zoom, height: 64 * zoom, borderColor: col }}
          title={`${ch?.name}: ${pose ? `image not found (${pose.path})` : "no animation frames"}`}
          onPointerDown={(e) => startDrag(e, "char", s.player)}
        >
          ?
        </div>
      )}
      <div className="ss-anchor" style={{ left: cx * zoom, top: cz * zoom, borderColor: col }} onPointerDown={(e) => startDrag(e, "char", s.player)} title={`P${s.player + 1} character: drag to move (${cx}, ${cz})`}>
        <span style={{ color: col }}>P{s.player + 1}</span>
      </div>
      {joined && sprite && (
        <div
          className="ss-grab"
          style={{
            left: (flip ? cx - (sprite.width - off.x) : cx - off.x) * zoom,
            top: (cz - off.y) * zoom,
            width: sprite.width * zoom,
            height: sprite.height * zoom,
          }}
          onPointerDown={(e) => startDrag(e, "char", s.player)}
        />
      )}
      {joined && iconSprite && <SpriteCanvas sprite={iconSprite} className="ss-hudicon" style={{ left: s.icon[0] * zoom, top: s.icon[1] * zoom, width: iconSprite.width * zoom, height: iconSprite.height * zoom }} />}
      {joined ? text("name", (ch?.name ?? "NAME").toUpperCase(), "Player name") : null}
      {joined ? (!ready ? text("hero", "SELECT HERO", '"Select Hero"') : null) : text("start", "PRESS START", '"Press Start" / credits')}
      {joined && ready && (
        <div className="ss-text ready" style={{ left: rx * zoom, top: ry * zoom, fontSize: 8 * zoom, borderColor: col }} title={`Ready!: ${rx}, ${ry}`} onPointerDown={(e) => startDrag(e, "ready", s.player)}>
          READY!
        </div>
      )}
    </>
  );
}

function NumPair({ label, v, onChange, hint }: { label: string; v: [number, number]; onChange: (v: [number, number]) => void; hint?: string }) {
  return (
    <label>
      {label}
      <span className="pick-row">
        <input type="number" key={`x${v[0]}`} defaultValue={v[0]} style={{ width: 64 }} onBlur={(e) => +e.target.value !== v[0] && onChange([+e.target.value || 0, v[1]])} />
        <input type="number" key={`y${v[1]}`} defaultValue={v[1]} style={{ width: 64 }} onBlur={(e) => +e.target.value !== v[1] && onChange([v[0], +e.target.value || 0])} />
        {hint && <span className="muted small">{hint}</span>}
      </span>
    </label>
  );
}

function Issues({ issues, fix, counts }: { issues: S.SelectIssue[]; fix: (i: S.SelectIssue) => void; counts: { error: number; warning: number } }) {
  const [showInfo, setShowInfo] = useState(false);
  const shown = issues.filter((i) => showInfo || i.severity !== "info");
  const infos = issues.length - counts.error - counts.warning;
  return (
    <div className="ss-issues">
      <div className="ss-issues-head">
        <b>Checks</b>
        <span className="muted">
          {counts.error} error{counts.error === 1 ? "" : "s"}, {counts.warning} warning{counts.warning === 1 ? "" : "s"}
        </span>
        {infos > 0 && (
          <label className="check">
            <input type="checkbox" checked={showInfo} onChange={(e) => setShowInfo(e.target.checked)} /> show {infos} note{infos === 1 ? "" : "s"}
          </label>
        )}
      </div>
      {!shown.length && <p className="muted small">{issues.length ? "Only notes." : "No problems found."}</p>}
      <ul>
        {shown.map((it, k) => (
          <li key={k} className={it.severity}>
            <span className="ss-sev">{it.severity === "error" ? "✖" : it.severity === "warning" ? "⚠" : "ℹ"}</span>
            {it.engine && <span className="ss-tag v4">{it.engine === "3.x" ? "3.x" : "4.0"}</span>}
            <span>{it.message}</span>
            {it.fix && (
              <button className="fix" onClick={() => fix(it)}>
                Fix
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function usesFile(m: S.ModeRules, rel: string, resolve: (ref: string) => string | null) {
  return m.selects.some((s) => resolve(s.file) === rel);
}

function scanHas(doc: TextDoc, command: string) {
  return doc.lines.some((l) => l.text.trim().split(/\s+/)[0]?.toLowerCase() === command);
}
