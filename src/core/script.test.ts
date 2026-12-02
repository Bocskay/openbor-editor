import { describe, it, expect } from "vitest";
import { parseText, serialize } from "./text";
import { parseEntity } from "./entity";
import { findIncludes, parseScriptErrors, scriptStub, findHook, setEntityHook, setLevelHook, hooksFor, SCRIPT_API } from "./script";

describe("scripts", () => {
  it("knows the engine API", () => {
    expect(SCRIPT_API.functions).toContain("getentityproperty");
    expect(SCRIPT_API.constants).toContain("ANI_IDLE");
    expect(hooksFor("global").map((h) => h.name)).toContain("update.c");
  });
  it("writes starter code with the hook's local variables", () => {
    const s = scriptStub(findHook("entity", "didhitscript")!, "\n");
    expect(s).toContain("void main()");
    expect(s).toContain('void damagetaker = getlocalvar("damagetaker");');
    expect(scriptStub(findHook("entity", "animationscript")!, "\n")).not.toContain("void main");
  });
  it("adds or replaces hook lines", () => {
    const doc = parseText("name\tHero\r\ntype\tplayer\r\nhealth\t100\r\n\r\nanim idle\r\n\tframe x.gif\r\n");
    const out = setEntityHook(doc, parseEntity(doc), "onspawnscript", "data/scripts/hero_spawn.c");
    expect(serialize(out).split("\r\n")[3]).toBe("onspawnscript\tdata/scripts/hero_spawn.c");
    const again = setEntityHook(out, parseEntity(out), "onspawnscript", "data/scripts/b.c");
    expect(serialize(again).split("\r\n")[3]).toBe("onspawnscript\tdata/scripts/b.c");
    const lv = parseText("music\tdata/music/a.bor\r\npanel\tp.gif\r\nspawn\tX\r\nat\t0\r\n");
    expect(serialize(setLevelHook(lv, "levelscript", "data/scripts/l.c")).split("\r\n")[2]).toBe("levelscript\tdata/scripts/l.c");
  });
  it("finds includes and script errors", () => {
    expect(findIncludes('#include "data/scripts/lib.h"\n  #import "data/scripts/x.c"\nint a;')).toEqual([
      { line: 0, path: "data/scripts/lib.h", start: 10, end: 28 },
      { line: 1, path: "data/scripts/x.c", start: 11, end: 27 },
    ]);
    expect(parseScriptErrors("x\nScript error: data/scripts/mp.c, line 12: Invalid syntax : 'foo' (in production 'postfix_expr2')\n")).toEqual([
      { file: "data/scripts/mp.c", line: 12, message: "Invalid syntax : 'foo'", severity: "error" },
    ]);
  });
});
