/** data/levels.txt editor: game modes as a flow of stages and scenes, plus a HUD layout preview. */
import { useEffect, useMemo, useRef, useState } from "react";
import { TextDoc } from "../core/text";
import * as O from "../core/levelOrder";
import { LevelSet, Step, HudItem } from "../core/levelOrder";
import { parseLevel, panelSequence } from "../core/level";
import { loadSprite, Sprite } from "../images";

interface Props {
  doc: TextDoc;
  onApply: (doc: TextDoc) => void;
  files: string[];
  screen: { w: number; h: number };
  /** Module-relative path for a path written in a file, or null if missing. */
  resolve: (ref: string) => string | null;
  absFor: (ref: string) => string | null;
  readDoc: (rel: string) => Promise<TextDoc | null>;
  openFile: (rel: string) => void;
  onNewStage: (set: LevelSet) => void;
}

const OPTIONS: [string, string, string][] = [
  ["lives", "Lives", "Lives per player"],
  ["credits", "Continues", "Credits (continues)"],
  ["maxplayers", "Players", "Maximum players"],
  ["cansave", "Save", "0 = no saving, 1 = save at the end of a stage, 2 = save anywhere"],
];

const STEP_LABEL: Record<string, string> = { file: "Stage", scene: "Scene", select: "Select screen", next: "Stage clear", z: "Walk area", branch: "Branch" };

const asRef = (rel: string) => "data/" + rel.slice(5);
const base = (p: string) => p.slice(p.replace(/\\/g, "/").lastIndexOf("/") + 1).replace(/\.txt$/i, "");

export function LevelOrderView(p: Props) {
  const [tab, setTab] = useState<"modes" | "hud">("modes");
  const lo = useMemo(() => O.parseLevelOrder(p.doc), [p.doc]);
  return (
    <div className="lo-view">
      <div className="tools">
        <div className="seg">
          <button className={tab === "modes" ? "on" : ""} onClick={() => setTab("modes")}>
            Game modes
          </button>
          <button className={tab === "hud" ? "on" : ""} onClick={() => setTab("hud")}>
            HUD
          </button>
        </div>
        <span className="spacer" />
        <span className="hint">
          {tab === "modes" ? "Each set is a game mode; its stages and scenes play top to bottom." : "Drag the life bars, icons and timer. Dashed = engine default position."}
        </span>
      </div>
      {tab === "modes" ? <Modes {...p} lo={lo} /> : <Hud {...p} lo={lo} />}
    </div>
  );
}

function Modes({ doc, onApply, files, resolve, openFile, onNewStage, lo }: Props & { lo: O.LevelOrder }) {
  const stages = files.filter((f) => /^data\/levels\/.+\.txt$/i.test(f));
  const scenes = files.filter((f) => /^data\/scenes\/.+\.txt$/i.test(f));
  const used = new Set(lo.sets.flatMap((s) => s.steps.filter((x) => x.kind === "file").map((x) => (resolve(x.args[0] ?? "") ?? "").toLowerCase())));
  const [newSet, setNewSet] = useState("");

  return (
    <div className="lo-scroll">
      {lo.sets.map((set, si) => (
        <div className="lo-set" key={set.line}>
          <div className="lo-set-head">
            <input
              className="lo-name"
              key={set.name}
              defaultValue={set.name}
              title="Game mode name (shown on the start menu when there are several)"
              onBlur={(e) => {
                const v = e.target.value.trim().replace(/\s+/g, "_");
                if (v && v !== set.name) onApply(O.renameSet(doc, set, v));
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
            {OPTIONS.map(([cmd, label, title]) => {
              const cur = set.options.filter((o) => o.command === cmd).pop()?.args[0] ?? "";
              return (
                <label key={cmd + cur} title={title} className="lo-opt">
                  {label}
                  <input
                    defaultValue={cur}
                    placeholder="–"
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v !== cur && (v === "" || /^\d+$/.test(v))) onApply(O.setOption(doc, set, cmd, v || null));
                    }}
                    onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  />
                </label>
              );
            })}
            {set.options
              .filter((o) => !OPTIONS.some(([c]) => c === o.command))
              .map((o) => (
                <span key={o.line} className="chip" title="Edit in Text view">
                  {o.command} {o.args.join(" ")}
                </span>
              ))}
          </div>
          <ol className="lo-steps">
            {set.steps.map((st, i) => (
              <StepRow
                key={st.line}
                st={st}
                index={i}
                count={set.steps.length}
                z={st.kind === "file" ? O.zAt(set, i) : null}
                exists={st.kind === "file" || st.kind === "scene" || st.kind === "select" ? !!resolve(st.args[0] ?? "") : true}
                onOpen={() => {
                  const r = resolve(st.args[0] ?? "");
                  if (r) openFile(r);
                }}
                onMove={(dir) => onApply(O.moveStep(doc, set, i, dir))}
                onRemove={() => onApply(O.removeStep(doc, st))}
              />
            ))}
            {!set.steps.length && <li className="muted">No stages yet.</li>}
          </ol>
          <div className="lo-add">
            <button className="primary" onClick={() => onNewStage(set)}>
              + New stage
            </button>
            <select value="" onChange={(e) => e.target.value && onApply(O.addStage(doc, set, asRef(e.target.value)))}>
              <option value="">+ Existing stage…</option>
              {stages.map((f) => (
                <option key={f} value={f}>
                  {base(f)}
                  {used.has(f.toLowerCase()) ? " (used)" : ""}
                </option>
              ))}
            </select>
            <select value="" onChange={(e) => e.target.value && onApply(O.addStep(doc, set, "scene", asRef(e.target.value)))}>
              <option value="">+ Scene…</option>
              {scenes.map((f) => (
                <option key={f} value={f}>
                  {base(f)}
                </option>
              ))}
            </select>
            <button onClick={() => onApply(O.addStep(doc, set, "next"))} title="Shows the stage clear screen">
              + Stage clear
            </button>
            <span className="spacer" />
            <span className="muted">Set {si + 1}</span>
          </div>
        </div>
      ))}
      <div className="lo-newset">
        <input placeholder="New game mode name" value={newSet} onChange={(e) => setNewSet(e.target.value.replace(/\s+/g, "_"))} />
        <button disabled={!newSet} onClick={() => (onApply(O.addSet(doc, newSet)), setNewSet(""))}>
          + Add game mode
        </button>
      </div>
    </div>
  );
}

function StepRow({
  st,
  index,
  count,
  z,
  exists,
  onOpen,
  onMove,
  onRemove,
}: {
  st: Step;
  index: number;
  count: number;
  z: [number, number, number] | null;
  exists: boolean;
  onOpen: () => void;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
}) {
  const path = st.args[0] ?? "";
  return (
    <li className={`lo-step ${st.kind} ${exists ? "" : "missing"}`}>
      <span className="lo-kind">{STEP_LABEL[st.kind] ?? st.command}</span>
      <span className="lo-what" title={path}>
        {st.kind === "z" ? `z ${st.args[0]}–${st.args[1]}` : st.kind === "next" ? "" : base(path) || st.args.join(" ")}
        {!exists && " (missing)"}
      </span>
      {z && <span className="chip" title="Walkable band for this stage">z {z[0]}–{z[1]}</span>}
      <span className="spacer" />
      {(st.kind === "file" || st.kind === "scene") && exists && <button onClick={onOpen}>Open</button>}
      <button disabled={index === 0} onClick={() => onMove(-1)} title="Earlier">
        ↑
      </button>
      <button disabled={index === count - 1} onClick={() => onMove(1)} title="Later">
        ↓
      </button>
      <button onClick={onRemove} title="Remove from this game mode (the file stays)">
        ✕
      </button>
    </li>
  );
}

function Hud({ doc, onApply, screen, resolve, absFor, readDoc, lo }: Props & { lo: O.LevelOrder }) {
  const items = O.hudItems(lo);
  const zoom = 2;
  const [drag, setDrag] = useState<{ i: number; dx: number; dy: number; x: number; y: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const [backdrop, setBackdrop] = useState<Sprite | null>(null);
  const [sel, setSel] = useState<number | null>(null);

  // First panel of the first stage, as a backdrop.
  useEffect(() => {
    let live = true;
    const first = lo.sets.flatMap((s) => s.steps).find((s) => s.kind === "file");
    const rel = first ? resolve(first.args[0] ?? "") : null;
    if (!rel) return;
    readDoc(rel).then((d) => {
      const panel = d ? panelSequence(parseLevel(d))[0] : null;
      const abs = panel ? absFor(panel.path) : null;
      if (abs) loadSprite(abs).then((s) => live && setBackdrop(s));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lo.sets.length]);

  const pos = (it: HudItem, i: number) => (drag?.i === i ? { x: drag.x, y: drag.y } : { x: it.x, y: it.y });

  return (
    <div className="hud-wrap">
      <div
        className="hud-screen"
        style={{ width: screen.w * zoom, height: screen.h * zoom }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const x = Math.round((e.clientX - r.left) / zoom - d.dx);
          const y = Math.round((e.clientY - r.top) / zoom - d.dy);
          setDrag({ ...d, x, y });
        }}
        onPointerUp={() => {
          const d = dragRef.current;
          setDrag(null);
          if (d && (d.x !== items[d.i].x || d.y !== items[d.i].y)) onApply(O.setHudXY(doc, lo, items[d.i], d.x, d.y));
        }}
      >
        {backdrop && (
          <canvas
            className="hud-bg"
            width={screen.w}
            height={screen.h}
            ref={(c) => {
              if (c) c.getContext("2d")!.drawImage(backdrop.bitmap, 0, 0);
            }}
          />
        )}
        {items.map((it, i) => {
          const p = pos(it, i);
          return (
            <div
              key={it.command}
              className={`hud-item ${it.custom ? "custom" : "default"} ${sel === i ? "on" : ""}`}
              style={{ left: p.x * zoom, top: p.y * zoom, width: it.w * zoom, height: it.h * zoom, borderColor: it.color, background: it.color + "55" }}
              title={`${it.label}: ${it.command} ${p.x} ${p.y}${it.custom ? "" : " (default)"}`}
              onPointerDown={(e) => {
                (e.currentTarget.parentElement as HTMLElement).setPointerCapture(e.pointerId);
                const r = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                setSel(i);
                setDrag({ i, dx: (e.clientX - r.left) / zoom - it.x, dy: (e.clientY - r.top) / zoom - it.y, x: it.x, y: it.y });
              }}
            >
              <span>{it.label}</span>
            </div>
          );
        })}
      </div>
      <div className="hud-list">
        {items.map((it, i) => (
          <div key={it.command} className={`hud-row ${sel === i ? "on" : ""}`} onClick={() => setSel(i)}>
            <span className="dot" style={{ background: it.color }} />
            <span className="hud-label">{it.label}</span>
            <code>
              {it.command} {it.x} {it.y}
            </code>
            {!it.custom && <span className="muted">default</span>}
          </div>
        ))}
        <p className="muted">
          Screen {screen.w}×{screen.h} (data/video.txt). Positions are pixels from the top-left. Name and score text use the font, so its box is approximate.
        </p>
      </div>
    </div>
  );
}
