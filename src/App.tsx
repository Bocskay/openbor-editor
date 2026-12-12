import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { api, inTauri } from "./api";
import { TextDoc, parseText, serialize, replaceLine, rewriteArgs } from "./core/text";
import { parseEntity, setFrameProp, setFrameBox, FrameProp, FrameState, AttackBox, Box } from "./core/entity";
import { parseModels, addEntry, ModelsFile } from "./core/models";
import { FileIndex, buildIndex, resolveRef, joinPath } from "./core/paths";
import { loadSprite, clearSpriteCache, Sprite } from "./images";
import { checkDoc, classifyFiles, kindOf, FileKind, Problem } from "./core/validate";
import { AnimCanvas, Tool } from "./components/AnimCanvas";
import { Inspector } from "./components/Inspector";
import { ModelsTable } from "./components/ModelsTable";
import { TextEditor } from "./components/TextEditor";
import { NameDialog, ImagePicker, NewEntityDialog, NewEntityResult, NewStageDialog, NewStageResult, NewScriptDialog, NewScriptResult, ScriptTarget, ReleaseDialog, PluginsDialog } from "./components/Dialogs";
import { loadPlugins, emitPlugins, pluginsHash, LoadedPlugins, PluginFile, PluginEvent, EXAMPLE_PLUGIN } from "./plugins";
import { hooksFor, scriptStub, libraryStub, findHook, setEntityHook, setLevelHook, hookLines, parseScriptErrors } from "./core/script";
import { scanCommands } from "./core/scan";
import { findFixes, applyFixes } from "./core/migrate";
import { LevelOrderView } from "./components/LevelOrderView";
import { SceneView } from "./components/SceneView";
import { SelectScreenEditor } from "./components/SelectScreenEditor";
import { VideoSettingsView } from "./components/VideoSettingsView";
import { NewSelectWizard, NewSelectPlayer, NewSelectResult } from "./components/NewSelectWizard";
import * as SelS from "./core/selectScreen";
import { newSelectText } from "./core/scene";
import { PaletteView } from "./components/PaletteView";
import { parseLevelOrder, addStage, zAt, newStageText, LevelSet } from "./core/levelOrder";
import { newEntityText } from "./core/newEntity";
import { LevelView, EntityPreview } from "./components/LevelView";
import { zBoundsFor, screenSize, parseLevel } from "./core/level";
import { ANIM_NAMES } from "./core/schema/docs";
import * as ops from "./core/animOps";
import { StartScreen, NewGameWizard } from "./components/NewGame";
import { GameBuilder, EntityCardData, LevelCardData } from "./components/GameBuilder";
import { SECTIONS, SectionId, EntityInfo, LevelInfo, entityInfo, levelInfo, sectionOf, nextSteps, soundFiles, BOSS_MARK } from "./core/catalog";
import { insertLine } from "./core/text";
import "./App.css";

interface OpenDoc {
  rel: string;
  doc: TextDoc;
  encoding: string;
  savedText: string;
  past: TextDoc[];
  future: TextDoc[];
}

const LS_LAST = "openbor-editor.lastProject";
const LS_ENGINE = "openbor-editor.engine";
const LS_RESTART = "openbor-editor.restartOnSave";
const LS_RECENT = "openbor-editor.recent";
/** Module folder -> hash of the plugin code the user trusted there. */
const LS_PLUGINS = "openbor-editor.trustedPlugins";
const trustedPlugins = (): Record<string, string> => {
  try {
    return JSON.parse(lsGet(LS_PLUGINS) ?? "{}");
  } catch {
    return {};
  }
};

function lsGet(k: string) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}

/** "4.0 Build 7533 (G:/OpenBOR)" style label from an engine path. */
/** Folder of a stage's first image layer, for the image picker. */
function parseLevelLayersDir(doc: TextDoc): string {
  const p = parseLevel(doc).layers[0]?.path ?? "data/bgs/x";
  return "Data/" + p.slice(5, p.lastIndexOf("/"));
}

function engineLabel(p: string): string {
  const build = /build[ ._-]?(\d{3,5})/i.exec(p)?.[1];
  const ver = /v?(\d)\.(\d)/i.exec(p.split(/[\\/]/).find((s) => /v?\d\.\d/.test(s)) ?? "")?.slice(1, 3).join(".");
  if (build) return `${ver ? ver + " " : ""}Build ${build}`;
  return p;
}

export default function App() {
  const [root, setRoot] = useState<string | null>(null);
  const [index, setIndex] = useState<FileIndex>(buildIndex([]));
  const [models, setModels] = useState<ModelsFile | null>(null);
  const [docs, setDocs] = useState<Record<string, OpenDoc>>({});
  const [current, setCurrent] = useState<string | null>(null);
  const [animIdx, setAnimIdx] = useState(0);
  const [frameIdx, setFrameIdx] = useState(0);
  const [tool, setTool] = useState<Tool>("offset");
  const [zoom, setZoom] = useState(2);
  const [view, setView] = useState<"visual" | "text" | "colours">("visual");
  const [onionOn, setOnionOn] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("Open a module folder to start.");
  const [engine, setEngine] = useState(lsGet(LS_ENGINE) ?? "");
  const [running, setRunning] = useState(false);
  const [restartOnSave, setRestartOnSave] = useState(lsGet(LS_RESTART) === "1");
  /** Bumped when files may have changed outside the editor, so images reload. */
  const [assetsVer, setAssetsVer] = useState(0);
  const restartRef = useRef(false);
  const engineRef = useRef(engine);
  engineRef.current = engine;
  /** Last seen modified time of each open file, to spot edits made by other programs. */
  const mtimes = useRef(new Map<string, number | null>());
  const [log, setLog] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ line: number; nonce: number } | null>(null);
  const [sprite, setSprite] = useState<Sprite | null>(null);
  const [onionSprite, setOnionSprite] = useState<Sprite | null>(null);
  const [kinds, setKinds] = useState<Map<string, FileKind>>(new Map());
  const [problems, setProblems] = useState<Record<string, Problem[]>>({});
  const [showProblems, setShowProblems] = useState(false);
  const [engines, setEngines] = useState<string[]>([]);
  const [dialog, setDialog] = useState<React.ReactNode>(null);
  const [levelsDoc, setLevelsDoc] = useState<TextDoc | null>(null);
  const [videoDoc, setVideoDoc] = useState<TextDoc | null>(null);
  /** Script file (module-relative, lower case) -> the hooks that run it. */
  /** Game Builder section shown when no file is open (and the one "Back" returns to). */
  const [page, setPage] = useState<SectionId>("home");
  /** Select file shown on the Select screens page (null = the engine's default screen). */
  const [selScreen, setSelScreen] = useState<string | null>(null);
  /** Files the Select Screen editor changed, newest last, for its undo/redo. */
  const multiUndo = useRef<string[]>([]);
  const multiRedo = useRef<string[]>([]);
  const [entityInfos, setEntityInfos] = useState<Record<string, EntityInfo>>({});
  const [levelInfos, setLevelInfos] = useState<Record<string, LevelInfo>>({});
  const [scriptUses, setScriptUses] = useState<Record<string, { hook: string; by: string; where: "entity" | "level" }[]>>({});

  const logRootRef = useRef<string | null>(null);
  const indexRef = useRef(index);
  indexRef.current = index;
  const od = current ? docs[current] : null;
  const entity = useMemo(() => (od ? parseEntity(od.doc) : null), [od?.doc]);
  const anim = entity?.anims[animIdx] ?? null;
  const frame = anim?.frames[frameIdx] ?? null;
  const prevFrame = anim && frameIdx > 0 ? anim.frames[frameIdx - 1] : null;
  const dirty = (d: OpenDoc) => serialize(d.doc) !== d.savedText;
  const anyDirty = Object.values(docs).some(dirty);
  const odKind = od ? kindOf(kinds, od.rel) : "other";
  const hasVisual = !!entity?.anims.length || odKind === "models" || odKind === "entity" || odKind === "level" || odKind === "levelorder" || odKind === "scene" || odKind === "select" || odKind === "video";
  const modelsRel = useMemo(() => resolveRef(index, "data/models.txt").path, [index]);
  // Keep the sidebar's entity list in step with edits to models.txt.
  const modelsDocLive = modelsRel ? docs[modelsRel]?.doc : undefined;
  const levelsRel = useMemo(() => resolveRef(index, "data/levels.txt").path, [index]);
  // Stage z bands follow unsaved edits to levels.txt too.
  const levelsDocLive = levelsRel ? docs[levelsRel]?.doc : undefined;
  useEffect(() => {
    if (levelsDocLive) setLevelsDoc(levelsDocLive);
  }, [levelsDocLive]);
  useEffect(() => {
    if (modelsDocLive) setModels(parseModels(modelsDocLive));
  }, [modelsDocLive]);

  // Re-check the open file as it changes.
  useEffect(() => {
    if (!od) return;
    const checked = checkDoc(kindOf(kinds, od.rel), od.rel, od.doc, index);
    setProblems((all) => {
      const before = all[od.rel] ?? [];
      // Engine-reported script errors stay until the next run.
      const ps = [...checked, ...before.filter((p) => p.code === "script-error")];
      if (JSON.stringify(before) === JSON.stringify(ps)) return all;
      const next = { ...all };
      if (ps.length) next[od.rel] = ps;
      else delete next[od.rel];
      return next;
    });
  }, [od?.doc, od?.rel, kinds, index]);
  const allProblems = Object.values(problems).flat();
  // Keep the Game Builder's cards in step with edits to the open file.
  useEffect(() => {
    if (!od) return;
    const k = kindOf(kinds, od.rel);
    if (k === "entity") setEntityInfos((m) => ({ ...m, [od.rel]: entityInfo(od.doc) }));
    else if (k === "level") setLevelInfos((m) => ({ ...m, [od.rel]: levelInfo(od.doc) }));
  }, [od?.doc, od?.rel, kinds]);

  // ---------- project ----------
  const openProject = useCallback(async (picked: string) => {
    try {
      const r = await api.findModuleRoot(picked);
      const files = await api.listFiles(r);
      const idx = buildIndex(files);
      clearSpriteCache();
      setRoot(r);
      setIndex(idx);
      mtimes.current.clear();
      setDocs({});
      setCurrent(null);
      setLog(null);
      lsSet(LS_LAST, r);
      const readDoc = async (rel: string | null) => (rel ? parseText((await api.readText(joinPath(r, rel))).text) : null);
      const modelsDoc = await readDoc(resolveRef(idx, "data/models.txt").path);
      const levelsDoc = await readDoc(resolveRef(idx, "data/levels.txt").path);
      setModels(modelsDoc ? parseModels(modelsDoc) : null);
      setLevelsDoc(levelsDoc);
      // On Windows and Linux the engine reads data/videopc.txt instead of data/video.txt when it exists.
      setVideoDoc(await readDoc(resolveRef(idx, "data/videopc.txt").path ?? resolveRef(idx, "data/video.txt").path).catch(() => null));
      const k = classifyFiles(idx, modelsDoc, levelsDoc);
      setKinds(k);
      setStatus(`Checking ${k.size} files…`);
      const found: Record<string, Problem[]> = {};
      const uses: Record<string, { hook: string; by: string; where: "entity" | "level" }[]> = {};
      const eInfo: Record<string, EntityInfo> = {};
      const lInfo: Record<string, LevelInfo> = {};
      for (const [rel, kind] of k) {
        try {
          const d = (await readDoc(rel))!;
          const ps = checkDoc(kind, rel, d, idx);
          if (ps.length) found[rel] = ps;
          if (kind === "entity") eInfo[rel] = entityInfo(d);
          if (kind === "level") lInfo[rel] = levelInfo(d);
          if (kind === "entity" || kind === "level") {
            const ent = kind === "entity" ? parseEntity(d) : null;
            const cmds = ent ? ent.header.commands : scanCommands(d);
            for (const u of hookLines(cmds)) {
              const sr = resolveRef(idx, u.path).path?.toLowerCase();
              if (sr) (uses[sr] ??= []).push({ hook: u.hook, by: rel, where: kind });
            }
          }
        } catch {
          /* unreadable file: reported when opened */
        }
      }
      setProblems(found);
      setEntityInfos(eInfo);
      setLevelInfos(lInfo);
      setPage("home");
      setScriptUses(uses);
      if (!lsGet(LS_ENGINE)) {
        const g = await api.guessEngine(r);
        if (g) {
          setEngine(g);
          lsSet(LS_ENGINE, g);
        }
      }
      const n = Object.values(found).flat().length;
      setStatus(`Opened ${r} (${files.length} files). ${n ? `${n} problem${n > 1 ? "s" : ""} found.` : "No problems found."}`);
      if (n) setShowProblems(true);
    } catch (e) {
      setStatus(String(e));
    }
  }, []);

  // The start screen lists recent games instead of reopening the last one.
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const r = JSON.parse(lsGet(LS_RECENT) ?? "[]") as string[];
      const last = lsGet(LS_LAST);
      return last && !r.includes(last) ? [last, ...r] : r;
    } catch {
      return [];
    }
  });
  const [wizard, setWizard] = useState(false);
  useEffect(() => {
    if (!root) return;
    setRecent((r) => {
      const next = [root, ...r.filter((x) => x.toLowerCase() !== root.toLowerCase())].slice(0, 10);
      lsSet(LS_RECENT, JSON.stringify(next));
      return next;
    });
  }, [root]);
  const forgetRecent = (p: string) =>
    setRecent((r) => {
      const next = r.filter((x) => x !== p);
      lsSet(LS_RECENT, JSON.stringify(next));
      return next;
    });

  const pickFolder = async (title: string) => {
    const dir = inTauri ? await openDialog({ directory: true, title }) : window.prompt(title);
    return typeof dir === "string" && dir ? dir : null;
  };
  const pickProject = async () => {
    const dir = await pickFolder("Pick a game folder (the one containing data)");
    if (dir) openProject(dir);
  };
  const startNewGame = () => {
    if (Object.values(docs).some(dirty) && !window.confirm("You have unsaved changes in this game. Start a new game anyway? (Unsaved changes are lost.)")) return;
    setWizard(true);
  };

  const openFile = useCallback(
    async (rel: string, line?: number) => {
      if (!root) return;
      if (!docs[rel]) {
        try {
          const t = await api.readText(joinPath(root, rel));
          const doc = parseText(t.text);
          setDocs((d) => ({ ...d, [rel]: { rel, doc, encoding: t.encoding, savedText: t.text, past: [], future: [] } }));
        } catch (e) {
          setStatus(String(e));
          return;
        }
      }
      setCurrent(rel);
      setAnimIdx(0);
      setFrameIdx(0);
      setPlaying(false);
      emitPlugin("open", rel);
      if (line) {
        setView("text");
        setReveal({ line, nonce: Date.now() });
      }
    },
    [root, docs],
  );

  // ---------- editing ----------
  const applyDoc = useCallback(
    (doc: TextDoc) => {
      if (!current) return;
      setDocs((d) => {
        const o = d[current];
        if (!o || o.doc === doc) return d;
        return { ...d, [current]: { ...o, doc, past: [...o.past.slice(-199), o.doc], future: [] } };
      });
    },
    [current],
  );

  const setProp = (prop: FrameProp, value: FrameState[FrameProp]) => {
    if (!od || !entity) return;
    applyDoc(setFrameProp(od.doc, entity, animIdx, frameIdx, prop, value));
  };

  // collision.index slot edited in animations that use the 4.0 collision properties.
  const [boxSlot, setBoxSlot] = useState(0);
  useEffect(() => setBoxSlot(0), [current, animIdx]);
  const setBox = (prop: "bbox" | "attack", value: Box | AttackBox | null) => {
    if (!od || !entity) return;
    const a = entity.anims[animIdx];
    if (!a?.advancedCollision || boxSlot === 0) return setProp(prop, value as FrameState[FrameProp]);
    applyDoc(setFrameBox(od.doc, entity, animIdx, frameIdx, prop, boxSlot, value));
  };

  const undo = useCallback(() => {
    if (!current) return;
    setDocs((d) => {
      const o = d[current];
      if (!o?.past.length) return d;
      return { ...d, [current]: { ...o, doc: o.past[o.past.length - 1], past: o.past.slice(0, -1), future: [o.doc, ...o.future] } };
    });
  }, [current]);

  const redo = useCallback(() => {
    if (!current) return;
    setDocs((d) => {
      const o = d[current];
      if (!o?.future.length) return d;
      return { ...d, [current]: { ...o, doc: o.future[0], past: [...o.past, o.doc], future: o.future.slice(1) } };
    });
  }, [current]);

  /** Apply an edit to any module file (loaded into docs first), with undo in that file. */
  const applyTo = useCallback((rel: string, doc: TextDoc) => {
    setDocs((d) => {
      const o = d[rel];
      if (!o || o.doc === doc) return d;
      return { ...d, [rel]: { ...o, doc, past: [...o.past.slice(-199), o.doc], future: [] } };
    });
    multiUndo.current = [...multiUndo.current.slice(-199), rel];
    multiRedo.current = [];
  }, []);
  const stepRel = useCallback((rel: string, back: boolean) => {
    setDocs((d) => {
      const o = d[rel];
      if (!o) return d;
      if (back) return o.past.length ? { ...d, [rel]: { ...o, doc: o.past[o.past.length - 1], past: o.past.slice(0, -1), future: [o.doc, ...o.future] } } : d;
      return o.future.length ? { ...d, [rel]: { ...o, doc: o.future[0], past: [...o.past, o.doc], future: o.future.slice(1) } } : d;
    });
  }, []);
  const multiUndoStep = useCallback(() => {
    const rel = multiUndo.current.pop();
    if (!rel) return;
    multiRedo.current.push(rel);
    stepRel(rel, true);
  }, [stepRel]);
  const multiRedoStep = useCallback(() => {
    const rel = multiRedo.current.pop();
    if (!rel) return;
    multiUndo.current.push(rel);
    stepRel(rel, false);
  }, [stepRel]);
  /** Make sure files are loaded into docs (unchanged), so editors can show and edit them. */
  const ensureDocs = useCallback(
    async (rels: (string | null)[]) => {
      if (!root) return;
      const want = rels.filter((r): r is string => !!r && !docs[r]);
      if (!want.length) return;
      const add: Record<string, OpenDoc> = {};
      for (const rel of want) {
        try {
          const t = await api.readText(joinPath(root, rel));
          add[rel] = { rel, doc: parseText(t.text), encoding: t.encoding, savedText: t.text, past: [], future: [] };
        } catch {
          /* missing file: the editor shows what it can */
        }
      }
      setDocs((d) => {
        const n = { ...d };
        for (const [k, v] of Object.entries(add)) if (!n[k]) n[k] = v;
        return n;
      });
    },
    [root, docs],
  );

  const onTextChange = useCallback(
    (text: string) => {
      if (!current) return;
      setDocs((d) => {
        const o = d[current];
        if (!o || serialize(o.doc) === text) return d;
        return { ...d, [current]: { ...o, doc: parseText(text), past: [...o.past.slice(-199), o.doc], future: [] } };
      });
    },
    [current],
  );

  // ---------- saving ----------
  const saveAll = useCallback(async () => {
    if (!root) return true;
    const list = Object.values(docs).filter(dirty);
    try {
      const backups: string[] = [];
      for (const d of list) {
        const text = serialize(d.doc);
        const b = await api.writeText(root, d.rel, text, d.encoding);
        if (b) backups.push(b);
        setDocs((all) => ({ ...all, [d.rel]: { ...all[d.rel], savedText: text } }));
      }
      if (list.length) {
        setStatus(`Saved ${list.map((d) => d.rel).join(", ")}. Previous version kept in .openbor-editor/backups.`);
        const st = await api.statFiles(root, list.map((d) => d.rel)).catch(() => null);
        st?.forEach((t, i) => mtimes.current.set(list[i].rel, t));
        for (const d of list) emitPlugin("save", d.rel);
      }
      return true;
    } catch (e) {
      setStatus(`Save failed: ${e}`);
      return false;
    }
  }, [root, docs]);

  // ---------- play ----------
  useEffect(() => {
    if (!inTauri) return;
    const un = listen<{ code: number | null }>("engine-exited", async (e) => {
      if (restartRef.current && root) {
        // Restart on save: start again with the saved files.
        restartRef.current = false;
        try {
          await api.play(root, engineRef.current);
          setStatus("Game restarted with your changes.");
          return;
        } catch (err) {
          setStatus(String(err));
        }
      }
      setRunning(false);
      if (!root) return;
      // A release test writes its log in the release folder.
      const logDir = logRootRef.current ?? root;
      logRootRef.current = null;
      try {
        const t = await api.readText(joinPath(logDir, "Logs/OpenBorLog.txt"));
        setLog(t.text);
        // Script compile errors become problems on the script, so they show as squiggles.
        const errs = parseScriptErrors(t.text);
        setProblems((all) => {
          const next: Record<string, Problem[]> = {};
          for (const [f, ps] of Object.entries(all)) {
            const keep = ps.filter((p) => p.code !== "script-error");
            if (keep.length) next[f] = keep;
          }
          for (const e of errs) {
            const rel = resolveRef(indexRef.current, e.file).path;
            if (!rel) continue;
            (next[rel] ??= []).push({ file: rel, line: e.line - 1, startCol: 0, endCol: 200, severity: e.severity, code: "script-error", message: `Engine: ${e.message}` } as Problem);
          }
          return next;
        });
        if (errs.length) setShowProblems(true);
      } catch {
        setLog(null);
      }
      setStatus(`Engine closed${e.payload.code != null ? ` (exit code ${e.payload.code})` : ""}.`);
    });
    return () => {
      un.then((f) => f());
    };
  }, [root]);

  const play = async () => {
    if (!root || running) return;
    if (!engine) {
      setStatus("Set the engine path (OpenBOR.exe) first.");
      return;
    }
    if (!(await saveAll())) return;
    try {
      await api.play(root, engine);
      setRunning(true);
      emitPlugin("play", undefined);
      const unknown = allProblems.filter((p) => p.code === "unknown-command").length;
      setStatus(
        unknown
          ? `Engine running. Note: ${unknown} line${unknown > 1 ? "s use" : " uses"} commands OpenBOR 4.0 doesn't recognise (see Problems). If the game misbehaves, try a 3.x engine via the Engine button.`
          : "Engine running. Close it to see the log here.",
      );
    } catch (e) {
      setStatus(String(e));
    }
  };

  /** Save, then restart the running game if "Restart on save" is on. */
  const saveFromUser = async () => {
    const changed = Object.values(docs).some(dirty);
    if (!(await saveAll())) return;
    if (changed && running && restartOnSave && !logRootRef.current) {
      restartRef.current = true;
      setStatus("Saved. Restarting the game with your changes…");
      if (!(await api.stopEngine().catch(() => false))) restartRef.current = false;
    }
  };
  const stopGame = () => {
    restartRef.current = false;
    api.stopEngine().catch((e) => setStatus(String(e)));
  };

  // ---------- plugins ----------
  const [pluginFiles, setPluginFiles] = useState<PluginFile[]>([]);
  const [plugins, setPlugins] = useState<LoadedPlugins | null>(null);
  const pluginsRef = useRef<LoadedPlugins | null>(null);
  pluginsRef.current = plugins;
  const currentRef = useRef(current);
  currentRef.current = current;
  const onTextChangeRef = useRef(onTextChange);
  onTextChangeRef.current = onTextChange;
  const openFileRef = useRef<(rel: string, line?: number) => void>(() => {});
  openFileRef.current = openFile;
  function emitPlugin(event: PluginEvent, rel: string | undefined) {
    emitPlugins(pluginsRef.current, event, rel, setStatus);
  }
  const reloadPlugins = useCallback(
    async (trust?: boolean) => {
      if (!root) return;
      const list = await api.listPlugins(root).catch(() => [] as PluginFile[]);
      setPluginFiles(list);
      const all = trustedPlugins();
      if (trust === true) all[root] = pluginsHash(list);
      if (trust === false) delete all[root];
      if (trust !== undefined) lsSet(LS_PLUGINS, JSON.stringify(all));
      if (!list.length || all[root] !== pluginsHash(list)) {
        setPlugins(null);
        if (list.length && trust === undefined) setStatus(`This module has ${list.length} plugin${list.length > 1 ? "s" : ""} that ${list.length > 1 ? "aren't" : "isn't"} trusted yet (Tools > Plugins…).`);
        return;
      }
      const host = {
        root,
        files: () => indexRef.current.files.slice(),
        readText: async (rel: string) => {
          const o = docsRef.current[rel];
          return o ? serialize(o.doc) : (await api.readText(joinPath(root, rel))).text;
        },
        writeText: async (rel: string, text: string) => {
          if (/(^|\/)\.\.(\/|$)/.test(rel) || /^[a-z]:|^\//i.test(rel)) throw new Error(`${rel} is outside the module.`);
          await api.writeText(root, rel, text, docsRef.current[rel]?.encoding ?? "utf8");
        },
        current: () => {
          const c = currentRef.current;
          const o = c ? docsRef.current[c] : null;
          return o ? { rel: o.rel, text: serialize(o.doc) } : null;
        },
        setText: (text: string) => onTextChangeRef.current(String(text)),
        openFile: (rel: string, line?: number) => openFileRef.current(rel, line),
        status: (m: string) => setStatus(String(m)),
      };
      const loaded = await loadPlugins(list, host);
      setPlugins(loaded);
      setStatus(
        loaded.errors.length
          ? `Plugin problem: ${loaded.errors.map((e) => `${e.plugin}: ${e.message}`).join("; ")}`
          : `Loaded ${list.length} plugin${list.length > 1 ? "s" : ""} (${loaded.commands.length} command${loaded.commands.length === 1 ? "" : "s"} in Tools).`,
      );
    },
    [root],
  );
  useEffect(() => {
    setPlugins(null);
    setPluginFiles([]);
    reloadPlugins();
  }, [reloadPlugins]);
  const runPluginCommand = async (i: number) => {
    const c = plugins?.commands[i];
    if (!c) return;
    try {
      await c.run();
    } catch (e) {
      setStatus(`Plugin ${c.plugin}: ${e instanceof Error ? e.message : e}`);
    }
  };
  const openPlugins = () => {
    if (!root) return;
    const show = (files: PluginFile[], loaded: LoadedPlugins | null) =>
      setDialog(
        <PluginsDialog
          files={files}
          trusted={trustedPlugins()[root] === pluginsHash(files)}
          loaded={loaded?.commands ?? []}
          errors={loaded?.errors ?? []}
          onTrust={() => reloadPlugins(true).then(refresh)}
          onUntrust={() => reloadPlugins(false).then(refresh)}
          onReload={() => reloadPlugins().then(refresh)}
          onExample={async () => {
            const rel = ".openbor-editor/plugins/example.js";
            if (files.some((f) => f.file.toLowerCase() === "example.js")) return setStatus("example.js already exists.");
            await api.writeText(root, rel, EXAMPLE_PLUGIN, "utf8");
            await reloadPlugins();
            refresh();
          }}
          onReveal={() => api.reveal(joinPath(root, ".openbor-editor/plugins")).catch(() => api.reveal(joinPath(root, ".openbor-editor")).catch((e) => setStatus(String(e))))}
          onClose={closeDialog}
        />,
      );
    // Re-read after each action so the dialog shows the new state.
    const refresh = async () => {
      const files = await api.listPlugins(root).catch(() => [] as PluginFile[]);
      show(files, pluginsRef.current);
    };
    show(pluginFiles, plugins);
  };

  // ---------- live reload ----------
  // Files edited in other programs (a text editor, an image editor) while the
  // editor is open: reload open files that have no unsaved edits, and warn
  // about ones that do. Images and the file list refresh when the window
  // regains focus.
  const docsRef = useRef(docs);
  docsRef.current = docs;
  useEffect(() => {
    if (!root) return;
    let busy = false;
    let warned = new Set<string>();
    const check = async (refocus: boolean) => {
      if (busy) return;
      busy = true;
      try {
        const open = Object.values(docsRef.current);
        const st = open.length ? await api.statFiles(root, open.map((d) => d.rel)) : [];
        const reloaded: string[] = [];
        for (let i = 0; i < open.length; i++) {
          const o = open[i];
          const before = mtimes.current.get(o.rel);
          mtimes.current.set(o.rel, st[i]);
          if (before === undefined || st[i] == null || st[i] === before) continue;
          const t = await api.readText(joinPath(root, o.rel));
          if (t.text === o.savedText) continue;
          if (serialize(o.doc) !== o.savedText) {
            if (!warned.has(o.rel)) setStatus(`${o.rel} was changed by another program, but you have unsaved edits here. Saving will replace the other version.`);
            warned.add(o.rel);
            continue;
          }
          reloaded.push(o.rel);
          setDocs((d) => {
            const c = d[o.rel];
            if (!c || serialize(c.doc) !== c.savedText) return d;
            return { ...d, [o.rel]: { ...c, doc: parseText(t.text), savedText: t.text, encoding: t.encoding, past: [...c.past.slice(-199), c.doc], future: [] } };
          });
        }
        if (reloaded.length) setStatus(`Reloaded ${reloaded.join(", ")} (changed outside the editor). Undo goes back to the previous text.`);
        if (refocus) {
          warned = new Set();
          const files = await api.listFiles(root);
          if (files.join("|") !== indexRef.current.files.join("|")) setIndex(buildIndex(files));
          clearSpriteCache();
          previewCache.current.clear();
          setAssetsVer((v) => v + 1);
        }
      } catch {
        /* folder briefly unavailable: try again next time */
      } finally {
        busy = false;
      }
    };
    const t = setInterval(() => check(false), 2000);
    const onFocus = () => check(true);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [root]);

  // ---------- 4.0 migration ----------
  /** Apply one-click 4.0 fixes to files (or one line of one file). Unsaved, undoable. */
  const fixFiles = async (rels: string[], onlyLine?: number) => {
    if (!root) return;
    let n = 0;
    const next: Record<string, OpenDoc> = {};
    for (const rel of rels) {
      const o = docs[rel] ?? (await api.readText(joinPath(root, rel)).then((t) => ({ rel, doc: parseText(t.text), encoding: t.encoding, savedText: t.text, past: [], future: [] }) as OpenDoc));
      const fx = findFixes(o.doc).filter((f) => onlyLine === undefined || f.line === onlyLine);
      if (!fx.length) continue;
      n += fx.length;
      const doc = applyFixes(o.doc, fx);
      next[rel] = { ...o, doc, past: [...o.past.slice(-199), o.doc], future: [] };
      const ps = checkDoc(kindOf(kinds, rel), rel, doc, index);
      setProblems((all) => {
        const c = { ...all };
        if (ps.length) c[rel] = ps;
        else delete c[rel];
        return c;
      });
    }
    setDocs((d) => ({ ...d, ...next }));
    setStatus(`Updated ${n} line${n === 1 ? "" : "s"} in ${Object.keys(next).length} file${Object.keys(next).length === 1 ? "" : "s"} to OpenBOR 4.0 commands. Save to keep them; test in game, since timing can differ.`);
  };

  // ---------- release and pak tools ----------
  const parentOf = (p: string) => p.replace(/[\\/][^\\/]*$/, "");
  const baseOf = (p: string) => p.replace(/^.*[\\/]/, "");
  const openRelease = () => {
    if (!root) return;
    const errors = allProblems.filter((p) => p.severity === "error").length;
    setDialog(
      <ReleaseDialog
        defaultName={baseOf(root)}
        defaultParent={joinPath(parentOf(root), "releases")}
        engines={engines}
        engine={engine}
        errors={errors}
        browseFolder={inTauri ? async () => {
          const f = await openDialog({ directory: true, title: "Folder to put the release in" });
          return typeof f === "string" ? f : null;
        } : undefined}
        onBuild={async (r) => {
          if (!(await saveAll())) throw new Error("Couldn't save your changes first.");
          const out = await api.exportRelease(root, r.engine, r.folder, r.name);
          setStatus(`Built ${out.folder} (${out.files} files).`);
          return out;
        }}
        onTest={async (folder, exe) => {
          try {
            logRootRef.current = folder;
            await api.play(folder, exe);
            setRunning(true);
            setStatus(`Running the release in ${folder}. Close the game to see its log.`);
          } catch (e) {
            logRootRef.current = null;
            setStatus(String(e));
          }
        }}
        onReveal={(f) => api.reveal(f).catch((e) => setStatus(String(e)))}
        onClose={closeDialog}
      />,
    );
  };

  /** Unpack someone's .pak into a new folder and open it as a module. */
  const unpackPak = async () => {
    const pak = inTauri
      ? await openDialog({ title: "Pick a .pak file", filters: [{ name: "OpenBOR pak", extensions: ["pak", "PAK"] }] })
      : window.prompt(".pak file path");
    if (typeof pak !== "string" || !pak) return;
    const suggested = joinPath(parentOf(pak), baseOf(pak).replace(/\.pak$/i, "") + " (unpacked)");
    const dest = inTauri ? suggested : window.prompt("Unpack into (new or empty folder)", suggested);
    if (!dest) return;
    try {
      setStatus(`Unpacking ${baseOf(pak)}…`);
      const n = await api.unpackPak(pak, dest);
      setStatus(`Unpacked ${n} files into ${dest}.`);
      await openProject(dest);
    } catch (e) {
      setStatus(`Couldn't unpack: ${e}`);
    }
  };

  useEffect(() => {
    if (!root) return;
    api.findEngines(root).then(setEngines).catch(() => setEngines([]));
  }, [root]);

  const pickEngine = async () => {
    const f = await openDialog({ title: "Pick OpenBOR.exe", filters: [{ name: "OpenBOR", extensions: ["exe", "*"] }] });
    if (typeof f === "string") {
      setEngine(f);
      lsSet(LS_ENGINE, f);
    }
  };

  // ---------- sprites ----------
  const absFor = useCallback(
    (p: string | undefined) => {
      if (!root || !p || p.toLowerCase() === "none") return null;
      const r = resolveRef(index, p);
      return r.path ? joinPath(root, r.path) : null;
    },
    [root, index],
  );

  useEffect(() => {
    let live = true;
    const a = absFor(frame?.path);
    if (a) loadSprite(a).then((s) => live && setSprite(s));
    else setSprite(null);
    const b = onionOn ? absFor(prevFrame?.path) : null;
    if (b) loadSprite(b).then((s) => live && setOnionSprite(s));
    else setOnionSprite(null);
    return () => {
      live = false;
    };
  }, [frame?.path, prevFrame?.path, onionOn, absFor, assetsVer]);

  // Preview playback using each frame's delay (centiseconds) and the anim's loop.
  useEffect(() => {
    if (!playing || !anim || !frame) return;
    const t = setTimeout(() => {
      const n = anim.frames.length;
      const loopOn = anim.loop?.[0] === "1";
      const start = loopOn ? parseInt(anim.loop?.[1] ?? "0", 10) || 0 : 0;
      const end = loopOn && anim.loop?.[2] ? Math.min(n, parseInt(anim.loop[2], 10)) : n;
      let next = frameIdx + 1;
      if (next >= end) next = loopOn ? start : 0;
      setFrameIdx(next);
    }, Math.max(16, frame.state.delay * 10));
    return () => clearTimeout(t);
  }, [playing, anim, frame, frameIdx]);

  // ---------- animation and frame structure ----------
  const closeDialog = useCallback(() => setDialog(null), []);
  /** Image path as written in entity files (index paths may start "Data/"). */
  const asRef = (rel: string) => {
    // Match how the current frame spells its folder when the new image sits beside it.
    const cur = frame?.path ?? "";
    const curDir = cur.slice(0, cur.replace(/\\/g, "/").lastIndexOf("/") + 1);
    const dir = rel.slice(0, rel.lastIndexOf("/") + 1);
    const curRel = frame ? resolveRef(index, frame.path).path : null;
    if (curRel && curRel.slice(0, curRel.lastIndexOf("/") + 1).toLowerCase() === dir.toLowerCase()) return curDir + rel.slice(dir.length);
    return "data/" + rel.slice(5);
  };
  const frameDir = () => {
    const r = frame ? resolveRef(index, frame.path).path : null;
    if (r) return r.slice(0, r.lastIndexOf("/"));
    const self = current ?? "";
    return self.slice(0, self.lastIndexOf("/"));
  };
  const absOf = (rel: string) => (root ? joinPath(root, rel) : rel);
  const animNames = entity?.anims.map((a) => a.name) ?? [];

  // ---------- stages ----------
  const previewCache = useRef(new Map<string, Promise<EntityPreview | null>>());
  useEffect(() => previewCache.current.clear(), [root]);
  /** First frame of an entity's idle (or first) animation, for drawing spawns. */
  const entityPreview = useCallback(
    (name: string): Promise<EntityPreview | null> => {
      const key = name.toLowerCase();
      let p = previewCache.current.get(key);
      if (!p) {
        p = (async () => {
          const entry = models?.entries.find((e) => e.name.toLowerCase() === key);
          const rel = entry ? resolveRef(index, entry.path).path : null;
          if (!rel || !root) return null;
          const edoc = docs[rel]?.doc ?? parseText((await api.readText(joinPath(root, rel))).text);
          const ent = parseEntity(edoc);
          const a = ent.anims.find((x) => x.name.toLowerCase() === "idle" && x.frames.length) ?? ent.anims.find((x) => x.frames.length);
          const f = a?.frames[0];
          const abs = f ? absFor(f.path) : null;
          const sprite = abs ? await loadSprite(abs) : null;
          return sprite && f ? { sprite, offset: f.state.offset } : null;
        })().catch(() => null);
        previewCache.current.set(key, p);
      }
      return p;
    },
    // Deliberately not on docs: previews are a guide, refreshed when the project reopens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [models, index, root, absFor],
  );
  const levelZ = useMemo(() => (levelsDoc && od && odKind === "level" ? zBoundsFor(levelsDoc, "data/" + od.rel.slice(5)) : null), [levelsDoc, od?.rel, odKind]);
  const videoRel = useMemo(() => resolveRef(index, "data/videopc.txt").path ?? resolveRef(index, "data/video.txt").path, [index]);
  // Follow unsaved edits to the video file that the engine reads on PC.
  const videoDocLive = videoRel ? docs[videoRel]?.doc : undefined;
  const screen = useMemo(() => screenSize(videoDocLive ?? videoDoc), [videoDocLive, videoDoc]);
  const levelAbs = useCallback((p: string) => absFor(p), [absFor]);
  const openLine = useCallback((line: number) => {
    setView("text");
    setReveal({ line, nonce: Date.now() });
  }, []);

  const pickImages = (title: string, multi: boolean, then: (paths: string[]) => void, startDir?: string) =>
    setDialog(
      <ImagePicker
        files={index.files}
        startDir={startDir ?? frameDir()}
        multi={multi}
        absFor={absOf}
        title={title}
        onPick={(ps) => then(ps.map(asRef))}
        onClose={closeDialog}
      />,
    );

  const addAnimation = () => {
    if (!od || !entity) return;
    const create = (name: string, path: string, state: FrameState) => {
      applyDoc(ops.addAnim(od.doc, entity, { name, path, state, loop: /^(idle|walk|run|backwalk|up|down)$/.test(name) }));
      setAnimIdx(entity.anims.length);
      setFrameIdx(0);
      setView("visual");
      setStatus(`Added animation ${name}. Add its frames with "+ Frames".`);
    };
    setDialog(
      <NameDialog
        title="New animation"
        suggestions={ANIM_NAMES}
        taken={animNames}
        okLabel={frame ? "Add" : "Next: pick image"}
        onClose={closeDialog}
        onOk={(name) => {
          // Start from the current frame so the anchor and body box are already right.
          if (frame) return create(name, frame.path, { ...frame.state, attack: null });
          setTimeout(() =>
            pickImages(`First frame of ${name}`, false, async ([p]) => {
              const s = await loadSprite(absOf(resolveRef(index, p).path ?? p));
              // Anchor at the bottom centre of the image, where the feet usually are.
              const offset = s ? { x: Math.round(s.width / 2), y: s.height - 2 } : { x: 0, y: 0 };
              create(name, p, { offset, delay: 10, bbox: null, attack: null });
            }),
          );
        }}
      />,
    );
  };

  /** Create an entity file from the starter template and register it in models.txt (both unsaved). */
  const createEntity = async (r: NewEntityResult & { boss?: boolean }) => {
    if (!root || !modelsRel) return setStatus("This module has no data/models.txt to register the entity in.");
    try {
      let text: string;
      if (r.copyOf) {
        // A copy keeps everything (sprite paths still point at the original's images); only the name changes.
        const src = await loadOpenDoc(r.copyOf);
        const nameLine = parseEntity(src.doc).header.commands.find((c) => c.command === "name");
        text = serialize(nameLine ? replaceLine(src.doc, nameLine.line, rewriteArgs(src.doc.lines[nameLine.line].text, [r.name])) : src.doc);
      } else {
        const s = await loadSprite(absOf(r.image));
        const image = "data/" + r.image.slice(5);
        text = newEntityText({ name: r.name, type: r.type, image, width: s?.width ?? 64, height: s?.height ?? 96, starter: r.starter });
      }
      if (r.boss) {
        // Bosses are enemies spawned with "boss 1"; the mark lists it under Bosses until it is placed.
        const d = parseText(text);
        const typeLine = parseEntity(d).header.commands.find((c) => c.command === "type")?.line ?? 0;
        text = serialize(insertLine(d, typeLine + 1, BOSS_MARK));
      }
      const rel = `${r.folder}/${r.name.toLowerCase()}.txt`;
      const mo = docs[modelsRel] ?? (await (async () => {
        const t = await api.readText(joinPath(root, modelsRel));
        return { rel: modelsRel, doc: parseText(t.text), encoding: t.encoding, savedText: t.text, past: [], future: [] } as OpenDoc;
      })());
      const mdoc = addEntry(mo.doc, parseModels(mo.doc), { mode: r.mode, name: r.name, path: rel });
      setDocs((d) => ({
        ...d,
        [modelsRel]: { ...mo, doc: mdoc, past: [...mo.past.slice(-199), mo.doc], future: [] },
        // savedText "" marks it unsaved, so Save writes it.
        [rel]: { rel, doc: parseText(text), encoding: "utf8", savedText: "", past: [], future: [] },
      }));
      setIndex((ix) => buildIndex([...ix.files, rel]));
      setKinds((k) => new Map(k).set(rel, "entity"));
      setCurrent(rel);
      setAnimIdx(0);
      setFrameIdx(0);
      setView("visual");
      setStatus(`Created ${r.name} (${rel}) and added it to models.txt. Save to write both files.`);
    } catch (e) {
      setStatus(`Couldn't create ${r.name}: ${e}`);
    }
  };

  /** Create a stage file from a panel image and add it to a game mode in levels.txt (both unsaved). */
  const createStage = async (set: LevelSet, r: NewStageResult) => {
    if (!root || !levelsRel) return;
    try {
      const rel = `data/levels/${r.name.toLowerCase()}.txt`;
      const ref = (p: string) => (p ? "data/" + p.slice(5) : undefined);
      const text = newStageText({ panel: ref(r.panel)!, background: ref(r.background), music: ref(r.music), repeat: r.repeat });
      const lo = docs[levelsRel] ?? (await (async () => {
        const t = await api.readText(joinPath(root, levelsRel));
        return { rel: levelsRel, doc: parseText(t.text), encoding: t.encoding, savedText: t.text, past: [], future: [] } as OpenDoc;
      })());
      // Re-find the set in the current text by its line.
      const cur = parseLevelOrder(lo.doc).sets.find((s) => s.line === set.line) ?? set;
      const ldoc = addStage(lo.doc, cur, rel, [r.zmin, r.zmax, zAt(cur, cur.steps.length - 1)?.[2] ?? 160]);
      setDocs((d) => ({
        ...d,
        [levelsRel]: { ...lo, doc: ldoc, past: [...lo.past.slice(-199), lo.doc], future: [] },
        [rel]: { rel, doc: parseText(text), encoding: "utf8", savedText: "", past: [], future: [] },
      }));
      setIndex((ix) => buildIndex([...ix.files, rel]));
      setKinds((k) => new Map(k).set(rel, "level"));
      setCurrent(rel);
      setView("visual");
      setStatus(`Created stage ${r.name} (${rel}) and added it to ${cur.name}. Save to write both files.`);
    } catch (e) {
      setStatus(`Couldn't create the stage: ${e}`);
    }
  };

  const newStage = (set: LevelSet) => {
    const last = zAt(set, set.steps.length - 1);
    setDialog(
      <NewStageDialog
        files={index.files}
        setName={set.name}
        zDefault={last ? [last[0], last[1]] : [Math.round(screen.h * 0.67), screen.h - 4]}
        absFor={absOf}
        onOk={(r) => createStage(set, r)}
        onClose={closeDialog}
      />,
    );
  };

  const readDocRel = useCallback(
    async (rel: string) => {
      if (docs[rel]) return docs[rel].doc;
      if (!root) return null;
      try {
        return parseText((await api.readText(joinPath(root, rel))).text);
      } catch {
        return null;
      }
    },
    [docs, root],
  );

  const newEntity = (type?: NewEntityResult["type"], boss?: boolean) =>
    setDialog(
      <NewEntityDialog
        initialType={type}
        title={boss ? "New boss" : undefined}
        files={index.files}
        takenNames={models?.entries.map((e) => e.name) ?? []}
        entities={entityFiles}
        modeOf={(rel) => models?.entries.find((e) => resolveRef(index, e.path).path === rel)?.mode as "load" | "know" | undefined}
        absFor={absOf}
        onOk={(r) => createEntity({ ...r, boss })}
        onClose={closeDialog}
      />,
    );

  // ---------- scripts ----------
  const loadOpenDoc = async (rel: string): Promise<OpenDoc> => {
    if (docs[rel]) return docs[rel];
    const t = await api.readText(joinPath(root!, rel));
    return { rel, doc: parseText(t.text), encoding: t.encoding, savedText: t.text, past: [], future: [] };
  };
  const scriptFiles = index.files.filter((f) => /^data\/.+\.(c|h)$/i.test(f));
  const stageFiles = index.files.filter((f) => kinds.get(f) === "level");
  const entityFiles = (models?.entries ?? [])
    .map((e) => [e.name, resolveRef(index, e.path).path] as [string, string | null])
    .filter((e): e is [string, string] => !!e[1]);

  /** Create a script from a hook's starter code and/or hook it up to an entity or stage (all unsaved). */
  const createScript = async (r: NewScriptResult) => {
    if (!root) return;
    try {
      const ref = "data/" + r.path.slice(5);
      const add: Record<string, OpenDoc> = {};
      if (r.create) {
        const where = r.target === "level" ? "level" : r.target === "global" ? "global" : "entity";
        const hook = r.hook ? findHook(where, r.hook) : undefined;
        const text = hook ? scriptStub(hook) : libraryStub(r.path.replace(/^.*\//, ""));
        add[r.path] = { rel: r.path, doc: parseText(text), encoding: "utf8", savedText: "", past: [], future: [] };
      }
      if (r.owner && r.hook) {
        const o = await loadOpenDoc(r.owner);
        const ndoc = r.target === "entity" ? setEntityHook(o.doc, parseEntity(o.doc), r.hook, ref) : setLevelHook(o.doc, r.hook, ref);
        add[r.owner] = { ...o, doc: ndoc, past: [...o.past.slice(-199), o.doc], future: [] };
        setScriptUses((u) => ({ ...u, [r.path.toLowerCase()]: [...(u[r.path.toLowerCase()] ?? []), { hook: r.hook!, by: r.owner!, where: r.target as "entity" | "level" }] }));
      }
      setDocs((d) => ({ ...d, ...add }));
      if (r.create) setIndex((ix) => buildIndex([...ix.files, r.path]));
      setCurrent(r.path);
      setView("text");
      const who = r.owner ? ` and set it as ${r.hook} of ${r.owner.replace(/^.*\//, "")}` : "";
      setStatus(`${r.create ? "Created" : "Linked"} ${r.path}${who}. Save to write the files.`);
    } catch (e) {
      setStatus(`Couldn't create the script: ${e}`);
    }
  };

  const newScript = (initial?: { target: ScriptTarget; owner?: string }) =>
    setDialog(
      <NewScriptDialog
        files={index.files}
        entities={entityFiles}
        stages={stageFiles}
        hooks={{ entity: hooksFor("entity"), level: hooksFor("level"), global: hooksFor("global") }}
        initial={initial}
        onOk={createScript}
        onClose={closeDialog}
      />,
    );

  /** Hook lines of the open entity or stage, for the Scripts menu. */
  const ownHooks = od && (odKind === "entity" || odKind === "level") ? hookLines(odKind === "entity" ? (entity?.header.commands ?? []) : scanCommands(od.doc)) : [];
  const curUses = od ? (scriptUses[od.rel.toLowerCase()] ?? []) : [];
  const hookVars = useMemo(
    () => [...new Set(curUses.flatMap((u) => findHook(u.where, u.hook)?.vars ?? []).concat(od && /^data\/scripts\/[^/]+\.c$/i.test(od.rel) ? (findHook("global", od.rel.replace(/^.*\//, "").toLowerCase())?.vars ?? []) : []))],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(curUses), od?.rel],
  );
  /** Open a path written in a file (data/..., or an #include), relative to the module. */
  const openRef = (ref: string) => {
    const r = resolveRef(index, ref).path;
    if (r) openFile(r);
    else setStatus(`${ref} isn't in this module.`);
  };

  const renameAnimation = () =>
    entity &&
    anim &&
    od &&
    setDialog(
      <NameDialog
        title={`Rename ${anim.name}`}
        initial={anim.name}
        suggestions={ANIM_NAMES}
        taken={animNames}
        okLabel="Rename"
        onClose={closeDialog}
        onOk={(name) => applyDoc(ops.renameAnim(od.doc, entity, animIdx, name))}
      />,
    );

  const duplicateAnimation = () =>
    entity &&
    anim &&
    od &&
    setDialog(
      <NameDialog
        title={`Copy ${anim.name} as`}
        suggestions={ANIM_NAMES}
        taken={animNames}
        okLabel="Copy"
        onClose={closeDialog}
        onOk={(name) => {
          applyDoc(ops.duplicateAnim(od.doc, entity, animIdx, name));
          setAnimIdx(entity.anims.length);
          setFrameIdx(0);
        }}
      />,
    );

  const deleteAnimation = () => {
    if (!entity || !anim || !od) return;
    applyDoc(ops.deleteAnim(od.doc, entity, animIdx));
    setAnimIdx((i) => Math.max(0, Math.min(i, entity.anims.length - 2)));
    setFrameIdx(0);
    setStatus(`Deleted animation ${anim.name}. Ctrl+Z brings it back.`);
  };

  const frameOp = (fn: () => TextDoc, nextFrame: number) => {
    setPlaying(false);
    applyDoc(fn());
    setFrameIdx(nextFrame);
  };
  const addFrames = () =>
    entity &&
    anim &&
    od &&
    pickImages(`Add frames to ${anim.name}`, true, (paths) =>
      frameOp(() => ops.insertFrames(od.doc, entity, animIdx, frameIdx, paths), frameIdx + 1),
    );
  const changeImage = () =>
    entity &&
    anim &&
    od &&
    pickImages(`Image for frame ${frameIdx + 1}`, false, ([p]) => frameOp(() => ops.setFramePath(od.doc, entity, animIdx, frameIdx, p), frameIdx));

  // ---------- keyboard ----------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    const inField = (e.target as HTMLElement)?.closest?.("input, select, textarea, .monaco-editor, .modal");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveFromUser();
      return;
    }
    if (e.key === "F5") {
      e.preventDefault();
      play();
      return;
    }
    if (inField) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
    } else if (anim && (e.key === "ArrowRight" || e.key === ".")) {
      setFrameIdx((i) => Math.min(anim.frames.length - 1, i + 1));
    } else if (anim && (e.key === "ArrowLeft" || e.key === ",")) {
      setFrameIdx((i) => Math.max(0, i - 1));
    } else if (e.key === " ") {
      e.preventDefault();
      setPlaying((p) => !p);
    } else if (e.key === "1") setTool("offset");
    else if (e.key === "2") setTool("bbox");
    else if (e.key === "3") setTool("attack");
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // ---------- render ----------
  const entries = (models?.entries ?? []).filter((e) => e.name.toLowerCase().includes(filter.toLowerCase()));
  const otherTxt = index.files.filter(
    (f) => /\.txt$/i.test(f) && /^data\//i.test(f) && !/^data\/chars\//i.test(f) && f.toLowerCase().includes(filter.toLowerCase()),
  );
  const logLinks = (line: string) => {
    const m = /(data\/[^\s,'"!]+\.(?:txt|c|h))'?,?\s*(?:line\s+(\d+))?/i.exec(line);
    if (!m) return null;
    const r = resolveRef(index, m[1]);
    return r.path ? { rel: r.path, line: m[2] ? parseInt(m[2], 10) : undefined } : null;
  };

  // ---------- Game Builder data ----------
  const builder = (() => {
    const lo = levelsDoc ? parseLevelOrder(levelsDoc) : null;
    const levelModes = new Map<string, string[]>();
    for (const set of lo?.sets ?? [])
      for (const st of set.steps)
        if (st.kind === "file") {
          const r = resolveRef(index, st.args[0] ?? "").path?.toLowerCase();
          if (r) levelModes.set(r, [...new Set([...(levelModes.get(r) ?? []), set.name])]);
        }
    const levelName = (rel: string) => rel.replace(/^.*\//, "").replace(/\.txt$/i, "");
    const bosses = new Set<string>();
    const spawnedIn = new Map<string, string[]>();
    for (const [rel, li] of Object.entries(levelInfos)) {
      li.bosses.forEach((b) => bosses.add(b.toLowerCase()));
      for (const n of new Set(li.spawns.map((x) => x.toLowerCase()))) spawnedIn.set(n, [...(spawnedIn.get(n) ?? []), levelName(rel)]);
    }
    const entities: EntityCardData[] = (models?.entries ?? []).map((e) => {
      const rel = resolveRef(index, e.path).path;
      const info = rel ? (entityInfos[rel] ?? null) : null;
      const isBoss = bosses.has(e.name.toLowerCase()) || !!info?.bossMark;
      return {
        name: e.name,
        rel,
        mode: e.mode,
        info,
        section: info ? sectionOf(info, isBoss) : "other",
        levels: spawnedIn.get(e.name.toLowerCase()) ?? [],
        problems: rel ? (problems[rel]?.length ?? 0) : 1,
        dirty: !!(rel && docs[rel] && dirty(docs[rel])),
      };
    });
    const levelRels = [...kinds].filter(([, k]) => k === "level").map(([r]) => r);
    const levels: LevelCardData[] = levelRels.map((rel) => ({
      rel,
      name: levelName(rel),
      info: levelInfos[rel] ?? null,
      modes: levelModes.get(rel.toLowerCase()) ?? [],
      problems: problems[rel]?.length ?? 0,
      dirty: !!(docs[rel] && dirty(docs[rel])),
    }));
    const scenes = [...kinds].filter(([, k]) => k === "scene").map(([r]) => r);
    const selects = [...kinds].filter(([, k]) => k === "select").map(([r]) => r);
    const snd = soundFiles(index.files);
    const scripts = scriptFiles.map((f) => {
      const u = scriptUses[f.toLowerCase()] ?? [];
      const g = /^data\/scripts\/[^/]+\.c$/i.test(f) && findHook("global", f.replace(/^.*\//, "").toLowerCase());
      return { rel: f, uses: u.length ? u.map((x) => `${x.hook} of ${x.by.replace(/^.*\//, "").replace(/\.txt$/i, "")}`).join(", ") : g ? `Run by the engine: ${g.doc}` : "Not used (may be #included)" };
    });
    const inModes = levels.filter((l) => l.modes.length);
    const count = (id: SectionId) => entities.filter((e) => e.section === id).length;
    const steps = nextSteps({
      players: count("players"),
      enemies: count("enemies") + count("bosses"),
      bosses: entities.filter((e) => e.section === "bosses" && e.levels.length).length,
      levelsInModes: inModes.length,
      levelsWithoutEnemies: inModes.filter((l) => l.info && !l.info.spawns.some((n) => {
        const en = entities.find((e) => e.name.toLowerCase() === n.toLowerCase());
        return en && (en.section === "enemies" || en.section === "bosses");
      })).map((l) => l.name),
      hasSelect: selects.length > 0,
      errors: allProblems.filter((p) => p.severity === "error").length,
      modes: lo,
    });
    const counts: Partial<Record<SectionId, number>> = {
      players: count("players"),
      enemies: count("enemies"),
      bosses: count("bosses"),
      allies: count("allies"),
      items: count("items"),
      other: count("other"),
      levels: levels.length,
      modes: lo?.sets.length ?? 0,
      scenes: scenes.length,
      select: selects.length,
      sounds: snd.music.length + snd.sounds.length,
      scripts: scripts.length,
    };
    return { lo, entities, levels, scenes, selects, snd, scripts, steps, counts };
  })();
  const sectionCounts = builder.counts as Record<SectionId, number | undefined>;
  const newLevelFromBuilder = () => {
    const set = builder.lo?.sets[0];
    if (!set) return setStatus("This game has no game mode in data/levels.txt to add a level to.");
    newStage(set);
  };
  const newScene = () =>
    setDialog(
      <NameDialog
        title="New cutscene"
        taken={builder.scenes.map((r) => r.replace(/^.*\//, "").replace(/\.txt$/i, ""))}
        okLabel="Create"
        onClose={closeDialog}
        onOk={(name) => {
          const rel = `data/scenes/${name.toLowerCase()}.txt`;
          setDocs((d) => ({ ...d, [rel]: { rel, doc: parseText("# Cutscene: add animated GIFs with + Animation, then add this scene to a game mode.\r\n"), encoding: "utf8", savedText: "", past: [], future: [] } }));
          setIndex((ix) => buildIndex([...ix.files, rel]));
          setKinds((k) => new Map(k).set(rel, "scene"));
          setCurrent(rel);
          setView("visual");
          setStatus(`Created ${rel}. Save to write it; add it to a game mode in Game modes to play it.`);
        }}
      />,
    );

  // ---------- select screens ----------
  const selectEditorOn = !!root && ((!od && page === "select") || (!!od && odKind === "select" && view === "visual"));
  const selectRel = od && odKind === "select" ? od.rel : selScreen;
  useEffect(() => {
    if (selectEditorOn) ensureDocs([levelsRel, modelsRel, selectRel]);
  }, [selectEditorOn, levelsRel, modelsRel, selectRel, ensureDocs]);
  // A screen that no longer exists (e.g. after reopening) falls back to the default one.
  useEffect(() => {
    if (selScreen && !index.files.includes(selScreen)) setSelScreen(null);
  }, [index, selScreen]);

  const newSelectScreen = (setLine: number | null) => {
    const lv = levelsRel ? (docs[levelsRel]?.doc ?? levelsDoc) : levelsDoc;
    const modes = lv ? SelS.modeRules(parseLevelOrder(lv)) : [];
    const players: NewSelectPlayer[] = (models?.entries ?? [])
      .filter((e) => {
        const r = resolveRef(index, e.path).path;
        return r && entityInfos[r]?.type === "player";
      })
      .map((e) => ({ name: e.name, know: e.mode === "know" }));
    setDialog(
      <NewSelectWizard
        files={index.files}
        modes={modes.map((m) => ({ name: m.set.name, line: m.set.line, usesDefault: m.start.kind === "default" }))}
        players={players}
        preselect={setLine}
        defaultBackground={SelS.findImage(index.files, "data/bgs/select")}
        defaultMusic={SelS.findMusic(index.files, "data/music/menu")}
        absFor={levelAbs}
        onClose={closeDialog}
        onOk={(r) => createSelectScreen(r).then(closeDialog)}
      />,
    );
  };

  /** Write a new select file and make the chosen game modes open with it (all unsaved, undoable). */
  const createSelectScreen = async (res: NewSelectResult) => {
    if (!root) return;
    // Use the module's own spelling of the data folder (Data/ vs data/ matters off Windows).
    const top = index.files.find((f) => /^data\//i.test(f))?.split("/")[0] ?? "data";
    const r = { ...res, rel: top + res.rel.slice(4) };
    const text = newSelectText({ background: r.background ?? undefined, music: r.music?.path, musicLoop: r.music?.loop, players: r.players ?? [], loads: r.loads });
    const add: Record<string, OpenDoc> = { [r.rel]: { rel: r.rel, doc: parseText(text), encoding: "utf8", savedText: "", past: [], future: [] } };
    const usedIn: string[] = [];
    if (r.modeLines.length && levelsRel) {
      const lo = await loadOpenDoc(levelsRel);
      let d = lo.doc;
      // Bottom-up, so earlier sets' line numbers stay valid while editing later ones.
      for (const line of [...r.modeLines].sort((x, y) => y - x)) {
        const order = parseLevelOrder(d);
        const mode = SelS.modeRules(order).find((m) => m.set.line === line);
        if (!mode) continue;
        d = SelS.setStartScreen(d, order, mode, "data/" + r.rel.slice(5));
        usedIn.push(mode.set.name);
      }
      if (d !== lo.doc) {
        add[levelsRel] = { ...lo, doc: d, past: [...lo.past.slice(-199), lo.doc], future: [] };
        multiUndo.current.push(levelsRel);
      }
    }
    setDocs((d) => ({ ...d, ...add }));
    setIndex((ix) => buildIndex([...ix.files, r.rel]));
    setKinds((k) => new Map(k).set(r.rel, "select"));
    if (od) openFile(r.rel);
    else setSelScreen(r.rel);
    setStatus(`Created ${r.rel}${usedIn.length ? `, opening ${usedIn.reverse().join(", ")}` : ""}. Save to write it.`);
  };

  /** Edit a module file through the undo history, loading it first when it isn't open. */
  const editFile = async (rel: string, fn: (doc: TextDoc) => TextDoc) => {
    const o = await loadOpenDoc(rel);
    setDocs((d) => {
      const cur = d[rel] ?? o;
      const doc = fn(cur.doc);
      if (doc === cur.doc) return d;
      return { ...d, [rel]: { ...cur, doc, past: [...cur.past.slice(-199), cur.doc], future: [] } };
    });
    multiUndo.current = [...multiUndo.current.slice(-199), rel];
    multiRedo.current = [];
  };

  const selectEditor = (fixed: boolean) => (
    <SelectScreenEditor
      key={selectRel ?? "default"}
      screenRel={selectRel}
      fixed={fixed}
      onPickScreen={(rel) => (od ? rel && openFile(rel) : setSelScreen(rel))}
      selectFiles={builder.selects}
      selDoc={selectRel ? (docs[selectRel]?.doc ?? null) : null}
      levels={levelsRel ? (docs[levelsRel]?.doc ?? levelsDoc) : null}
      levelsRel={levelsRel}
      modelsDoc={modelsRel ? (docs[modelsRel]?.doc ?? null) : null}
      models={models}
      modelsRel={modelsRel}
      apply={applyTo}
      undo={multiUndoStep}
      redo={multiRedoStep}
      canUndo={multiUndo.current.length > 0}
      files={index.files}
      screen={screen}
      resolve={(p) => resolveRef(index, p).path}
      absFor={levelAbs}
      readDoc={readDocRel}
      pickImage={(title, dir, then) => pickImages(title, false, ([p]) => then(p), dir)}
      onNewSelectFile={newSelectScreen}
      openText={(rel) => (openFile(rel), setView("text"))}
      openFile={(rel) => (openFile(rel), setView("visual"))}
      root={root}
      editFile={editFile}
      onFilesWritten={(rels) => setIndex((ix) => (rels.every((r) => ix.files.includes(r)) ? ix : buildIndex([...ix.files, ...rels.filter((r) => !ix.files.includes(r))])))}
      onStatus={setStatus}
    />
  );

  const filesPage = (
    <div className="files-page">
      <input className="filter" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="files-cols sidebar">
          {root && (
            <>
              <h4>
                Entities ({models?.entries.length ?? 0})
                {modelsRel && (
                  <>
                    <button className="link" onClick={() => newEntity()} title="New character, enemy or item from a starter template">
                      + New
                    </button>
                    <button className="link" onClick={() => (openFile(modelsRel), setView("visual"))} title="Edit models.txt as a table">
                      Edit list
                    </button>
                  </>
                )}
              </h4>
              <ul>
                {entries.map((e) => {
                  const r = resolveRef(index, e.path);
                  return (
                    <li
                      key={e.line}
                      className={`${r.path === current ? "sel" : ""} ${r.path ? "" : "missing"}`}
                      title={r.path ? e.path : `Missing file: ${e.path}`}
                      onClick={() => r.path && openFile(r.path)}
                    >
                      <span className={`mode ${e.mode}`}>{e.mode}</span> {e.name}
                      {r.path && docs[r.path] && dirty(docs[r.path]) && <span className="flag">•</span>}
                      {r.path && problems[r.path] && (
                        <span className={`flag ${problems[r.path].some((p) => p.severity === "error") ? "err" : "warn"}`}>⚠{problems[r.path].length}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
              <h4>Other files</h4>
              <ul>
                {otherTxt.map((f) => (
                  <li key={f} className={f === current ? "sel" : ""} onClick={() => openFile(f)}>
                    {f.replace(/^data\//i, "")}
                    {docs[f] && dirty(docs[f]) && <span className="flag">•</span>}
                  </li>
                ))}
              </ul>
              <h4>
                Scripts ({scriptFiles.length})
                <button className="link" onClick={() => newScript()} title="New script for an entity, a stage or the whole game">
                  + New
                </button>
              </h4>
              <ul>
                {scriptFiles
                  .filter((f) => f.toLowerCase().includes(filter.toLowerCase()))
                  .map((f) => {
                    const uses = scriptUses[f.toLowerCase()] ?? [];
                    const global = /^data\/scripts\/[^/]+\.c$/i.test(f) && findHook("global", f.replace(/^.*\//, "").toLowerCase());
                    return (
                      <li
                        key={f}
                        className={`${f === current ? "sel" : ""} ${problems[f] ? "has-problem" : ""}`}
                        onClick={() => openFile(f)}
                        title={uses.length ? uses.map((u) => `${u.hook} of ${u.by.replace(/^.*\//, "")}`).join("\n") : global ? `Run by the engine: ${global.doc}` : "Not used by any entity or stage (may be #included)"}
                      >
                        {f.replace(/^data\/scripts\//i, "").replace(/^data\//i, "")}
                        {docs[f] && dirty(docs[f]) && <span className="flag">•</span>}
                        {problems[f] && <span className="flag err">⚠{problems[f].length}</span>}
                        {!uses.length && !global && <span className="muted"> ·</span>}
                      </li>
                    );
                  })}
              </ul>
            </>
          )}
      </div>
    </div>
  );

  return (
    <div className="app">
      <header className="toolbar">
        <strong className="brand">OpenBOR Editor</strong>
        <button onClick={startNewGame} title="Make a new game from scratch">
          New game…
        </button>
        <button onClick={pickProject}>Open game…</button>
        <button onClick={unpackPak} title="Extract a game's .pak into a folder and open it">
          Unpack .pak…
        </button>
        <button onClick={saveFromUser} disabled={!anyDirty} title="Ctrl+S">
          Save{anyDirty ? " •" : ""}
        </button>
        <button onClick={undo} disabled={!od?.past.length} title="Ctrl+Z">
          Undo
        </button>
        <button onClick={redo} disabled={!od?.future.length} title="Ctrl+Y">
          Redo
        </button>
        <select
          className="tools-menu"
          value=""
          disabled={!root}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "__plugins") openPlugins();
            else if (v) runPluginCommand(+v);
          }}
          title="Plugin commands"
        >
          <option value="">Tools{plugins?.commands.length ? ` (${plugins.commands.length})` : ""}</option>
          {plugins?.commands.map((c, i) => (
            <option key={i} value={i}>
              {c.title}
            </option>
          ))}
          <option value="__plugins">Plugins…</option>
        </select>
        <span className="spacer" />
        <select
          className="engine"
          title={engine || "Pick the OpenBOR engine to play with"}
          value={engine}
          onChange={(e) => {
            if (e.target.value === "__browse") pickEngine();
            else {
              setEngine(e.target.value);
              lsSet(LS_ENGINE, e.target.value);
            }
          }}
        >
          {!engine && <option value="">Engine: not set</option>}
          {[...new Set([engine, ...engines].filter(Boolean))].map((p) => (
            <option key={p} value={p}>
              Engine: {engineLabel(p)}
            </option>
          ))}
          <option value="__browse">Browse for OpenBOR.exe…</option>
        </select>
        <button
          className={`problems-btn ${allProblems.some((p) => p.severity === "error") ? "has-errors" : allProblems.length ? "has-warnings" : ""}`}
          onClick={() => setShowProblems((s) => !s)}
          disabled={!root}
          title="Compatibility and missing-file checks"
        >
          ⚠ {allProblems.length} problem{allProblems.length === 1 ? "" : "s"}
        </button>
        <button onClick={openRelease} disabled={!root || running} title="Pack the game into a .pak and build a folder you can share">
          Release…
        </button>
        <label className="check small" title="When you save while the game is running, close it and start it again so it picks up the changes (OpenBOR only reads files at startup)">
          <input
            type="checkbox"
            checked={restartOnSave}
            onChange={(e) => {
              setRestartOnSave(e.target.checked);
              lsSet(LS_RESTART, e.target.checked ? "1" : "0");
            }}
          />{" "}
          Restart on save
        </label>
        {running ? (
          <button className="play" onClick={stopGame} title="Close the game">
            ■ Stop
          </button>
        ) : (
          <button className="play" onClick={play} disabled={!root} title="F5: saves, then runs the engine on this module">
            ▶ Play
          </button>
        )}
      </header>

      {wizard && (
        <NewGameWizard
          engine={engine}
          pickFolder={pickFolder}
          onCancel={() => setWizard(false)}
          onDone={async (folder) => {
            setWizard(false);
            await openProject(folder);
            setStatus(`Made your new game in ${folder}. Press ▶ Play to try it, then replace the placeholder figures and backgrounds with your own art.`);
          }}
        />
      )}
      <div className="main">
        <aside className="sidebar" hidden={!root}>
          {root && (
            <nav className="gb-nav">
              {SECTIONS.map((sec) => (
                <button
                  key={sec.id}
                  className={!od && page === sec.id ? "on" : od && page === sec.id ? "parent" : ""}
                  onClick={() => (setPage(sec.id), setCurrent(null))}
                  title={sec.blurb}
                >
                  <span className="gb-icon">{sec.icon}</span> {sec.title}
                  {sectionCounts[sec.id] != null && <span className="gb-count">{sectionCounts[sec.id]}</span>}
                </button>
              ))}
            </nav>
          )}
        </aside>

        <section className="center">
          {!od && !root && (
            <StartScreen
              recent={recent}
              onNew={startNewGame}
              onOpen={pickProject}
              onOpenRecent={(p) => openProject(p)}
              onForget={forgetRecent}
            />
          )}
          {!od && root && page === "select" && selectEditor(false)}
          {!od && root && page !== "select" && (
            <GameBuilder
              section={page}
              go={setPage}
              gameName={root.replace(/^.*[\\/]/, "")}
              entities={builder.entities}
              levels={builder.levels}
              modes={(builder.lo?.sets ?? []).map((st) => ({ name: st.name, stages: st.steps.filter((x) => x.kind === "file").length }))}
              scenes={builder.scenes}
              selects={builder.selects}
              music={builder.snd.music}
              sounds={builder.snd.sounds}
              scripts={builder.scripts}
              files={index.files}
              steps={builder.steps}
              entityPreview={entityPreview}
              absFor={(ref) => absFor(ref)}
              absOf={absOf}
              open={(rel) => (openFile(rel), setView("visual"))}
              newEntity={newEntity}
              newLevel={newLevelFromBuilder}
              newScene={newScene}
              newScript={() => newScript()}
              play={play}
              filesPage={filesPage}
            />
          )}
          {od && (
            <>
              <div className="doc-bar">
                <button className="back" onClick={() => setCurrent(null)} title="Back to the Game Builder">
                  ‹ {SECTIONS.find((x) => x.id === page)?.title}
                </button>
                <span className="doc-title">
                  {entity?.header.name ?? od.rel} {entity?.header.type && <small>{entity.header.type}</small>}
                </span>
                {entity && entity.anims.length > 0 && view === "visual" && (
                  <select value={animIdx} onChange={(e) => (setAnimIdx(+e.target.value), setFrameIdx(0))}>
                    {entity.anims.map((a, i) => (
                      <option key={a.line} value={i}>
                        {a.name} ({a.frames.length})
                      </option>
                    ))}
                  </select>
                )}
                {entity && odKind === "entity" && view === "visual" && (
                  <div className="seg small">
                    <button onClick={addAnimation} title="New animation">
                      + Anim
                    </button>
                    {anim && (
                      <>
                        <button onClick={renameAnimation}>Rename</button>
                        <button onClick={duplicateAnimation} title="Copy this animation under a new name">
                          Copy
                        </button>
                        <button onClick={deleteAnimation} title="Delete this animation (Ctrl+Z to undo)">
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                )}
                {(odKind === "entity" || odKind === "level") && (
                  <select
                    className="scripts-menu"
                    value=""
                    title="Scripts this file runs"
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "__new") newScript({ target: odKind === "level" ? "level" : "entity", owner: od.rel });
                      else if (v) openRef(v);
                    }}
                  >
                    <option value="">Scripts ({ownHooks.length})</option>
                    {ownHooks.map((h) => (
                      <option key={h.line} value={h.path}>
                        {h.hook}: {h.path.replace(/^.*\//, "")}
                      </option>
                    ))}
                    <option value="__new">+ Add a script…</option>
                  </select>
                )}
                {curUses.length > 0 && (
                  <span
                    className="muted small ellipsis"
                    title={curUses.map((u) => `${u.hook} of ${u.by}`).join("\n") + (hookVars.length ? `\n\ngetlocalvar: ${hookVars.join(", ")}` : "")}
                  >
                    Run as{" "}
                    {[...new Set(curUses.map((u) => u.hook))]
                      .map((h) => {
                        const by = curUses.filter((u) => u.hook === h).map((u) => u.by.replace(/^.*\//, "").replace(/\.txt$/i, ""));
                        return `${h} of ${by.length > 2 ? `${by.length} ${curUses.find((u) => u.hook === h)!.where === "level" ? "stages" : "entities"}` : by.join(" and ")}`;
                      })
                      .join(", ")}
                  </span>
                )}
                <span className="spacer" />
                <div className="seg">
                  <button className={view === "visual" ? "on" : ""} onClick={() => setView("visual")} disabled={!hasVisual}>
                    Visual
                  </button>
                  {odKind === "entity" && entity && (
                    <button className={view === "colours" ? "on" : ""} onClick={() => setView("colours")} title="Palettes and alternate colour sets">
                      Colours
                    </button>
                  )}
                  <button className={view === "text" ? "on" : ""} onClick={() => setView("text")}>
                    Text
                  </button>
                </div>
              </div>

              {view === "colours" && odKind === "entity" && entity && root ? (
                <PaletteView
                  key={od.rel}
                  doc={od.doc}
                  entity={entity}
                  onApply={applyDoc}
                  resolve={(p) => resolveRef(index, p).path}
                  root={root}
                  previewPath={frame?.path ?? entity.anims.find((a) => a.name.toLowerCase() === "idle")?.frames[0]?.path ?? entity.anims[0]?.frames[0]?.path ?? null}
                  files={index.files}
                  onStatus={setStatus}
                  onFileWritten={(rel) => setIndex((ix) => (ix.files.includes(rel) ? ix : buildIndex([...ix.files, rel])))}
                />
              ) : view === "visual" && odKind === "video" ? (
                <VideoSettingsView
                  key={od.rel}
                  rel={od.rel}
                  doc={od.doc}
                  onApply={applyDoc}
                  files={index.files}
                  other={(() => {
                    const pc = resolveRef(index, "data/videopc.txt").path;
                    const std = resolveRef(index, "data/video.txt").path;
                    if (!pc || !std) return null;
                    return od.rel === pc ? { rel: std, active: false } : { rel: pc, active: true };
                  })()}
                  openText={(line) => (setView("text"), setReveal({ line, nonce: Date.now() }))}
                  openFile={(rel) => (openFile(rel), setView("visual"))}
                />
              ) : view === "visual" && odKind === "levelorder" ? (
                <LevelOrderView
                  doc={od.doc}
                  onApply={applyDoc}
                  files={index.files}
                  screen={screen}
                  resolve={(p) => resolveRef(index, p).path}
                  absFor={levelAbs}
                  readDoc={readDocRel}
                  openFile={(rel) => (openFile(rel), setView("visual"))}
                  onNewStage={newStage}
                />
              ) : view === "visual" && odKind === "level" ? (
                <LevelView
                  key={od.rel}
                  doc={od.doc}
                  onApply={applyDoc}
                  absFor={levelAbs}
                  zBounds={levelZ}
                  screen={screen}
                  entityNames={models?.entries.map((e) => e.name) ?? []}
                  entityPreview={entityPreview}
                  pickImage={(title, then) => {
                    const first = parseLevelLayersDir(od.doc);
                    pickImages(title, false, ([p]) => then(p), first);
                  }}
                  onOpenLine={openLine}
                />
              ) : view === "visual" && (odKind === "scene" || odKind === "select") ? (
                (() => {
                  const common = {
                    doc: od.doc,
                    onApply: applyDoc,
                    files: index.files,
                    screen,
                    absFor: levelAbs,
                    pickImage: (title: string, dir: string, then: (rel: string) => void) => pickImages(title, false, ([p]) => then(p), dir),
                  };
                  return odKind === "scene" ? <SceneView key={od.rel} {...common} /> : selectEditor(true);
                })()
              ) : view === "visual" && odKind === "models" ? (
                <ModelsTable doc={od.doc} index={index} onApply={applyDoc} onOpen={openFile} />
              ) : view === "visual" && odKind === "entity" && !entity?.anims.length ? (
                <div className="empty">
                  <p>No animations in this file yet.</p>
                  <button className="primary" onClick={addAnimation}>
                    + Add an animation
                  </button>
                </div>
              ) : view === "text" || !entity?.anims.length ? (
                <TextEditor path={od.rel} text={serialize(od.doc)} onChange={onTextChange} revealLine={reveal} problems={problems[od.rel] ?? []} kind={kindOf(kinds, od.rel)} files={index.files} hookVars={hookVars} onOpenRef={openRef} />
              ) : (
                anim &&
                frame && (
                  <div className="anim-view">
                    <div className="canvas-col">
                      <div className="tools">
                        <div className="seg">
                          <button className={tool === "offset" ? "on" : ""} onClick={() => setTool("offset")} title="1">
                            Anchor
                          </button>
                          <button className={`body ${tool === "bbox" ? "on" : ""}`} onClick={() => setTool("bbox")} title="2">
                            Body box
                          </button>
                          <button className={`hit ${tool === "attack" ? "on" : ""}`} onClick={() => setTool("attack")} title="3">
                            Attack box
                          </button>
                        </div>
                        <label className="check">
                          <input type="checkbox" checked={onionOn} onChange={(e) => setOnionOn(e.target.checked)} /> Onion skin
                        </label>
                        <span className="spacer" />
                        <span className="hint">Zoom {zoom}x (scroll)</span>
                      </div>
                      <AnimCanvas
                        state={frame.state}
                        sprite={sprite}
                        onion={onionOn && prevFrame ? { state: prevFrame.state, sprite: onionSprite } : null}
                        tool={tool}
                        zoom={zoom}
                        slot={anim.advancedCollision ? boxSlot : 0}
                        onCommit={(p, v) => (p === "offset" ? setProp(p, v as FrameState[FrameProp]) : setBox(p, v as Box | AttackBox | null))}
                        onZoom={setZoom}
                      />
                      <div className="timeline">
                        <button className="playbtn" onClick={() => setPlaying((p) => !p)} title="Space">
                          {playing ? "❚❚" : "▶"}
                        </button>
                        <div className="frames">
                          {anim.frames.map((f, i) => (
                            <button
                              key={f.line}
                              className={`fr ${i === frameIdx ? "on" : ""} ${f.state.attack || f.state.slots?.some((s) => s.kind === "attack" && s.box) ? "has-hit" : ""}`}
                              onClick={() => (setPlaying(false), setFrameIdx(i))}
                              title={`${f.path}\ndelay ${f.state.delay}`}
                            >
                              <b>{i + 1}</b>
                              <small>{f.state.delay}</small>
                            </button>
                          ))}
                        </div>
                        <div className="seg small frame-ops">
                          <button onClick={addFrames} title="Add frames from images, after this one">
                            + Frames
                          </button>
                          <button disabled={frameIdx === 0} onClick={() => frameOp(() => ops.moveFrame(od.doc, entity, animIdx, frameIdx, -1), frameIdx - 1)} title="Move this frame earlier">
                            ◀
                          </button>
                          <button
                            disabled={frameIdx >= anim.frames.length - 1}
                            onClick={() => frameOp(() => ops.moveFrame(od.doc, entity, animIdx, frameIdx, 1), frameIdx + 1)}
                            title="Move this frame later"
                          >
                            ▶
                          </button>
                          <button onClick={() => frameOp(() => ops.duplicateFrame(od.doc, entity, animIdx, frameIdx), frameIdx + 1)} title="Duplicate this frame">
                            Dup
                          </button>
                          <button onClick={changeImage} title="Change this frame's image">
                            Image…
                          </button>
                          <button
                            disabled={anim.frames.length <= 1}
                            onClick={() => frameOp(() => ops.deleteFrame(od.doc, entity, animIdx, frameIdx), Math.max(0, frameIdx - 1))}
                            title="Delete this frame (Ctrl+Z to undo)"
                          >
                            ✕
                          </button>
                        </div>
                        <span className="hint">
                          loop {anim.loop ? anim.loop.join(" ") : "off"} · ← → frames
                        </span>
                      </div>
                    </div>
                    <Inspector anim={anim} frame={frame} frameIndex={frameIdx} onSet={setProp} slot={anim.advancedCollision ? boxSlot : 0} onSlot={setBoxSlot} onBox={setBox} />
                  </div>
                )
              )}
            </>
          )}
        </section>
      </div>

      {showProblems && root && (
        <div className="log problems">
          <div className="log-head">
            <strong>Problems</strong>
            <small>Commands OpenBOR 4.0 doesn't recognise, and missing files. Click one to open it.</small>
            <span className="spacer" />
            {allProblems.some((p) => p.fixable) && (
              <button onClick={() => fixFiles([...new Set(allProblems.filter((p) => p.fixable).map((p) => p.file))])} title="Rewrite old commands as their OpenBOR 4.0 equivalents (unsaved; Ctrl+Z per file)">
                Fix all for 4.0 ({allProblems.filter((p) => p.fixable).length})
              </button>
            )}
            <button onClick={() => setShowProblems(false)}>Close</button>
          </div>
          <pre>
            {allProblems.length === 0 && <div className="ok">No problems found.</div>}
            {allProblems.map((p, i) => (
              <div key={i} className={`link ${p.severity === "error" ? "bad" : "warn"}`} onClick={() => openFile(p.file, p.line + 1)}>
                {p.severity === "error" ? "✖" : "⚠"} {p.file}:{p.line + 1} {p.message}
                {p.fixable && (
                  <button
                    className="link fix"
                    onClick={(e) => {
                      e.stopPropagation();
                      fixFiles([p.file], p.line);
                    }}
                  >
                    Fix
                  </button>
                )}
              </div>
            ))}
          </pre>
        </div>
      )}

      {log !== null && (
        <div className="log">
          <div className="log-head">
            <strong>Engine log</strong> <small>Logs/OpenBorLog.txt</small>
            <span className="spacer" />
            <button onClick={() => setLog(null)}>Close</button>
          </div>
          <pre>
            {log.split(/\r?\n/).map((l, i) => {
              const link = logLinks(l);
              const bad = /error|not understood|invalid|fatal|can't|cannot|failed/i.test(l);
              return (
                <div key={i} className={`${bad ? "bad" : ""} ${link ? "link" : ""}`} onClick={() => link && openFile(link.rel, link.line)}>
                  {l || " "}
                </div>
              );
            })}
          </pre>
        </div>
      )}

      {dialog}

      <footer className="status">
        <span>{status}</span>
        <span className="spacer" />
        {od && <span>{od.rel} · {od.encoding}</span>}
      </footer>
    </div>
  );
}
