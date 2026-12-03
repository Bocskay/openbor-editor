/**
 * Dev-only stand-in for the Rust commands, so the UI can be opened in a plain
 * browser at http://localhost:1420 (for quick UI testing without the Tauri
 * window). Only active under `vite dev`; never part of a build.
 */
import type { Plugin } from "vite";
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join, dirname, basename } from "node:path";

function walk(root: string, dir: string, out: string[]) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) {
      if (![".openbor-editor", ".git", "node_modules"].includes(n)) walk(root, p, out);
    } else out.push(p.slice(root.length + 1).replace(/\\/g, "/"));
  }
}

function pakPack(root: string, out: string) {
  const dataName = readdirSync(root).find((n) => n.toLowerCase() === "data" && statSync(join(root, n)).isDirectory());
  if (!dataName) throw new Error(`No data folder in ${root}`);
  const files: [string, string][] = [];
  const collect = (dir: string, prefix: string) => {
    for (const n of readdirSync(dir).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) collect(p, `${prefix}\\${n}`);
      else if (!["thumbs.db", "desktop.ini", ".ds_store"].includes(n.toLowerCase())) files.push([`${prefix}\\${n}`, p]);
    }
  };
  collect(join(root, dataName), "data");
  const parts: Buffer[] = [Buffer.from("PACK\0\0\0\0", "latin1")];
  const table: Buffer[] = [];
  let pos = 8;
  for (const [name, p] of files) {
    const d = readFileSync(p);
    parts.push(d);
    const nb = Buffer.from(name + "\0", "utf8");
    const h = Buffer.alloc(12);
    h.writeUInt32LE(12 + nb.length, 0);
    h.writeUInt32LE(pos, 4);
    h.writeUInt32LE(d.length, 8);
    table.push(h, nb);
    pos += d.length;
  }
  const foot = Buffer.alloc(4);
  foot.writeUInt32LE(pos, 0);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.concat([...parts, ...table, foot]));
  return { files: files.length, bytes: pos };
}

function pakList(path: string) {
  const b = readFileSync(path);
  if (b.length < 12 || b.toString("latin1", 0, 4) !== "PACK") throw new Error(`${path} is not an OpenBOR .pak file.`);
  const wide = b.readUInt32LE(4) === 1;
  const foot = wide ? 8 : 4;
  const tableOffset = wide ? Number(b.readBigUInt64LE(b.length - 8)) : b.readUInt32LE(b.length - 4);
  const headLen = wide ? 20 : 12;
  const out: { name: string; offset: number; size: number }[] = [];
  for (let at = tableOffset; at + headLen < b.length - foot; ) {
    const rec = b.readUInt32LE(at);
    if (rec <= headLen) break;
    const offset = wide ? Number(b.readBigUInt64LE(at + 4)) : b.readUInt32LE(at + 4);
    const size = wide ? Number(b.readBigUInt64LE(at + 12)) : b.readUInt32LE(at + 8);
    const raw = b.subarray(at + headLen, at + rec);
    const nameBytes = raw.subarray(0, raw.indexOf(0) < 0 ? raw.length : raw.indexOf(0));
    out.push({ name: nameBytes.toString("utf8").replace(/\\/g, "/"), offset, size });
    at += rec;
  }
  return out;
}

const commands: Record<string, (a: any) => unknown> = {
  find_module_root: ({ path }) => {
    if (basename(path).toLowerCase() === "data") return dirname(path);
    if (readdirSync(path).some((n) => n.toLowerCase() === "data")) return path;
    throw new Error(`No data folder found in ${path}`);
  },
  list_files: ({ root }) => {
    const out: string[] = [];
    walk(root, root, out);
    return out.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  },
  read_text: ({ path }) => {
    const b = readFileSync(path);
    const s = b.toString("utf8");
    if (Buffer.from(s, "utf8").equals(b)) return { text: s, encoding: "utf8" };
    return { text: b.toString("latin1"), encoding: "latin1" };
  },
  write_text: ({ root, rel, text, encoding }) => {
    const target = join(root, rel);
    const bytes = Buffer.from(text, encoding === "latin1" ? "latin1" : "utf8");
    let backup = null;
    if (existsSync(target)) {
      if (readFileSync(target).equals(bytes)) return null;
      const dest = join(root, ".openbor-editor", "backups", new Date().toISOString().replace(/[:.]/g, "-"), rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(target, dest);
      backup = dest;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    return backup;
  },
  write_bytes: ({ root, rel, data }) => {
    const target = join(root, rel);
    const bytes = Buffer.from(data as number[]);
    let backup = null;
    if (existsSync(target)) {
      if (readFileSync(target).equals(bytes)) return null;
      const dest = join(root, ".openbor-editor", "backups", new Date().toISOString().replace(/[:.]/g, "-"), rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(target, dest);
      backup = dest;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    return backup;
  },
  find_engines: ({ root }) => {
    const out: string[] = [];
    const scan = (d: string, depth: number) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) {
          if (depth > 0) scan(p, depth - 1);
        } else if (/^openbor.*\.exe$/i.test(n)) out.push(p);
      }
    };
    let d = root;
    for (;;) {
      if (existsSync(join(d, "OpenBOR.exe"))) out.push(join(d, "OpenBOR.exe"));
      if (existsSync(join(d, "downloads", "engine"))) scan(join(d, "downloads", "engine"), 6);
      const p = dirname(d);
      if (p === d) return out;
      d = p;
    }
  },
  // Pak tools: a Node copy of src-tauri/src/pak.rs (PAK32 write, PAK32/64 read), for browser testing.
  pack_module: ({ root, out }) => pakPack(root, out),
  list_pak: ({ path }) => pakList(path).map(({ name, offset, size }) => ({ name, offset, size })),
  unpack_pak: ({ path, dest }) => {
    const entries = pakList(path);
    for (const e of entries) {
      if (e.name.split("/").some((p) => p === ".." || p === "") || /^[a-z]:/i.test(e.name)) throw new Error(`Unsafe path in the .pak: ${e.name}`);
      if (existsSync(join(dest, e.name))) throw new Error(`${join(dest, e.name)} already exists. Unpack into an empty folder.`);
    }
    const b = readFileSync(path);
    for (const e of entries) {
      mkdirSync(dirname(join(dest, e.name)), { recursive: true });
      writeFileSync(join(dest, e.name), b.subarray(e.offset, e.offset + e.size));
    }
    return entries.length;
  },
  export_release: ({ root, engine, dest, name }) => {
    if (existsSync(dest) && readdirSync(dest).length) throw new Error(`${dest} is not empty. Pick a new or empty folder.`);
    mkdirSync(dest, { recursive: true });
    copyFileSync(engine, join(dest, basename(engine)));
    for (const n of readdirSync(dirname(engine))) if (/\.dll$/i.test(n)) copyFileSync(join(dirname(engine), n), join(dest, n));
    for (const d of ["Paks", "Logs", "Saves", "ScreenShots"]) mkdirSync(join(dest, d), { recursive: true });
    const pak = join(dest, "Paks", `${name}.pak`);
    const s = pakPack(root, pak);
    return { folder: dest, engine: join(dest, basename(engine)), pak, ...s };
  },
  copy_file: ({ root, from, to }) => {
    if (existsSync(join(root, to))) throw new Error(`${to} already exists.`);
    mkdirSync(dirname(join(root, to)), { recursive: true });
    copyFileSync(join(root, from), join(root, to));
    return null;
  },
  reveal: () => null,
  stop_engine: () => false,
  dir_state: ({ path }) => (!existsSync(path) ? "missing" : readdirSync(path).length ? "used" : "empty"),
  copy_tree: ({ from, to, skip }) => {
    let n = 0;
    const go = (src: string, dst: string, rel: string) => {
      mkdirSync(dst, { recursive: true });
      for (const name of readdirSync(src)) {
        const r = rel ? `${rel}/${name}` : name;
        if ((skip as string[]).includes(r.toLowerCase())) continue;
        const s = join(src, name);
        const d = join(dst, name);
        if (statSync(s).isDirectory()) go(s, d, r);
        else {
          if (existsSync(d)) throw new Error(`${d} already exists.`);
          copyFileSync(s, d);
          n++;
        }
      }
    };
    go(from, to, "");
    return n;
  },
  find_templates: ({ start }) => {
    const out: string[] = [];
    const hasData = (p: string) => readdirSync(p).some((n) => n.toLowerCase() === "data" && statSync(join(p, n)).isDirectory());
    const scan = (d: string, depth: number) => {
      if (hasData(d)) return void out.push(d);
      if (depth > 0) for (const n of readdirSync(d)) if (statSync(join(d, n)).isDirectory()) scan(join(d, n), depth - 1);
    };
    let d = start;
    for (;;) {
      const sm = join(d, "downloads", "samples");
      if (existsSync(sm)) for (const n of readdirSync(sm)) if (n.toLowerCase().startsWith("openbor_template") && statSync(join(sm, n)).isDirectory()) scan(join(sm, n), 2);
      const p = dirname(d);
      if (p === d) break;
      d = p;
    }
    return [...new Set(out)].sort();
  },
  list_plugins: ({ root }) => {
    const dir = join(root, ".openbor-editor", "plugins");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((n) => /\.js$/i.test(n))
      .sort()
      .map((file) => ({ file, code: readFileSync(join(dir, file), "utf8") }));
  },
  stat_files: ({ root, rels }) => (rels as string[]).map((r) => (existsSync(join(root, r)) ? statSync(join(root, r)).mtimeMs : null)),
  guess_engine: ({ root }) => {
    let d = root;
    for (;;) {
      if (existsSync(join(d, "OpenBOR.exe"))) return join(d, "OpenBOR.exe");
      const p = dirname(d);
      if (p === d) return null;
      d = p;
    }
  },
};

export function devBridge(): Plugin {
  return {
    name: "openbor-dev-bridge",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__dev/bytes", (req, res) => {
        const path = new URL(req.url!, "http://x").searchParams.get("path")!;
        try {
          res.end(readFileSync(path));
        } catch (e) {
          res.statusCode = 404;
          res.end(String(e));
        }
      });
      server.middlewares.use("/__dev/invoke", (req, res) => {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const { cmd, args } = JSON.parse(body);
          try {
            const fn = commands[cmd];
            if (!fn) throw new Error(`${cmd} is not available in the browser preview`);
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: fn(args) ?? null }));
          } catch (e) {
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ err: String(e) }));
          }
        });
      });
    },
  };
}
