/** Right-hand panel: the selected frame's delay, offset, body box and attack box as numbers. */
import type { Anim, AttackBox, Box, Frame, FrameProp, FrameState } from "../core/entity";
import { newAttack } from "../core/entity";
import { NumField } from "./Fields";

interface Props {
  anim: Anim;
  frame: Frame;
  frameIndex: number;
  onSet: (prop: FrameProp, value: FrameState[FrameProp]) => void;
}

const ATTACK_TYPES = ["attack", "attack1", "attack2", "attack3", "attack4", "attack5", "blast", "shock", "burn", "freeze", "steal"];

export function Inspector({ anim, frame, frameIndex, onSet }: Props) {
  const s = frame.state;
  const locked = anim.advancedCollision;
  const own = (p: FrameProp) => (frame.propLines[p] !== undefined ? "set on this frame" : "inherited");

  const setBox = (prop: "bbox", b: Box, k: keyof Box, v: number) => onSet(prop, { ...b, [k]: v });
  const setAttack = (a: AttackBox, patch: Partial<AttackBox>) => onSet("attack", { ...a, ...patch });
  const setAttackArg = (a: AttackBox, i: number, v: number) => {
    const args = a.args.slice();
    while (args.length <= i) args.push("0");
    args[i] = String(v);
    onSet("attack", { ...a, args });
  };
  const isBlast = s.attack?.command === "blast";

  return (
    <div className="inspector">
      <h3>
        Frame {frameIndex + 1} <small>of {anim.frames.length}</small>
      </h3>
      <div className="path" title={frame.path}>
        {frame.path}
      </div>

      <section>
        <h4>
          Timing <small>{own("delay")}</small>
        </h4>
        <div className="row">
          <NumField label="Delay" value={s.delay} onCommit={(v) => onSet("delay", v)} />
          <span className="hint">{(s.delay / 100).toFixed(2)} s</span>
        </div>
      </section>

      <section>
        <h4>
          Anchor (offset) <small>{own("offset")}</small>
        </h4>
        <div className="row">
          <NumField label="X" value={s.offset.x} onCommit={(v) => onSet("offset", { ...s.offset, x: v })} />
          <NumField label="Y" value={s.offset.y} onCommit={(v) => onSet("offset", { ...s.offset, y: v })} />
        </div>
      </section>

      {locked && (
        <p className="warn">
          This animation uses the newer collision.* / attack.* commands. Edit its boxes in the Text view for now.
        </p>
      )}

      <section>
        <h4 className="body">
          Body box <small>{own("bbox")}</small>
        </h4>
        {s.bbox ? (
          <>
            <div className="row">
              {(["x", "y", "w", "h"] as const).map((k) => (
                <NumField key={k} label={k.toUpperCase()} value={s.bbox![k]} disabled={locked} onCommit={(v) => setBox("bbox", s.bbox!, k, v)} />
              ))}
            </div>
            <button disabled={locked} onClick={() => onSet("bbox", null)}>
              Remove body box
            </button>
          </>
        ) : (
          <p className="hint">None. Pick the Body box tool and drag on the sprite.</p>
        )}
      </section>

      <section>
        <h4 className="hit">
          Attack box <small>{own("attack")}</small>
        </h4>
        {s.attack ? (
          <>
            <div className="row">
              <label className="num-field">
                <span>Type</span>
                <select
                  disabled={locked}
                  value={s.attack.command.toLowerCase()}
                  onChange={(e) => setAttack(s.attack!, { command: e.target.value })}
                >
                  {[...new Set([...ATTACK_TYPES, s.attack.command.toLowerCase()])].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="row">
              {(["x", "y", "w", "h"] as const).map((k) => (
                <NumField key={k} label={k.toUpperCase()} value={s.attack![k]} disabled={locked} onCommit={(v) => setAttack(s.attack!, { [k]: v })} />
              ))}
            </div>
            <div className="row">
              <NumField label="Damage" value={parseInt(s.attack.args[4] ?? "0", 10) || 0} disabled={locked} onCommit={(v) => setAttackArg(s.attack!, 4, v)} />
              {!isBlast && (
                <NumField label="Knockdown" value={parseInt(s.attack.args[5] ?? "0", 10) || 0} disabled={locked} onCommit={(v) => setAttackArg(s.attack!, 5, v)} />
              )}
            </div>
            <p className="hint">Knockdown 0 just hurts; higher values knock the target down.</p>
            <button disabled={locked} onClick={() => onSet("attack", null)}>
              Remove attack box
            </button>
          </>
        ) : (
          <>
            <p className="hint">None. Pick the Attack box tool and drag on the sprite.</p>
            <button disabled={locked} onClick={() => onSet("attack", newAttack({ x: Math.max(0, s.offset.x), y: Math.max(0, s.offset.y - 60), w: 40, h: 20 }))}>
              Add attack box
            </button>
          </>
        )}
      </section>
    </div>
  );
}
