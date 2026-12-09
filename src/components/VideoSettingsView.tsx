/** data/video.txt editor: screen size and folder settings as choices instead of typed values. */
import { useMemo } from "react";
import { TextDoc } from "../core/text";
import * as V from "../core/video";

interface Props {
  rel: string;
  doc: TextDoc;
  onApply: (doc: TextDoc) => void;
  files: string[];
  /** Another video file that overrides or is overridden by this one. */
  other: { rel: string; active: boolean } | null;
  openText: (line: number) => void;
  openFile: (rel: string) => void;
}

export function VideoSettingsView(p: Props) {
  const s = useMemo(() => V.parseVideo(p.doc), [p.doc]);
  const choices = useMemo(() => V.pathChoices(p.files), [p.files]);
  const size = V.videoSize(s);
  const customKey = s.custom ? `${s.custom.w}x${s.custom.h}` : "";
  const customSizes = V.CUSTOM_SIZES.map(([w, h]) => `${w}x${h}`);
  if (s.custom && !s.invalid && !customSizes.includes(customKey)) customSizes.unshift(customKey);
  const isPc = /videopc\.txt$/i.test(p.rel);

  const setVideo = (v: string) => p.onApply(V.setCommand(p.doc, "video", v));
  const setPath = (cmd: V.PathCmd, v: string) => p.onApply(v === "" ? V.removeCommand(p.doc, cmd) : V.setCommand(p.doc, cmd, v));

  return (
    <div className="lo-view">
      <div className="tools">
        <b>Screen size</b>
        <span className="spacer" />
        <span className="hint">Pick a size. The engine keeps the last line it reads, so this edits that line.</span>
      </div>
      <div className="lo-scroll">
        {p.other && (
          <div className={"vs-note" + (p.other.active ? "" : " warn")}>
            {p.other.active ? (
              <>
                On Windows and Linux the engine reads{" "}
                <button className="link" onClick={() => p.openFile(p.other!.rel)}>
                  {p.other.rel}
                </button>{" "}
                instead of this file. This file is used on other systems (PSP, Wii, Android).
              </>
            ) : (
              <>
                This file replaces{" "}
                <button className="link" onClick={() => p.openFile(p.other!.rel)}>
                  {p.other.rel}
                </button>{" "}
                on Windows and Linux, so the size you pick here is what you'll see on PC.
              </>
            )}
          </div>
        )}
        {isPc && !p.other && <div className="vs-note">On Windows and Linux the engine reads this file instead of data/video.txt.</div>}

        <div className="lo-set">
          <div className="lo-set-head">
            <span className="lo-name">Resolution</span>
            <span className="hint">
              Game screen is {size.w}×{size.h}
              {s.video === null ? " (no video line, engine default)" : ""}.
            </span>
          </div>
          {s.invalid && (
            <div className="vs-note warn">
              <b>video {s.video}</b> isn't a valid mode: the engine stops with "Invalid video mode". Pick one below to fix it.
            </div>
          )}
          <div className="vs-grid">
            {V.VIDEO_MODES.map((m) => {
              const on = !s.custom && !s.invalid && s.mode?.value === m.value;
              return (
                <button key={m.value} className={"vs-card" + (on ? " on" : "")} onClick={() => setVideo(m.value)}>
                  <span className="vs-frame" style={{ aspectRatio: `${m.w} / ${m.h}`, width: Math.round(m.w / 8) }} />
                  <b>
                    {m.w}×{m.h}
                  </b>
                  <small>
                    Mode {m.value} · {m.name}
                  </small>
                  <small className="muted">{m.note}</small>
                </button>
              );
            })}
            <div className={"vs-card custom" + (s.custom && !s.invalid ? " on" : "")}>
              <b>Custom size</b>
              <select value={s.custom && !s.invalid ? customKey : ""} onChange={(e) => e.target.value && setVideo(e.target.value)}>
                <option value="">Choose…</option>
                {customSizes.map((k) => (
                  <option key={k} value={k}>
                    {k.replace("x", "×")}
                  </option>
                ))}
              </select>
              <small className="vs-flag">
                The engine calls this a debug video mode. HUD and select screen defaults are laid out for 320×240, so set their positions yourself.
              </small>
            </div>
          </div>
          <div className="vs-compat">
            <b>3.x mods:</b> 3.0 Build 6391 has the same seven modes and custom sizes. Older 3.x PSP builds numbered the modes differently (that's where
            comments like "0 = 480x240 Gameplay Mode Only" in the template video.txt come from), so those comments don't describe what 4.0 shows.
          </div>
        </div>

        <div className="lo-set">
          <div className="lo-set-head">
            <span className="lo-name">Other files and folders</span>
            <span className="hint">Leave on Default unless your mod keeps these somewhere else.</span>
          </div>
          <div className="vs-paths">
            {V.PATH_SETTINGS.map((ps) => {
              const cur = s.paths[ps.cmd]?.value ?? "";
              const list = ps.kind === "folder" ? choices.folders : choices.dataFiles;
              const opts = cur && !list.some((x) => x.toLowerCase() === cur.toLowerCase()) ? [cur, ...list] : list;
              const missing = cur && !list.some((x) => x.toLowerCase() === cur.toLowerCase());
              return (
                <label key={ps.cmd} className="vs-path">
                  <span>{ps.label}</span>
                  <select value={opts.find((x) => x.toLowerCase() === cur.toLowerCase()) ?? ""} onChange={(e) => setPath(ps.cmd, e.target.value)}>
                    <option value="">Default ({ps.kind === "file" ? "data/" : ""}{ps.def})</option>
                    {opts.map((o) => (
                      <option key={o} value={o}>
                        {ps.kind === "file" ? "data/" : ""}
                        {o}
                        {o === cur && missing ? " (not found)" : ""}
                      </option>
                    ))}
                  </select>
                  <small className="muted">
                    {ps.help}
                    {missing ? " The current value doesn't match anything in the mod." : ""}
                    {ps.kind === "file" && cur ? " The editor still reads data/" + ps.def + " for its own views." : ""}
                  </small>
                </label>
              );
            })}
          </div>
        </div>

        {(s.ignored.length > 0 || s.unknown.length > 0) && (
          <div className="lo-set">
            <div className="lo-set-head">
              <span className="lo-name">Lines the engine skips</span>
            </div>
            <div className="vs-paths">
              {s.ignored.map((g) => (
                <div key={g.line} className="vs-skip">
                  <button className="link" onClick={() => p.openText(g.line + 1)}>
                    Line {g.line + 1}: {g.cmd} {g.args.join(" ")}
                  </button>
                  <small className="muted">
                    {g.cmd === "colourdepth"
                      ? "Ignored by 4.0 and 3.0 Build 6391, which always draw in 32-bit colour. Only very old 3.x builds used it."
                      : "Read but ignored by 4.0 and 3.0 Build 6391."}
                  </small>
                  <button onClick={() => p.onApply(V.removeCommand(p.doc, g.cmd))}>Remove</button>
                </div>
              ))}
              {s.unknown.map((u) => (
                <div key={u.line} className="vs-skip">
                  <button className="link" onClick={() => p.openText(u.line + 1)}>
                    Line {u.line + 1}: {u.cmd}
                  </button>
                  <small className="muted">Not a video.txt command. The engine logs "Command not understood" and skips it.</small>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
