/**
 * Walks the command lines of a definition file, skipping inline script blocks.
 * A block starts on a line with a token beginning "@script" (on its own, or
 * after a command such as "spawnscript @script") and ends at "@end_script".
 */
import { TextDoc, tokenize, Token } from "./text";

export interface CommandLine {
  line: number;
  command: string;
  tokens: Token[];
  args: string[];
}

export function scanCommands(doc: TextDoc): CommandLine[] {
  const out: CommandLine[] = [];
  let inScript = false;
  doc.lines.forEach((l, i) => {
    const { tokens } = tokenize(l.text);
    if (!tokens.length) return;
    const lower = tokens.map((t) => t.value.toLowerCase());
    if (inScript) {
      if (lower.some((t) => t.startsWith("@end_script"))) inScript = false;
      return;
    }
    const opens = lower.findIndex((t) => t.startsWith("@script"));
    if (opens >= 0) {
      // A command before @script on the same line is still a command.
      if (opens > 0) out.push({ line: i, command: lower[0], tokens, args: tokens.slice(1).map((t) => t.value) });
      inScript = !lower.slice(opens).some((t) => t.startsWith("@end_script"));
      return;
    }
    out.push({ line: i, command: lower[0], tokens, args: tokens.slice(1).map((t) => t.value) });
  });
  return out;
}
