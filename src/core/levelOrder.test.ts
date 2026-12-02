import { describe, it, expect } from "vitest";
import { parseText, serialize } from "./text";
import { parseLevelOrder, addStage, addStep, moveStep, removeStep, setOption, addSet, zAt, newStageText } from "./levelOrder";

const SRC = "set\tA\r\nz\t176 244 160\r\nfile\tdata/levels/s1.txt\r\nscene\tdata/scenes/x.txt\r\nz\t162 244 160\r\nfile\tdata/levels/s2.txt\r\n\r\nset\tB\r\nlives\t5\r\nz 160 232 160\r\nfile\tdata/levels/t.txt\r\n";

describe("levels.txt", () => {
  const doc = parseText(SRC);
  const lo = parseLevelOrder(doc);
  const L = (d: typeof doc) => serialize(d).split("\r\n");

  it("reads sets, options and steps", () => {
    expect(lo.sets.map((s) => s.name)).toEqual(["A", "B"]);
    expect(lo.sets[1].options.map((o) => o.command)).toEqual(["lives"]);
    expect(lo.sets[0].steps.map((s) => s.kind)).toEqual(["z", "file", "scene", "z", "file"]);
    expect(zAt(lo.sets[0], 2)).toEqual([176, 244, 160]);
  });
  it("adds stages at the end of the set, with z only when it changes", () => {
    expect(L(addStage(doc, lo.sets[0], "data/levels/s3.txt", [162, 244, 160])).slice(5, 8)).toEqual(["file\tdata/levels/s2.txt", "file\tdata/levels/s3.txt", ""]);
    expect(L(addStage(doc, lo.sets[0], "data/levels/s3.txt", [150, 230, 160])).slice(6, 8)).toEqual(["z\t150 230 160", "file\tdata/levels/s3.txt"]);
    expect(L(addStep(doc, lo.sets[1], "scene", "data/scenes/end.txt")).slice(-2)).toEqual(["scene data/scenes/end.txt", ""]);
  });
  it("moves a stage together with its z line", () => {
    const out = L(moveStep(doc, lo.sets[0], 4, -1));
    expect(out.slice(1, 6)).toEqual(["z\t176 244 160", "file\tdata/levels/s1.txt", "z\t162 244 160", "file\tdata/levels/s2.txt", "scene\tdata/scenes/x.txt"]);
    expect(L(removeStep(doc, lo.sets[0].steps[2]))).not.toContain("scene\tdata/scenes/x.txt");
  });
  it("edits options and sets", () => {
    expect(L(setOption(doc, lo.sets[1], "lives", "3"))[8]).toBe("lives\t3");
    expect(L(setOption(doc, lo.sets[0], "credits", "2"))[1]).toBe("credits\t2");
    expect(parseLevelOrder(addSet(doc, "Arcade")).sets.map((s) => s.name)).toEqual(["A", "B", "Arcade"]);
    expect(newStageText({ panel: "data/bgs/p.gif", repeat: 3 })).toContain("order\t\taaa");
  });
});
