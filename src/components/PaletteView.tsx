/**
 * Palette and remap editor for an entity: preview a sprite in each of its
 * colour sets (alternatepal / legacy remap), recolour palette entries, and
 * save as a new alternate palette image or over an existing one.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { TextDoc, insertLine, tokenize } from "../core/text";
import { Entity } from "../core/entity";
import { decodeIndexed, withPalette, remapPalette, Indexed, RGB, hex, fromHex } from "../core/indexed";
import { api } from "../api";

interface Props {
  doc: TextDoc;
  entity: Entity;
  onApply: (d: TextDoc) => void;
  /** Path written in the entity file -> module-relative path, or null. */
  resolve: (ref: string) => string | null;
  root: string;
  /** Sprite to preview (a frame path as written in the file). */
  previewPath: string | null;
  files: string[];
  onStatus: (s: string) => void;
  /** A new image was written (so the file list can include it). */
  onFileWritten: (rel: string) => void;
}

interface Pal {
  label: string;
  kind: "original" | "alternatepal" | "remap";
  /** Module-relative image holding this palette (alternatepal), or base+map (remap). */
  rel: string | null;
  line: number | null;
  colors: RGB[];
}

async function load(root: string, rel: string): Promise<{ bytes: Uint8Array; img: Indexed | null }> {
  const sep = root.includes("\\") ? "\\" : "/";
  const bytes = new Uint8Array(await api.readBytes(root.replace(/[\\/]+$/, "") + sep + rel.split("/").join(sep)));
  return { bytes, img: await decodeIndexed(bytes) };
}

// HSL helpers for shifting a group of colours together.
function toHsl([r, g, b]: RGB): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function fromHsl(h: number, s: number, l: number): RGB {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}
const clamp = (v: number) => Math.max(0, Math.min(1, v));

export function PaletteView({ doc, entity, onApply, resolve, root, previewPath, files, onStatus, onFileWritten }: Props) {
  const header = entity.header.commands;
  const baseRef = header.find((c) => c.command === "palette" && c.args[0] && c.args[0].toLowerCase() !== "none")?.args[0] ?? previewPath ?? "";
  const baseRel = resolve(baseRef);
  const spriteRel = previewPath ? resolve(previewPath) : baseRel;
  const [sprite, setSprite] = useState<Indexed | null>(null);
  const [base, setBase] = useState<{ bytes: Uint8Array; img: Indexed | null } | null>(null);
  const [pals, setPals] = useState<Pal[]>([]);
  const [cur, setCur] = useState(0);
  const [work, setWork] = useState<RGB[] | null>(null);
  const [sel, setSel] = useState<number[]>([]);
  const [shift, setShift] = useState({ h: 0, s: 0, l: 0 });
  const shiftBase = useRef<RGB[] | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const zoom = 3;

  const altLines = header.filter((c) => c.command === "alternatepal" || c.command === "remap");
  const sig = altLines.map((c) => c.command + c.args.join(" ")).join("|") + baseRel + spriteRel;

  // Load the base palette, the preview sprite, and every colour set.
  useEffect(() => {
    let live = true;
    (async () => {
      if (!baseRel) return;
      const b = await load(root, baseRel);
      const sp = spriteRel && spriteRel !== baseRel ? (await load(root, spriteRel)).img : b.img;
      const list: Pal[] = [{ label: "Original", kind: "original", rel: baseRel, line: null, colors: b.img?.palette ?? [] }];
      for (const c of altLines) {
        try {
          if (c.command === "alternatepal") {
            const rel = resolve(c.args[0] ?? "");
            const p = rel ? (await load(root, rel)).img?.palette : null;
            if (p) list.push({ label: (c.args[0] ?? "").replace(/^.*\//, ""), kind: "alternatepal", rel, line: c.line, colors: p });
          } else {
            const r1 = resolve(c.args[0] ?? "");
            const r2 = resolve(c.args[1] ?? "");
            const i1 = r1 ? (await load(root, r1)).img : null;
            const i2 = r2 ? (await load(root, r2)).img : null;
            if (i1 && i2) list.push({ label: `remap ${(c.args[1] ?? "").replace(/^.*\//, "")}`, kind: "remap", rel: r2, line: c.line, colors: remapPalette(i1, i2) });
          }
        } catch {
          /* unreadable image: skipped */
        }
      }
      if (!live) return;
      setBase(b);
      setSprite(sp);
      setPals(list);
      setCur((c) => Math.min(c, list.length - 1));
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, root]);

  const pal = pals[cur];
  const colors = work ?? pal?.colors ?? [];
  useEffect(() => {
    setWork(null);
    setSel([]);
    setShift({ h: 0, s: 0, l: 0 });
  }, [cur]);

  const used = useMemo(() => {
    const s = new Set<number>();
    sprite?.pixels.forEach((p) => s.add(p));
    return s;
  }, [sprite]);

  // Draw the sprite with the working colours (index 0 transparent, as in the engine).
  useEffect(() => {
    const c = canvas.current;
    if (!c || !sprite) return;
    c.width = sprite.width;
    c.height = sprite.height;
    const g = c.getContext("2d")!;
    const im = g.createImageData(sprite.width, sprite.height);
    sprite.pixels.forEach((p, i) => {
      const col = colors[p] ?? [255, 0, 255];
      im.data.set([col[0], col[1], col[2], p === 0 ? 0 : 255], i * 4);
    });
    g.putImageData(im, 0, 0);
  }, [sprite, colors]);

  const edit = (next: RGB[]) => setWork(next);
  const dirty = !!work && work.some((c, i) => c.join() !== pal?.colors[i]?.join());

  const applyShift = (s: { h: number; s: number; l: number }) => {
    setShift(s);
    const from = shiftBase.current ?? colors;
    shiftBase.current = from;
    edit(
      from.map((c, i) => {
        if (!sel.includes(i)) return c;
        const [h, sa, l] = toHsl(c);
        return fromHsl(h + s.h, clamp(sa + s.s / 100), clamp(l + s.l / 100));
      }),
    );
  };

  const pickPixel = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!sprite) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * sprite.width);
    const y = Math.floor(((e.clientY - r.top) / r.height) * sprite.height);
    const i = sprite.pixels[y * sprite.width + x];
    toggle(i, e.shiftKey || e.ctrlKey);
  };
  const toggle = (i: number, add: boolean) => {
    shiftBase.current = null;
    setShift({ h: 0, s: 0, l: 0 });
    setSel((s) => (add ? (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]) : [i]));
  };

  const saveTo = async (rel: string, isNew: boolean) => {
    if (!base) return;
    // A new palette file is a copy of the base image with the new colours.
    const src = isNew ? base.bytes : (await load(root, rel)).bytes;
    const out = withPalette(src, colors);
    const backup = await api.writeBytes(root, rel, out);
    if (isNew) {
      onFileWritten(rel);
      const ref = "data/" + rel.slice(5);
      const last = [...header].reverse().find((c) => ["alternatepal", "remap", "palette"].includes(c.command)) ?? header[header.length - 1];
      const t = last ? doc.lines[last.line].text : "";
      const lt = tokenize(t);
      const sep = lt.tokens.length > 1 ? t.slice(lt.tokens[0].end, lt.tokens[1].start) : "\t";
      onApply(insertLine(doc, last ? last.line + 1 : 0, `${lt.indent}alternatepal${sep}${ref}`));
      setCur(pals.length);
    }
    setWork(null);
    shiftBase.current = null;
    onStatus(isNew ? `Saved ${rel} and added it as alternatepal (save the entity file to keep the line).` : `Saved ${rel}.${backup ? " Previous version kept in .openbor-editor/backups." : ""}`);
  };

  const newRel = () => {
    if (!baseRel) return null;
    const dir = baseRel.slice(0, baseRel.lastIndexOf("/"));
    const ext = baseRel.slice(baseRel.lastIndexOf("."));
    const stem = (entity.header.name ?? "pal").toLowerCase();
    const lower = new Set(files.map((f) => f.toLowerCase()));
    for (let n = 1; n < 100; n++) {
      const r = `${dir}/${stem}_pal${n}${ext}`;
      if (!lower.has(r.toLowerCase())) return r;
    }
    return null;
  };

  if (!baseRel) return <div className="empty">This entity has no sprite to take colours from yet.</div>;
  if (base && !base.img) return <div className="empty">{baseRel} isn't an indexed GIF or PNG, so it has no palette to edit.</div>;

  return (
    <div className="pal-view">
      <div className="pal-left">
        <div className="pal-list">
          {pals.map((p, i) => (
            <button key={i} className={i === cur ? "on" : ""} onClick={() => setCur(i)} title={p.rel ?? ""}>
              <span className="pal-strip">
                {[...used]
                  .filter((u) => u)
                  .slice(0, 12)
                  .map((u) => (
                    <i key={u} style={{ background: hex(p.colors[u] ?? [0, 0, 0]) }} />
                  ))}
              </span>
              {i === 0 ? "Original" : `${i}. ${p.label}`}
            </button>
          ))}
        </div>
        <div className="pal-canvas">
          <canvas ref={canvas} onMouseDown={pickPixel} style={{ width: (sprite?.width ?? 0) * zoom, height: (sprite?.height ?? 0) * zoom }} title="Click a colour to select it; Shift+click adds to the selection" />
        </div>
        <p className="muted">
          Players pick colour sets in order (1, 2…) on the select screen; enemies use them with <code>map</code> in a stage. Colour 0 is see-through.
        </p>
      </div>
      <div className="pal-right">
        <div className="pal-grid">
          {colors.map((c, i) => (
            <button
              key={i}
              className={`sw ${sel.includes(i) ? "on" : ""} ${used.has(i) ? "used" : ""}`}
              style={{ background: hex(c) }}
              title={`${i}: ${hex(c)}${used.has(i) ? " (in this sprite)" : ""}`}
              onClick={(e) => toggle(i, e.shiftKey || e.ctrlKey)}
            />
          ))}
        </div>
        {sel.length === 1 && (
          <label className="pal-pick">
            Colour {sel[0]}
            <input
              type="color"
              value={hex(colors[sel[0]] ?? [0, 0, 0])}
              onChange={(e) => {
                shiftBase.current = null;
                const next = colors.slice();
                next[sel[0]] = fromHex(e.target.value);
                edit(next);
              }}
            />
          </label>
        )}
        {sel.length > 0 && (
          <div className="form pal-shift">
            <label>
              Hue
              <input type="range" min={-180} max={180} value={shift.h} onChange={(e) => applyShift({ ...shift, h: +e.target.value })} />
            </label>
            <label>
              Saturation
              <input type="range" min={-100} max={100} value={shift.s} onChange={(e) => applyShift({ ...shift, s: +e.target.value })} />
            </label>
            <label>
              Lightness
              <input type="range" min={-50} max={50} value={shift.l} onChange={(e) => applyShift({ ...shift, l: +e.target.value })} />
            </label>
            <small className="muted">{sel.length} colour{sel.length > 1 ? "s" : ""} selected. Shift+click to add more (e.g. all shades of a shirt).</small>
          </div>
        )}
        <div className="pal-actions">
          <button
            className="primary"
            disabled={!dirty && pal?.kind !== "remap"}
            onClick={() => {
              const r = newRel();
              if (r) saveTo(r, true).catch((e) => onStatus(String(e)));
            }}
            title="Write a copy of the base image with these colours and add it as alternatepal"
          >
            Save as new colour set
          </button>
          {pal?.kind === "alternatepal" && pal.rel && (
            <button disabled={!dirty} onClick={() => saveTo(pal.rel!, false).catch((e) => onStatus(String(e)))}>
              Save over {pal.label}
            </button>
          )}
          <button disabled={!dirty} onClick={() => (setWork(null), (shiftBase.current = null), setShift({ h: 0, s: 0, l: 0 }))}>
            Reset
          </button>
        </div>
        {pal?.kind === "remap" && <p className="muted">Legacy remap: shown as its resulting colours. Save as a new colour set to edit it as a palette.</p>}
      </div>
    </div>
  );
}
