/**
 * Start screen (New Game / Open Game / recent games) and the New Game wizard:
 * game style, folder, players, bosses, levels, then build the folder and open
 * it in the Game Builder.
 */
import { useEffect, useMemo, useState } from "react";
import {
  STYLES,
  GameStyle,
  GameSpec,
  PlayerSpec,
  BossSpec,
  LevelSpec,
  defaultPlayer,
  defaultBoss,
  defaultLevel,
  badInput,
  nameProblem,
  buildNewGame,
  GameIO,
} from "../core/newGame";
import { figurePng, FIGURE_COLOURS } from "../core/figure";
import { screenSize } from "../core/level";
import { parseText } from "../core/text";
import { api } from "../api";

const baseName = (p: string) => p.replace(/[\\/]+$/, "").replace(/^.*[\\/]/, "");
const joinP = (a: string, b: string) => a.replace(/[\\/]+$/, "") + (a.includes("\\") ? "\\" : "/") + b;

// ---------- start screen ----------

export function StartScreen({
  recent,
  onNew,
  onOpen,
  onOpenRecent,
  onForget,
}: {
  recent: string[];
  onNew: () => void;
  onOpen: () => void;
  onOpenRecent: (p: string) => void;
  onForget: (p: string) => void;
}) {
  return (
    <div className="start">
      <div className="start-box">
        <h1>OpenBOR Game Editor</h1>
        <p className="muted">Make beat 'em ups, side-scrollers and fighting games for the OpenBOR engine.</p>
        <div className="start-buttons">
          <button className="start-big main" onClick={onNew}>
            <span>✨</span>
            <b>New game</b>
            <small>Start from scratch: pick a style, make players, bosses and levels.</small>
          </button>
          <button className="start-big" onClick={onOpen}>
            <span>📂</span>
            <b>Open game</b>
            <small>Open a game folder (the one with a data folder inside).</small>
          </button>
        </div>
        {recent.length > 0 && (
          <>
            <h3>Recent games</h3>
            <ul className="start-recent">
              {recent.map((p) => (
                <li key={p}>
                  <button className="link" onClick={() => onOpenRecent(p)} title={p}>
                    <b>{baseName(p)}</b> <span className="muted small">{p}</span>
                  </button>
                  <button className="link muted" onClick={() => onForget(p)} title="Remove from this list (the folder is not touched)">
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- wizard ----------

function Figure({ pose = "idle", hue, scale = 1, height = 96 }: { pose?: string; hue: number; scale?: number; height?: number }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([figurePng(pose, hue, scale).png as BlobPart], { type: "image/png" }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [pose, hue, scale]);
  return <img className="nw-fig" src={url} style={{ height: height * scale }} alt="" />;
}

function Colours({ value, onChange }: { value: number; onChange: (h: number) => void }) {
  return (
    <span className="nw-colours">
      {FIGURE_COLOURS.map((c) => (
        <button
          key={c.name}
          className={c.hue === value ? "on" : ""}
          title={c.name}
          style={{ background: c.hue < 0 ? "hsl(0 0% 60%)" : `hsl(${c.hue} 65% 50%)` }}
          onClick={() => onChange(c.hue)}
        />
      ))}
    </span>
  );
}

function Num({ label, value, min, max, step = 1, onChange, hint }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <label className="nw-num" title={hint}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <b>{value}</b>
    </label>
  );
}

function Count({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="nw-count">
      {label}
      <button disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <b>{value}</b>
      <button disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

const MOTIONS = "Directions: U up, D down, F forward, B back. Buttons: A attack, J jump, S special. Example: D F A = down, forward, attack.";

function PlayerPage({ p, set, style, names }: { p: PlayerSpec; set: (p: PlayerSpec) => void; style: GameStyle; names: string[] }) {
  const np = nameProblem(p.name, names);
  const poses = ["idle", "walk1", "attack1", ...(p.combo > 2 ? ["attack3"] : []), "jump", ...(p.jumpAttack ? ["jumpattack"] : []), ...(p.specials.length ? ["freespecial"] : []), ...(p.block ? ["block"] : []), "pain", "fall"];
  return (
    <div className="nw-player">
      <div className="nw-preview">
        <Figure hue={p.hue} height={140} />
        <div className="nw-strip">
          {poses.map((x) => (
            <Figure key={x} pose={x} hue={p.hue} height={56} />
          ))}
        </div>
        <small className="muted">Placeholder figure for every move. Swap in your own sprites later in the animation editor.</small>
      </div>
      <div className="form nw-fields">
        <label>
          Name
          <input value={p.name} onChange={(e) => set({ ...p, name: e.target.value.replace(/\s/g, "") })} />
        </label>
        {np && <div className="modal-note bad">{np}</div>}
        <label>
          Colour <Colours value={p.hue} onChange={(hue) => set({ ...p, hue })} />
        </label>
        <Num label="Health" value={p.health} min={40} max={300} step={10} onChange={(health) => set({ ...p, health })} />
        <Num label="Walk speed" value={p.speed} min={5} max={20} onChange={(speed) => set({ ...p, speed })} hint="10 is normal" />
        <Num label="Jump height" value={p.jump} min={2} max={8} onChange={(jump) => set({ ...p, jump })} hint="4 is normal" />
        <Num label="Combo hits" value={p.combo} min={1} max={3} onChange={(combo) => set({ ...p, combo })} hint="Attack presses in a row; the last hit knocks down" />
        <div className="nw-checks">
          <label className="check">
            <input type="checkbox" checked={p.run} onChange={(e) => set({ ...p, run: e.target.checked })} /> Can run (tap forward twice)
          </label>
          <label className="check">
            <input type="checkbox" checked={p.jumpAttack} onChange={(e) => set({ ...p, jumpAttack: e.target.checked })} /> Jump attack
          </label>
          <label className="check">
            <input type="checkbox" checked={p.grab} onChange={(e) => set({ ...p, grab: e.target.checked })} /> Grab and throw enemies
          </label>
          <label className="check">
            <input type="checkbox" checked={p.block} onChange={(e) => set({ ...p, block: e.target.checked })} /> Can block
          </label>
          <label className="check" title="Attack and Jump together: hits all around, costs a little health">
            <input type="checkbox" checked={p.special} onChange={(e) => set({ ...p, special: e.target.checked })} /> Panic special (Attack + Jump)
          </label>
        </div>
        <div className="nw-specials">
          <b>Special moves</b> <small className="muted">{MOTIONS}</small>
          {p.specials.map((m, i) => {
            const bad = badInput(m.input);
            const upd = (v: Partial<typeof m>) => set({ ...p, specials: p.specials.map((x, j) => (j === i ? { ...x, ...v } : x)) });
            return (
              <div key={i} className="nw-special">
                <input placeholder="Name" value={m.name} onChange={(e) => upd({ name: e.target.value })} />
                <input placeholder="D F A" value={m.input} onChange={(e) => upd({ input: e.target.value.toUpperCase() })} className={bad ? "bad-input" : ""} title={bad ?? ""} />
                <button onClick={() => set({ ...p, specials: p.specials.filter((_, j) => j !== i) })}>✕</button>
                {bad && <small className="bad">{bad}</small>}
              </div>
            );
          })}
          {p.specials.length < 6 && (
            <button className="link" onClick={() => set({ ...p, specials: [...p.specials, { input: "D B A", name: `Move${p.specials.length + 1}` }] })}>
              + Add special move
            </button>
          )}
          {style !== "fighter" && !p.specials.length && <small className="muted"> Optional in this style.</small>}
        </div>
      </div>
    </div>
  );
}

const STEPS = ["Style", "Name & folder", "Players", "Bosses", "Levels", "Create"];

export function NewGameWizard({
  engine,
  pickFolder,
  onDone,
  onCancel,
}: {
  engine: string;
  pickFolder: (title: string) => Promise<string | null>;
  onDone: (folder: string) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState(0);
  const [style, setStyle] = useState<GameStyle>("beatemup");
  const [name, setName] = useState("MyGame");
  const [folder, setFolder] = useState("");
  const [folderState, setFolderState] = useState<"missing" | "empty" | "used" | null>(null);
  const [templates, setTemplates] = useState<string[]>([]);
  const [template, setTemplate] = useState("");
  const [players, setPlayers] = useState<PlayerSpec[]>([defaultPlayer(0, "beatemup")]);
  const [cur, setCur] = useState(0);
  const [bosses, setBosses] = useState<BossSpec[]>([defaultBoss(0, "beatemup")]);
  const [levels, setLevels] = useState<LevelSpec[]>([defaultLevel(0, "beatemup", ""), defaultLevel(1, "beatemup", "Boss1")]);
  const [enemy, setEnemy] = useState({ name: "Grunt", hue: 130, health: 30 });
  const [lives, setLives] = useState(3);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fighter = style === "fighter";
  const bossWord = fighter ? "rival" : "boss";

  useEffect(() => {
    const start = engine ? engine.replace(/[\\/][^\\/]*$/, "") : ".";
    api
      .findTemplates(start)
      .then(setTemplates)
      .catch(() => setTemplates([]));
  }, [engine]);
  // Pick the template that fits the style unless the user chose one.
  const [templateSet, setTemplateSet] = useState(false);
  useEffect(() => {
    if (templateSet) return;
    const re = STYLES.find((s) => s.id === style)!.template;
    setTemplate(templates.find((t) => re.test(t)) ?? templates[0] ?? "");
  }, [style, templates, templateSet]);

  // Restyle the defaults when the style changes (before the user edits them).
  const chooseStyle = (s: GameStyle) => {
    setStyle(s);
    setPlayers((ps) => ps.map((p, i) => ({ ...defaultPlayer(i, s), name: p.name, hue: p.hue })));
    const bs = s === "fighter" ? [0, 1, 2].map((i) => defaultBoss(i, s)) : [defaultBoss(0, s)];
    setBosses(bs);
    setLevels(s === "fighter" ? bs.map((b, i) => ({ ...defaultLevel(i, s, b.name), name: `Arena${i + 1}` })) : [defaultLevel(0, s, ""), defaultLevel(1, s, bs[0].name)]);
  };

  const dest = folder ? (folderState === "used" ? joinP(folder, name) : folder) : "";
  useEffect(() => {
    if (!folder) return setFolderState(null);
    api.dirState(folder).then(setFolderState).catch(() => setFolderState(null));
  }, [folder]);

  const allNames = [...players.map((p) => p.name), ...bosses.map((b) => b.name), enemy.name];
  const problems = useMemo(() => {
    const out: string[] = [];
    if (!/^[\w -]+$/.test(name)) out.push("The game name can only use letters, numbers, spaces and dashes.");
    if (!folder) out.push("Choose a folder for the game.");
    if (!template) out.push("No starter template found. Choose a template folder (an openbor_template_* folder).");
    for (const p of players) {
      const np = nameProblem(p.name, allNames);
      if (np) out.push(`${p.name || "A player"}: ${np}`);
      for (const m of p.specials) if (badInput(m.input)) out.push(`${p.name} ${m.name}: ${badInput(m.input)}`);
    }
    for (const b of bosses) {
      const np = nameProblem(b.name, allNames);
      if (np) out.push(`${b.name || "A " + bossWord}: ${np}`);
    }
    if (levels.some((l) => l.enemies > 0)) {
      const np = nameProblem(enemy.name, allNames);
      if (np) out.push(`Enemy: ${np}`);
    }
    const ln = levels.map((l) => l.name.toLowerCase());
    levels.forEach((l, i) => {
      if (!/^[A-Za-z][\w-]*$/.test(l.name)) out.push(`Level ${i + 1}: use letters and numbers only for its name.`);
      else if (ln.indexOf(l.name.toLowerCase()) !== i) out.push(`Two levels are called ${l.name}.`);
    });
    return out;
  }, [name, folder, template, players, bosses, levels, enemy, allNames, bossWord]);

  const create = async () => {
    setError(null);
    try {
      setBusy("Checking the folder…");
      const st = await api.dirState(dest);
      if (st === "used") throw new Error(`${dest} isn't empty. Pick an empty folder.`);
      const tFiles = await api.listFiles(template);
      const video = tFiles.find((f) => f.toLowerCase() === "data/video.txt");
      const screen = screenSize(video ? parseText((await api.readText(joinP(template, video))).text) : null);
      const music = tFiles.find((f) => /^data\/music\/.+\.(bor|ogg)$/i.test(f));
      const spec: GameSpec = {
        name,
        style,
        players,
        bosses,
        enemy,
        levels: levels.map((l) => ({ ...l, boss: bosses.some((b) => b.name === l.boss) ? l.boss : "" })),
        screen,
        lives,
        credits: 3,
        music: music ? "data/" + music.slice(5) : null,
      };
      const io: GameIO = {
        listFiles: (r) => api.listFiles(r),
        readText: async (a) => (await api.readText(a)).text,
        writeText: (r, rel, t) => api.writeText(r, rel, t, "utf8"),
        writeBytes: (r, rel, b) => api.writeBytes(r, rel, b),
        copyTree: (f, t, s) => api.copyTree(f, t, s),
      };
      await buildNewGame(spec, template, dest, io, setBusy);
      onDone(dest);
    } catch (e) {
      setError(String(e));
      setBusy(null);
    }
  };

  const canNext = step !== 1 || (!!folder && !!template && /^[\w -]+$/.test(name));

  return (
    <div className="nw">
      <div className="nw-head">
        <h2>✨ New game</h2>
        <ol className="nw-steps">
          {STEPS.map((s, i) => (
            <li key={s} className={i === step ? "on" : i < step ? "done" : ""} onClick={() => i < step && setStep(i)}>
              {i + 1}. {s === "Bosses" && fighter ? "Rivals" : s === "Levels" && fighter ? "Arenas" : s}
            </li>
          ))}
        </ol>
        <span className="spacer" />
        <button onClick={onCancel}>Cancel</button>
      </div>

      <div className="nw-body">
        {step === 0 && (
          <>
            <p>What kind of game do you want to make?</p>
            <div className="nw-styles">
              {STYLES.filter((s) => !s.hidden).map((s) => (
                <button key={s.id} className={`nw-style ${style === s.id ? "on" : ""}`} onClick={() => chooseStyle(s.id)}>
                  <span className="nw-style-art">
                    {s.id === "fighter" ? (
                      <>
                        <Figure pose="attack1" hue={215} height={70} />
                        <span style={{ transform: "scaleX(-1)", display: "inline-block" }}>
                          <Figure pose="block" hue={0} height={70} />
                        </span>
                      </>
                    ) : s.id === "sidescroller" ? (
                      <>
                        <Figure pose="jump" hue={215} height={70} />
                        <Figure pose="run1" hue={215} height={70} />
                      </>
                    ) : (
                      <>
                        <Figure pose="attack3" hue={215} height={70} />
                        <Figure pose="pain" hue={130} height={60} />
                        <Figure pose="walk1" hue={130} height={50} />
                      </>
                    )}
                  </span>
                  <b>{s.title}</b>
                  <small>{s.blurb}</small>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 1 && (
          <div className="form nw-folder">
            <label>
              Game name
              <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </label>
            <label>
              Folder
              <span className="pick-row">
                <button
                  className="primary"
                  onClick={async () => {
                    const f = await pickFolder("Choose an empty folder for the new game (or a folder to create it in)");
                    if (f) setFolder(f);
                  }}
                >
                  Choose…
                </button>
                <span className="muted ellipsis">{folder || "none yet"}</span>
              </span>
            </label>
            {folder && folderState === "used" && (
              <div className="modal-note">That folder already has files, so the game goes in a new folder inside it: {dest}</div>
            )}
            {folder && folderState !== "used" && <div className="modal-note">The game will be made in {dest}.</div>}
            <label>
              Starter template
              <span className="pick-row">
                <select
                  value={template}
                  onChange={async (e) => {
                    setTemplateSet(true);
                    if (e.target.value === "__browse") {
                      const f = await pickFolder("Choose a template folder (it holds a data folder)");
                      if (f) {
                        setTemplates((t) => [...new Set([...t, f])]);
                        setTemplate(f);
                      }
                    } else setTemplate(e.target.value);
                  }}
                >
                  {!templates.length && <option value="">none found</option>}
                  {templates.map((t) => (
                    <option key={t} value={t}>
                      {baseName(t)}
                    </option>
                  ))}
                  <option value="__browse">Browse…</option>
                </select>
              </span>
            </label>
            <div className="modal-note">
              The template gives the game its menus, fonts, sounds, title screen and helper effects. Its own characters and levels are left out; yours are made in the next steps.
            </div>
          </div>
        )}

        {step === 2 && (
          <>
            <div className="nw-row">
              <Count
                label={fighter ? "Fighters to pick from" : "Players"}
                value={players.length}
                min={1}
                max={fighter ? 8 : 4}
                onChange={(n) => {
                  setPlayers((ps) => (n > ps.length ? [...ps, ...Array.from({ length: n - ps.length }, (_, i) => defaultPlayer(ps.length + i, style))] : ps.slice(0, n)));
                  setCur((c) => Math.min(c, n - 1));
                }}
              />
              <div className="seg">
                {players.map((p, i) => (
                  <button key={i} className={i === cur ? "on" : ""} onClick={() => setCur(i)}>
                    {p.name || `Player ${i + 1}`}
                  </button>
                ))}
              </div>
            </div>
            <PlayerPage key={cur} p={players[cur]} style={style} names={allNames} set={(p) => setPlayers((ps) => ps.map((x, i) => (i === cur ? p : x)))} />
          </>
        )}

        {step === 3 && (
          <>
            <div className="nw-row">
              <Count
                label={fighter ? "Rivals to fight" : "Bosses"}
                value={bosses.length}
                min={fighter ? 1 : 0}
                max={8}
                onChange={(n) => setBosses((bs) => (n > bs.length ? [...bs, ...Array.from({ length: n - bs.length }, (_, i) => defaultBoss(bs.length + i, style))] : bs.slice(0, n)))}
              />
              <small className="muted">
                {fighter
                  ? "Each rival is a computer opponent in an arena. They use the same moves as players."
                  : "A boss is a big enemy at the end of a level; beating it finishes the level."}
              </small>
            </div>
            <div className="nw-bosses">
              {bosses.map((b, i) => {
                const upd = (v: Partial<BossSpec>) => setBosses((bs) => bs.map((x, j) => (j === i ? { ...x, ...v } : x)));
                const np = nameProblem(b.name, allNames);
                return (
                  <div key={i} className="nw-boss">
                    <div className="nw-boss-pic">
                      <Figure hue={b.hue} scale={b.size} height={90} />
                    </div>
                    <div className="form">
                      <label>
                        Name
                        <input value={b.name} onChange={(e) => upd({ name: e.target.value.replace(/\s/g, "") })} />
                      </label>
                      {np && <small className="bad">{np}</small>}
                      <label>
                        Colour <Colours value={b.hue} onChange={(hue) => upd({ hue })} />
                      </label>
                      <Num label="Health" value={b.health} min={50} max={1000} step={10} onChange={(health) => upd({ health })} />
                      {!fighter && <Num label="Size" value={b.size} min={1} max={2} step={0.1} onChange={(size) => upd({ size })} />}
                    </div>
                  </div>
                );
              })}
              {!bosses.length && <p className="muted">No bosses. Levels end when players reach the end.</p>}
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <div className="nw-row">
              <Count
                label={fighter ? "Arenas" : "Levels"}
                value={levels.length}
                min={1}
                max={12}
                onChange={(n) =>
                  setLevels((ls) =>
                    n > ls.length
                      ? [...ls, ...Array.from({ length: n - ls.length }, (_, i) => ({ ...defaultLevel(ls.length + i, style, bosses[ls.length + i]?.name ?? ""), name: `${fighter ? "Arena" : "Level"}${ls.length + i + 1}` }))]
                      : ls.slice(0, n),
                  )
                }
              />
              <Num label="Lives" value={lives} min={1} max={9} onChange={setLives} />
            </div>
            {!fighter && levels.some((l) => l.enemies > 0) && (
              <div className="nw-enemy">
                <Figure hue={enemy.hue} height={60} />
                <div className="form">
                  <label>
                    Standard enemy
                    <input value={enemy.name} onChange={(e) => setEnemy({ ...enemy, name: e.target.value.replace(/\s/g, "") })} />
                  </label>
                  <label>
                    Colour <Colours value={enemy.hue} onChange={(hue) => setEnemy({ ...enemy, hue })} />
                  </label>
                  <Num label="Health" value={enemy.health} min={10} max={200} step={5} onChange={(health) => setEnemy({ ...enemy, health })} />
                </div>
                <small className="muted">Levels are filled with this enemy. Make more kinds later in Enemies and swap them in the level editor.</small>
              </div>
            )}
            <table className="nw-levels">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Name</th>
                  {!fighter && <th>Length (screens)</th>}
                  {!fighter && <th>Enemies</th>}
                  <th>{fighter ? "Rival" : "Boss at the end"}</th>
                  <th>Colours</th>
                </tr>
              </thead>
              <tbody>
                {levels.map((l, i) => {
                  const upd = (v: Partial<LevelSpec>) => setLevels((ls) => ls.map((x, j) => (j === i ? { ...x, ...v } : x)));
                  return (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td>
                        <input value={l.name} onChange={(e) => upd({ name: e.target.value.replace(/\s/g, "") })} />
                      </td>
                      {!fighter && (
                        <td>
                          <input type="number" min={1} max={20} value={l.screens} onChange={(e) => upd({ screens: Math.max(1, Math.min(20, +e.target.value || 1)) })} />
                        </td>
                      )}
                      {!fighter && (
                        <td>
                          <input type="number" min={0} max={40} value={l.enemies} onChange={(e) => upd({ enemies: Math.max(0, Math.min(40, +e.target.value || 0)) })} />
                        </td>
                      )}
                      <td>
                        <select value={l.boss} onChange={(e) => upd({ boss: e.target.value })}>
                          <option value="">none</option>
                          {bosses.map((b) => (
                            <option key={b.name} value={b.name}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <Colours value={l.hue} onChange={(hue) => upd({ hue })} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <small className="muted">
              Each {fighter ? "arena" : "level"} gets a plain placeholder background. Replace it with your own art in the level editor.
            </small>
          </>
        )}

        {step === 5 && (
          <div className="nw-summary">
            <p>
              Ready to make <b>{name}</b>, a {STYLES.find((s) => s.id === style)!.title.toLowerCase()}, in <code>{dest || "(no folder)"}</code>:
            </p>
            <ul>
              <li>
                {players.length} {fighter ? "fighter" : "player"}
                {players.length > 1 ? "s" : ""}: {players.map((p) => p.name).join(", ")}
              </li>
              <li>
                {bosses.length} {bossWord}
                {bosses.length === 1 ? "" : "s"}
                {bosses.length ? `: ${bosses.map((b) => b.name).join(", ")}` : ""}
              </li>
              {!fighter && levels.some((l) => l.enemies) && <li>Standard enemy: {enemy.name}</li>}
              <li>
                {levels.length} {fighter ? "arena" : "level"}
                {levels.length > 1 ? "s" : ""} in one game mode: {levels.map((l) => l.name).join(" → ")}
              </li>
              <li>Menus, fonts, sounds and effects from {baseName(template) || "the template"}</li>
            </ul>
            {problems.length > 0 && (
              <div className="modal-note bad">
                {problems.map((p) => (
                  <div key={p}>{p}</div>
                ))}
              </div>
            )}
            {error && <div className="modal-note bad">{error}</div>}
            {busy && <div className="modal-note">{busy}</div>}
          </div>
        )}
      </div>

      <div className="nw-foot">
        <button disabled={step === 0 || !!busy} onClick={() => setStep(step - 1)}>
          ‹ Back
        </button>
        <span className="spacer" />
        {step < STEPS.length - 1 ? (
          <button className="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>
            Next ›
          </button>
        ) : (
          <button className="primary" disabled={!!problems.length || !!busy} onClick={create}>
            {busy ? "Making…" : "Make the game"}
          </button>
        )}
      </div>
    </div>
  );
}
