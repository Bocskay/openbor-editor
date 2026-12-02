import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join, dirname, basename } from "node:path";
function walk(root, dir, out) {
    for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) {
            if (![".openbor-editor", ".git", "node_modules"].includes(n))
                walk(root, p, out);
        }
        else
            out.push(p.slice(root.length + 1).replace(/\\/g, "/"));
    }
}
const commands = {
    find_module_root: ({ path }) => {
        if (basename(path).toLowerCase() === "data")
            return dirname(path);
        if (readdirSync(path).some((n) => n.toLowerCase() === "data"))
            return path;
        throw new Error(`No data folder found in ${path}`);
    },
    list_files: ({ root }) => {
        const out = [];
        walk(root, root, out);
        return out.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    },
    read_text: ({ path }) => {
        const b = readFileSync(path);
        const s = b.toString("utf8");
        if (Buffer.from(s, "utf8").equals(b))
            return { text: s, encoding: "utf8" };
        return { text: b.toString("latin1"), encoding: "latin1" };
    },
    write_text: ({ root, rel, text, encoding }) => {
        const target = join(root, rel);
        const bytes = Buffer.from(text, encoding === "latin1" ? "latin1" : "utf8");
        let backup = null;
        if (existsSync(target)) {
            if (readFileSync(target).equals(bytes))
                return null;
            const dest = join(root, ".openbor-editor", "backups", new Date().toISOString().replace(/[:.]/g, "-"), rel);
            mkdirSync(dirname(dest), { recursive: true });
            copyFileSync(target, dest);
            backup = dest;
        }
        writeFileSync(target, bytes);
        return backup;
    },
    find_engines: ({ root }) => {
        const out = [];
        const scan = (d, depth) => {
            for (const n of readdirSync(d)) {
                const p = join(d, n);
                if (statSync(p).isDirectory()) {
                    if (depth > 0)
                        scan(p, depth - 1);
                }
                else if (/^openbor.*\.exe$/i.test(n))
                    out.push(p);
            }
        };
        let d = root;
        for (;;) {
            if (existsSync(join(d, "OpenBOR.exe")))
                out.push(join(d, "OpenBOR.exe"));
            if (existsSync(join(d, "downloads", "engine")))
                scan(join(d, "downloads", "engine"), 6);
            const p = dirname(d);
            if (p === d)
                return out;
            d = p;
        }
    },
    guess_engine: ({ root }) => {
        let d = root;
        for (;;) {
            if (existsSync(join(d, "OpenBOR.exe")))
                return join(d, "OpenBOR.exe");
            const p = dirname(d);
            if (p === d)
                return null;
            d = p;
        }
    },
};
export function devBridge() {
    return {
        name: "openbor-dev-bridge",
        apply: "serve",
        configureServer(server) {
            server.middlewares.use("/__dev/bytes", (req, res) => {
                const path = new URL(req.url, "http://x").searchParams.get("path");
                try {
                    res.end(readFileSync(path));
                }
                catch (e) {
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
                        if (!fn)
                            throw new Error(`${cmd} is not available in the browser preview`);
                        res.setHeader("content-type", "application/json");
                        res.end(JSON.stringify({ ok: fn(args) ?? null }));
                    }
                    catch (e) {
                        res.setHeader("content-type", "application/json");
                        res.end(JSON.stringify({ err: String(e) }));
                    }
                });
            });
        },
    };
}
