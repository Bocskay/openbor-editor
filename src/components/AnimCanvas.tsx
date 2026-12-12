/**
 * Frame view: the sprite placed on its offset (anchor) point, with the body
 * box (blue) and attack box (red). Drag to change them; one drag is one undo step.
 * With 4.0 collision slots (collision.index), the selected slot's boxes are
 * edited and the other slots are drawn dashed.
 */
import { useEffect, useRef, useState } from "react";
import type { Box, FrameState, AttackBox } from "../core/entity";
import { newAttack, attackOfSlot, bodyOfSlot } from "../core/entity";
import type { Sprite } from "../images";

export type Tool = "offset" | "bbox" | "attack";

interface Props {
  state: FrameState;
  sprite: Sprite | null;
  onion: { state: FrameState; sprite: Sprite | null } | null;
  tool: Tool;
  zoom: number;
  /** collision.index slot being edited (0 unless the animation uses 4.0 collision slots). */
  slot: number;
  onCommit: (prop: "offset" | "bbox" | "attack", value: unknown) => void;
  onZoom: (z: number) => void;
}

type Drag =
  | { kind: "offset"; sx: number; sy: number; start: { x: number; y: number } }
  | { kind: "move" | "resize" | "draw"; prop: "bbox" | "attack"; sx: number; sy: number; start: Box };

const BODY = "#3b82f6";
const HIT = "#ef4444";

export function AnimCanvas({ state, sprite, onion, tool, zoom, slot, onCommit, onZoom }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<Partial<FrameState> | null>(null);

  // The boxes being edited: slot 0 is state.bbox/attack; other slots come from state.slots.
  const active: FrameState = slot === 0 ? state : { ...state, bbox: bodyOfSlot(state.slots, slot), attack: attackOfSlot(state.slots, slot) };
  const shown: FrameState = { ...active, ...(draft ?? {}) };

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Anchor (the entity's feet) sits centred, a bit below the middle.
  const cx = Math.round(size.w / 2);
  const cy = Math.round(size.h * 0.72);
  const toWorld = (px: number, py: number) => ({ x: (px - cx) / zoom, y: (py - cy) / zoom });

  useEffect(() => {
    const c = canvas.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, size.w, size.h);

    // checkerboard-free plain stage with a floor line and anchor cross
    g.fillStyle = "#1c1f26";
    g.fillRect(0, 0, size.w, size.h);
    g.strokeStyle = "#2c313c";
    g.lineWidth = 1;
    const step = 16 * zoom;
    for (let x = cx % step; x < size.w; x += step) {
      g.beginPath();
      g.moveTo(x + 0.5, 0);
      g.lineTo(x + 0.5, size.h);
      g.stroke();
    }
    for (let y = cy % step; y < size.h; y += step) {
      g.beginPath();
      g.moveTo(0, y + 0.5);
      g.lineTo(size.w, y + 0.5);
      g.stroke();
    }

    const drawSprite = (s: FrameState, sp: Sprite | null, alpha: number) => {
      if (!sp) return;
      g.globalAlpha = alpha;
      g.drawImage(sp.bitmap, cx - s.offset.x * zoom, cy - s.offset.y * zoom, sp.width * zoom, sp.height * zoom);
      g.globalAlpha = 1;
    };
    if (onion) drawSprite(onion.state, onion.sprite, 0.25);
    drawSprite(shown, sprite, 1);

    if (sprite) {
      g.strokeStyle = "rgba(255,255,255,0.15)";
      g.strokeRect(cx - shown.offset.x * zoom + 0.5, cy - shown.offset.y * zoom + 0.5, sprite.width * zoom, sprite.height * zoom);
    }

    const drawBox = (b: Box | null, color: string, active: boolean, label?: string) => {
      if (!b) return;
      const x = cx + (b.x - shown.offset.x) * zoom;
      const y = cy + (b.y - shown.offset.y) * zoom;
      g.fillStyle = color + (label ? "14" : "33");
      g.fillRect(x, y, b.w * zoom, b.h * zoom);
      g.strokeStyle = color;
      g.lineWidth = active ? 2 : 1;
      if (label) g.setLineDash([4, 3]);
      g.strokeRect(x + 0.5, y + 0.5, b.w * zoom, b.h * zoom);
      g.setLineDash([]);
      if (label) {
        g.fillStyle = color;
        g.font = "11px sans-serif";
        g.fillText(label, x + 3, y + 12);
      }
      if (active) {
        g.fillStyle = color;
        g.fillRect(x + b.w * zoom - 4, y + b.h * zoom - 4, 8, 8);
      }
    };
    // Other collision slots, dashed and labelled with their index.
    for (const s of shown.slots ?? []) {
      if (s.index === slot || !s.box) continue;
      drawBox(s.box, s.kind === "body" ? BODY : HIT, false, `#${s.index}`);
    }
    drawBox(shown.bbox, BODY, tool === "bbox");
    drawBox(shown.attack, HIT, tool === "attack");

    // anchor
    g.strokeStyle = "#facc15";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(cx - 10, cy + 0.5);
    g.lineTo(cx + 10, cy + 0.5);
    g.moveTo(cx + 0.5, cy - 10);
    g.lineTo(cx + 0.5, cy + 10);
    g.stroke();
  }, [size, shown, sprite, onion, zoom, tool, cx, cy, slot]);

  const boxOf = (prop: "bbox" | "attack") => shown[prop] as Box | null;

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const r = canvas.current!.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    canvas.current!.setPointerCapture(e.pointerId);
    if (tool === "offset") {
      setDrag({ kind: "offset", sx: px, sy: py, start: { ...state.offset } });
      return;
    }
    const w = toWorld(px, py);
    const ix = Math.round(w.x + state.offset.x);
    const iy = Math.round(w.y + state.offset.y);
    const b = boxOf(tool);
    if (b) {
      const hx = cx + (b.x + b.w - state.offset.x) * zoom;
      const hy = cy + (b.y + b.h - state.offset.y) * zoom;
      if (Math.abs(px - hx) <= 6 && Math.abs(py - hy) <= 6) {
        setDrag({ kind: "resize", prop: tool, sx: px, sy: py, start: { ...b } });
        return;
      }
      if (ix >= b.x && ix <= b.x + b.w && iy >= b.y && iy <= b.y + b.h) {
        setDrag({ kind: "move", prop: tool, sx: px, sy: py, start: { ...b } });
        return;
      }
    }
    setDrag({ kind: "draw", prop: tool, sx: px, sy: py, start: { x: ix, y: iy, w: 0, h: 0 } });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const r = canvas.current!.getBoundingClientRect();
    const dx = Math.round((e.clientX - r.left - drag.sx) / zoom);
    const dy = Math.round((e.clientY - r.top - drag.sy) / zoom);
    if (drag.kind === "offset") {
      setDraft({ offset: { x: drag.start.x - dx, y: drag.start.y - dy } });
      return;
    }
    const s = drag.start;
    let b: Box;
    if (drag.kind === "move") b = { ...s, x: s.x + dx, y: s.y + dy };
    else if (drag.kind === "resize") b = { ...s, w: Math.max(1, s.w + dx), h: Math.max(1, s.h + dy) };
    else
      b = {
        x: Math.min(s.x, s.x + dx),
        y: Math.min(s.y, s.y + dy),
        w: Math.abs(dx),
        h: Math.abs(dy),
      };
    if (drag.prop === "attack") {
      const old = active.attack;
      const a: AttackBox = old ? { ...old, ...b } : newAttack(b);
      setDraft({ attack: a });
    } else setDraft({ bbox: b });
  };

  const onUp = () => {
    if (drag && draft) {
      if (drag.kind === "offset") onCommit("offset", draft.offset);
      else {
        const v = draft[drag.prop] as Box | null;
        if (v && v.w > 0 && v.h > 0) onCommit(drag.prop, v);
      }
    }
    setDrag(null);
    setDraft(null);
  };

  const onWheel = (e: React.WheelEvent) => {
    const z = Math.min(8, Math.max(1, zoom + (e.deltaY < 0 ? 1 : -1)));
    if (z !== zoom) onZoom(z);
  };

  return (
    <div className="canvas-wrap" ref={wrap} onWheel={onWheel}>
      <canvas
        ref={canvas}
        style={{ width: size.w, height: size.h, cursor: tool === "offset" ? "move" : "crosshair" }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      />
      {!sprite && <div className="canvas-note">No image for this frame</div>}
    </div>
  );
}
