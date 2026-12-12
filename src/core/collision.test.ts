import { describe, it, expect } from "vitest";
import { parseText, serialize, TextDoc } from "./text";
import { parseEntity, setFrameProp, setFrameBox, newAttack, Entity, FrameState } from "./entity";
import { slotOf } from "./collision";
import { assignFrame } from "./animOps";

const doc = (...lines: string[]) => parseText(lines.join("\n") + "\n");
const text = (d: TextDoc) => serialize(d).trimEnd().split("\n");

/** Boxes of every frame, for "nothing else changed" checks. */
function boxes(e: Entity, a: number) {
  return e.anims[a].frames.map((f) =>
    (f.state.slots ?? []).filter((s) => s.box).map((s) => `${s.kind}${s.index}:${s.values.x},${s.values.y},${s.values.w},${s.values.h},${s.values.damage},${s.values.knockdown}`).join(" "),
  );
}

const PROPERTY = doc(
  "name\tterry",
  "anim\tattack1",
  "\tdelay\t5",
  "\toffset\t80 160",
  "\tbbox.position.x 56",
  "\tbbox.position.y 60",
  "\tbbox.size.x 37",
  "\tbbox.size.y 105",
  "\tframe\tdata/a0.png",
  "\tattack.position.x 90",
  "\tattack.position.y 70",
  "\tattack.size.x 30",
  "\tattack.size.y 15",
  "\tattack.damage.force 8",
  "\tattack.reaction.pause.time 6",
  "\tframe\tdata/a1.png",
  "\tframe\tdata/a2.png",
  "\tattack.size.x 0",
  "\tattack.size.y 0",
  "\tattack.position.x 0",
  "\tattack.position.y 0",
  "\tframe\tdata/a3.png",
);

describe("4.0 collision properties: reading", () => {
  it("reads property-style boxes the way the engine does", () => {
    const a = parseEntity(PROPERTY).anims[0];
    expect(a.advancedCollision).toBe(true);
    expect(a.frames[0].state.bbox).toEqual({ x: 56, y: 60, w: 37, h: 105 });
    expect(a.frames[0].state.attack).toBeNull();
    expect(a.frames[1].state.attack).toMatchObject({ x: 90, y: 70, w: 30, h: 15, style: "property" });
    expect(a.frames[1].state.attack!.args.slice(4, 6)).toEqual(["8", "0"]);
    // Carries over, then all zeros means no box.
    expect(a.frames[2].state.attack).toMatchObject({ x: 90, w: 30 });
    expect(a.frames[3].state.attack).toBeNull();
    expect(a.frames[3].state.bbox).toEqual({ x: 56, y: 60, w: 37, h: 105 });
  });

  it("keeps slots apart with collision.index, and legacy lines write to the current slot", () => {
    const e = parseEntity(
      doc(
        "anim\tattack2",
        "\tattack.coordinates 10 20 30 40 0 0",
        "\tcollision.index 1",
        "\tattack 50 60 10 10 7 1",
        "\tframe\ta.png",
        "\tattack.position.x 55",
        "\tframe\tb.png",
      ),
    );
    const [f0, f1] = e.anims[0].frames;
    expect(f0.state.attack).toMatchObject({ x: 10, y: 20, w: 30, h: 40, style: "coordinates" });
    expect(slotOf(f0.state.slots, "attack", 1)?.box).toEqual({ x: 50, y: 60, w: 10, h: 10 });
    expect(slotOf(f0.state.slots, "attack", 1)?.values.damage).toBe(7);
    // The index stays 1, so this moves slot 1 only.
    expect(slotOf(f1.state.slots, "attack", 1)?.box?.x).toBe(55);
    expect(f1.state.attack?.x).toBe(10);
  });

  it("resets slots and the index at each anim", () => {
    const e = parseEntity(doc("anim\ta", "\tcollision.index 2", "\tattack.coordinates 1 1 5 5 0 0", "\tframe\ta.png", "anim\tb", "\tattack.size.x 4", "\tframe\tb.png"));
    expect(slotOf(e.anims[0].frames[0].state.slots, "attack", 2)?.box).toBeTruthy();
    const b = e.anims[1].frames[0].state;
    expect(slotOf(b.slots, "attack", 2)).toBeUndefined();
    expect(slotOf(b.slots, "attack", 0)?.values.w).toBe(4);
  });

  it("leaves animations without the new commands on the legacy path", () => {
    const a = parseEntity(doc("anim\tidle", "\tbbox\t1 2 3 4", "\tframe\ta.png")).anims[0];
    expect(a.advancedCollision).toBe(false);
    expect(a.frames[0].state.slots).toBeUndefined();
    expect(a.frames[0].propLines.bbox).toBe(1);
  });
});

describe("4.0 collision properties: editing", () => {
  it("rewrites the frame's own property lines in place", () => {
    const e = parseEntity(PROPERTY);
    const out = setFrameProp(PROPERTY, e, 0, 1, "attack", { ...e.anims[0].frames[1].state.attack!, x: 95, w: 33 });
    const want = text(PROPERTY).map((l) => (l === "\tattack.position.x 90" ? "\tattack.position.x 95" : l === "\tattack.size.x 30" ? "\tattack.size.x 33" : l));
    // Frame 3 inherited the old values, so it gets its own lines keeping them.
    want.splice(want.indexOf("\tframe\tdata/a1.png") + 1, 0, "\tattack.position.x 90", "\tattack.size.x 30");
    expect(text(out)).toEqual(want);
  });

  it("inserts property lines on an inheriting frame and keeps the next frame as it was", () => {
    const e = parseEntity(PROPERTY);
    const before = boxes(e, 0);
    const out = setFrameProp(PROPERTY, e, 0, 1, "bbox", { x: 60, y: 60, w: 37, h: 105 });
    const lines = text(out);
    // Frame 2's region gets only the changed value; frame 3 keeps 56 with its own line.
    const f1 = lines.indexOf("\tframe\tdata/a1.png");
    expect(lines[f1 - 1]).toBe("\tbbox.position.x 60");
    const f2 = lines.indexOf("\tframe\tdata/a2.png");
    expect(lines.slice(f1 + 1, f2)).toEqual(["\tbbox.position.x 56"]);
    const after = boxes(parseEntity(out), 0);
    expect(after[1]).not.toBe(before[1]);
    expect([after[0], after[2], after[3]]).toEqual([before[0], before[2], before[3]]);
  });

  it("uses the coordinates style when the animation does", () => {
    const d = doc("anim\ta", "\tbbox.coordinates 1 2 3 4 5 6", "\tframe\ta.png", "\tframe\tb.png");
    const out = setFrameProp(d, parseEntity(d), 0, 1, "bbox", { x: 9, y: 2, w: 3, h: 4 });
    expect(text(out)).toEqual(["anim\ta", "\tbbox.coordinates 1 2 3 4 5 6", "\tframe\ta.png", "\tbbox.coordinates 9 2 3 4 5 6", "\tframe\tb.png"]);
  });

  it("adds a new attack box in the animation's style with its damage", () => {
    const e = parseEntity(PROPERTY);
    const out = setFrameProp(PROPERTY, e, 0, 0, "attack", newAttack({ x: 1, y: 2, w: 3, h: 4 }));
    const lines = text(out);
    const f0 = lines.indexOf("\tframe\tdata/a0.png");
    expect(lines.slice(f0 - 5, f0)).toEqual([
      "\tattack.position.x 1",
      "\tattack.position.y 2",
      "\tattack.size.x 3",
      "\tattack.size.y 4",
      "\tattack.damage.force 10",
    ]);
    const a = parseEntity(out).anims[0];
    expect(a.frames[0].state.attack).toMatchObject({ x: 1, y: 2, w: 3, h: 4 });
    // Frame 2 sets its own box and damage, so it keeps them.
    expect(a.frames[1].state.attack).toMatchObject({ x: 90, y: 70, w: 30, h: 15 });
    expect(a.frames[1].state.attack!.args[4]).toBe("8");
  });

  it("removes a box by zeroing it", () => {
    const e = parseEntity(PROPERTY);
    const out = setFrameProp(PROPERTY, e, 0, 1, "attack", null);
    const a = parseEntity(out).anims[0];
    expect(a.frames[1].state.attack).toBeNull();
    expect(a.frames[2].state.attack).toMatchObject({ x: 90, y: 70, w: 30, h: 15 });
  });

  it("edits damage and knockdown through attack.damage.force / attack.reaction.fall.force", () => {
    const e = parseEntity(PROPERTY);
    const at = e.anims[0].frames[1].state.attack!;
    const args = at.args.slice();
    args[4] = "12";
    args[5] = "1";
    const out = setFrameProp(PROPERTY, e, 0, 1, "attack", { ...at, args });
    const lines = text(out);
    expect(lines).toContain("\tattack.damage.force 12");
    const f1 = lines.indexOf("\tframe\tdata/a1.png");
    expect(lines[f1 - 1]).toBe("\tattack.reaction.fall.force 1");
    // Frame 3 inherited knockdown 0, so it gets its own line keeping it.
    const f2 = lines.indexOf("\tframe\tdata/a2.png");
    expect(lines.slice(f1 + 1, f2)).toEqual(["\tattack.damage.force 8", "\tattack.reaction.fall.force 0"]);
  });

  it("edits another slot, switching collision.index around inserted lines", () => {
    const d = doc(
      "anim\tattack2",
      "\tattack.coordinates 10 20 30 40 0 0",
      "\tcollision.index 1",
      "\tattack.coordinates 50 60 10 10 0 0",
      "\tcollision.index 0",
      "\tframe\ta.png",
      "\tframe\tb.png",
    );
    const e = parseEntity(d);
    const out = setFrameBox(d, e, 0, 1, "attack", 1, { x: 70, y: 60, w: 10, h: 10 });
    expect(text(out).slice(6)).toEqual(["\tcollision.index 1", "\tattack.coordinates 70 60 10 10 0 0", "\tcollision.index 0", "\tframe\tb.png"]);
    const f = parseEntity(out).anims[0].frames;
    expect(slotOf(f[1].state.slots, "attack", 1)?.box?.x).toBe(70);
    expect(slotOf(f[0].state.slots, "attack", 1)?.box?.x).toBe(50);
    expect(f[1].state.attack?.x).toBe(10);
    // Rewriting a slot-1 line that the frame owns needs no index lines.
    const again = setFrameBox(d, e, 0, 0, "attack", 1, { x: 51, y: 60, w: 10, h: 10 });
    expect(text(again)[3]).toBe("\tattack.coordinates 51 60 10 10 0 0");
  });

  it("changes a legacy attack type inside an animation that uses the new properties", () => {
    const d = doc("anim\ta", "\tattack.damage.recursive.time 100", "\tattack3 1 2 3 4 5 1", "\tframe\ta.png", "\tframe\tb.png");
    const e = parseEntity(d);
    const out = setFrameProp(d, e, 0, 0, "attack", { ...e.anims[0].frames[0].state.attack!, command: "attack2" });
    expect(text(out)).toEqual(["anim\ta", "\tattack.damage.recursive.time 100", "\tattack2 1 2 3 4 5 1", "\tframe\ta.png", "\tattack3 1 2 3 4 5 1", "\tframe\tb.png"]);
  });

  it("changes only the edited frame, on every frame and slot", () => {
    const d = doc(
      "anim\tmix",
      "\tbbox.position.x 5",
      "\tbbox.position.y 6",
      "\tbbox.size.x 20",
      "\tbbox.size.y 30",
      "\tframe\ta.png",
      "\tcollision.index 1",
      "\tattack.coordinates 1 2 3 4 0 0",
      "\tattack.damage.force 3",
      "\tframe\tb.png",
      "\tbbox.size.x 22",
      "\tframe\tc.png",
      "\tcollision.index 0",
      "\tattack 9 9 9 9 9 0",
      "\tframe\td.png",
      "\tframe\te.png",
    );
    const e = parseEntity(d);
    const before = boxes(e, 0);
    for (let fi = 0; fi < 5; fi++) {
      for (const [prop, idx] of [["bbox", 0], ["attack", 0], ["attack", 1], ["bbox", 1]] as const) {
        const out = setFrameBox(d, e, 0, fi, prop, idx, { x: 40, y: 41, w: 42, h: 43 });
        const after = boxes(parseEntity(out), 0);
        after.forEach((b, i) => {
          if (i !== fi) expect(b, `frame ${fi} ${prop}${idx}: frame ${i}`).toBe(before[i]);
        });
        const s = slotOf(parseEntity(out).anims[0].frames[fi].state.slots, prop === "bbox" ? "body" : "attack", idx);
        expect(s?.box).toEqual({ x: 40, y: 41, w: 42, h: 43 });
      }
    }
  });

  it("moves frames with all their slots", () => {
    const d = doc(
      "anim\ta",
      "\tattack.coordinates 1 1 5 5 0 0",
      "\tframe\ta.png",
      "\tcollision.index 1",
      "\tattack.coordinates 2 2 6 6 0 0",
      "\tcollision.index 0",
      "\tattack.size.x 0",
      "\tattack.size.y 0",
      "\tattack.position.x 0",
      "\tattack.position.y 0",
      "\tframe\tb.png",
    );
    const e = parseEntity(d);
    const [s0, s1] = e.anims[0].frames.map((f) => ({ path: f.path, state: f.state as FrameState }));
    let out = assignFrame(d, 0, 0, s1);
    out = assignFrame(out, 0, 1, s0);
    const f = parseEntity(out).anims[0].frames;
    expect(f[0].path).toBe("b.png");
    expect(f[0].state.attack).toBeNull();
    expect(slotOf(f[0].state.slots, "attack", 1)?.box).toEqual({ x: 2, y: 2, w: 6, h: 6 });
    expect(f[1].state.attack).toMatchObject({ x: 1, y: 1, w: 5, h: 5 });
    expect(slotOf(f[1].state.slots, "attack", 1)?.box ?? null).toBeNull();
  });
});

describe("4.0 collision properties: switching off", () => {
  it("keeps the property style after a legacy `attack 0`", () => {
    const d = doc(
      "anim\ta",
      "\tattack.position.x 9",
      "\tattack.position.y 9",
      "\tattack.size.x 9",
      "\tattack.size.y 9",
      "\tframe\ta.png",
      "\tattack 0",
      "\tframe\tb.png",
      "\tframe\tc.png",
    );
    const e = parseEntity(d);
    expect(e.anims[0].frames[1].state.attack).toBeNull();
    const out = setFrameProp(d, e, 0, 2, "attack", { x: 1, y: 2, w: 3, h: 4, command: "attack", args: ["1", "2", "3", "4", "0", "0"] });
    expect(text(out).slice(8, 12)).toEqual(["\tattack.position.x 1", "\tattack.position.y 2", "\tattack.size.x 3", "\tattack.size.y 4"]);
  });
});
