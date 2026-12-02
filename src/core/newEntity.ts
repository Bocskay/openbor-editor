/**
 * Starter entity files. A new character starts with one sprite used for every
 * animation it needs to be playable, so it runs in the engine straight away
 * and each animation's frames can then be replaced.
 */

export type NewEntityType = "player" | "enemy" | "npc" | "item" | "obstacle";

export interface NewEntitySpec {
  name: string;
  type: NewEntityType;
  /** First sprite as written in the file, e.g. data/chars/ken/idle1.gif. */
  image: string;
  /** Sprite size, for the anchor and boxes. */
  width: number;
  height: number;
  /** Add the starter animation set (otherwise only idle). */
  starter: boolean;
}

/** Animations each type needs to work in a stage. */
const STARTER: Record<NewEntityType, string[]> = {
  player: ["idle", "walk", "jump", "attack1", "pain", "fall", "rise", "death"],
  enemy: ["idle", "walk", "attack1", "pain", "fall", "rise", "death"],
  npc: ["idle", "walk", "attack1", "pain", "fall", "rise", "death"],
  item: ["idle"],
  obstacle: ["idle", "pain", "fall"],
};

const LOOPING = new Set(["idle", "walk"]);

export function starterAnims(spec: NewEntitySpec): string[] {
  return spec.starter ? STARTER[spec.type] : ["idle"];
}

/** Contents of the new entity file (CRLF, tab separated, like most modules). */
export function newEntityText(spec: NewEntitySpec): string {
  const { width: w, height: h } = spec;
  const ox = Math.round(w / 2);
  const oy = Math.max(0, h - 2);
  // Body box over the middle of the sprite; attack box in front of it at chest height.
  const body = [Math.round(w * 0.3), Math.round(h * 0.1), Math.max(1, Math.round(w * 0.4)), Math.max(1, Math.round(h * 0.85))];
  const hit = [ox, Math.round(h * 0.25), Math.max(1, Math.round(w * 0.45)), Math.max(1, Math.round(h * 0.25))];

  const header: string[] = [`name\t${spec.name}`, `type\t${spec.type}`];
  switch (spec.type) {
    case "player":
      header.push("health\t100", "speed\t10", "shadow\t3");
      break;
    case "enemy":
    case "npc":
      header.push("health\t50", "speed\t8", "shadow\t3");
      break;
    case "obstacle":
      header.push("health\t10", "shadow\t0");
      break;
    case "item":
      // For items, health is how much they restore.
      header.push("health\t30", "shadow\t0");
      break;
  }

  const out = [...header, "", "# Starter animations all use one sprite. Replace their frames in the editor."];
  for (const a of starterAnims(spec)) {
    out.push("", `anim\t${a}`);
    if (LOOPING.has(a)) out.push("\tloop\t1");
    out.push(`\tdelay\t${a === "death" ? 60 : a === "idle" ? 20 : 10}`, `\toffset\t${ox} ${oy}`);
    // Items need a body box too: it's what the player touches to pick them up.
    out.push(`\tbbox\t${body.join(" ")}`);
    if (a === "attack1") out.push(`\tattack\t${hit.join(" ")} 10 0 0 0 0 0`);
    out.push(`\tframe\t${spec.image}`);
    if (a === "attack1") out.push("\tattack\t0 0 0 0 0", `\tframe\t${spec.image}`);
  }
  return out.join("\r\n") + "\r\n";
}
