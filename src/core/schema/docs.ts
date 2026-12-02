/**
 * Short help for the most-used commands, shown on hover and in autocomplete.
 * Written from the OpenBOR manual/wiki and engine source; anything not listed
 * here still autocompletes from engine-commands.json, just without help text.
 */

export interface CommandDoc {
  /** Argument pattern, e.g. "{x} {y}". */
  args: string;
  doc: string;
}

export const ENTITY_DOCS: Record<string, CommandDoc> = {
  name: { args: "{name}", doc: "Entity name. No spaces; must be unique across all entities and match models.txt." },
  type: { args: "{type}", doc: "player, enemy, npc, item, obstacle, trap, endlevel, panel, text or none." },
  subtype: { args: "{subtype}", doc: "Refines type, e.g. weapon, flydie, follow, chase, arrow, biker, notgrab, touch." },
  health: { args: "{hp}", doc: "Starting hit points." },
  mp: { args: "{mp}", doc: "Starting magic points." },
  speed: { args: "{speed}", doc: "Walking speed (about pixels per tick ×10 in legacy units)." },
  running: { args: "{speed} {jumpheight} {jumplength} {move-z} {land}", doc: "Enables running and sets run speed and run-jump values." },
  jumpheight: { args: "{height}", doc: "Jump height (default 4)." },
  shadow: { args: "{0-6}", doc: "Shadow size under the entity (0 = none)." },
  gfxshadow: { args: "{0|1}", doc: "1 = draw a shadow shaped like the sprite." },
  icon: { args: "{path}", doc: "Life-bar icon image." },
  diesound: { args: "{path}", doc: "Sound played when the entity dies." },
  remap: { args: "{base image} {remapped image}", doc: "Alternate colours: same image painted with the new palette." },
  palette: { args: "{path}", doc: "Base palette image for the entity." },
  com: { args: "{inputs...} freespecial{N}", doc: "Input command for a special move, e.g. com d f a freespecial3." },
  aggression: { args: "{value}", doc: "AI attack frequency; positive = more aggressive." },
  score: { args: "{points} {multiplier}", doc: "Points awarded for defeating the entity." },
  hostile: { args: "{types...}", doc: "Entity types this one attacks (player, enemy, npc...)." },
  candamage: { args: "{types...}", doc: "Entity types this one's attacks can hurt." },
  projectilehit: { args: "{types...}", doc: "Entity types this projectile can hit." },
  nolife: { args: "{0|1}", doc: "1 = don't show the life bar when hit." },
  blockodds: { args: "{n}", doc: "AI blocks about 1 in n attacks." },

  anim: { args: "{animation}", doc: "Starts an animation block, e.g. idle, walk, attack1, pain, fall, freespecial3. Offset and boxes reset here; delay carries over." },
  frame: { args: "{path|none}", doc: "Adds a frame using the current offset, delay, boxes and other settings. Settings written after a frame apply to the next frame." },
  loop: { args: "{0|1} [start] [end]", doc: "1 = the animation loops. Optional start and end frames (end is exclusive)." },
  delay: { args: "{time} [unit]", doc: "How long each following frame shows, in centiseconds by default (100 = 1 second). Carries over to later frames and animations: set it in every animation." },
  offset: { args: "{x} {y}", doc: "Anchor point in the image (usually between the feet). Coordinates from the image's top-left." },
  bbox: { args: "{x} {y} {w} {h} [z]", doc: "Body box: where the entity can be hit. bbox 0 0 0 0 (or none) removes it. Carries over to later frames." },
  attack: { args: "{x} {y} {w} {h} {damage} {knockdown} {noblock} {noflash} {pause} {z}", doc: "Attack box. Knockdown 0 just hurts, higher knocks down. attack 0 0 0 0 0 ends it. Carries over to later frames." },
  blast: { args: "{x} {y} {w} {h} {damage} {noblock} {noflash} {pause} {z}", doc: "Attack box that always knocks the target flying." },
  shock: { args: "{x} {y} {w} {h} {damage} {knockdown} {noblock} {noflash} {pause} {z}", doc: "Electric attack (shock pain/fall animations)." },
  burn: { args: "{x} {y} {w} {h} {damage} {knockdown} {noblock} {noflash} {pause} {z}", doc: "Fire attack (burn pain/fall animations)." },
  freeze: { args: "{x} {y} {w} {h} {time} {knockdown} {noblock} {noflash} {pause} {z}", doc: "Freezes the target." },
  steal: { args: "{x} {y} {w} {h} {damage} {knockdown} {noblock} {noflash} {pause} {z}", doc: "Drains health from the target into the attacker." },
  move: { args: "{x}", doc: "Moves the entity forward by x pixels on each following frame." },
  movea: { args: "{y}", doc: "Moves the entity up (altitude) on each following frame." },
  movez: { args: "{z}", doc: "Moves the entity in depth on each following frame." },
  sound: { args: "{path}", doc: "Plays a sound on the next frame." },
  range: { args: "{min} {max}", doc: "AI: horizontal distance at which this attack is used." },
  rangez: { args: "{min} {max}", doc: "AI: depth distance at which this attack is used." },
  rangea: { args: "{min} {max}", doc: "AI: altitude range at which this attack is used." },
  hitfx: { args: "{path}", doc: "Sound played when this attack hits." },
  hitflash: { args: "{entity}", doc: "Flash entity shown when this attack hits." },
  dropv: { args: "{height} {x} {z}", doc: "How a knocked-down target flies." },
  jumpframe: { args: "{frame} {height} {x} {z}", doc: "Starts a jump on the given frame." },
  landframe: { args: "{frame}", doc: "Frame shown when landing from jumpframe." },
  throwframe: { args: "{frame} {height}", doc: "Frame on which a projectile is thrown." },
  followanim: { args: "{n}", doc: "Plays follow{n} when the follow condition is met." },
  followcond: { args: "{1-4}", doc: "When followanim plays: 1 hit, 2 hit and not blocked, 3 not killed, 4 not killed and not blocked." },
  counterrange: { args: "{start} {end} {condition} {damaged}", doc: "Frames during which the entity counters attacks (replaces 3.x counterframe)." },
  energycost: { args: "{cost} {mponly} {disable}", doc: "MP/HP cost of a special move." },
  fastattack: { args: "{0|1}", doc: "1 = the target can be hit again quickly." },
  flipframe: { args: "{frame}", doc: "Turns the entity around on this frame." },
  quakeframe: { args: "{start} {count} {intensity}", doc: "Shakes the screen." },
  idle: { args: "{0|1}", doc: "1 = the entity counts as idle on following frames." },
  "@cmd": { args: "{function} [args...]", doc: "Runs a script function on the next frame." },
  "@script": { args: "", doc: "Starts an inline script block; ends at @end_script." },
};

export const MODELS_DOCS: Record<string, CommandDoc> = {
  load: { args: "{name} {path}", doc: "Registers an entity and loads it at startup. Players, and anything spawned by script or projectiles, should use load." },
  know: { args: "{name} {path}", doc: "Registers an entity and loads it when a level needs it (saves memory)." },
  maxattacks: { args: "{n}", doc: "Highest attackN animation number used (default 4)." },
  maxattacktypes: { args: "{n}", doc: "Number of attack types (pain/fall animation sets)." },
  maxfreespecials: { args: "{n}", doc: "Highest freespecialN number used (default 8)." },
  maxfollows: { args: "{n}", doc: "Highest followN number used (default 4)." },
  maxidles: { args: "{n}", doc: "Number of idle animations." },
  maxwalks: { args: "{n}", doc: "Number of walk animations." },
  music: { args: "{path}", doc: "Music for menus." },
  nocost: { args: "{0|1}", doc: "1 = specials don't cost health when MP is empty." },
};

export const LEVELORDER_DOCS: Record<string, CommandDoc> = {
  set: { args: "{name}", doc: "Starts a level set (game mode). Its stages follow in play order." },
  file: { args: "{path}", doc: "A stage in the current set." },
  scene: { args: "{path}", doc: "A cutscene between stages." },
  select: { args: "{path}", doc: "Character select screen background." },
  next: { args: "", doc: "Shows the 'stage complete' screen." },
  lives: { args: "{n}", doc: "Lives per player in this set." },
  credits: { args: "{n}", doc: "Continues in this set." },
  maxplayers: { args: "{n}", doc: "Maximum players in this set." },
  z: { args: "{min} {max} {bgheight}", doc: "Walkable depth range for following stages." },
  branch: { args: "{name}", doc: "Label that scripts or endlevel items can jump to." },
};

export const LEVEL_DOCS: Record<string, CommandDoc> = {
  background: { args: "{path}", doc: "Main scrolling background image." },
  music: { args: "{path} [loop offset]", doc: "Stage music." },
  direction: { args: "{right|left|up|down|both|in|out}", doc: "Scroll direction." },
  spawn: { args: "{name} [alias]", doc: "Starts a spawn block for an entity registered in models.txt." },
  coords: { args: "{x} {z} [a]", doc: "Spawn position relative to the screen." },
  at: { args: "{scroll position}", doc: "Spawn when the screen has scrolled this far. Ends the spawn block." },
  wall: { args: "{x} {z} {upper-left} {lower-left} {upper-right} {lower-right} {depth} {height}", doc: "A solid wall shape." },
  hole: { args: "{x} {z} {upper-left} {lower-left} {upper-right} {lower-right} {depth}", doc: "A pit entities can fall into." },
  settime: { args: "{seconds}", doc: "Stage timer." },
  panel: { args: "{normal} {neon} {screen}", doc: "Panel images that scroll with the stage." },
  order: { args: "{letters}", doc: "Order the panels repeat in." },
  bglayer: { args: "{path} {xratio} {zratio} {xpos} {zpos} ...", doc: "Background layer with its own scroll speed." },
  fglayer: { args: "{path} {z} {xratio} ...", doc: "Foreground layer drawn over entities." },
  frontpanel: { args: "{path}", doc: "Image drawn in front of everything." },
};

export const ANIM_NAMES = [
  "idle", "walk", "run", "jump", "land", "spawn", "respawn", "select", "pain", "fall", "rise", "death",
  "get", "grab", "grabattack", "grabattack2", "throw", "block", "special", "special2", "charge", "chargeattack",
  "jumpattack", "jumpattack2", "runattack", "runjumpattack", "upper", "dodge", "duck", "attack1", "attack2",
  "attack3", "attack4", "freespecial", "freespecial2", "freespecial3", "follow1", "follow2", "victory", "faint",
  "sleep", "turn", "walkoff", "backwalk", "up", "down", "attackup", "attackdown", "attackforward", "attackbackward",
];

export const ENTITY_TYPES = ["player", "enemy", "npc", "item", "obstacle", "trap", "endlevel", "panel", "text", "none"];
