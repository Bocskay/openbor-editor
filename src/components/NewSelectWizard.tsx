/**
 * Step-by-step wizard for a new select screen file: name, which game modes
 * open with it, background, music, and who can be picked.
 */
import { useMemo, useState } from "react";
import { Modal } from "./Dialogs";
import { MusicField, useBlobUrl } from "./SceneView";

export interface NewSelectPlayer {
  name: string;
  /** Only `know` in models.txt: the file must load it. */
  know: boolean;
}

export interface NewSelectResult {
  name: string;
  rel: string;
  /** Lines of the set (game mode) to start with this screen. */
  modeLines: number[];
  background: string | null;
  music: { path: string; loop: string } | null;
  /** null = every player (no allowselect). */
  players: string[] | null;
  loads: string[];
}

interface Props {
  files: string[];
  modes: { name: string; line: number; usesDefault: boolean }[];
  players: NewSelectPlayer[];
  /** Game mode to tick at the start (the one the editor shows). */
  preselect: number | null;
  /** The engine's default background and music, offered as the starting choice. */
  defaultBackground: string | null;
  defaultMusic: string | null;
  absFor: (ref: string) => string | null;
  onOk: (r: NewSelectResult) => void;
  onClose: () => void;
}

const STEPS = ["Name", "Game modes", "Background", "Music", "Players", "Make it"];
const asRef = (rel: string) => "data/" + rel.slice(5);

export function NewSelectWizard(p: Props) {
  const [step, setStep] = useState(0);
  const taken = useMemo(() => new Set(p.files.map((f) => f.toLowerCase())), [p.files]);
  const firstFree = () => {
    for (let i = 1; ; i++) if (!taken.has(`data/select/select${i}.txt`)) return `select${i}`;
  };
  const [name, setName] = useState(firstFree);
  const [modeLines, setModeLines] = useState<number[]>(() =>
    p.preselect !== null ? [p.preselect] : p.modes.filter((m) => m.usesDefault).map((m) => m.line),
  );
  const images = useMemo(() => p.files.filter((f) => /^data\/.+\.(png|gif|bmp|pcx)$/i.test(f) && !/^data\/(chars|sprites)\//i.test(f)).sort((a, b) => sortBgs(a) - sortBgs(b) || a.localeCompare(b)), [p.files]);
  const [bg, setBg] = useState<string | null>(p.defaultBackground ? asRef(p.defaultBackground) : null);
  const [music, setMusic] = useState<{ path: string; loop: string } | null>(p.defaultMusic ? { path: asRef(p.defaultMusic), loop: "1" } : null);
  const [everyone, setEveryone] = useState(true);
  const [picked, setPicked] = useState<string[]>(() => p.players.filter((x) => !x.know).map((x) => x.name));

  const rel = `data/select/${name.toLowerCase()}.txt`;
  const badName = !/^[\w-]+$/.test(name) ? "Use letters, numbers, - and _ only." : taken.has(rel) ? `${rel} already exists.` : "";
  const bgAbs = bg ? p.absFor(bg) : null;
  const { url: bgUrl } = useBlobUrl(bgAbs, /\.png$/i.test(bg ?? "") ? "image/png" : /\.bmp$/i.test(bg ?? "") ? "image/bmp" : "image/gif");
  const chosenPlayers = everyone ? null : p.players.filter((x) => picked.includes(x.name)).map((x) => x.name);
  const loads = (everyone ? p.players : p.players.filter((x) => picked.includes(x.name))).filter((x) => x.know).map((x) => x.name);
  const canNext = step === 0 ? !badName : step === 4 ? everyone || picked.length > 0 : true;

  const finish = () =>
    p.onOk({ name, rel, modeLines, background: bg, music, players: chosenPlayers, loads: everyone ? [] : loads });

  return (
    <Modal title="Add a select screen" onClose={p.onClose} wide>
      <ol className="nw-steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? "on" : i < step ? "done" : ""} onClick={() => i < step && setStep(i)}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>
      <div className="sw-body">
        {step === 0 && (
          <>
            <p>
              The select screen is where players pick their character. Right now your game uses OpenBOR's built-in one. Your own select screen can have its own background, music and
              list of players.
            </p>
            <label className="sw-field">
              Name
              <input autoFocus value={name} onChange={(e) => setName(e.target.value.trim())} onKeyDown={(e) => e.key === "Enter" && canNext && setStep(1)} spellCheck={false} />
            </label>
            <p className="muted small">
              Saved as <code>{rel}</code>.
            </p>
            {badName && <div className="modal-note bad">{badName}</div>}
          </>
        )}

        {step === 1 && (
          <>
            <p>Which game modes should open with this screen? Modes you leave unticked keep the screen they have now.</p>
            <div className="sw-list">
              {p.modes.map((m) => (
                <label key={m.line} className="check">
                  <input type="checkbox" checked={modeLines.includes(m.line)} onChange={(e) => setModeLines((ls) => (e.target.checked ? [...ls, m.line] : ls.filter((l) => l !== m.line)))} />{" "}
                  {m.name}
                  {!m.usesDefault && <span className="muted small"> (has its own screen or no select now)</span>}
                </label>
              ))}
              {!p.modes.length && <p className="muted">This game has no game modes in levels.txt yet.</p>}
            </div>
            {!modeLines.length && p.modes.length > 0 && <p className="muted small">No mode will show it yet. You can add it to a mode later from the Select screens page.</p>}
          </>
        )}

        {step === 2 && (
          <div className="sw-split">
            <div className="sw-list">
              <p>Pick a background picture (the size of the game screen).</p>
              <label className="check">
                <input type="radio" checked={bg === null} onChange={() => setBg(null)} /> None (black)
              </label>
              {images.map((f) => (
                <label key={f} className="check">
                  <input type="radio" checked={bg === asRef(f)} onChange={() => setBg(asRef(f))} /> {f.replace(/^data\//i, "")}
                  {p.defaultBackground === f && <span className="muted small"> (built-in screen's)</span>}
                </label>
              ))}
              <p className="muted small">Copy a new picture into data/bgs first if it isn't listed.</p>
            </div>
            <div className="sw-preview">{bgUrl ? <img src={bgUrl} alt="" /> : <span className="muted">No background</span>}</div>
          </div>
        )}

        {step === 3 && (
          <>
            <p>Music that plays while players choose.</p>
            <MusicField files={p.files} value={music?.path ?? ""} loop={music?.loop ?? "1"} onChange={(path, loop) => setMusic(path ? { path, loop } : null)} />
            <p className="muted small">Pick "none" for silence. Add music by copying .ogg or .bor files into data/music.</p>
          </>
        )}

        {step === 4 && (
          <>
            <p>Who can be picked on this screen?</p>
            <label className="check">
              <input type="radio" checked={everyone} onChange={() => setEveryone(true)} /> Every player
            </label>
            <label className="check">
              <input type="radio" checked={!everyone} onChange={() => setEveryone(false)} /> Only these:
            </label>
            <div className="sw-list sw-indent">
              {p.players.map((x) => (
                <label key={x.name} className="check">
                  <input
                    type="checkbox"
                    disabled={everyone}
                    checked={everyone ? !x.know : picked.includes(x.name)}
                    onChange={(e) => setPicked((ps) => (e.target.checked ? [...ps, x.name] : ps.filter((n) => n !== x.name)))}
                  />{" "}
                  {x.name}
                  {x.know && <span className="muted small"> (only known in models.txt: the screen will load it)</span>}
                </label>
              ))}
              {!p.players.length && <p className="muted">No players in models.txt yet. Make one under Players first.</p>}
            </div>
            {everyone && p.players.some((x) => x.know) && <p className="muted small">"Every player" means every loaded player. Players that are only known aren't included unless you pick them.</p>}
            {!everyone && !picked.length && <div className="modal-note bad">Pick at least one player.</div>}
          </>
        )}

        {step === 5 && (
          <>
            <p>
              Ready to make <code>{rel}</code>:
            </p>
            <ul>
              <li>Background: {bg ?? "none"}</li>
              <li>Music: {music ? `${music.path}${music.loop === "1" ? " (loops)" : ""}` : "none"}</li>
              <li>Players: {chosenPlayers ? chosenPlayers.join(", ") : "every player"}</li>
              <li>
                Opens: {modeLines.length ? p.modes.filter((m) => modeLines.includes(m.line)).map((m) => m.name).join(", ") : "no game mode yet"}
              </li>
            </ul>
            <p className="muted small">Nothing is written until you Save. Afterwards you can drag the characters and text around in the Select screens page.</p>
          </>
        )}
      </div>
      <div className="modal-buttons">
        <button onClick={p.onClose}>Cancel</button>
        <span className="spacer" />
        <button disabled={step === 0} onClick={() => setStep(step - 1)}>
          ‹ Back
        </button>
        {step < STEPS.length - 1 ? (
          <button className="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>
            Next ›
          </button>
        ) : (
          <button className="primary" onClick={finish}>
            Make it
          </button>
        )}
      </div>
    </Modal>
  );
}

/** Backgrounds folder first, then the rest. */
function sortBgs(f: string) {
  return /^data\/bgs\//i.test(f) ? 0 : 1;
}
