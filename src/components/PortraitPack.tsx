/**
 * Character Portrait Pack dialog: pick the portrait's source (one of the
 * character's frames, or any picture), frame it, and preview the roster card
 * in its active, inactive and selected states plus the bust and HUD icons.
 * "Make pack" writes the images and adds icon / icondie / waiting / select
 * to the character.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { decodeIndexed, Indexed, RGB, hex, fromHex } from "../core/indexed";
import { Entity, parseEntity } from "../core/entity";
import { TextDoc } from "../core/text";
import * as P from "../core/portraits";
import { Modal } from "./Dialogs";

export interface PackTarget {
  name: string;
  /** Entity file (module-relative). */
  rel: string;
}

/** Load a frame image as an indexed sprite. */
export async function loadIndexed(abs: string | null): Promise<Indexed | null> {
  if (!abs) return null;
  try {
    return await decodeIndexed(new Uint8Array(await api.readBytes(abs)));
  } catch {
    return null;
  }
}

/** Any picture the webview can read (PNG, GIF, JPG, WebP...) as RGBA. */
async function fileToRgba(f: Blob): Promise<P.Rgba> {
  const bmp = await createImageBitmap(f);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext("2d")!;
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  return { width: d.width, height: d.height, data: d.data };
}

/** The character's display frames (idle), loaded. */
export async function loadDisplayFrames(ent: Entity, absFor: (ref: string) => string | null): Promise<P.PackFrame[]> {
  const a = P.displayAnim(ent);
  const out: P.PackFrame[] = [];
  for (const f of a?.frames.slice(0, 8) ?? []) {
    const img = await loadIndexed(absFor(f.path));
    if (img) out.push({ path: f.path, image: img, offset: f.state.offset, delay: f.state.delay || 10 });
  }
  return out;
}

/** Pack with the default look, from the character's first display frame. */
export async function defaultPack(t: PackTarget, ent: Entity, absFor: (ref: string) => string | null, accent: RGB): Promise<P.Pack | null> {
  const frames = await loadDisplayFrames(ent, absFor);
  if (!frames.length) return null;
  const src = P.indexedToRgba(frames[0].image);
  return P.buildPack(P.packDir(t.rel), src, frames, P.defaultOptions(P.autoCrop(src), accent));
}

function RgbaCanvas({ img, zoom, title }: { img: P.Rgba; zoom: number; title?: string }) {
  return (
    <canvas
      className="pp-img"
      title={title}
      width={img.width}
      height={img.height}
      style={{ width: img.width * zoom, height: img.height * zoom }}
      ref={(c) => {
        if (!c) return;
        const g = c.getContext("2d")!;
        g.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
      }}
    />
  );
}

const indexedRgba = (i: Indexed) => P.indexedToRgba(i);

export function PortraitPackDialog({
  target,
  readDoc,
  absFor,
  accent,
  onMake,
  onClose,
}: {
  target: PackTarget;
  readDoc: (rel: string) => Promise<TextDoc | null>;
  absFor: (ref: string) => string | null;
  accent: RGB;
  onMake: (pack: P.Pack, parts: P.PackParts) => Promise<void>;
  onClose: () => void;
}) {
  const [ent, setEnt] = useState<Entity | null>(null);
  const [srcKind, setSrcKind] = useState<"sprite" | "picture">("sprite");
  const [animIdx, setAnimIdx] = useState(-1);
  const [frameIdx, setFrameIdx] = useState(0);
  const [sprite, setSprite] = useState<P.Rgba | null>(null);
  const [picture, setPicture] = useState<{ name: string; img: P.Rgba } | null>(null);
  const [o, setO] = useState<P.PackOptions | null>(null);
  const [parts, setParts] = useState<P.PackParts>({ icons: true, waiting: true, pick: true, replace: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    readDoc(target.rel).then((d) => {
      if (!d) return setError(`Couldn't read ${target.rel}.`);
      const e = parseEntity(d);
      setEnt(e);
      const a = P.displayAnim(e);
      setAnimIdx(a ? e.anims.indexOf(a) : e.anims.findIndex((x) => x.frames.length));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.rel]);

  const frame = ent?.anims[animIdx]?.frames[frameIdx] ?? null;
  useEffect(() => {
    let live = true;
    loadIndexed(frame ? absFor(frame.path) : null).then((i) => live && setSprite(i ? indexedRgba(i) : null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame?.path]);

  const src = srcKind === "picture" ? (picture?.img ?? null) : sprite;
  // New source: fresh automatic crop (keep the other settings).
  useEffect(() => {
    if (!src) return;
    const crop = P.autoCrop(src);
    setO((cur) => (cur ? { ...cur, crop, frame: srcKind === "picture" ? cur.frame : "neon" } : P.defaultOptions(crop, accent)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const previews = useMemo(() => {
    if (!src || !o) return null;
    const card = (st: P.PortraitState) => P.renderCardRgba(src, o, st);
    const icon = (st: P.PortraitState) => indexedRgba(P.renderIcon(src, o, st));
    return { active: card("active"), inactive: card("inactive"), selected: card("selected"), icon: icon("active"), icondie: icon("inactive"), bust: indexedRgba(P.renderBust(src, o)) };
  }, [src, o]);

  const plan = ent ? P.packPlan(ent, parts) : null;
  const set = (patch: Partial<P.PackOptions>) => setO((cur) => (cur ? { ...cur, ...patch } : cur));

  const make = async () => {
    if (!ent || !src || !o) return;
    setBusy(true);
    setError(null);
    try {
      const frames = await loadDisplayFrames(ent, absFor);
      if ((parts.waiting || parts.pick) && !frames.length) throw new Error("This character has no frames to make the select poses from.");
      await onMake(P.buildPack(P.packDir(target.rel), src, frames, o), parts);
      onClose();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      setBusy(false);
    }
  };

  const loadPicture = async (f: File | undefined) => {
    if (!f) return;
    try {
      setPicture({ name: f.name, img: await fileToRgba(f) });
      setSrcKind("picture");
      // A picture that already looks framed (opaque edges all round) usually wants no second frame.
    } catch {
      setError(`Couldn't read ${f.name} as a picture.`);
    }
  };

  const dir = P.packDir(target.rel);
  return (
    <Modal title={`Portrait pack: ${target.name}`} onClose={onClose} wide>
      <div className="pp-body">
        <div className="pp-col">
          <div className="pick-row">
            <button className={srcKind === "sprite" ? "on" : ""} onClick={() => setSrcKind("sprite")}>
              From a sprite
            </button>
            <button className={srcKind === "picture" ? "on" : ""} onClick={() => (picture ? setSrcKind("picture") : fileRef.current?.click())}>
              From a picture
            </button>
            {srcKind === "picture" && <button onClick={() => fileRef.current?.click()}>Choose…</button>}
            <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => loadPicture(e.target.files?.[0])} />
          </div>
          {srcKind === "sprite" && ent && (
            <div className="pick-row">
              <select value={animIdx} onChange={(e) => (setAnimIdx(+e.target.value), setFrameIdx(0))}>
                {ent.anims.map((a, i) =>
                  a.frames.length ? (
                    <option key={i} value={i}>
                      {a.name}
                    </option>
                  ) : null,
                )}
              </select>
              <span className="muted small">frame</span>
              <input type="number" min={1} max={ent.anims[animIdx]?.frames.length ?? 1} value={frameIdx + 1} style={{ width: 52 }} onChange={(e) => setFrameIdx(Math.max(0, Math.min((ent.anims[animIdx]?.frames.length ?? 1) - 1, +e.target.value - 1)))} />
            </div>
          )}
          {srcKind === "picture" && <div className="muted small ellipsis">{picture ? `${picture.name} (${picture.img.width}×${picture.img.height})` : "No picture chosen"}</div>}
          {src && o ? <CropBox src={src} crop={o.crop} onChange={(crop) => set({ crop })} /> : <div className="pp-crop muted small">{srcKind === "picture" ? "Choose a picture." : "No image."}</div>}
          {src && o && (
            <div className="pick-row">
              <span className="muted small">Zoom</span>
              <input
                type="range"
                min={8}
                max={Math.max(src.height, Math.round((src.width * 4) / 3)) * 1.2}
                value={o.crop.h}
                onChange={(e) => {
                  const h = +e.target.value;
                  const w = Math.round((h * 3) / 4);
                  const cx = o.crop.x + o.crop.w / 2;
                  const cy = o.crop.y + o.crop.h / 2;
                  set({ crop: { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h } });
                }}
                style={{ direction: "rtl" }}
              />
              <button onClick={() => set({ crop: P.autoCrop(src) })} title="Head and shoulders">
                Auto
              </button>
              <button onClick={() => set({ crop: P.fitCrop(src.width, src.height) })} title="The whole picture">
                All
              </button>
            </div>
          )}
          <p className="muted small">Drag the box to choose the portrait. Pictures are shrunk and turned into a 255-colour palette image.</p>
        </div>

        <div className="pp-col">
          {o && (
            <div className="form">
              <label>
                Frame
                <span className="pick-row">
                  <button className={o.frame === "neon" ? "on" : ""} onClick={() => set({ frame: "neon" })}>
                    Neon
                  </button>
                  <button className={o.frame === "none" ? "on" : ""} onClick={() => set({ frame: "none" })} title="For pictures that already have their own frame">
                    None
                  </button>
                </span>
              </label>
              <label>
                Colour
                <span className="pick-row">
                  {P.ACCENTS.map((a) => (
                    <button key={a.name} className={`pp-swatch ${hex(o.accent) === hex(a.rgb) ? "on" : ""}`} title={a.name} style={{ background: hex(a.rgb) }} onClick={() => set({ accent: a.rgb })} />
                  ))}
                  <input type="color" value={hex(o.accent)} onChange={(e) => set({ accent: fromHex(e.target.value) })} />
                </span>
              </label>
              <label>
                Card size
                <select value={o.cardSize} onChange={(e) => set({ cardSize: +e.target.value })}>
                  {P.CARD_SIZES.map((s) => (
                    <option key={s} value={s}>
                      {P.cardWidth(s)}×{s}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                HUD icon
                <select value={o.iconSize} onChange={(e) => set({ iconSize: +e.target.value })}>
                  {P.ICON_SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s}×{s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="check">
                <input type="checkbox" checked={o.backdrop} disabled={o.frame === "none"} onChange={(e) => set({ backdrop: e.target.checked })} /> Glow behind the character
              </label>
              <label className="check">
                <input type="checkbox" checked={o.flip} onChange={(e) => set({ flip: e.target.checked })} /> Mirror
              </label>
              <label>
                Select poses
                <span className="pick-row">
                  {([1, 2] as const).map((k) => (
                    <button key={k} className={o.displayScale === k ? "on" : ""} onClick={() => set({ displayScale: k })} title={k === 1 ? "Use the idle sprites as they are" : "Enlarged copies of the idle sprites"}>
                      {k}×
                    </button>
                  ))}
                </span>
              </label>
            </div>
          )}
          {previews && (
            <div className="pp-previews">
              {(
                [
                  ["active", "Active"],
                  ["inactive", "Inactive"],
                  ["selected", "Selected"],
                ] as const
              ).map(([k, label]) => (
                <figure key={k}>
                  <RgbaCanvas img={previews[k]} zoom={previews[k].height <= 64 ? 2 : 1} />
                  <figcaption>{label}</figcaption>
                </figure>
              ))}
              <figure>
                <RgbaCanvas img={previews.bust} zoom={previews.bust.height <= 64 ? 2 : 1} />
                <figcaption>Bust</figcaption>
              </figure>
              <figure>
                <span className="pp-icons">
                  <RgbaCanvas img={previews.icon} zoom={2} title="icon" />
                  <RgbaCanvas img={previews.icondie} zoom={2} title="icondie" />
                </span>
                <figcaption>HUD icons</figcaption>
              </figure>
            </div>
          )}
        </div>
      </div>

      <div className="pp-parts">
        <label className="check" title="icon (HUD, and next to the name on the select screen) and icondie (HUD when out of lives)">
          <input type="checkbox" checked={parts.icons} onChange={(e) => setParts({ ...parts, icons: e.target.checked })} /> HUD icons
        </label>
        <label className="check" title="anim waiting: the pose while a player is choosing (from idle)">
          <input type="checkbox" checked={parts.waiting} onChange={(e) => setParts({ ...parts, waiting: e.target.checked })} /> Choosing pose (waiting)
        </label>
        <label className="check" title="anim select: plays once when the player picks this character">
          <input type="checkbox" checked={parts.pick} onChange={(e) => setParts({ ...parts, pick: e.target.checked })} /> Picked flash (select)
        </label>
        <label className="check">
          <input type="checkbox" checked={parts.replace} onChange={(e) => setParts({ ...parts, replace: e.target.checked })} /> Replace ones it already has
        </label>
      </div>
      <div className="modal-note">
        Writes the cards, bust and icons to <code>{dir}/</code> now
        {plan && (plan.icons || plan.waiting || plan.pick) ? ` and adds ${[plan.icons && "icon, icondie", plan.waiting && "anim waiting", plan.pick && "anim select"].filter(Boolean).join(", ")} to ${target.name} (save to keep them)` : ""}.
        {plan && plan.keeps.length > 0 && ` Keeps its own ${plan.keeps.join(", ")}.`}
      </div>
      {error && <div className="modal-note bad">{error}</div>}
      <div className="modal-buttons">
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!src || !o || busy} onClick={make}>
          {busy ? "Making…" : "Make pack"}
        </button>
      </div>
    </Modal>
  );
}

/** The source picture with a draggable crop box. */
function CropBox({ src, crop, onChange }: { src: P.Rgba; crop: P.Crop; onChange: (c: P.Crop) => void }) {
  const box = 240;
  const k = Math.min(box / src.width, box / src.height, 4);
  const [drag, setDrag] = useState<{ sx: number; sy: number; x: number; y: number } | null>(null);
  return (
    <div
      className="pp-crop"
      style={{ width: src.width * k, height: src.height * k }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setDrag({ sx: e.clientX, sy: e.clientY, x: crop.x, y: crop.y });
      }}
      onPointerMove={(e) => drag && onChange({ ...crop, x: Math.round(drag.x + (e.clientX - drag.sx) / k), y: Math.round(drag.y + (e.clientY - drag.sy) / k) })}
      onPointerUp={() => setDrag(null)}
    >
      <RgbaCanvas img={src} zoom={k} />
      <div className="pp-cropbox" style={{ left: crop.x * k, top: crop.y * k, width: crop.w * k, height: crop.h * k }} />
    </div>
  );
}
