/** Right-hand panel: the selected frame's delay, offset, body box and attack box as numbers. */
import type { Anim, AttackBox, Box, Frame, FrameProp, FrameState } from "../core/entity";
import { newAttack, attackOfSlot, bodyOfSlot } from "../core/entity";
import { slotIndexes, slotOf } from "../core/collision";
import { NumField } from "./Fields";

interface Props {
  anim: Anim;
  frame: Frame;
  frameIndex: number;
  onSet: (prop: FrameProp, value: FrameState[FrameProp]) => void;
  /** collision.index slot being edited (animations using the 4.0 collision properties). */
  slot: number;
  onSlot: (slot: number) => void;
  /** Set a box of the selected slot. */
  onBox: (prop: "bbox" | "attack", value: Box | AttackBox | null) => void;
}

const ATTACK_TYPES = ["attack", "attack1", "attack2", "attack3", "attack4", "attack5", "blast", "shock", "burn", "freeze", "steal"];

export function Inspector({ anim, frame, frameIndex, onSet, slot, onSlot, onBox }: Props) {
  const adv = anim.advancedCollision;
  const st = frame.state;
  // The boxes shown are the selected slot's (slot 0 is st.bbox / st.attack).
  const s = { ...st, bbox: adv ? bodyOfSlot(st.slots, slot) : st.bbox, attack: adv ? attackOfSlot(st.slots, slot) : st.attack };
  const own = (p: FrameProp) => {
    if (adv && (p === "bbox" || p === "attack")) return slotOf(st.slots, p === "bbox" ? "body" : "attack", slot)?.own ? "set on this frame" : "inherited";
    return frame.propLines[p] !== undefined ? "set on this frame" : "inherited";
  };
  const slots = adv ? slotIndexes(anim) : [0];
  if (adv && !slots.includes(slot)) slots.push(slot);

  const setBox = (prop: "bbox", b: Box, k: keyof Box, v: number) => onBox(prop, { ...b, [k]: v });
  const setAttack = (a: AttackBox, patch: Partial<AttackBox>) => onBox("attack", { ...a, ...patch });
  const setAttackArg = (a: AttackBox, i: number, v: number) => {
    const args = a.args.slice();
    while (args.length <= i) args.push("0");
    args[i] = String(v);
    onBox("attack", { ...a, args });
  };
  const isBlast = s.attack?.command === "blast";
  // The attack type is the command word, so it only applies to legacy attack lines.
  const typed = !s.attack?.style || s.attack.style === "legacy";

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

      {adv && (
        <section>
          <h4>
            Collision slot <small>collision.index</small>
          </h4>
          <div className="seg small slot-picker">
            {[...new Set(slots)].sort((a, b) => a - b).map((i) => (
              <button key={i} className={i === slot ? "on" : ""} onClick={() => onSlot(i)} title={`Edit the boxes in slot ${i}`}>
                {i}
              </button>
            ))}
            <button onClick={() => onSlot(Math.max(...slots) + 1)} title="Add boxes in a new slot (another hit or body box on the same frame)">
              +
            </button>
          </div>
          <p className="warn">
            This animation uses OpenBOR 4.0 collision properties (attack.*, bbox.*, collision.index). Edits keep that style. 3.x engines don't
            read these lines, so its boxes won't work there.
          </p>
        </section>
      )}

      <section>
        <h4 className="body">
          Body box <small>{own("bbox")}</small>
        </h4>
        {s.bbox ? (
          <>
            <div className="row">
              {(["x", "y", "w", "h"] as const).map((k) => (
                <NumField key={k} label={k.toUpperCase()} value={s.bbox![k]} onCommit={(v) => setBox("bbox", s.bbox!, k, v)} />
              ))}
            </div>
            <button onClick={() => onBox("bbox", null)}>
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
            {typed && (
              <div className="row">
                <label className="num-field">
                  <span>Type</span>
                  <select value={s.attack.command.toLowerCase()} onChange={(e) => setAttack(s.attack!, { command: e.target.value })}>
                    {[...new Set([...ATTACK_TYPES, s.attack.command.toLowerCase()])].map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="row">
              {(["x", "y", "w", "h"] as const).map((k) => (
                <NumField key={k} label={k.toUpperCase()} value={s.attack![k]} onCommit={(v) => setAttack(s.attack!, { [k]: v })} />
              ))}
            </div>
            <div className="row">
              <NumField label="Damage" value={parseInt(s.attack.args[4] ?? "0", 10) || 0} onCommit={(v) => setAttackArg(s.attack!, 4, v)} />
              {!isBlast && (
                <NumField label="Knockdown" value={parseInt(s.attack.args[5] ?? "0", 10) || 0} onCommit={(v) => setAttackArg(s.attack!, 5, v)} />
              )}
            </div>
            <p className="hint">Knockdown 0 just hurts; higher values knock the target down.</p>
            {!typed && <p className="hint">Saved as attack.damage.force and attack.reaction.fall.force. Other attack.* settings stay as they are (edit them in Text view).</p>}
            <button onClick={() => onBox("attack", null)}>
              Remove attack box
            </button>
          </>
        ) : (
          <>
            <p className="hint">None. Pick the Attack box tool and drag on the sprite.</p>
            <button onClick={() => onBox("attack", newAttack({ x: Math.max(0, s.offset.x), y: Math.max(0, s.offset.y - 60), w: 40, h: 20 }))}>
              Add attack box
            </button>
          </>
        )}
      </section>
    </div>
  );
}
