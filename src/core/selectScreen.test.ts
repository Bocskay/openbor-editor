import { describe, it, expect } from "vitest";
import { parseText, serialize } from "./text";
import { parseModels } from "./models";
import { parseLevelOrder } from "./levelOrder";
import { parseSelect } from "./scene";
import { parseEntity } from "./entity";
import * as S from "./selectScreen";

const screen = { w: 320, h: 240 };

describe("select screen layout", () => {
  it("uses the engine's default positions when p1smenu is missing", () => {
    const lay = S.selectLayout(parseText("set A\nfile data/levels/a.txt\n"), null, screen, 2);
    expect(lay.slots[0]).toMatchObject({ x: 83, z: 230, readyX: 67, readyY: 225, custom: false, facing: "right" });
    expect(lay.slots[1]).toMatchObject({ x: 238, z: 230, facing: "left" });
    // 4 players: (111 - 56) + i * (320 - 41) / 4
    expect(S.defaultSmenu(1, 4, { h: 0, v: 0 }).slice(0, 2)).toEqual([55 + 69, 230]);
    // Name text follows the life bar and icon.
    expect(lay.slots[0].name).toEqual([21, 2]);
    expect(lay.slots[0].hero).toEqual([21, 12]);
    expect(lay.slots[1].name).toEqual([201, 2]);
  });

  it("reads p{n}smenu, p{n}namej and spdirection, and flags ignored lines", () => {
    const lv = parseText("p1smenu 50 200 40 190\np2smenu 250 200 240 190\np1namej 1 2 3 4 5 6 1\nset A\n");
    const models = parseModels(parseText("spdirection left 1 0 right\nload a data/chars/a.txt\n"));
    const lay = S.selectLayout(lv, models, screen, 2);
    expect(lay.slots[0]).toMatchObject({ x: 50, z: 200, readyX: 40, readyY: 190, custom: true, facing: "left", name: [1, 2], hero: [3, 4], start: [5, 6], font: 1 });
    expect(lay.slots[1].facing).toBe("right");
    expect(lay.slots[2].facing).toBe("left");
    const ignored = S.selectLayout(parseText("p2smenu 1 2 3 4\n"), null, screen, 2);
    expect(ignored.ignoredSmenu).toEqual([1]);
  });

  it("writes every slot when moving one off the defaults", () => {
    const lv = parseText("lives 3\r\nset A\r\nfile data/levels/a.txt\r\n");
    const lay = S.selectLayout(lv, null, screen, 2);
    const out = serialize(S.setSlotPos(lv, lay, 1, { x: 200 }, 2));
    expect(out).toBe("lives 3\r\np1smenu 83 230 67 225\r\np2smenu 200 230 222 225\r\nset A\r\nfile data/levels/a.txt\r\n");
  });

  it("writes spdirection as numbers", () => {
    const doc = parseText("load a data/chars/a.txt\n");
    const models = parseModels(doc);
    const lay = S.selectLayout(null, models, screen, 2);
    expect(serialize(S.setFacing(doc, models, lay, 0, "left"))).toBe("spdirection\t0 0 1 0\nload a data/chars/a.txt\n");
    const words = parseText("spdirection left right\n");
    expect(serialize(S.numericSpdirection(words, parseModels(words)))).toBe("spdirection 0 1\n");
  });
});

describe("game mode rules", () => {
  const src = "maxplayers 3\nset Arcade\nnosame 1 0\nfile data/levels/a.txt\nset Versus\nskipselect\nselect data/select2.txt\nfile data/levels/b.txt\nset Story\nskipselect ryu\nfile data/levels/c.txt\n";
  it("reads players, nosame and what each mode starts with", () => {
    const m = S.modeRules(parseLevelOrder(parseText(src)));
    expect(m.map((x) => x.maxPlayers)).toEqual([3, 3, 3]);
    expect(m[0]).toMatchObject({ noSameChar: true, noSameColour: false, start: { kind: "default" } });
    expect(m[1].start).toEqual({ kind: "custom", file: "data/select2.txt" });
    expect(m[2].start).toEqual({ kind: "skipped", names: ["ryu"] });
  });

  it("switches a mode between the default and a select file", () => {
    let doc = parseText(src);
    let lo = parseLevelOrder(doc);
    doc = S.setStartScreen(doc, lo, S.modeRules(lo)[0], "data/select1.txt");
    expect(serialize(doc)).toContain("set Arcade\nnosame 1 0\nskipselect\nselect data/select1.txt\nfile data/levels/a.txt");
    lo = parseLevelOrder(doc);
    expect(S.modeRules(lo)[0].start).toEqual({ kind: "custom", file: "data/select1.txt" });
    doc = S.setStartScreen(doc, lo, S.modeRules(lo)[1], null);
    expect(serialize(doc)).toContain("set Versus\nfile data/levels/b.txt");
  });

  it("sets nosame and maxplayers in a set", () => {
    const doc = parseText("set A\nsingle\nfile data/levels/a.txt\n");
    const set = parseLevelOrder(doc).sets[0];
    expect(serialize(S.setMaxPlayers(doc, set, 2))).toBe("set A\nmaxplayers\t2\nfile data/levels/a.txt\n");
    expect(serialize(S.setNoSame(doc, set, true, true))).toBe("set A\nnosame\t1 1\nsingle\nfile data/levels/a.txt\n");
  });
});

describe("characters and checks", () => {
  const modelsDoc = parseText("load ryu data/chars/ryu.txt\nknow ken data/chars/ken.txt\nload goon data/chars/goon.txt\nload boss data/chars/boss.txt\n");
  const models = parseModels(modelsDoc);
  const ent = (t: string) => parseEntity(parseText(t));
  const chars = [
    S.selectChar(models.entries[0], "data/chars/ryu.txt", ent("name ryu\ntype player\nicon data/chars/ryu/icon.gif\nanim waiting\nframe data/chars/ryu/w1.gif\nanim selectin\nframe data/chars/ryu/s.gif\n")),
    S.selectChar(models.entries[1], "data/chars/ken.txt", ent("name ken\ntype player\nanim idle\noffset 10 20\nframe data/chars/ken/i.gif\n")),
    S.selectChar(models.entries[2], "data/chars/goon.txt", ent("name goon\ntype enemy\n")),
    S.selectChar(models.entries[3], "data/chars/boss.txt", ent("name boss\ntype player\nsecret 1 0\n")),
  ];

  it("reads what the select screen needs from an entity", () => {
    expect(chars[0]).toMatchObject({ icon: "data/chars/ryu/icon.gif", hasWaiting: true, hasSelectIn: true, pose: { anim: "waiting" } });
    expect(chars[1].pose).toEqual({ path: "data/chars/ken/i.gif", offset: { x: 10, y: 20 }, anim: "idle" });
    expect(chars[3].secret).toBe(true);
  });

  it("works out who can be picked", () => {
    expect(S.roster(chars, null, null).map((c) => c.name)).toEqual(["ryu"]);
    expect(S.roster(chars, null, { ifcomplete: true }).map((c) => c.name)).toEqual(["ryu", "boss"]);
    const sel = parseSelect(parseText("load ken 1\nallowselect ken\n"));
    expect(S.roster(chars, sel, null).map((c) => c.name)).toEqual(["ken"]);
  });

  it("finds problems the engine would stop on, and 3.x differences", () => {
    const selDoc = parseText("allowselect ryu\nallowselect ken zed\nload ken 1\n");
    const sel = parseSelect(selDoc);
    const lv = parseText("noshare 0\nset A\nfile data/levels/a.txt\n");
    const lo = parseLevelOrder(lv);
    const issues = S.selectIssues({
      sel,
      selDoc,
      chars,
      models,
      levels: lv,
      layout: S.selectLayout(lv, models, screen, 2),
      modes: S.modeRules(lo),
      exists: () => true,
      defaultBg: true,
      unlockBg: false,
    });
    const fixes = issues.map((i) => i.fix).filter(Boolean);
    expect(fixes).toEqual(expect.arrayContaining(["merge-allow", "move-loads", "noshare-off"]));
    expect(issues.some((i) => i.severity === "error" && i.message.includes('"zed"'))).toBe(true);
    expect(issues.some((i) => i.engine === "3.x" && i.message.includes("selectin"))).toBe(true);
    expect(issues.some((i) => i.message.includes("boss is secret"))).toBe(true);

    const merged = S.mergeAllow(selDoc, sel);
    expect(serialize(merged)).toBe("allowselect ryu ken zed\nload ken 1\n");
    expect(serialize(S.moveLoadsFirst(merged, parseSelect(merged)))).toBe("load ken 1\nallowselect ryu ken zed\n");
  });
});
