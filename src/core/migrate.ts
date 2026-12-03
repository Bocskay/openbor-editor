/**
 * One-click fixes for commands from older engines that OpenBOR 4.0 dropped.
 * Each fix rewrites a line into its 4.0 equivalent (openbor.c):
 *   counterframe {frame} {cond} {damaged}  -> counterrange {frame} {frame} {cond} {damaged}
 *   dot {index} {time} {mode} {force} {rate} -> attack.damage.recursive.* lines, which
 *     apply to the attack box being built in the same frame, as dot did.
 */
import { TextDoc, tokenize, replaceLine, insertLine } from "./text";
import { scanCommands } from "./scan";

export interface Fix {
  line: number;
  title: string;
  /** Replacement lines for `line`. */
  lines: string[];
}

function parts(text: string) {
  const lt = tokenize(text);
  const toks = lt.tokens;
  const sep = toks.length > 1 ? text.slice(toks[0].end, toks[1].start) : "\t";
  const comment = lt.commentAt >= 0 ? " " + text.slice(lt.commentAt).trimStart() : "";
  return { indent: lt.indent, sep, args: toks.slice(1).map((t) => t.value), comment };
}

export function fixLine(text: string, line: number): Fix | null {
  const lt = tokenize(text);
  const cmd = lt.tokens[0]?.value.toLowerCase();
  if (cmd === "counterframe") {
    const { indent, sep, args, comment } = parts(text);
    const [frame = "0", cond = "1", damaged = "0"] = args;
    return { line, title: "Change to counterrange", lines: [`${indent}counterrange${sep}${[frame, frame, cond, damaged].join(" ")}${comment}`] };
  }
  if (cmd === "dot") {
    const { indent, sep, args, comment } = parts(text);
    const names = ["index", "time", "mode", "force", "rate"];
    const lines = names.map((n, i) => (args[i] !== undefined ? `${indent}attack.damage.recursive.${n}${sep}${args[i]}` : null)).filter((x): x is string => !!x);
    if (!lines.length) return null;
    lines[0] += comment;
    return { line, title: "Change to attack.damage.recursive.*", lines };
  }
  return null;
}

/** Every fixable line in a file. */
export function findFixes(doc: TextDoc): Fix[] {
  const out: Fix[] = [];
  for (const c of scanCommands(doc)) {
    const f = fixLine(doc.lines[c.line].text, c.line);
    if (f) out.push(f);
  }
  return out;
}

/** Apply fixes (bottom-up so line numbers stay valid). */
export function applyFixes(doc: TextDoc, fixes: Fix[]): TextDoc {
  let d = doc;
  for (const f of [...fixes].sort((a, b) => b.line - a.line)) {
    d = replaceLine(d, f.line, f.lines[0]);
    f.lines.slice(1).forEach((t, i) => (d = insertLine(d, f.line + 1 + i, t)));
  }
  return d;
}
