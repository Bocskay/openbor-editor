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
  in `samples\test-mods`, text files only, about 2,900 files).
- `npm run tauri build` makes an installer in `src-tauri\target\release\bundle`.
- While `npm run tauri dev` is running, http://localhost:1420 also works in a normal
  browser for quick UI checks (file access goes through `devBridge.ts`; Play is
  only available in the real window).

## Using it

1. **Open module…** and pick the folder that contains `data` (for example
   `G:\OpenBOR\projects\template-sandbox`).
2. Pick an entity on the left (the list comes from `data/models.txt`).
3. Choose an animation, then a frame on the timeline (← → keys, Space plays).
4. Tools: **Anchor** (1) drags the sprite against the anchor cross,
   **Body box** (2) and **Attack box** (3) draw a new box, drag inside to move, or
   drag the corner square to resize. Exact numbers are in the panel on the right.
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

## Problems and older mods

The editor supports older 3.x mods and warns about anything OpenBOR 4.0 may not handle.
When a module opens, every entity, level and levels.txt file is checked:

- **Commands 4.0 doesn't recognise** (warning). Usually from 3.x mods or typos. Known
  replacements get a hint, e.g. `counterframe` → `counterrange`, `dot` → `attack.damage.recursive.*`.
- **Missing files** (error): any `data/...` path that isn't in the module.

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

## Layout

| Path | What |
|---|---|
| `src/core/text.ts` | Lossless line model and tokenizer |
| `src/core/entity.ts` | Entity/animation model and frame edits (`setFrameProp`) |
| `src/core/models.ts` | `models.txt` reader |
| `src/core/level.ts` | Stage model: layers, walls, holes, basemaps, spawn entries |
| `src/core/levelOrder.ts` | `levels.txt` sets and HUD positions |
| `src/core/script.ts` | Script hooks, starter code, includes, engine script errors |
| `src/core/schema/script-api.json` | Engine script API, from `scripts/extract-script-api.mjs` |
| `src-tauri/src/pak.rs` | `.pak` pack/unpack and release folders |
| `src/core/paths.ts` | Case-insensitive path lookup inside a module |
| `src/components/` | Canvas, inspector, Monaco text view |
| `src-tauri/src/lib.rs` | File access, safe save, engine launch |

## Not done yet

- Newer `collision.index` / `attack.*` property style: shown, but edit those boxes in Text view.
- `move`/`movea`/`movez` don't travel with a moved frame. (Frame-number commands
  such as `jumpframe` and `loop` start/end are renumbered automatically.)
- Stages: less common spawn-entry commands (per-player spawns, entry scripts)
  and `branch` steps in `levels.txt` are edited in Text view.
- Scripts: no step debugger, and function help covers the common functions only
  (the rest autocomplete by name).
- Palettes and remaps, scenes and select screens, live reload (Phase 4).
