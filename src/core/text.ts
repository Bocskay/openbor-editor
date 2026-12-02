/**
 * Lossless text model for OpenBOR definition files.
 *
 * A file is kept as a list of lines, each with its own line ending, so a file
 * that is parsed and serialised without edits comes back byte for byte.
 * Edits replace or insert whole lines and never touch the others.
 */

export interface Line {
  text: string;
  /** "\r\n", "\n", "\r" or "" (last line without a terminator). */
  eol: string;
}

export interface TextDoc {
  lines: Line[];
  /** Line ending used for inserted lines (the file's most common one). */
  eol: string;
}

export function parseText(src: string): TextDoc {
  const lines: Line[] = [];
  const counts: Record<string, number> = { "\r\n": 0, "\n": 0, "\r": 0 };
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\n" || c === "\r") {
      const eol = c === "\r" && src[i + 1] === "\n" ? "\r\n" : c;
      lines.push({ text: src.slice(start, i), eol });
      counts[eol]++;
      i += eol.length - 1;
      start = i + 1;
    }
  }
  // Text after the last line ending (possibly empty) is always kept as a line,
  // so "a\n" -> ["a\n", ""] and serialises back exactly.
  lines.push({ text: src.slice(start), eol: "" });
  let eol = "\r\n";
  let best = -1;
  for (const k of ["\r\n", "\n", "\r"]) {
    if (counts[k] > best) {
      best = counts[k];
      eol = k;
    }
  }
  if (best === 0) eol = "\r\n";
  return { lines, eol };
}

export function serialize(doc: TextDoc): string {
  let out = "";
  for (const l of doc.lines) out += l.text + l.eol;
  return out;
}

export function replaceLine(doc: TextDoc, index: number, text: string): TextDoc {
  const lines = doc.lines.slice();
  lines[index] = { text, eol: lines[index].eol };
  return { ...doc, lines };
}

/** Insert a line before `index`. Inserting at the very end keeps the final line's (missing) terminator last. */
export function insertLine(doc: TextDoc, index: number, text: string): TextDoc {
  const lines = doc.lines.slice();
  const last = lines[lines.length - 1];
  // Appending to a file that ends with a newline: go before the empty last line so the file keeps ending with one.
  if (index >= lines.length && lines.length > 1 && last.text === "" && last.eol === "") index = lines.length - 1;
  if (index >= lines.length) {
    lines[lines.length - 1] = { text: last.text, eol: doc.eol };
    lines.push({ text, eol: "" });
  } else {
    lines.splice(index, 0, { text, eol: doc.eol });
  }
  return { ...doc, lines };
}

export function deleteLine(doc: TextDoc, index: number): TextDoc {
  const lines = doc.lines.slice();
  lines.splice(index, 1);
  return { ...doc, lines };
}

export interface Token {
  value: string;
  start: number;
  end: number;
}

export interface LineTokens {
  /** Leading whitespace. */
  indent: string;
  tokens: Token[];
  /** Column where a `#` comment starts, or -1. */
  commentAt: number;
}

/** Split a line into whitespace-separated tokens, stopping at a `#` comment, as the engine does. */
export function tokenize(text: string): LineTokens {
  const tokens: Token[] = [];
  let commentAt = -1;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === "#") {
      commentAt = i;
      break;
    }
    const s = i;
    while (i < n && text[i] !== " " && text[i] !== "\t" && text[i] !== "#") i++;
    tokens.push({ value: text.slice(s, i), start: s, end: i });
  }
  const m = /^[ \t]*/.exec(text);
  return { indent: m ? m[0] : "", tokens, commentAt };
}

/** Lower-cased command word of a line, or "" for blank/comment lines. */
export function commandOf(text: string): string {
  const t = tokenize(text).tokens;
  return t.length ? t[0].value.toLowerCase() : "";
}

/**
 * Rewrite the arguments of a command line while keeping its indentation,
 * command word, separator and any trailing comment.
 */
export function rewriteArgs(text: string, args: (string | number)[], command?: string): string {
  const lt = tokenize(text);
  if (!lt.tokens.length) return text;
  const cmd = lt.tokens[0];
  const sep = lt.tokens.length > 1 ? text.slice(cmd.end, lt.tokens[1].start) : "\t";
  const argSep = lt.tokens.length > 2 ? text.slice(lt.tokens[1].end, lt.tokens[2].start) : " ";
  let tail = "";
  if (lt.commentAt >= 0) {
    const lastEnd = lt.tokens[lt.tokens.length - 1].end;
    tail = text.slice(lastEnd);
  }
  const body = args.length ? sep + args.map(String).join(argSep) : "";
  return lt.indent + (command ?? cmd.value) + body + tail;
}
