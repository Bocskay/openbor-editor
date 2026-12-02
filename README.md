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

## Layout

| Path | What |
|---|---|
| `src/core/text.ts` | Lossless line model and tokenizer |
| `src/core/entity.ts` | Entity/animation model and frame edits (`setFrameProp`) |
| `src/core/models.ts` | `models.txt` reader |
| `src/core/paths.ts` | Case-insensitive path lookup inside a module |
| `src/components/` | Canvas, inspector, Monaco text view |
| `src-tauri/src/lib.rs` | File access, safe save, engine launch |

## Not done yet

- Newer `collision.index` / `attack.*` property style: shown, but edit those boxes in Text view.
- Frame-number commands (`loop` start/end, `jumpframe`, `throwframe`, `counterrange`...)
  are not renumbered when frames are added, moved or deleted. `move`/`movea`/`movez`
  don't travel with a moved frame either. Check those in Text view.
- Level editor, script IDE, pak tools, palettes (later phases of the plan).
