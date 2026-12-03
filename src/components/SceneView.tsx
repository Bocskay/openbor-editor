/** Cutscene and select screen editors. */
import { useEffect, useMemo, useRef, useState } from "react";
import { TextDoc } from "../core/text";
import * as S from "../core/scene";
import { api } from "../api";

interface Common {
  doc: TextDoc;
  onApply: (d: TextDoc) => void;
  files: string[];
  screen: { w: number; h: number };
  /** Absolute path for a path written in a file, or null if missing. */
  absFor: (ref: string) => string | null;
  /** Pick an image; gets an index path (Data/...). */
  pickImage: (title: string, startDir: string, then: (rel: string) => void) => void;
}

const asRef = (rel: string) => "data/" + rel.slice(5);
const short = (p: string) => p.replace(/^.*[\\/]/, "");

/** Animated GIF as an <img>, via a blob URL. */
function useBlobUrl(abs: string | null, type = "image/gif") {
  const [url, setUrl] = useState<string | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  useEffect(() => {
    if (!abs) return setUrl(null);
    let u: string | null = null;
    let live = true;
    api
      .readBytes(abs)
      .then((b) => {
        if (!live) return;
        const arr = new Uint8Array(b);
        setBytes(arr);
        u = URL.createObjectURL(new Blob([arr], { type }));
        setUrl(u);
      })
      .catch(() => setUrl(null));
    return () => {
      live = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [abs, type]);
  return { url, bytes };
}

function MusicField({ files, value, loop, onChange }: { files: string[]; value: string; loop: string; onChange: (path: string | null, loop: string) => void }) {
  const music = files.filter((f) => /^data\/.+\.(bor|ogg)$/i.test(f));
  const cur = music.find((f) => asRef(f).toLowerCase() === value.toLowerCase()) ?? "";
  return (
    <span className="pick-row">
      <select value={cur} onChange={(e) => onChange(e.target.value ? asRef(e.target.value) : null, loop)}>
        <option value="">{value && !cur ? `${value} (missing)` : "none"}</option>
        {music.map((f) => (
          <option key={f} value={f}>
            {f.replace(/^data\//i, "")}
          </option>
        ))}
      </select>
      <label className="check">
        <input type="checkbox" checked={loop === "1"} onChange={(e) => onChange(value || null, e.target.checked ? "1" : "0")} /> loop
      </label>
    </span>
  );
}

// ---------- cutscene ----------

export function SceneView({ doc, onApply, files, screen, absFor, pickImage }: Common) {
  const steps = useMemo(() => S.parseScene(doc), [doc]);
  const [sel, setSel] = useState(0);
  const [playing, setPlaying] = useState<number | null>(null);
  const zoom = Math.max(1, Math.min(3, Math.floor(640 / screen.w)));
  const cur = steps[Math.min(sel, steps.length - 1)];
  const show = playing !== null ? steps[playing] : cur;
  const gif = show?.command === "animation" ? absFor(show.args[0] ?? "") : null;
  const { url, bytes } = useBlobUrl(gif);
  const durations = useRef(new Map<string, number>());

  // Preview: step through animations using each GIF's own length.
  useEffect(() => {
    if (playing === null) return;
    const st = steps[playing];
    if (!st) return setPlaying(null);
    if (st.command !== "animation") {
      const t = setTimeout(() => setPlaying((p) => (p === null ? null : p + 1 < steps.length ? p + 1 : null)), 150);
      return () => clearTimeout(t);
    }
    if (!bytes) return;
    const key = st.args[0] ?? "";
    const cs = durations.current.get(key) ?? S.gifDuration(bytes);
    durations.current.set(key, cs);
    const t = setTimeout(() => setPlaying((p) => (p === null ? null : p + 1 < steps.length ? p + 1 : null)), Math.max(500, cs * 10));
    return () => clearTimeout(t);
  }, [playing, bytes, steps]);

  const addAnimation = () =>
    pickImage("Animation (GIF)", "data/scenes", (rel) => {
      onApply(S.addSceneStep(doc, steps, "animation", [asRef(rel), 0, 0, 0, 0], cur?.line));
      setSel(Math.min(steps.length, sel + 1));
    });

  return (
    <div className="scene-view">
      <div className="tools">
        <button className="primary" onClick={addAnimation}>
          + Animation
        </button>
        <button onClick={() => onApply(S.addSceneStep(doc, steps, "music", [files.find((f) => /\.bor$/i.test(f)) ? asRef(files.find((f) => /\.bor$/i.test(f))!) : "data/music/x.bor", 0], cur?.line))}>+ Music</button>
        <button onClick={() => onApply(S.addSceneStep(doc, steps, "silence", [], cur?.line))} title="Stop the music">
          + Silence
        </button>
        <span className="spacer" />
        <button onClick={() => setPlaying(playing === null ? 0 : null)} disabled={!steps.length}>
          {playing === null ? "▶ Preview" : "■ Stop"}
        </button>
      </div>
      <div className="scene-body">
        <ol className="lo-steps scene-steps">
          {steps.map((st, i) => (
            <li key={st.line} className={`lo-step ${i === sel ? "on" : ""} ${playing === i ? "playing" : ""}`} onClick={() => (setSel(i), setPlaying(null))}>
              <span className="lo-kind">{st.command}</span>
              <span className="lo-what" title={st.args.join(" ")}>
                {st.command === "silence" ? "stop music" : st.command === "other" ? doc.lines[st.line].text.trim() : short(st.args[0] ?? "")}
                {(st.command === "animation" || st.command === "music") && !absFor(st.args[0] ?? "") && " (missing)"}
              </span>
              <span className="spacer" />
              <button disabled={i === 0} onClick={(e) => (e.stopPropagation(), onApply(S.moveSceneStep(doc, steps, i, -1)), setSel(i - 1))}>
                ↑
              </button>
              <button disabled={i === steps.length - 1} onClick={(e) => (e.stopPropagation(), onApply(S.moveSceneStep(doc, steps, i, 1)), setSel(i + 1))}>
                ↓
              </button>
              <button onClick={(e) => (e.stopPropagation(), onApply(S.removeStepLine(doc, st)))}>✕</button>
            </li>
          ))}
          {!steps.length && <li className="muted">Empty scene. Add an animation (an animated GIF) to start.</li>}
        </ol>
        <div className="scene-stage-col">
          <div className="scene-screen" style={{ width: screen.w * zoom, height: screen.h * zoom }}>
            {url && show?.command === "animation" && (
              <img
                key={(playing ?? -1) + url}
                src={url}
                style={{ left: (+show.args[1] || 0) * zoom, top: (+show.args[2] || 0) * zoom, transform: `scale(${zoom})`, transformOrigin: "0 0" }}
                alt=""
              />
            )}
          </div>
          {cur && playing === null && <StepFields doc={doc} st={cur} files={files} onApply={onApply} pickImage={pickImage} />}
          <p className="muted">
            Screen {screen.w}×{screen.h}. Players skip a scene with Attack/Start; Preview uses each GIF's own frame timing.
          </p>
        </div>
      </div>
    </div>
  );
}

function StepFields({ doc, st, files, onApply, pickImage }: { doc: TextDoc; st: S.SceneStep; files: string[]; onApply: (d: TextDoc) => void; pickImage: Common["pickImage"] }) {
  const a = st.args;
  const set = (i: number, v: string) => {
    const next = [...a];
    while (next.length < i) next.push("0");
    next[i] = v;
    onApply(S.setStepArgs(doc, st, next));
  };
  if (st.command === "animation")
    return (
      <div className="form scene-fields" key={st.line}>
        <label>
          GIF
          <span className="pick-row">
            <button onClick={() => pickImage("Animation (GIF)", (a[0] ?? "data/scenes/x").replace(/\/[^/]*$/, ""), (rel) => set(0, asRef(rel)))}>Change…</button>
            <span className="muted ellipsis">{a[0]}</span>
          </span>
        </label>
        <label>
          Position
          <span className="pick-row">
            <input type="number" defaultValue={a[1] ?? "0"} onBlur={(e) => e.target.value !== (a[1] ?? "0") && set(1, e.target.value || "0")} style={{ width: 70 }} />
            <input type="number" defaultValue={a[2] ?? "0"} onBlur={(e) => e.target.value !== (a[2] ?? "0") && set(2, e.target.value || "0")} style={{ width: 70 }} />
          </span>
        </label>
        <label className="check" title="Off: skipping ends the whole scene. On: skipping only skips this animation.">
          <input type="checkbox" checked={a[3] === "1"} onChange={(e) => set(3, e.target.checked ? "1" : "0")} /> Skipping only skips this animation
        </label>
        <label className="check">
          <input type="checkbox" checked={a[4] === "1"} onChange={(e) => set(4, e.target.checked ? "1" : "0")} /> Can't be skipped
        </label>
      </div>
    );
  if (st.command === "music")
    return (
      <div className="form scene-fields" key={st.line}>
        <label>
          Music
          <MusicField files={files} value={a[0] ?? ""} loop={a[1] ?? "0"} onChange={(p, loop) => p && onApply(S.setStepArgs(doc, st, [p, loop, ...a.slice(2)]))} />
        </label>
      </div>
    );
  return null;
}

// ---------- select screen ----------

export function SelectView({ doc, onApply, files, screen, absFor, pickImage, players }: Common & { players: string[] }) {
  const s = useMemo(() => S.parseSelect(doc), [doc]);
  const bg = s.background ? absFor(s.background.args[0] ?? "") : null;
  const { url } = useBlobUrl(bg, /\.png$/i.test(bg ?? "") ? "image/png" : "image/gif");
  const allowed = s.allow.flatMap((a) => a.names);
  const lower = new Set(allowed.map((n) => n.toLowerCase()));
  const all = [...new Set([...players, ...allowed])];
  const zoom = Math.max(1, Math.min(2, Math.floor(560 / screen.w)));
  return (
    <div className="scene-view">
      <div className="scene-body">
        <div className="form select-fields">
          <label>
            Background
            <span className="pick-row">
              <button onClick={() => pickImage("Select screen background", "data/bgs", (rel) => onApply(S.setSelectCommand(doc, s.background, "background", [asRef(rel)])))}>
                {s.background ? "Change…" : "Pick…"}
              </button>
              <span className="muted ellipsis">{s.background?.args[0] ?? "none"}</span>
            </span>
          </label>
          <label>
            Music
            <MusicField
              files={files}
              value={s.music?.args[0] ?? ""}
              loop={s.music?.args[1] ?? "1"}
              onChange={(p, loop) => onApply(S.setSelectCommand(doc, s.music, "music", p ? [p, loop] : null))}
            />
          </label>
          <div className="select-players">
            <b>Players to choose from</b>
            <small className="muted"> (none ticked = every player in models.txt)</small>
            {all.map((n) => (
              <label key={n} className="check">
                <input
                  type="checkbox"
                  checked={lower.has(n.toLowerCase())}
                  onChange={(e) => onApply(S.setAllowed(doc, s, e.target.checked ? [...allowed, n] : allowed.filter((x) => x.toLowerCase() !== n.toLowerCase())))}
                />{" "}
                {n}
                {!players.some((p) => p.toLowerCase() === n.toLowerCase()) && <span className="muted"> (not a player)</span>}
              </label>
            ))}
          </div>
          {s.loads.length > 0 && <p className="muted">Also loads: {s.loads.map((l) => l.name).join(", ")} (edit in Text view).</p>}
        </div>
        <div className="scene-stage-col">
          <div className="scene-screen" style={{ width: screen.w * zoom, height: screen.h * zoom }}>
            {url && <img src={url} style={{ transform: `scale(${zoom})`, transformOrigin: "0 0" }} alt="" />}
          </div>
        </div>
      </div>
    </div>
  );
}
