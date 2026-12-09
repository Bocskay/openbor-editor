/**
 * The Game Builder's view of a module: what each file is for (players,
 * enemies, bosses, levels...) so the editor can show sections instead of a
 * file list.
 */
import { TextDoc } from "./text";
import { parseEntity } from "./entity";
import { parseLevel, panelSequence } from "./level";
import { LevelOrder } from "./levelOrder";

export type SectionId =
  | "home"
  | "players"
  | "enemies"
  | "bosses"
  | "allies"
  | "items"
  | "other"
  | "levels"
  | "modes"
  | "scenes"
  | "select"
  | "sounds"
  | "scripts"
  | "settings"
  | "files";

export interface SectionDef {
  id: SectionId;
  title: string;
  icon: string;
  /** One line for people who don't know OpenBOR's words. */
  blurb: string;
}

export const SECTIONS: SectionDef[] = [
  { id: "home", title: "Game", icon: "🏠", blurb: "Overview of your game and what to do next." },
  { id: "players", title: "Players", icon: "🧍", blurb: "The characters people play as." },
  { id: "enemies", title: "Enemies", icon: "👊", blurb: "Characters that fight the players." },
  { id: "bosses", title: "Bosses", icon: "👑", blurb: "Big enemies that end a level when beaten." },
  { id: "allies", title: "Allies & NPCs", icon: "🤝", blurb: "Characters that help the players or just walk around." },
  { id: "items", title: "Items & props", icon: "🍗", blurb: "Pickups (food, weapons, points) and breakable things." },
  { id: "other", title: "Effects & other", icon: "✨", blurb: "Projectiles, sparks, text and other helper entities." },
  { id: "levels", title: "Levels", icon: "🗺️", blurb: "The stages players fight through." },
  { id: "modes", title: "Game modes", icon: "🎮", blurb: "Which levels and cutscenes play, in what order, plus the HUD." },
  { id: "scenes", title: "Cutscenes", icon: "🎬", blurb: "Animated story scenes between levels." },
  { id: "select", title: "Select screens", icon: "🧑‍🤝‍🧑", blurb: "Where players pick their character." },
  { id: "sounds", title: "Sounds & music", icon: "🎵", blurb: "Music tracks and sound effects." },
  { id: "scripts", title: "Scripts", icon: "📜", blurb: "Code for special behaviour, for when settings aren't enough." },
  { id: "settings", title: "Settings", icon: "⚙️", blurb: "Screen size, menus, life bars and other game-wide files." },
  { id: "files", title: "All files", icon: "📁", blurb: "Every text file, for advanced editing." },
];

/** Marks an enemy as a boss before it has been placed in a level (a comment: the engine ignores it). */
export const BOSS_MARK = "# editor: boss";

export interface EntityInfo {
  type: string;
  subtype: string;
  health: number | null;
  /** Created as a boss in the editor (BOSS_MARK). */
  bossMark: boolean;
  anims: number;
  /** Animation names, lower case. */
  animNames: string[];
}

export function entityInfo(doc: TextDoc): EntityInfo {
  const e = parseEntity(doc);
  const get = (c: string) => e.header.commands.find((x) => x.command === c)?.args[0];
  const h = parseFloat(get("health") ?? "");
  return {
    type: (e.header.type ?? "none").toLowerCase(),
    subtype: (get("subtype") ?? "").toLowerCase(),
    health: Number.isFinite(h) ? h : null,
    bossMark: doc.lines.some((l) => l.text.trim().toLowerCase() === BOSS_MARK),
    anims: e.anims.length,
    animNames: e.anims.map((a) => a.name.toLowerCase()),
  };
}

export interface LevelInfo {
  /** Image to show as the level's picture (first panel, else background), as written. */
  image: string | null;
  /** Names of spawned entities, in order. */
  spawns: string[];
  /** Names spawned with `boss 1`. */
  bosses: string[];
  music: string | null;
}

export function levelInfo(doc: TextDoc): LevelInfo {
  const lv = parseLevel(doc);
  const panels = panelSequence(lv);
  const image = panels[0]?.path ?? lv.layers.find((l) => l.kind === "panel")?.path ?? lv.layers.find((l) => l.kind === "background")?.path ?? null;
  const spawns: string[] = [];
  const bosses: string[] = [];
  for (const en of lv.entries) {
    if (en.kind !== "spawn") continue;
    spawns.push(en.name);
    const b = en.commands.find((c) => c.command === "boss");
    if (b && b.args[0] !== "0") bosses.push(en.name);
  }
  const music = lv.settings.find((s) => s.command === "music")?.args[0] ?? null;
  return { image, spawns, bosses, music };
}

/** Which section an entity belongs in. */
export function sectionOf(info: EntityInfo, isBoss: boolean): SectionId {
  switch (info.type) {
    case "player":
      return "players";
    case "enemy":
      return isBoss ? "bosses" : "enemies";
    case "npc":
      return "allies";
    case "item":
    case "obstacle":
    case "trap":
    case "endlevel":
      return "items";
    default:
      return "other";
  }
}

export interface NextStep {
  done: boolean;
  text: string;
  /** Where to go to do it. */
  section: SectionId;
}

/**
 * A short "what's left" list for the home page, phrased for someone who knows
 * how they want the game to play but not how OpenBOR works.
 */
export function nextSteps(o: {
  players: number;
  enemies: number;
  bosses: number;
  levelsInModes: number;
  levelsWithoutEnemies: string[];
  hasSelect: boolean;
  errors: number;
  modes: LevelOrder | null;
}): NextStep[] {
  const steps: NextStep[] = [
    { done: o.players > 0, text: "Make a player character", section: "players" },
    { done: o.enemies > 0, text: "Make at least one enemy to fight", section: "enemies" },
    { done: o.levelsInModes > 0, text: "Add a level to a game mode so it can be played", section: o.levelsInModes ? "modes" : "levels" },
    {
      done: o.levelsInModes > 0 && o.levelsWithoutEnemies.length === 0,
      text: o.levelsWithoutEnemies.length ? `Put enemies in ${o.levelsWithoutEnemies.slice(0, 3).join(", ")}${o.levelsWithoutEnemies.length > 3 ? "…" : ""}` : "Put enemies in every level",
      section: "levels",
    },
    { done: o.bosses > 0, text: "Add a boss to end a level", section: "bosses" },
    { done: o.errors === 0, text: o.errors ? `Fix ${o.errors} problem${o.errors > 1 ? "s" : ""} (missing files and the like)` : "No problems found", section: "files" },
  ];
  return steps;
}

/** Sound and music files. */
export function soundFiles(files: string[]): { music: string[]; sounds: string[] } {
  const music = files.filter((f) => /^data\/music\/.+\.(bor|ogg)$/i.test(f));
  const sounds = files.filter((f) => /\.(wav|ogg|bor)$/i.test(f) && /^data\//i.test(f) && !/^data\/music\//i.test(f));
  return { music, sounds };
}

/** Game-wide settings files (those that exist), with plain names. */
export const SETTINGS_FILES: { path: string; title: string; blurb: string }[] = [
  { path: "data/video.txt", title: "Screen size", blurb: "Resolution and where scenes and backgrounds live." },
  { path: "data/videopc.txt", title: "Screen size (PC)", blurb: "Replaces video.txt on Windows and Linux." },
  { path: "data/levels.txt", title: "Game modes & HUD", blurb: "Level order, lives, credits, life bar positions." },
  { path: "data/models.txt", title: "Entity list & limits", blurb: "Which characters load, and engine limits." },
  { path: "data/menu.txt", title: "Menus", blurb: "Title and options menus." },
  { path: "data/lifebar.txt", title: "Life bars", blurb: "Colours of the health bars." },
  { path: "data/script.txt", title: "Engine options", blurb: "Global engine switches." },
  { path: "data/fonts.txt", title: "Fonts", blurb: "Text fonts." },
];
