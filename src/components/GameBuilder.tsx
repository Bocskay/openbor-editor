/**
 * Game Builder: the home screen and section pages (Players, Enemies, Levels...)
 * that sit on top of the file editors. Cards show a picture of each thing; a
 * click opens its editor.
 */
import { useEffect, useRef, useState } from "react";
import { SECTIONS, SectionId, EntityInfo, LevelInfo, NextStep, SETTINGS_FILES } from "../core/catalog";
import { loadSprite, Sprite } from "../images";
import { api } from "../api";

export interface EntityCardData {
  name: string;
  rel: string | null;
  mode: "load" | "know";
  info: EntityInfo | null;
  section: SectionId;
  /** Levels that spawn it. */
  levels: string[];
  problems: number;
  dirty: boolean;
}

export interface LevelCardData {
  rel: string;
  name: string;
  info: LevelInfo | null;
  /** Game modes that play it. */
  modes: string[];
  problems: number;
  dirty: boolean;
}

export interface GameBuilderProps {
  section: SectionId;
  go: (s: SectionId) => void;
  gameName: string;
  entities: EntityCardData[];
  levels: LevelCardData[];
  modes: { name: string; stages: number }[];
  scenes: string[];
  selects: string[];
  music: string[];
  sounds: string[];
  scripts: { rel: string; uses: string }[];
  files: string[];
  steps: NextStep[];
  entityPreview: (name: string) => Promise<{ sprite: Sprite } | null>;
  absFor: (ref: string) => string | null;
  absOf: (rel: string) => string;
  open: (rel: string) => void;
  newEntity: (type: "player" | "enemy" | "npc" | "item" | "obstacle", boss?: boolean) => void;
  newLevel: () => void;
  newScene: () => void;
  newScript: () => void;
  play: () => void;
  filesPage: React.ReactNode;
}

/** An entity's idle sprite, scaled to fit a card. */
function EntityThumb({ name, preview }: { name: string; preview: GameBuilderProps["entityPreview"] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [none, setNone] = useState(false);
  useEffect(() => {
    let live = true;
    preview(name).then((p) => {
      const c = ref.current;
      if (!live || !c) return;
      if (!p) return setNone(true);
      const s = Math.min(1, 96 / p.sprite.height, 120 / p.sprite.width) * (p.sprite.height < 48 ? 2 : 1);
      c.width = Math.ceil(p.sprite.width * s);
      c.height = Math.ceil(p.sprite.height * s);
      const g = c.getContext("2d")!;
      g.imageSmoothingEnabled = false;
      g.drawImage(p.sprite.bitmap, 0, 0, c.width, c.height);
    });
    return () => {
      live = false;
    };
  }, [name, preview]);
  return none ? <span className="gb-noimg">no picture</span> : <canvas ref={ref} />;
}

/** Any image file (level panel, select background), scaled to the card. */
function ImageThumb({ abs }: { abs: string | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [none, setNone] = useState(!abs);
  useEffect(() => {
    let live = true;
    if (!abs) return setNone(true);
    loadSprite(abs).then((s) => {
      const c = ref.current;
      if (!live || !c) return;
      if (!s) return setNone(true);
      // Show the left part of long level panels at card height.
      const sc = 96 / s.height;
      c.width = Math.min(220, Math.ceil(s.width * sc));
      c.height = 96;
      const g = c.getContext("2d")!;
      g.imageSmoothingEnabled = false;
      g.drawImage(s.bitmap, 0, 0, c.width / sc, s.height, 0, 0, c.width, c.height);
    });
    return () => {
      live = false;
    };
  }, [abs]);
  return none ? <span className="gb-noimg">no picture</span> : <canvas ref={ref} />;
}

function Sound({ abs, rel }: { abs: string; rel: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const playable = /\.(wav|ogg)$/i.test(rel);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return (
    <li className="gb-sound">
      <span className="ellipsis">{rel.replace(/^data\//i, "")}</span>
      {playable ? (
        url ? (
          <audio src={url} controls autoPlay />
        ) : (
          <button
            onClick={() =>
              api.readBytes(abs).then((b) => setUrl(URL.createObjectURL(new Blob([b], { type: /\.ogg$/i.test(rel) ? "audio/ogg" : "audio/wav" }))))
            }
          >
            ▶
          </button>
        )
      ) : (
        <span className="muted small" title=".bor is OpenBOR's own music format; it plays in the game">plays in game</span>
      )}
    </li>
  );
}

const ENTITY_NEW: Partial<Record<SectionId, { label: string; type: "player" | "enemy" | "npc" | "item" | "obstacle"; boss?: boolean }>> = {
  players: { label: "+ New player", type: "player" },
  enemies: { label: "+ New enemy", type: "enemy" },
  bosses: { label: "+ New boss", type: "enemy", boss: true },
  allies: { label: "+ New ally / NPC", type: "npc" },
  items: { label: "+ New item", type: "item" },
};

export function GameBuilder(p: GameBuilderProps) {
  const def = SECTIONS.find((s) => s.id === p.section)!;
  const [filter, setFilter] = useState("");
  const f = filter.toLowerCase();
  const head = (actions?: React.ReactNode) => (
    <div className="gb-head">
      <div>
        <h2>
          {def.icon} {def.title}
        </h2>
        <p className="muted">{def.blurb}</p>
      </div>
      <span className="spacer" />
      {p.section !== "home" && p.section !== "files" && <input className="filter" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      {actions}
    </div>
  );

  if (p.section === "home") {
    const count = (s: SectionId) => p.entities.filter((e) => e.section === s).length;
    const tiles: [SectionId, number][] = [
      ["players", count("players")],
      ["enemies", count("enemies")],
      ["bosses", count("bosses")],
      ["levels", p.levels.length],
      ["modes", p.modes.length],
      ["scenes", p.scenes.length],
      ["allies", count("allies")],
      ["items", count("items")],
      ["sounds", p.music.length + p.sounds.length],
      ["select", p.selects.length],
      ["scripts", p.scripts.length],
      ["settings", SETTINGS_FILES.filter((s) => p.files.some((x) => x.toLowerCase() === s.path)).length],
    ];
    const done = p.steps.filter((s) => s.done).length;
    return (
      <div className="gb">
        <div className="gb-head">
          <div>
            <h2>🏠 {p.gameName}</h2>
            <p className="muted">Pick a part of your game to work on. Everything saves into this game's folder; ▶ Play tries it at any time.</p>
          </div>
          <span className="spacer" />
          <button className="play" onClick={p.play}>
            ▶ Play
          </button>
        </div>
        <div className="gb-tiles">
          {tiles.map(([id, n]) => {
            const s = SECTIONS.find((x) => x.id === id)!;
            return (
              <button key={id} className="gb-tile" onClick={() => p.go(id)}>
                <span className="gb-icon">{s.icon}</span>
                <b>{s.title}</b>
                <span className="gb-count">{n}</span>
                <small className="muted">{s.blurb}</small>
              </button>
            );
          })}
        </div>
        <h3>
          Next steps <small className="muted">({done} of {p.steps.length} done)</small>
        </h3>
        <ul className="gb-steps">
          {p.steps.map((s, i) => (
            <li key={i} className={s.done ? "done" : ""}>
              <span>{s.done ? "✓" : "○"}</span> {s.text}
              {!s.done && (
                <button className="link" onClick={() => p.go(s.section)}>
                  Go
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const newE = ENTITY_NEW[p.section];
  if (["players", "enemies", "bosses", "allies", "items", "other"].includes(p.section)) {
    const list = p.entities.filter((e) => e.section === p.section && e.name.toLowerCase().includes(f));
    return (
      <div className="gb">
        {head(
          newE && (
            <button className="primary" onClick={() => p.newEntity(newE.type, newE.boss)}>
              {newE.label}
            </button>
          ),
        )}
        {p.section === "bosses" && (
          <p className="muted">A boss is an enemy placed in a level as the boss: beating every boss ends the level. Open a level to place one.</p>
        )}
        <div className="gb-cards">
          {list.map((e) => (
            <button key={e.name} className={`gb-card ${e.rel ? "" : "missing"}`} onClick={() => e.rel && p.open(e.rel)} title={e.rel ?? "File missing"}>
              <div className="gb-pic">{e.rel ? <EntityThumb name={e.name} preview={p.entityPreview} /> : <span className="gb-noimg">missing file</span>}</div>
              <b>
                {e.name}
                {e.dirty && " •"}
              </b>
              <small className="muted">
                {[
                  e.info?.health != null && (e.section === "items" && e.info.type === "item" ? `restores ${e.info.health}` : `${e.info.health} HP`),
                  e.info && `${e.info.anims} move${e.info.anims === 1 ? "" : "s"}`,
                  e.levels.length ? `in ${e.levels.length} level${e.levels.length > 1 ? "s" : ""}` : e.section !== "players" && e.section !== "other" ? "not in a level yet" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              {e.mode === "know" && e.section === "players" && <small className="bad">not selectable (set to know)</small>}
              {e.problems > 0 && <span className="gb-badge">⚠{e.problems}</span>}
            </button>
          ))}
          {!list.length && <p className="muted">Nothing here yet.</p>}
        </div>
      </div>
    );
  }

  if (p.section === "levels") {
    const list = p.levels.filter((l) => l.name.toLowerCase().includes(f));
    return (
      <div className="gb">
        {head(
          <button className="primary" onClick={p.newLevel}>
            + New level
          </button>,
        )}
        <div className="gb-cards wide">
          {list.map((l) => (
            <button key={l.rel} className="gb-card" onClick={() => p.open(l.rel)} title={l.rel}>
              <div className="gb-pic">
                <ImageThumb abs={l.info?.image ? p.absFor(l.info.image) : null} />
              </div>
              <b>
                {l.name}
                {l.dirty && " •"}
              </b>
              <small className="muted">
                {l.info ? `${l.info.spawns.length} spawn${l.info.spawns.length === 1 ? "" : "s"}` : ""}
                {l.info?.bosses.length ? ` · boss: ${[...new Set(l.info.bosses)].join(", ")}` : ""}
              </small>
              <small className={l.modes.length ? "muted" : "bad"}>{l.modes.length ? `in ${l.modes.join(", ")}` : "not in any game mode"}</small>
              {l.problems > 0 && <span className="gb-badge">⚠{l.problems}</span>}
            </button>
          ))}
          {!list.length && <p className="muted">No levels yet.</p>}
        </div>
      </div>
    );
  }

  if (p.section === "modes") {
    const lt = p.files.find((x) => x.toLowerCase() === "data/levels.txt");
    return (
      <div className="gb">
        {head(
          lt && (
            <button className="primary" onClick={() => p.open(lt)}>
              Edit game modes & HUD
            </button>
          ),
        )}
        <div className="gb-cards">
          {p.modes.map((m) => (
            <button key={m.name} className="gb-card text" onClick={() => lt && p.open(lt)}>
              <b>{m.name}</b>
              <small className="muted">
                {m.stages} level{m.stages === 1 ? "" : "s"}
              </small>
            </button>
          ))}
          {!p.modes.length && <p className="muted">No game modes. Every game needs at least one in data/levels.txt.</p>}
        </div>
      </div>
    );
  }

  if (p.section === "scenes" || p.section === "select") {
    const list = (p.section === "scenes" ? p.scenes : p.selects).filter((x) => x.toLowerCase().includes(f));
    return (
      <div className="gb">
        {head(
          p.section === "scenes" && (
            <button className="primary" onClick={p.newScene}>
              + New cutscene
            </button>
          ),
        )}
        <div className="gb-cards">
          {list.map((r) => (
            <button key={r} className="gb-card text" onClick={() => p.open(r)}>
              <b>{r.replace(/^.*\//, "").replace(/\.txt$/i, "")}</b>
              <small className="muted">{r.replace(/^data\//i, "")}</small>
            </button>
          ))}
          {!list.length && <p className="muted">None yet.</p>}
        </div>
      </div>
    );
  }

  if (p.section === "sounds") {
    const m = p.music.filter((x) => x.toLowerCase().includes(f));
    const s = p.sounds.filter((x) => x.toLowerCase().includes(f));
    return (
      <div className="gb">
        {head()}
        <p className="muted">Add music by copying .ogg or .bor files into data/music; levels, scenes and menus can then pick them.</p>
        <h3>Music ({m.length})</h3>
        <ul className="gb-sounds">
          {m.map((r) => (
            <Sound key={r} rel={r} abs={p.absOf(r)} />
          ))}
        </ul>
        <h3>Sound effects ({s.length})</h3>
        <ul className="gb-sounds">
          {s.map((r) => (
            <Sound key={r} rel={r} abs={p.absOf(r)} />
          ))}
        </ul>
      </div>
    );
  }

  if (p.section === "scripts") {
    const list = p.scripts.filter((x) => x.rel.toLowerCase().includes(f));
    return (
      <div className="gb">
        {head(
          <button className="primary" onClick={p.newScript}>
            + New script
          </button>,
        )}
        <div className="gb-cards">
          {list.map((s) => (
            <button key={s.rel} className="gb-card text" onClick={() => p.open(s.rel)}>
              <b>{s.rel.replace(/^.*\//, "")}</b>
              <small className="muted">{s.uses}</small>
            </button>
          ))}
          {!list.length && <p className="muted">No scripts. Most games don't need any.</p>}
        </div>
      </div>
    );
  }

  if (p.section === "settings") {
    const have = SETTINGS_FILES.map((s) => ({ ...s, rel: p.files.find((x) => x.toLowerCase() === s.path) })).filter((s) => s.rel);
    return (
      <div className="gb">
        {head()}
        <div className="gb-cards">
          {have.map((s) => (
            <button key={s.path} className="gb-card text" onClick={() => p.open(s.rel!)}>
              <b>{s.title}</b>
              <small className="muted">{s.blurb}</small>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="gb">
      {head()}
      {p.filesPage}
    </div>
  );
}
