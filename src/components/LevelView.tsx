/**
 * Stage editor: the level laid out left to right with its panels and layers,
 * the walkable z band, walls, holes, basemaps and every spawn drawn where it
 * appears. Edits go through core/level.ts, one undo step per gesture.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { TextDoc } from "../core/text";
import * as L from "../core/level";
import { Level, Shape, Basemap, SpawnEntry, ZBounds, Layer, LayerKind } from "../core/level";
import { loadSprite, Sprite } from "../images";
import { NumField } from "./Fields";

export interface EntityPreview {
  sprite: Sprite;
  offset: { x: number; y: number };
}

interface Props {
  doc: TextDoc;
  onApply: (doc: TextDoc) => void;
  /** Absolute path for a path written in the level (null if the file is missing). */
  absFor: (ref: string) => string | null;
  zBounds: ZBounds | null;
  screen: { w: number; h: number };
  entityNames: string[];
  entityPreview: (name: string) => Promise<EntityPreview | null>;
  pickImage: (title: string, then: (path: string) => void) => void;
  onOpenLine: (line: number) => void;
}

type Tool = "select" | "wall" | "hole" | "basemap" | "spawn";
type Sel = { type: "wall" | "hole" | "basemap" | "entry"; index: number } | null;
type Drag =
  | { kind: "pan"; startX: number; viewX: number }
  | { kind: "move"; sx: number; sz: number; moved: boolean }
  | { kind: "handle"; corner: number; moved: boolean }
  | { kind: "draw"; x0: number; z0: number; x1: number; z1: number }
  | null;

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 6];

const LAYER_LABEL: Record<LayerKind, string> = {
  background: "Background",
  bglayer: "BG layer",
  layer: "Layer",
  fglayer: "FG layer",
  panel: "Panel",
  frontpanel: "Front panel",
};

function pointInPoly(x: number, z: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi) inside = !inside;
  }
  return inside;
}

/** Corner handles of a wall or hole: which fields each one changes. */
function dragCorner(s: Shape, corner: number, x: number, z: number): Partial<Shape> {
  const zFront = Math.round(z);
  switch (corner) {
    case 0: // front-left: lowerleft and the front edge
      return { lowerleft: Math.round(x - s.x), z: zFront, depth: s.depth + (zFront - s.z) };
    case 1: // front-right
      return { lowerright: Math.round(x - s.x), z: zFront, depth: s.depth + (zFront - s.z) };
    case 2: // back-right: upperright and depth
      return { upperright: Math.round(x - s.x), depth: Math.max(1, Math.round(s.z - z)) };
    default: // back-left
      return { upperleft: Math.round(x - s.x), depth: Math.max(1, Math.round(s.z - z)) };
  }
}

export function LevelView({ doc, onApply, absFor, zBounds, screen, entityNames, entityPreview, pickImage, onOpenLine }: Props) {
  const lv = useMemo(() => L.parseLevel(doc), [doc]);
  const [tool, setTool] = useState<Tool>("select");
  const [zoom, setZoom] = useState(2);
  const [viewX, setViewX] = useState(0);
  const [cam, setCam] = useState(0);
  const [sel, setSel] = useState<Sel>(null);
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [showFront, setShowFront] = useState(false);
  const [spawnName, setSpawnName] = useState(entityNames[0] ?? "");
  const [images, setImages] = useState<Record<string, Sprite | null>>({});
  const [previews, setPreviews] = useState<Record<string, EntityPreview | null>>({});
  const [size, setSize] = useState({ w: 800, h: 500 });
  type Preview = { shape?: Shape; basemap?: Basemap; spawn?: { x: number; z: number } } | null;
  const [preview, setPreviewState] = useState<Preview>(null);
  // The ref holds the latest value for pointerup, which can arrive before a re-render.
  const previewRef = useRef<Preview>(null);
  const setPreview = (p: Preview) => {
    previewRef.current = p;
    setPreviewState(p);
  };
  const drag = useRef<Drag>(null);
  const [drawRect, setDrawRect] = useState<Drag>(null);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  // ---------- assets ----------
  useEffect(() => {
    let live = true;
    for (const l of lv.layers) {
      if (l.path in images) continue;
      const abs = absFor(l.path);
      if (!abs) {
        setImages((m) => ({ ...m, [l.path]: null }));
        continue;
      }
      loadSprite(abs).then((s) => live && setImages((m) => ({ ...m, [l.path]: s })));
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lv.layers, absFor]);

  useEffect(() => {
    let live = true;
    const names = new Set(lv.entries.filter((e) => e.kind === "spawn").map((e) => e.name.toLowerCase()));
    if (spawnName) names.add(spawnName.toLowerCase());
    for (const n of names) {
      if (n in previews) continue;
      setPreviews((m) => ({ ...m, [n]: null }));
      entityPreview(n).then((p) => live && setPreviews((m) => ({ ...m, [n]: p })));
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lv.entries, spawnName]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---------- layout ----------
  const panels = L.panelSequence(lv);
  const panelX: number[] = [];
  let stageW = 0;
  for (const p of panels) {
    panelX.push(stageW);
    stageW += images[p.path]?.width ?? 0;
  }
  const bg = lv.layers.find((l) => l.kind === "background");
  const bgImg = bg ? images[bg.path] : null;
  const spawnX = (e: SpawnEntry) => e.at + (e.coords?.x ?? 0);
  const maxSpawn = Math.max(0, ...lv.entries.map((e) => Math.max(e.at + screen.w, spawnX(e) + 50)));
  const levelW = Math.max(stageW, bgImg?.width ?? 0, screen.w, maxSpawn);
  const stageH = Math.max(screen.h, ...panels.map((p) => images[p.path]?.height ?? 0), bgImg?.height ?? 0, zBounds ? zBounds.max + 16 : 0);
  const maxView = Math.max(0, levelW - size.w / zoom);

  // Selection as of the latest event (state can lag behind fast pointer events).
  const selRef = useRef<Sel>(null);
  selRef.current = sel;
  const selectNow = (v: Sel) => {
    selRef.current = v;
    setSel(v);
  };
  const objOf = (v: Sel) => ({
    shape: v && (v.type === "wall" || v.type === "hole") ? (v.type === "wall" ? lv.walls : lv.holes)[v.index] ?? null : null,
    base: v?.type === "basemap" ? lv.basemaps[v.index] ?? null : null,
    entry: v?.type === "entry" ? lv.entries[v.index] ?? null : null,
  });
  const selShape = sel && (sel.type === "wall" || sel.type === "hole") ? (sel.type === "wall" ? lv.walls : lv.holes)[sel.index] : null;
  const selBase = sel?.type === "basemap" ? lv.basemaps[sel.index] : null;
  const selEntry = sel?.type === "entry" ? lv.entries[sel.index] : null;
  const shapeNow = (s: Shape) => (preview?.shape && selShape === s ? preview.shape : s);
  const baseNow = (b: Basemap) => (preview?.basemap && selBase === b ? preview.basemap : b);

  // ---------- drawing ----------
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = false;
    g.fillStyle = "#0d0f13";
    g.fillRect(0, 0, size.w, size.h);
    const top = Math.max(8, (size.h - stageH * zoom) / 2);
    const X = (x: number) => (x - viewX) * zoom;
    const Y = (z: number) => top + z * zoom;
    const img = (s: Sprite, x: number, y: number) => g.drawImage(s.bitmap, X(x), Y(y), s.width * zoom, s.height * zoom);

    // Stage area
    g.fillStyle = "#1a1d24";
    g.fillRect(X(0), Y(0), levelW * zoom, stageH * zoom);

    lv.layers.forEach((l, i) => {
      if (hidden.has(i)) return;
      const s = images[l.path];
      if (!s) return;
      if (l.kind === "background") {
        for (let x = 0; x < levelW; x += s.width) img(s, x, 0);
      } else if (l.kind === "bglayer" || l.kind === "layer" || l.kind === "fglayer") {
        // Args after the path: [z (layer/fglayer)] xratio zratio xpos zpos xspacing zspacing xrepeat ...
        const o = l.kind === "bglayer" ? 0 : 1;
        const n = (k: number) => parseFloat(l.args[k + o] ?? "") || 0;
        const xpos = n(3);
        const zpos = n(4);
        const step = s.width + n(5);
        const rep = l.args[7 + o] === undefined ? -1 : n(7);
        if (l.kind === "fglayer" && !showFront) return;
        for (let k = 0, x = xpos; (rep < 0 ? x < levelW : k < rep) && k < 400; k++, x += step) img(s, x, zpos);
      }
    });
    panels.forEach((p, k) => {
      const i = lv.layers.indexOf(p);
      const s = images[p.path];
      if (!hidden.has(i) && s) img(s, panelX[k], 0);
    });
    if (showFront) {
      lv.layers.forEach((l, i) => {
        const s = images[l.path];
        if (l.kind !== "frontpanel" || hidden.has(i) || !s) return;
        g.globalAlpha = 0.6;
        for (let x = 0; x < levelW; x += s.width) img(s, x, 0);
        g.globalAlpha = 1;
      });
    }

    // Past the last panel the screen can't scroll (engine: width = panels x panel width).
    if (stageW > 0 && levelW > stageW) {
      g.fillStyle = "rgba(0,0,0,0.6)";
      g.fillRect(X(stageW), Y(0), (levelW - stageW) * zoom, stageH * zoom);
      g.strokeStyle = "#ef4444";
      g.beginPath();
      g.moveTo(X(stageW), Y(0));
      g.lineTo(X(stageW), Y(stageH));
      g.stroke();
      g.fillStyle = "#fca5a5";
      g.font = "11px sans-serif";
      g.fillText("stage end", X(stageW) + 4, Y(stageH) - 5);
    }

    // Walkable band
    if (zBounds) {
      g.fillStyle = "rgba(0,0,0,0.35)";
      g.fillRect(X(0), Y(0), levelW * zoom, zBounds.min * zoom);
      g.fillRect(X(0), Y(zBounds.max), levelW * zoom, (stageH - zBounds.max) * zoom);
      g.strokeStyle = "rgba(250,204,21,0.7)";
      g.setLineDash([6, 4]);
      for (const z of [zBounds.min, zBounds.max]) {
        g.beginPath();
        g.moveTo(X(0), Y(z));
        g.lineTo(X(levelW), Y(z));
        g.stroke();
      }
      g.setLineDash([]);
    }

    // Basemaps, holes, walls
    lv.basemaps.forEach((b0, i) => {
      const b = baseNow(b0);
      const on = selBase === b0;
      g.fillStyle = "rgba(34,197,94,0.22)";
      g.strokeStyle = on ? "#fff" : "#22c55e";
      g.lineWidth = on ? 2 : 1;
      g.fillRect(X(b.x), Y(b.z - b.d), b.w * zoom, b.d * zoom);
      g.strokeRect(X(b.x), Y(b.z - b.d), b.w * zoom, b.d * zoom);
      g.fillStyle = "#86efac";
      g.font = "11px sans-serif";
      g.fillText(`basemap ${i + 1} (${b.miny}→${b.maxy})`, X(b.x) + 3, Y(b.z - b.d) + 12);
    });
    const poly = (s: Shape, fill: string, stroke: string, on: boolean) => {
      const pts = L.shapeCorners(s);
      g.beginPath();
      pts.forEach(([x, z], k) => (k ? g.lineTo(X(x), Y(z)) : g.moveTo(X(x), Y(z))));
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      g.strokeStyle = on ? "#fff" : stroke;
      g.lineWidth = on ? 2 : 1;
      g.stroke();
      if (on) {
        g.fillStyle = "#fff";
        for (const [x, z] of pts) g.fillRect(X(x) - 4, Y(z) - 4, 8, 8);
      }
    };
    lv.holes.forEach((h) => poly(shapeNow(h), "rgba(10,10,20,0.65)", "#a78bfa", selShape === h));
    lv.walls.forEach((w) => {
      const s = shapeNow(w);
      poly(s, "rgba(249,115,22,0.22)", "#f97316", selShape === w);
      g.fillStyle = "#fdba74";
      g.font = "11px sans-serif";
      g.fillText(`${s.alt}`, X(s.x + s.lowerleft) + 3, Y(s.z) - 3);
    });

    // Spawns
    lv.entries.forEach((e) => {
      const on = selEntry === e;
      if (e.kind !== "spawn") {
        // Control entries (wait, group...) mark the scroll position where they trigger.
        g.strokeStyle = on ? "#fff" : "rgba(147,197,253,0.6)";
        g.setLineDash([2, 3]);
        g.beginPath();
        g.moveTo(X(e.at), Y(0));
        g.lineTo(X(e.at), Y(stageH));
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = on ? "#fff" : "#93c5fd";
        g.font = "11px sans-serif";
        g.fillText(e.name.split(" ")[0], X(e.at) + 3, Y(0) + 12);
        return;
      }
      const p = on && preview?.spawn ? preview.spawn : { x: e.coords?.x ?? 0, z: e.coords?.z ?? 0 };
      const wx = e.at + p.x;
      const wz = p.z - (e.coords?.a ?? 0);
      const pv = previews[e.name.toLowerCase()];
      if (pv) {
        g.globalAlpha = on ? 1 : 0.9;
        g.drawImage(pv.sprite.bitmap, X(wx - pv.offset.x), Y(wz - pv.offset.y), pv.sprite.width * zoom, pv.sprite.height * zoom);
        g.globalAlpha = 1;
      }
      g.fillStyle = on ? "#fff" : "#ef4444";
      g.beginPath();
      g.arc(X(wx), Y(wz), on ? 5 : 4, 0, Math.PI * 2);
      g.fill();
      g.font = on ? "bold 11px sans-serif" : "11px sans-serif";
      g.fillStyle = on ? "#fff" : "#fecaca";
      g.fillText(`${e.name} @${e.at}`, X(wx) + 6, Y(wz) + 4);
    });

    // Camera: what the player sees when the screen has scrolled to `cam`.
    g.strokeStyle = "rgba(255,255,255,0.85)";
    g.setLineDash([8, 5]);
    g.lineWidth = 1.5;
    g.strokeRect(X(cam), Y(0), screen.w * zoom, screen.h * zoom);
    g.setLineDash([]);
    g.fillStyle = "#fff";
    g.font = "11px sans-serif";
    g.fillText(`screen at ${cam}`, X(cam) + 4, Y(screen.h) - 5);

    // Shape being drawn
    if (drawRect?.kind === "draw") {
      const { x0, z0, x1, z1 } = drawRect;
      g.strokeStyle = "#fff";
      g.setLineDash([4, 3]);
      g.strokeRect(X(Math.min(x0, x1)), Y(Math.min(z0, z1)), Math.abs(x1 - x0) * zoom, Math.abs(z1 - z0) * zoom);
      g.setLineDash([]);
    }
  });

  // ---------- interaction ----------
  const toWorld = (ev: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const top = Math.max(8, (size.h - stageH * zoom) / 2);
    return { x: Math.round((ev.clientX - r.left) / zoom + viewX), z: Math.round((ev.clientY - r.top - top) / zoom) };
  };

  const hit = (x: number, z: number): Sel => {
    const tol = 6 / zoom;
    for (let i = lv.entries.length - 1; i >= 0; i--) {
      const e = lv.entries[i];
      if (e.kind !== "spawn") continue;
      const wx = spawnX(e);
      const wz = (e.coords?.z ?? 0) - (e.coords?.a ?? 0);
      const pv = previews[e.name.toLowerCase()];
      if (Math.hypot(x - wx, z - wz) <= tol + 3) return { type: "entry", index: i };
      if (pv && x >= wx - pv.offset.x && x <= wx - pv.offset.x + pv.sprite.width && z >= wz - pv.offset.y && z <= wz - pv.offset.y + pv.sprite.height)
        return { type: "entry", index: i };
    }
    for (let i = lv.walls.length - 1; i >= 0; i--) if (pointInPoly(x, z, L.shapeCorners(lv.walls[i]))) return { type: "wall", index: i };
    for (let i = lv.holes.length - 1; i >= 0; i--) if (pointInPoly(x, z, L.shapeCorners(lv.holes[i]))) return { type: "hole", index: i };
    for (let i = lv.basemaps.length - 1; i >= 0; i--) {
      const b = lv.basemaps[i];
      if (x >= b.x && x <= b.x + b.w && z >= b.z - b.d && z <= b.z) return { type: "basemap", index: i };
    }
    for (let i = lv.entries.length - 1; i >= 0; i--) {
      const e = lv.entries[i];
      if (e.kind !== "spawn" && Math.abs(x - e.at) <= tol) return { type: "entry", index: i };
    }
    return null;
  };

  const onDown = (ev: React.PointerEvent) => {
    const cur = objOf(selRef.current);
    (ev.target as HTMLElement).setPointerCapture(ev.pointerId);
    const { x, z } = toWorld(ev);
    if (ev.button === 1 || ev.button === 2) {
      drag.current = { kind: "pan", startX: ev.clientX, viewX };
      return;
    }
    if (tool === "wall" || tool === "hole" || tool === "basemap") {
      drag.current = { kind: "draw", x0: x, z0: z, x1: x, z1: z };
      setDrawRect(drag.current);
      return;
    }
    if (tool === "spawn") return;
    if (cur.shape) {
      const corner = L.shapeCorners(cur.shape).findIndex(([cx, cz]) => Math.abs(cx - x) <= 6 / zoom && Math.abs(cz - z) <= 6 / zoom);
      if (corner >= 0) {
        drag.current = { kind: "handle", corner, moved: false };
        return;
      }
    }
    const h = hit(x, z);
    selectNow(h);
    setPreview(null);
    if (h) {
      drag.current = { kind: "move", sx: x, sz: z, moved: false };
      if (h.type === "entry") setCam(Math.max(0, lv.entries[h.index].at));
    } else drag.current = { kind: "pan", startX: ev.clientX, viewX };
  };

  const onMove = (ev: React.PointerEvent) => {
    const cur = objOf(selRef.current);
    const d = drag.current;
    if (!d) return;
    const { x, z } = toWorld(ev);
    if (d.kind === "pan") {
      setViewX(Math.min(maxView, Math.max(0, d.viewX - (ev.clientX - d.startX) / zoom)));
    } else if (d.kind === "draw") {
      drag.current = { ...d, x1: x, z1: z };
      setDrawRect(drag.current);
    } else if (d.kind === "handle" && cur.shape) {
      d.moved = true;
      setPreview({ shape: { ...cur.shape, ...dragCorner(cur.shape, d.corner, x, z) } });
    } else if (d.kind === "move") {
      const dx = x - d.sx;
      const dz = z - d.sz;
      if (!dx && !dz && !d.moved) return;
      d.moved = true;
      if (cur.shape) setPreview({ shape: { ...cur.shape, x: cur.shape.x + dx, z: cur.shape.z + dz } });
      else if (cur.base) setPreview({ basemap: { ...cur.base, x: cur.base.x + dx, z: cur.base.z + dz } });
      else if (cur.entry?.kind === "spawn") setPreview({ spawn: { x: (cur.entry.coords?.x ?? 0) + dx, z: (cur.entry.coords?.z ?? 0) + dz } });
    }
  };

  const onUp = (ev: React.PointerEvent) => {
    const cur = objOf(selRef.current);
    const d = drag.current;
    drag.current = null;
    const { x, z } = toWorld(ev);
    if (tool === "spawn" && ev.button === 0 && spawnName) {
      const next = L.addSpawn(doc, lv, { name: spawnName, at: cam, x: x - cam, z });
      onApply(next);
      const index = L.parseLevel(next).entries.findIndex((e) => e.at === cam && e.name === spawnName && e.coords?.x === x - cam && e.coords?.z === z);
      selectNow(index >= 0 ? { type: "entry", index } : null);
      return;
    }
    if (!d) return;
    if (d.kind === "draw") {
      setDrawRect(null);
      const x0 = Math.min(d.x0, d.x1);
      const w = Math.abs(d.x1 - d.x0);
      const zFront = Math.max(d.z0, d.z1);
      const depth = Math.abs(d.z1 - d.z0);
      if (w < 2 || depth < 2) return;
      if (tool === "basemap") {
        onApply(L.addBasemap(doc, lv, { x: x0, z: zFront, w, d: depth, miny: 0, maxy: 0 }));
        selectNow({ type: "basemap", index: lv.basemaps.length });
      } else {
        const kind = tool as "wall" | "hole";
        onApply(L.addShape(doc, lv, kind, { x: x0, z: zFront, upperleft: 0, lowerleft: 0, upperright: w, lowerright: w, depth, alt: kind === "wall" ? 1000 : 0 }));
        selectNow({ type: kind, index: (kind === "wall" ? lv.walls : lv.holes).length });
      }
      setTool("select");
      return;
    }
    const pv = previewRef.current;
    if ((d.kind === "move" || d.kind === "handle") && d.moved && pv) {
      if (pv.shape && cur.shape) onApply(L.setShape(doc, cur.shape, pv.shape));
      else if (pv.basemap && cur.base) onApply(L.setBasemap(doc, cur.base, pv.basemap));
      else if (pv.spawn && cur.entry) onApply(L.moveSpawn(doc, lv, cur.entry, pv.spawn));
    }
    setPreview(null);
  };

  const onWheel = (ev: React.WheelEvent) => {
    if (ev.ctrlKey) {
      setZoom((zm) => {
        const i = ZOOMS.findIndex((z) => z >= zm - 0.001);
        return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.length - 1 : i) + (ev.deltaY < 0 ? 1 : -1)))];
      });
      return;
    }
    const delta = (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY) / zoom;
    setViewX((v) => Math.min(maxView, Math.max(0, v + delta)));
  };

  // Delete key removes the selection.
  const removeSel = () => {
    if (!sel) return;
    if (selShape) onApply(L.deleteLines(doc, [selShape.line]));
    else if (selBase) onApply(L.deleteLines(doc, [selBase.line]));
    else if (selEntry) onApply(L.deleteEntry(doc, selEntry));
    setSel(null);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, select, textarea, .modal")) return;
      if (e.key === "Delete" || e.key === "Backspace") removeSel();
      else if (e.key === "Escape") (setSel(null), setTool("select"));
      else if (e.key === "v") setTool("select");
      else if (e.key === "w") setTool("wall");
      else if (e.key === "h") setTool("hole");
      else if (e.key === "b") setTool("basemap");
      else if (e.key === "s") setTool("spawn");
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  // Keep the selection valid after edits change the lists.
  useEffect(() => {
    if (!sel) return;
    const list = sel.type === "wall" ? lv.walls : sel.type === "hole" ? lv.holes : sel.type === "basemap" ? lv.basemaps : lv.entries;
    if (sel.index >= list.length) setSel(null);
  }, [lv, sel]);

  const cursor = tool === "select" ? "default" : "crosshair";

  return (
    <div className="level-view">
      <div className="canvas-col">
        <div className="tools">
          <div className="seg">
            {(
              [
                ["select", "Select", "V"],
                ["wall", "Wall", "W"],
                ["hole", "Hole", "H"],
                ["basemap", "Basemap", "B"],
                ["spawn", "Spawn", "S"],
              ] as [Tool, string, string][]
            ).map(([t, label, key]) => (
              <button key={t} className={tool === t ? "on" : ""} onClick={() => setTool(t)} title={`${label} (${key})`}>
                {label}
              </button>
            ))}
          </div>
          {tool === "spawn" && (
            <select value={spawnName} onChange={(e) => setSpawnName(e.target.value)} title="Entity to place">
              {entityNames.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          )}
          <label className="check">
            <input type="checkbox" checked={showFront} onChange={(e) => setShowFront(e.target.checked)} /> Foreground
          </label>
          <span className="spacer" />
          <span className="hint">
            {tool === "spawn"
              ? `Click to place ${spawnName} in the screen at ${cam}`
              : tool === "select"
                ? "Drag to move, corners to reshape, empty space to scroll. Del deletes."
                : `Drag to draw a ${tool}`}{" "}
            · Zoom {zoom.toFixed(1)}x (Ctrl+wheel)
          </span>
        </div>
        <div className="level-host" ref={host} onContextMenu={(e) => e.preventDefault()}>
          <canvas
            ref={canvas}
            style={{ width: size.w, height: size.h, cursor }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onWheel={onWheel}
          />
        </div>
        <div className="camera-bar">
          <label title="Scroll position the screen has reached. New spawns appear in this screen and trigger at this point.">
            Screen at
            <input type="range" min={0} max={Math.max(0, (stageW || levelW) - screen.w)} value={cam} onChange={(e) => setCam(+e.target.value)} />
          </label>
          <NumField label="" value={cam} onCommit={(v) => setCam(Math.max(0, v))} width={60} />
          <button onClick={() => setViewX(Math.min(maxView, Math.max(0, cam + screen.w / 2 - size.w / zoom / 2)))}>Show</button>
          <span className="spacer" />
          <span className="hint">
            Stage {levelW}×{stageH} · screen {screen.w}×{screen.h}
            {zBounds ? ` · walkable z ${zBounds.min}–${zBounds.max}` : " · no z in levels.txt"}
          </span>
        </div>
      </div>

      <aside className="inspector level-inspector">
        {selShape && (
          <ShapePanel
            s={selShape}
            onSet={(v) => onApply(L.setShape(doc, selShape, v))}
            onDelete={removeSel}
            onOpen={() => onOpenLine(selShape.line + 1)}
          />
        )}
        {selBase && (
          <section>
            <h4>Basemap</h4>
            <p className="muted">A raised or sloped floor: height goes from min at the left edge to max at the right.</p>
            <div className="row">
              {(["x", "z", "w", "d", "miny", "maxy"] as const).map((k) => (
                <NumField key={k} label={k} value={selBase[k]} onCommit={(v) => onApply(L.setBasemap(doc, selBase, { [k]: v }))} width={56} />
              ))}
            </div>
            <div className="row">
              <button onClick={() => onOpenLine(selBase.line + 1)}>Show in text</button>
              <button onClick={removeSel}>Delete</button>
            </div>
          </section>
        )}
        {selEntry && (
          <EntryPanel
            e={selEntry}
            names={entityNames}
            onSetCommand={(cmd, args) => onApply(L.setEntryCommand(doc, selEntry, cmd, args))}
            onMove={(v) => onApply(L.moveSpawn(doc, lv, selEntry, v))}
            onSetAt={(at) => (onApply(L.setEntryAt(doc, lv, selEntry, at)), setCam(at))}
            onDelete={removeSel}
            onOpen={() => onOpenLine(selEntry.start + 1)}
          />
        )}
        {!sel && (
          <StagePanel
            lv={lv}
            images={images}
            hidden={hidden}
            onToggle={(i) =>
              setHidden((h) => {
                const n = new Set(h);
                if (n.has(i)) n.delete(i);
                else n.add(i);
                return n;
              })
            }
            onSetOrder={(o) => onApply(L.setOrder(doc, lv, o))}
            onAddLayer={(kind) =>
              pickImage(`Image for the new ${LAYER_LABEL[kind].toLowerCase()}`, (p) =>
                onApply(L.addLayer(doc, lv, kind, p, kind === "panel" ? ["none", "none"] : [])),
              )
            }
            onChangeLayer={(l) => pickImage(`New image for ${LAYER_LABEL[l.kind].toLowerCase()}`, (p) => onApply(L.setLayerPath(doc, l, p)))}
            onRemoveLayer={(l) => onApply(L.deleteLines(doc, [l.line]))}
            onSelectEntry={(i) => (setSel({ type: "entry", index: i }), setCam(lv.entries[i].at), setViewX(Math.min(maxView, Math.max(0, lv.entries[i].at - 20))))}
            onAddControl={(cmd) => onApply(L.addControlEntry(doc, lv, cmd, cam))}
            cam={cam}
          />
        )}
      </aside>
    </div>
  );
}

function ShapePanel({ s, onSet, onDelete, onOpen }: { s: Shape; onSet: (v: Partial<Shape>) => void; onDelete: () => void; onOpen: () => void }) {
  return (
    <section>
      <h4>{s.kind === "wall" ? "Wall" : "Hole"}</h4>
      <p className="muted">
        {s.kind === "wall"
          ? "Blocks movement. Entities can stand on top when they are higher than its height."
          : "Entities that walk in fall and die."}{" "}
        Front edge at z, back edge at z − depth; corners are x offsets.
      </p>
      <div className="row">
        <NumField label="x" value={s.x} onCommit={(v) => onSet({ x: v })} width={56} />
        <NumField label="z (front)" value={s.z} onCommit={(v) => onSet({ z: v })} width={56} />
        <NumField label="depth" value={s.depth} onCommit={(v) => onSet({ depth: Math.max(1, v) })} width={56} />
      </div>
      <div className="row">
        <NumField label="back left" value={s.upperleft} onCommit={(v) => onSet({ upperleft: v })} width={56} />
        <NumField label="back right" value={s.upperright} onCommit={(v) => onSet({ upperright: v })} width={56} />
      </div>
      <div className="row">
        <NumField label="front left" value={s.lowerleft} onCommit={(v) => onSet({ lowerleft: v })} width={56} />
        <NumField label="front right" value={s.lowerright} onCommit={(v) => onSet({ lowerright: v })} width={56} />
      </div>
      {s.kind === "wall" && (
        <div className="row">
          <NumField label="height" value={s.alt} onCommit={(v) => onSet({ alt: v })} width={70} />
        </div>
      )}
      <div className="row">
        <button onClick={onOpen}>Show in text</button>
        <button onClick={onDelete}>Delete</button>
      </div>
    </section>
  );
}

const ENTRY_FIELDS: [string, string, string][] = [
  ["health", "Health", "Overrides the entity's health"],
  ["alias", "Display name", "Name shown on the life bar (alias)"],
  ["map", "Remap", "Colour remap number"],
  ["item", "Drops item", "Entity dropped when defeated"],
  ["aggression", "Aggression", "AI aggression override"],
];

function EntryPanel({
  e,
  names,
  onSetCommand,
  onMove,
  onSetAt,
  onDelete,
  onOpen,
}: {
  e: SpawnEntry;
  names: string[];
  onSetCommand: (cmd: string, args: string[] | null) => void;
  onMove: (v: { x?: number; z?: number; a?: number }) => void;
  onSetAt: (at: number) => void;
  onDelete: () => void;
  onOpen: () => void;
}) {
  const val = (c: string) => e.commands.filter((x) => x.command === c).pop()?.args.join(" ") ?? "";
  const flag = (c: string) => val(c) !== "" && val(c) !== "0";
  const known = new Set(["spawn", "coords", ...ENTRY_FIELDS.map((f) => f[0]), "boss", "flip"]);
  const other = e.commands.filter((c) => !known.has(c.command));
  if (e.kind !== "spawn")
    return (
      <section>
        <h4>{e.kind === "wait" ? "Wait" : e.kind === "group" ? "Group" : "Entry"}</h4>
        <p className="muted">
          {e.kind === "wait"
            ? "Scrolling stops here until every enemy on screen is defeated."
            : e.kind === "group"
              ? "Limits how many enemies are on screen at once (min max)."
              : e.name}
        </p>
        {e.kind === "group" && (
          <div className="row">
            <input defaultValue={val("group")} key={val("group")} onBlur={(ev) => ev.target.value.trim() && onSetCommand("group", ev.target.value.trim().split(/\s+/))} />
          </div>
        )}
        <div className="row">
          <NumField label="at (scroll)" value={e.at} onCommit={onSetAt} width={70} />
        </div>
        <div className="row">
          <button onClick={onOpen}>Show in text</button>
          <button onClick={onDelete}>Delete</button>
        </div>
      </section>
    );
  return (
    <section>
      <h4>Spawn</h4>
      <div className="row">
        <label className="field">
          <span>Entity</span>
          <select value={names.find((n) => n.toLowerCase() === e.name.toLowerCase()) ?? e.name} onChange={(ev) => onSetCommand("spawn", [ev.target.value])}>
            {!names.some((n) => n.toLowerCase() === e.name.toLowerCase()) && <option>{e.name}</option>}
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="row">
        <NumField label="at (scroll)" value={e.at} onCommit={onSetAt} width={60} />
        <NumField label="x in screen" value={e.coords?.x ?? 0} onCommit={(v) => onMove({ x: v })} width={56} />
        <NumField label="z" value={e.coords?.z ?? 0} onCommit={(v) => onMove({ z: v })} width={50} />
        <NumField label="altitude" value={e.coords?.a ?? 0} onCommit={(v) => onMove({ a: v })} width={50} />
      </div>
      <p className="muted">
        Appears when the screen scrolls to {e.at}. x counts from the screen's left edge: negative comes in from the left, past
        the screen width from the right.
      </p>
      {ENTRY_FIELDS.map(([cmd, label, title]) => (
        <div className="row" key={cmd + val(cmd)}>
          <label className="field" title={title}>
            <span>{label}</span>
            <input
              defaultValue={val(cmd)}
              placeholder="default"
              onBlur={(ev) => {
                const v = ev.target.value.trim();
                if (v !== val(cmd)) onSetCommand(cmd, v ? v.split(/\s+/) : null);
              }}
              onKeyDown={(ev) => ev.key === "Enter" && (ev.target as HTMLInputElement).blur()}
            />
          </label>
        </div>
      ))}
      <div className="row">
        <label className="check">
          <input type="checkbox" checked={flag("boss")} onChange={(ev) => onSetCommand("boss", ev.target.checked ? ["1"] : null)} /> Boss
        </label>
        <label className="check">
          <input type="checkbox" checked={flag("flip")} onChange={(ev) => onSetCommand("flip", ev.target.checked ? ["1"] : null)} /> Face left
        </label>
      </div>
      {other.length > 0 && (
        <div className="muted other-cmds">
          Also: {other.map((c) => [c.command, ...c.args].join(" ")).join(" · ")}
        </div>
      )}
      <div className="row">
        <button onClick={onOpen}>Show in text</button>
        <button onClick={onDelete}>Delete</button>
      </div>
    </section>
  );
}

function StagePanel({
  lv,
  images,
  hidden,
  onToggle,
  onSetOrder,
  onAddLayer,
  onChangeLayer,
  onRemoveLayer,
  onSelectEntry,
  onAddControl,
  cam,
}: {
  lv: Level;
  images: Record<string, Sprite | null>;
  hidden: Set<number>;
  onToggle: (i: number) => void;
  onSetOrder: (o: string) => void;
  onAddLayer: (k: LayerKind) => void;
  onChangeLayer: (l: Layer) => void;
  onRemoveLayer: (l: Layer) => void;
  onSelectEntry: (i: number) => void;
  onAddControl: (cmd: string) => void;
  cam: number;
}) {
  let panelNo = 0;
  return (
    <>
      <section>
        <h4>Layers</h4>
        <ul className="layer-list">
          {lv.layers.map((l, i) => {
            const letter = l.kind === "panel" ? String.fromCharCode(97 + panelNo++) : null;
            const img = images[l.path];
            return (
              <li key={l.line} className={hidden.has(i) ? "off" : ""}>
                <input type="checkbox" checked={!hidden.has(i)} onChange={() => onToggle(i)} title="Show in the editor" />
                <span className="layer-kind">
                  {LAYER_LABEL[l.kind]}
                  {letter && ` ${letter}`}
                </span>
                <span className={`layer-path ${img === null ? "bad" : ""}`} title={img === null ? `Missing: ${l.path}` : l.path}>
                  {l.path.slice(l.path.lastIndexOf("/") + 1)}
                </span>
                <button onClick={() => onChangeLayer(l)} title="Change image">
                  …
                </button>
                <button onClick={() => onRemoveLayer(l)} title="Remove layer">
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
        <div className="row">
          <select value="" onChange={(e) => e.target.value && onAddLayer(e.target.value as LayerKind)}>
            <option value="">+ Add layer…</option>
            {!lv.layers.some((l) => l.kind === "background") && <option value="background">Background</option>}
            <option value="panel">Panel</option>
            <option value="bglayer">BG layer (parallax)</option>
            <option value="fglayer">FG layer</option>
            <option value="frontpanel">Front panel</option>
          </select>
        </div>
        <div className="row">
          <label className="field" title="Panels in play order, by letter: a is the first panel line, b the second...">
            <span>Panel order</span>
            <input
              key={lv.order}
              defaultValue={lv.order}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (/^[a-z]+$/i.test(v) && v !== lv.order) onSetOrder(v);
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </label>
        </div>
      </section>
      <section>
        <h4>
          Spawns and events <small>{lv.entries.length}</small>
        </h4>
        <div className="row">
          <button onClick={() => onAddControl("wait")} title={`Stop scrolling at ${cam} until enemies are defeated`}>
            + Wait at {cam}
          </button>
          <button onClick={() => onAddControl("group 1 3")} title="Limit enemies on screen from here">
            + Group
          </button>
        </div>
        <ul className="entry-list">
          {lv.entries.map((e, i) => (
            <li key={e.atLine} onClick={() => onSelectEntry(i)} className={e.kind}>
              <span className="at">{e.at}</span> {e.kind === "spawn" ? e.name : e.name || e.kind}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h4>Stage</h4>
        <div className="muted">
          {lv.settings.map((s) => (
            <div key={s.line}>
              {s.command} {s.args.join(" ")}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
