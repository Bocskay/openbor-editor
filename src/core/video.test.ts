import { describe, it, expect } from "vitest";
import { parseText, serialize } from "./text";
import { parseVideo, setCommand, removeCommand, videoSize, pathChoices } from "./video";
import { screenSize } from "./level";

const SAMPLE = "# header\r\nvideo   0\r\nscenes   data/scenes/\r\nlevels   levels.txt\r\nColourDepth 16bit\r\n";

describe("video.txt", () => {
  it("reads modes, custom sizes and invalid values like the engine", () => {
    expect(videoSize(parseVideo(parseText("video 6\n")))).toEqual({ w: 960, h: 540 });
    expect(videoSize(parseVideo(parseText("video 480x272\n")))).toEqual({ w: 480, h: 272 });
    expect(parseVideo(parseText("video 480x272\n")).custom).toEqual({ w: 480, h: 272 });
    expect(parseVideo(parseText("video 9\n")).invalid).toBe(true);
    expect(parseVideo(parseText("# nothing\n")).video).toBeNull();
    expect(videoSize(parseVideo(parseText("video 1\nvideo 2\n")))).toEqual({ w: 640, h: 480 });
    expect(screenSize(parseText("video 4\n"))).toEqual({ w: 800, h: 480 });
    expect(screenSize(null)).toEqual({ w: 320, h: 240 });
  });

  it("lists ignored and path lines", () => {
    const s = parseVideo(parseText(SAMPLE));
    expect(s.paths.scenes?.value).toBe("data/scenes/");
    expect(s.paths.backgrounds).toBeNull();
    expect(s.ignored.map((g) => g.cmd)).toEqual(["colourdepth"]);
  });

  it("edits only the lines it changes", () => {
    let d = setCommand(parseText(SAMPLE), "video", "2");
    expect(serialize(d)).toBe(SAMPLE.replace("video   0", "video   2"));
    d = setCommand(d, "backgrounds", "data/bgs2/");
    expect(serialize(d)).toBe(SAMPLE.replace("video   0", "video   2").replace("16bit\r\n", "16bit\r\nbackgrounds\tdata/bgs2/\r\n"));
    d = removeCommand(d, "colourdepth");
    expect(serialize(d)).not.toMatch(/colourdepth/i);
    expect(serialize(setCommand(parseText(""), "video", "1"))).toBe("video\t1");
  });

  it("offers data folders and data files", () => {
    const c = pathChoices(["data/scenes/intro.txt", "data/bgs/select.png", "data/levels.txt", "data/chars/a/a.txt"]);
    expect(c.folders).toEqual(["data/bgs/", "data/chars/", "data/chars/a/", "data/scenes/"]);
    expect(c.dataFiles).toEqual(["levels.txt"]);
  });
});
