/** Table view of data/models.txt: every entity the game registers, plus the global limits. */
import { useMemo, useState } from "react";
import { TextDoc } from "../core/text";
import { parseModels, updateEntry, moveEntry, removeEntry, addEntry, setSetting, ModelEntry } from "../core/models";
import { FileIndex, resolveRef } from "../core/paths";
import { MODELS_DOCS } from "../core/schema/docs";

interface Props {
  doc: TextDoc;
  index: FileIndex;
  onApply: (doc: TextDoc) => void;
  onOpen: (rel: string) => void;
}

/** Limits worth showing as fields. Empty = engine default. */
const SETTINGS = ["maxattacks", "maxattacktypes", "maxfreespecials", "maxfollows", "maxidles", "maxwalks", "maxbackwalks", "maxups", "maxdowns"];

/** Text input that commits on Enter or blur, so each edit is one undo step. */
function TextCell({ value, onCommit, className }: { value: string; onCommit: (v: string) => void; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const v = (draft ?? value).trim();
    setDraft(null);
    // Names and paths can't contain spaces in models.txt (no quoting there).
    if (v && v !== value && !/\s/.test(v)) onCommit(v);
  };
  return (
    <input
      className={className}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setDraft(null);
      }}
      spellCheck={false}
    />
  );
}

export function ModelsTable({ doc, index, onApply, onOpen }: Props) {
  const m = useMemo(() => parseModels(doc), [doc]);
  const [filter, setFilter] = useState("");
  const [add, setAdd] = useState<Omit<ModelEntry, "line">>({ mode: "know", name: "", path: "data/chars/" });

  const dupes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const e of m.entries) seen.set(e.name.toLowerCase(), (seen.get(e.name.toLowerCase()) ?? 0) + 1);
    return seen;
  }, [m]);

  const registered = useMemo(() => new Set(m.entries.map((e) => resolveRef(index, e.path).path)), [m, index]);
  const shown =m.entries.map((e, i) => ({ e, i })).filter(({ e }) => (e.name + " " + e.path).toLowerCase().includes(filter.toLowerCase()));
  const addOk = add.name && add.path && !/\s/.test(add.name + add.path) && !dupes.has(add.name.toLowerCase());
  const loads = m.entries.filter((e) => e.mode === "load").length;

  return (
    <div className="models-view">
      <div className="models-settings">
        {SETTINGS.map((s) => {
          const cur = m.settings.find((x) => x.command === s);
          return (
            <label key={s} title={MODELS_DOCS[s]?.doc ?? s}>
              {s}
              <TextCell
                className="num"
                value={cur?.args[0] ?? ""}
                onCommit={(v) => /^\d+$/.test(v) && onApply(setSetting(doc, m, s, v))}
              />
            </label>
          );
        })}
      </div>

      <div className="models-bar">
        <input className="filter" placeholder="Filter entities…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="muted">
          {m.entries.length} entities · {loads} load, {m.entries.length - loads} know
        </span>
      </div>

      <div className="models-scroll">
        <table className="models-table">
          <thead>
            <tr>
              <th title="load: kept in memory from startup. know: loaded when a level needs it.">Mode</th>
              <th>Name</th>
              <th>File</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map(({ e, i }) => {
              const r = resolveRef(index, e.path);
              const dup = (dupes.get(e.name.toLowerCase()) ?? 0) > 1;
              return (
                <tr key={e.line}>
                  <td>
                    <select className={`mode ${e.mode}`} value={e.mode} onChange={(ev) => onApply(updateEntry(doc, e, { mode: ev.target.value as ModelEntry["mode"] }))}>
                      <option value="load">load</option>
                      <option value="know">know</option>
                    </select>
                  </td>
                  <td className={dup ? "bad" : ""} title={dup ? "Another entity has this name; the engine uses only one." : undefined}>
                    <TextCell value={e.name} onCommit={(v) => onApply(updateEntry(doc, e, { name: v }))} />
                  </td>
                  <td className={r.path ? "" : "bad"} title={r.path ? undefined : "File not found in this module"}>
                    <TextCell value={e.path} onCommit={(v) => onApply(updateEntry(doc, e, { path: v }))} />
                  </td>
                  <td className="row-actions">
                    <button disabled={!r.path} onClick={() => r.path && onOpen(r.path)} title="Open this entity">
                      Open
                    </button>
                    <button disabled={i === 0} onClick={() => onApply(moveEntry(doc, m, i, -1))} title="Move up (order sets the select screen order)">
                      ↑
                    </button>
                    <button disabled={i === m.entries.length - 1} onClick={() => onApply(moveEntry(doc, m, i, 1))} title="Move down">
                      ↓
                    </button>
                    <button onClick={() => onApply(removeEntry(doc, e))} title="Remove from models.txt (the entity file stays)">
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
            <tr className="add-row">
              <td>
                <select value={add.mode} onChange={(ev) => setAdd({ ...add, mode: ev.target.value as ModelEntry["mode"] })}>
                  <option value="load">load</option>
                  <option value="know">know</option>
                </select>
              </td>
              <td>
                <input placeholder="Name" value={add.name} onChange={(ev) => setAdd({ ...add, name: ev.target.value.trim() })} />
              </td>
              <td>
                <input list="models-entity-files" value={add.path} onChange={(ev) => setAdd({ ...add, path: ev.target.value.trim() })} />
                <datalist id="models-entity-files">
                  {index.files
                    .filter((f) => /^data\/.+\.txt$/i.test(f) && !registered.has(f))
                    .map((f) => (
                      <option key={f} value={f} />
                    ))}
                </datalist>
              </td>
              <td className="row-actions">
                <button
                  disabled={!addOk}
                  title={dupes.has(add.name.toLowerCase()) ? "That name is already used" : "Add this entity"}
                  onClick={() => {
                    onApply(addEntry(doc, m, add));
                    setAdd({ ...add, name: "" });
                  }}
                >
                  Add
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
