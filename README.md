# OpenBOR Editor

A desktop editor for OpenBOR game modules: open a module's `data/` folder, edit
animations visually (anchor/offset, body boxes, attack boxes, delays), and press
Play to run the engine on it. Built with Tauri 2 (Rust) + React + TypeScript.

## Run it

```powershell
cd G:\OpenBOR\editor
npm install        # first time only
npm run tauri dev  # opens the editor window, reloads on code changes
```

Other commands:

- `npm test` runs the parser tests, including a byte-for-byte round trip over every
  `.txt` file in `G:\OpenBOR\downloads\samples` (the two templates plus four public mods
  in `samples\test-mods`, text files only, about 2,900 files). Tests that need
  those samples (or the `projects\template-sandbox` sprites) skip themselves when
  the folders are missing, so `npm test` also passes on a machine without them,
  such as a fresh clone or a CI runner.
- `npm run tauri build` makes an installer in `src-tauri\target\release\bundle`
  (for the system you run it on only).
- While `npm run tauri dev` is running, http://localhost:1420 also works in a normal
  browser for quick UI checks (file access goes through `devBridge.ts`; Play is
  only available in the real window).

## Release builds

GitHub Actions builds installers for every system (`.github/workflows/release.yml`):

1. Bump `"version"` in `package.json` (the app version is read from there).
2. Push a matching tag, e.g. `git tag v0.2.0 && git push origin main v0.2.0`,
   or run it by hand from **Actions > Release > Run workflow**.
3. The workflow runs the tests, checks the tag matches `package.json`, then
   builds Windows (`.msi` and `-setup.exe`), macOS (one universal `.dmg` for
   Apple Silicon and Intel) and Linux (`.AppImage`, `.deb`, `.rpm`).
4. They're attached to a draft release: publish it from the **Releases** page.

Builds are unsigned for now, so Windows SmartScreen and macOS Gatekeeper warn
on first run. Signing and the auto-updater are switched on with repository
secrets: see [docs/RELEASING.md](docs/RELEASING.md) for the full how-to.

## Starting a game

The start screen offers **New game**, **Open game** and your recent games.

**New game** is a wizard for people who know how they want their game to play
but not how OpenBOR works:

1. **Style:** beat 'em up (walk up, down, left and right) or side-scroller (left
   and right only).
2. **Name and folder:** pick an empty folder (or one to make the game in). The
   starter template (an `openbor_template_*` folder under `downloads/samples`
   next to the engine) supplies menus, fonts, sounds, the title screen and
   effects. Its own characters and levels are left out.
3. **Players:** one page per player with name, colour, health, speed, jump,
   combo hits, run, grab and throw, block, and special moves typed as joystick
   motions (`D F A` is down, forward, attack).
4. **Bosses:** name, colour, health and size.
5. **Levels:** length, how many of the standard enemy, which boss ends
   it, and colours.
6. **Make the game** writes everything and opens it in the Game Builder.

Every character gets a placeholder figure for each of its moves, and every
level gets a plain background, so the game plays straight away. Replace them with
your own sprites in the animation editor and the level editor.

## The Game Builder

An open game shows sections on the left: Players, Enemies, Bosses, Allies &
NPCs, Items & props, Effects & other, Levels, Game modes, Cutscenes, Select
screens, Sounds & music, Scripts, Settings and All files. Each section shows
picture cards with **+ New**; a card opens the matching editor, and **‹ Back**
returns to the section. The **Game** page counts everything and lists next
steps (a player, enemies, a level in a game mode, a boss, no problems).

## Using it

1. **Open game…** and pick the folder that contains `data` (for example
   `G:\OpenBOR\projects\template-sandbox`).
2. Pick a section on the left, then a card (or use **All files**).
3. Choose an animation, then a frame on the timeline (← → keys, Space plays).
4. Tools: **Anchor** (1) drags the sprite against the anchor cross,
   **Body box** (2) and **Attack box** (3) draw a new box, drag inside to move, or
   drag the corner square to resize. Exact numbers are in the panel on the right.
   Animations written with OpenBOR 4.0's box properties (`bbox.position.x`,
   `attack.size.y`, `attack.coordinates`, `collision.index`...) are edited the
   same way, and saved in that same style. **Collision slot** picks which
   `collision.index` box you edit (the others show dashed), and **+** adds
   another hit or body box on the same frame. 3.x engines don't read these
   properties, so the panel warns when an animation uses them.
5. **+ Anim**, **Rename**, **Copy** and **Delete** manage animations. Under the
   timeline, **+ Frames** adds frames from images (Shift+click picks a range),
   ◀ ▶ reorder, **Dup** duplicates, **Image…** swaps the sprite and ✕ deletes.
   Other frames keep their exact anchor, delay and boxes.
6. **+ New** (above the entity list) makes a player, enemy, NPC, item or obstacle
   from a starter template with one sprite, and registers it in `models.txt`.
7. **Edit list** opens `models.txt` as a table: load/know, rename, reorder, add,
   remove, and limits such as `maxattacks`.
8. **Text** shows the raw file with autocomplete (Ctrl+Space) and hover help;
   edits in either view show up in the other.
9. **Save** (Ctrl+S). **▶ Play** (F5) saves, then runs the engine with the module
   folder as its working folder. When you close the game, its log opens at the
   bottom; click a line that names a file to jump to it.
10. **Stages.** Open a file in `data/levels` to get the stage view. Tools:
    **Select** (V) moves and reshapes things, **Wall** (W), **Hole** (H) and
    **Basemap** (B) draw a shape (drag its corner squares to slant it),
    **Spawn** (S) drops the entity picked in the panel. Spawns show their idle
    sprite; the **Screen at** slider shows what the camera sees, and a spawn's
    `at` is where the screen must reach for it to appear. The panel on the right
    edits health, alias, map, item, boss and more, and the stage panel manages
    layers, panel order, waits and groups. Ctrl+wheel zooms, wheel pans.
11. **Game modes.** Open `data/levels.txt` to see each set as a list of stages
    and scenes. **+ New stage** makes a stage file from a panel image and adds it
    with its walkable band; ↑ ↓ reorder (a stage keeps its `z` line), ✕ removes.
    The **HUD** tab lets you drag life bars, icons and the timer on a
    screen-sized preview.
12. **Scripts.** The Scripts list on the left shows every `.c`/`.h` file and
    what runs it (hover a name). Script files get C highlighting and
    autocomplete for the engine's functions, `openborconstant("...")` names,
    `openborvariant("...")` names, entity property names, and the
    `getlocalvar("...")` values the engine passes to that hook. Ctrl+click a
    path or `#include` to open it. **+ New** (or an entity's or stage's
    **Scripts** menu) creates a script with starter code for a hook such as
    `onspawnscript`, `didhitscript`, `levelscript` or a whole-game script like
    `update.c`, and adds the hook line for you. When the game stops on a
    script error, the error shows in Problems and in the script itself.
13. **+ New** entity can also start from a copy of an existing one: same moves,
    boxes and scripts, using the original sprites until you replace them.
14. **Release…** saves, packs `data` into a `.pak` and builds a folder with the
    engine, `Paks/<name>.pak` and empty Logs/Saves/ScreenShots: zip it to share
    the game. **Test the release** plays that folder, so you see exactly what
    players get. **Unpack .pak…** extracts any game's `.pak` into a new folder
    and opens it, for learning from other mods. Packs use the classic format
    every engine version reads.
15. **Scenes.** Open a file in `data/scenes` (or a scene
    from the levels.txt view) for a step list: **+ Animation** (an animated
    GIF placed on a screen-sized preview), **+ Music**, **+ Silence**, ↑ ↓ ✕,
    and the skip options. **▶ Preview** plays the steps using each GIF's own
    timing. Select screens have their own editor (next item).
16. **Select screens.** The **Select screens** section shows the player
    select screen as players see it: the background, each player's character
    standing where the engine puts it (its `waiting` pose, facing the way
    `spdirection` says), the name, "Select Hero", "Press Start" and "Ready!"
    text, and the HUD icon. The screen picker switches between the engine's
    default screen (`data/bgs/select`, menu music, every player) and each
    select file. **+ Add select screen** (highlighted when the game has none)
    opens a step-by-step wizard: name, which game modes open with it
    (`skipselect` + `select`), background, music, and who can be picked.
    - Drag a character or a piece of text to move it (`p{n}smenu`,
      `p{n}namej` in levels.txt), or type exact numbers in the player panel.
      Positions and text are shared by every select screen. The first move
      writes all players' positions, so the others stay where the engine had
      them.
    - The bar above the preview lets you join players, cycle ◀ ▶ through
      the characters they could pick, mark them ready, and preview the screen
      after the game is beaten (unlock background, secret players).
    - **Who can be picked** lists players in cycle order (models.txt order,
      ↑ ↓ change it) with tick boxes for `allowselect`. Ticking a `know`
      player adds the `load` line it needs. Tags show `know`, `secret`, no
      `waiting` pose, colour sets, and 4.0-only `selectin`/`selectout`.
    - **Portrait pack** gives each player matching select-screen art in
      the neon cyberpunk roster style: a framed roster card in its active,
      inactive (dimmed, grey frame) and selected (bright frame, corner mark)
      states, an unframed display bust, and HUD icons (`icon`, `icondie`),
      saved in a `select` folder next to the character. It also adds the
      choosing pose (`anim waiting`, from idle, 1× or enlarged 2×) and a
      picked flash (`anim select`). **Make…** opens the pack for one character:
      start from any of its frames or from any picture (big truecolour art is
      shrunk and turned into a 255-colour palette image), drag the crop, pick
      the frame colour and sizes, and preview every state. **Make the rest
      from sprites** does every character without a pack in one go. Existing
      `waiting` / `select` / `icon` are kept unless you tick **Replace**.
      The preview shows the picked pose once a player is marked ready.
    - **Game mode** sets players (1-4), "no same character", "different
      colour for the same character" (`nosame`), `ifcomplete`, and which
      screen the mode starts with. **Whole game** sets colour select
      (`colourselect`) and separate continues (`noshare`).
    - **Checks** catch what makes the engine stop or behave oddly: names in
      `allowselect` that aren't in models.txt or aren't loaded, several
      `allowselect` lines (only the last counts), loads after `allowselect`,
      `noshare 0` / `unlockbg 0` (which still turn the option on), and
      `p2smenu` without `p1smenu`. 3.x differences are tagged: 3.x skips
      `selectin`/`selectout` and doesn't read `left`/`right` in
      `spdirection` (the editor always writes 0/1). Most have a **Fix**.
    - Undo/Redo (Ctrl+Z / Ctrl+Y) in this editor covers all three files.
17. **Screen size.** Open `data/video.txt` (Game Builder > **Settings** >
    **Screen size**) to pick the game's resolution from cards instead of
    typing a number: the seven built-in modes (320×240 up to 960×540), or a
    custom size from a list (the engine's "debug video mode"; HUD and select
    screen defaults are laid out for 320×240, so position those yourself). An
    invalid `video` value, which stops the engine, is flagged until you pick
    a size. Drop-downs set the scenes and backgrounds folders and the levels and
    models files, defaulting to the engine's own. Lines the engine skips
    (`colourdepth` and `forcemode`, which get a **Remove** button, and
    unknown commands) are listed with a link to the line. If
    `data/videopc.txt` exists, the page says so: Windows and Linux read it
    instead of `video.txt`, and the editor's previews use its size.
18. **Colours.** An entity's **Colours** tab shows a sprite in every colour
    set (`alternatepal` images and legacy `remap` lines). Click a colour in
    the sprite or the swatches to pick it (Shift+click for more, e.g. every
    shade of a shirt), then change it or shift hue, saturation and lightness.
    **Save as new colour set** writes `<name>_palN` next to the sprites and adds
    the `alternatepal` line; only the palette bytes change, never the pixels.
19. **Fix for 4.0.** Problems for old commands with a known replacement get a
    **Fix** button, and **Fix all for 4.0** rewrites them across the module
    (`counterframe` → `counterrange`, `dot` → `attack.damage.recursive.*`).
    Fixes are unsaved and undoable until you save.
20. **Live reload.** Open files that change on disk (edited in another
    program) reload by themselves unless you have unsaved edits there, in
    which case you get a warning. Images and the file list refresh when you
    come back to the editor window. OpenBOR only reads files at startup, so
    **Restart on save** closes the running game and starts it again each time
    you save; **■ Stop** closes it.
21. **Plugins.** JavaScript files in `<module>/.openbor-editor/plugins/` add
    commands to the **Tools** menu and can react to open, save and play.
    **Tools > Plugins…** creates a commented example. Plugins can read and
    write module files, so they only run after you trust them, and any change
    to their code asks again.

## Problems and older mods

The editor supports older 3.x mods and warns about anything OpenBOR 4.0 may not handle.
When a module opens, every entity, level and levels.txt file is checked:

- **Commands 4.0 doesn't recognise** (warning). Usually from 3.x mods or typos. Known
  replacements get a hint, e.g. `counterframe` → `counterrange`, `dot` → `attack.damage.recursive.*`.
- **Missing files** (error): any `data/...` path that isn't in the module.

Where 3.x and 4.0 behave differently, the editor says so in place:

- **▶ Play** notes when the module uses commands 4.0 doesn't recognise and
  suggests trying a 3.x engine from the **Engine** menu if the game misbehaves.
- The **Select screens** editor tags 4.0-only `selectin`/`selectout` animations
  and writes `spdirection` as 0/1, which 3.x reads.
- The **Screen size** page explains that 3.0 Build 6391 has the same modes,
  while the mode comments in old PSP 3.x templates (such as "0 = 480x240")
  number them differently.

Problems show in the **⚠ Problems** panel (click one to jump to the line), as badges in the
entity list and as squiggles in the Text view. The command lists come from the engine source:
run `node scripts/extract-commands.mjs` after updating `downloads/engine-source`.

The **Engine** menu lists every OpenBOR.exe found next to the module and under
`downloads/engine`, so a 3.x build can be used for mods that need it.

## How it keeps your files safe

- The parser keeps every line exactly as written. Untouched files save back byte
  for byte, and an edit only changes the lines it has to.
- In OpenBOR a property (offset, delay, bbox, attack) carries over to the
  following frames. When you change one frame, the editor adds a line before the
  next frame to keep that frame's old value, so only the frame you edited changes.
- Every save first copies the old file to
  `<module>/.openbor-editor/backups/<date_time>/`, then replaces the file in one step.
- The file's encoding (UTF-8, UTF-8 with BOM, or legacy 8-bit) is kept.

## Layout

| Path | What |
|---|---|
| `src/core/text.ts` | Lossless line model and tokenizer |
| `src/core/entity.ts` | Entity/animation model and frame edits (`setFrameProp`) |
| `src/core/collision.ts` | OpenBOR 4.0 box properties (`collision.index`, `attack.*`, `bbox.*`): per-slot reading and style-keeping edits |
| `src/core/models.ts` | `models.txt` reader |
| `src/core/level.ts` | Stage model: layers, walls, holes, basemaps, spawn entries |
| `src/core/levelOrder.ts` | `levels.txt` sets and HUD positions |
| `src/core/catalog.ts` | Game Builder sections and what each file is for |
| `src/core/newGame.ts` | New Game wizard output: characters, levels, template copy |
| `src/core/figure.ts` | Placeholder figures and level panels (indexed PNG writer) |
| `src/components/GameBuilder.tsx` | Game Builder home and section pages |
| `src/components/NewGame.tsx` | Start screen and New Game wizard |
| `src/core/scene.ts` | Cutscene and select screen files |
| `src/core/selectScreen.ts` | Select screen model across levels.txt, models.txt and select files, with its checks |
| `src/components/SelectScreenEditor.tsx` | Select screen preview and panels |
| `src/components/NewSelectWizard.tsx` | **+ Add select screen** wizard |
| `src/core/portraits.ts` | Portrait pack: roster cards, bust, icons, palette conversion, entity edits |
| `src/components/PortraitPack.tsx` | Portrait pack dialog |
| `src/core/video.ts` | `video.txt` / `videopc.txt` modes and settings |
| `src/components/VideoSettingsView.tsx` | Screen size page |
| `src/core/indexed.ts` | GIF/PNG palette decoding and palette swaps |
| `src/core/migrate.ts` | One-click fixes for 3.x commands |
| `src/plugins.ts` | Plugin loader and the `editor` API plugins get |
| `src/core/script.ts` | Script hooks, starter code, includes, engine script errors |
| `src/core/schema/script-api.json` | Engine script API, from `scripts/extract-script-api.mjs` |
| `src-tauri/src/pak.rs` | `.pak` pack/unpack and release folders |
| `src/core/paths.ts` | Case-insensitive path lookup inside a module |
| `src/components/` | Canvas, inspector, Monaco text view |
| `src-tauri/src/lib.rs` | File access, safe save, engine launch |

## Not done yet

- `move`/`movea`/`movez` don't travel with a moved frame. (Frame-number commands
  such as `jumpframe` and `loop` start/end are renumbered automatically.)
- Stages: less common spawn-entry commands (per-player spawns, entry scripts)
  and `branch` steps in `levels.txt` are edited in Text view.
- Scripts: no step debugger, and function help covers the common functions only
  (the rest autocomplete by name).
- Colours: palette edits apply to the whole palette file; drawing new pixels
  needs an image editor. Legacy `remap` sets are shown, and saved as new
  `alternatepal` images.
- New Game: placeholder art only (no sprite import in the wizard yet: copy
  sprites into the character's folder, then use **Image…** and **+ Frames**).
- Scenes: `video` steps are edited in Text view.
- Select screens: the engine has no icon grid (one character per player,
  cycling in models.txt order), so grid-style screens need scripts. The
  portrait pack's roster cards are ready for such a script, but the editor
  doesn't write one.
