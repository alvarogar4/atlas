// Shell command lines read as a shell reads them: the simple commands a line runs, in order, and the
// program each one starts. The session log, the analytics `commands` table and the eval harness all
// read commands here, and none of them knows any program but the shell's own words and launchers.
import { lstatSync, type Stats, statSync } from "node:fs";
import { basename, join, normalize } from "node:path";

const SCAN = 16384; // characters of a command line the parser reads
const STDIN = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack"]); // with no file, these read a pipe they are given
const OPERATOR = ";&|()\n"; // the characters of an operator, when no quote or backslash covers them
// The header a harness puts before a command's output when it reports the exit status in text.
const HEADER_EXIT = /(?:Exit code|Process exited with code)[: ]+(\d{1,9})\b/;

type Json = Record<string, unknown>;

export function home(): string {
  return process.env.HOME || "/";
}

export function expandUser(path: string): string {
  return path === "~" || path.startsWith("~/") ? home() + path.slice(1) : path;
}

// A file's details, or undefined when they cannot be read for any reason.
export function statOf(path: string, link = false): Stats | undefined {
  try {
    return (link ? lstatSync : statSync)(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

// The line with each here-document taken out: its `<<word` and its body, which is text and runs no
// command. Quoted text is copied as it is, so `rg -F '<<' .` keeps its pattern.
function withoutHeredocs(line: string): string {
  let out = "";
  let pending: [string, boolean][] = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") {
      out += line.slice(i, i + 2);
      i++;
    } else if (c === "'" || c === '"' || (c === "$" && line[i + 1] === "'")) {
      const close = c === "$" ? "'" : c;
      let j = i + (c === "$" ? 2 : 1);
      for (; j < line.length && line[j] !== close; j++) if (line[j] === "\\" && c !== "'") j++;
      out += line.slice(i, j + 1);
      i = j;
    } else if (c === "<" && line[i + 1] === "<" && line[i + 2] !== "<") {
      let j = i + 2;
      const strip = line[j] === "-";
      if (strip) j++;
      while (line[j] === " " || line[j] === "\t") j++;
      let word = "";
      while (j < line.length && !/[\s;&|()<>]/.test(line[j])) {
        const q = line[j];
        if (q === "'" || q === '"') {
          const end = line.indexOf(q, j + 1);
          if (end < 0) break;
          word += line.slice(j + 1, end);
          j = end + 1;
        } else {
          if (q === "\\") j++;
          word += line[j++] ?? "";
        }
      }
      if (!word) {
        out += c;
        continue;
      }
      pending.push([word, strip]);
      out += " ";
      i = j - 1;
    } else if (c === "\n" && pending.length) {
      out += c;
      let j = i + 1;
      for (const [word, strip] of pending) {
        while (j < line.length) {
          const end = line.indexOf("\n", j);
          const text = line.slice(j, end < 0 ? line.length : end);
          j = end < 0 ? line.length : end + 1;
          if ((strip ? text.replace(/^\t+/, "") : text) === word) break;
        }
      }
      pending = [];
      i = j - 1;
    } else out += c;
  }
  return out;
}

// The index of the `)` that closes the `(` at `at`, quotes skipped; the line's end when none does.
function closing(line: string, at: number): number {
  let depth = 0;
  for (let j = at; j < line.length; j++) {
    const c = line[j];
    if (c === "\\") j++;
    else if (c === "'" || c === '"') {
      for (j++; j < line.length && line[j] !== c; j++) if (line[j] === "\\" && c === '"') j++;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return j;
  }
  return line.length - 1;
}

// The simple commands of a command line as shell words, here-documents left out. Quotes and
// backslashes are read as a shell reads them, $'..' as '..' with \' for a quote, a `$( .. )` stays in its
// word, a `#` that starts a word starts a comment; a run of ;&|() and newlines outside quotes ends a command, but & and | after <
// or > belong to the redirection. An unclosed quote throws. A command after a pipe (`|`, `|&`, `)|`,
// or a group a pipe opens, `| ( head )`) reads the one before it: `piped`.
export function commands(line: string): { argv: string[]; piped: boolean }[] {
  line = withoutHeredocs(line);
  if (line.length > SCAN) line = line.slice(0, line.lastIndexOf(" ", SCAN) + 1);
  const found = [{ argv: [] as string[], piped: false }];
  let word = "";
  let open = false;
  let last = "";
  const flush = () => {
    if (open) found[found.length - 1].argv.push(word);
    [word, open, last] = ["", false, ""];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") {
      if (line[i + 1] === "\n") {
        i++;
        continue;
      }
      if (i + 1 >= line.length) throw new Error("no escaped character");
      [word, open, last] = [word + line[++i], true, ""];
    } else if (c === "'" || c === '"' || (c === "$" && line[i + 1] === "'")) {
      const ansi = c === "$";
      const close = ansi ? "'" : c;
      for (i += ansi ? 2 : 1; line[i] !== close; i++) {
        if (i >= line.length) throw new Error("no closing quotation");
        if (line[i] === "\\" && (ansi || (c === '"' && '"\\$`'.includes(line[i + 1])))) {
          if (ansi && line[i + 1] !== "'") word += "\\"; // kept: a query's \n is read later
          i++;
        }
        word += line[i];
      }
      [open, last] = [true, ""];
    } else if (c === "$" && line[i + 1] === "(") {
      const end = closing(line, i + 1); // a command substitution stays in its word, as the shell keeps it
      [word, open, last] = [word + line.slice(i, end + 1), true, ""];
      i = end;
    } else if (c === " " || c === "\t" || c === "\r") flush();
    else if (c === "#" && !open) i = (line.includes("\n", i) ? line.indexOf("\n", i) : line.length) - 1; // a comment, to its line's end
    else if (OPERATOR.includes(c) && !("&|".includes(c) && (last === "<" || last === ">")) && !(c === "&" && line[i + 1] === ">")) {
      flush();
      const start = i;
      while (OPERATOR.includes(line[i + 1] ?? "x")) i++;
      const before = found[found.length - 1];
      found.push({ argv: [], piped: /(?<!\|)\|(?!\|)/.test(line.slice(start, i + 1)) || (!before.argv.length && before.piped) });
    } else [word, open, last] = [word + c, true, c];
  }
  flush();
  return found.filter((c) => c.argv.length);
}

// One program a command line starts. `argv` starts with the program as written, after the shell's
// keywords, variable assignments, redirections and the launchers that run another program
// (`timeout 60 x`, `bunx x`, `env A=1 x`). `via` names what started it when that was not the shell
// line itself: `xargs`, `find` (its -exec), `sh` (`bash -c '...'`) or `$()` (a command substitution
// in a word). `dir` is the folder it runs in, as far as the line's `cd`s tell (`~` kept). `input` is a file
// given on its standard input (`< file`).
export type Step = { argv: string[]; piped: boolean; via: string | null; dir: string | null; input: string | null };

const LEAD = /^(?:if|then|elif|else|while|until|do|done|fi|time|!|\{|\}|exec|command|builtin|nohup)$/;
const ASSIGN = /^[A-Za-z_]\w*=/;
// Programs that start the program named after their own options, with the options that take a value.
const LAUNCHERS: Record<string, string[]> = {
  env: ["-u", "-C", "-S", "--unset", "--chdir"], timeout: ["-s", "-k", "--signal", "--kill-after"], nice: ["-n"],
  npx: ["-p", "--package"], bunx: ["-p", "--package"], pnpx: [], xargs: ["-I", "-i", "-n", "-P", "-L", "-l", "-d", "-s", "-E", "-a"],
};
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const EXEC = ["-exec", "-execdir", "-ok", "-okdir"];

// A word with each `$name` or `${name}` that `vars` holds replaced by its values, one word per value.
function substitute(word: string, vars: Map<string, string[]>, from = 0): string[] {
  const ref = /\$(?:\{(\w+)\}|(\w+))/g;
  ref.lastIndex = from;
  for (let m = ref.exec(word); m; m = ref.exec(word)) {
    const values = vars.get(m[1] ?? m[2]);
    const at = m.index, end = at + m[0].length;
    if (values) return values.flatMap((v) => substitute(word.slice(0, at) + v + word.slice(end), vars, at + v.length)).slice(0, 64);
  }
  return [word];
}

// A word with its brace groups expanded as the shell does: `/s/{a,b}/SKILL.md` is two paths. `${...}`
// and a group with no comma stay as written.
export function braces(word: string): string[] {
  for (let i = 0; i < word.length; i++) {
    if (word[i] !== "{" || word[i - 1] === "$") continue;
    const cuts = [i];
    let depth = 0;
    for (let j = i; j < word.length; j++) {
      if (word[j] === "{") depth++;
      else if (word[j] === "," && depth === 1) cuts.push(j);
      else if (word[j] === "}" && --depth === 0) {
        if (cuts.length === 1) break;
        cuts.push(j);
        const parts = cuts.slice(1).map((end, k) => word.slice(cuts[k] + 1, end));
        return parts.flatMap((part) => braces(word.slice(0, i) + part + word.slice(j + 1))).slice(0, 64);
      }
    }
  }
  return [word];
}

// The text of each `$( ... )` in a word, its parentheses balanced; `$(( ... ))` is arithmetic, no command.
function substitutions(word: string): string[] {
  const found: string[] = [];
  for (let at = word.indexOf("$("); at >= 0; at = word.indexOf("$(", at + 2)) {
    const end = closing(word, at + 1);
    if (word[at + 2] !== "(") found.push(word.slice(at + 2, end));
    at = end - 1;
  }
  return found;
}

// The words of a command without redirections, and the file a `<` gives it.
function redirected(words: string[]): [string[], string | null] {
  const kept: string[] = [];
  let input: string | null = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "<" || w === "<<<") {
      if (w === "<") input = words[i + 1] ?? null;
      i++;
    } else if (/^<(?![<(])/.test(w)) input = w.slice(1);
    else if (w.startsWith("<<<")) continue;
    else if (/^(?:\d*|&)>>?(?:&\d*-?)?$/.test(w)) {
      if (!/&\d/.test(w)) i++; // its target is the next word
    } else if (!/^(?:\d*|&)>/.test(w)) kept.push(w);
  }
  return [kept, input];
}

// The words of a command with the shell's keywords and assignments in front taken off and each
// launcher passed through, and whether `xargs` started the program.
function launched(argv: string[]): [string[], boolean] {
  let xargs = false;
  for (;;) {
    while (argv.length && (LEAD.test(argv[0]) || ASSIGN.test(argv[0]))) argv = argv.slice(1);
    const name = basename(argv[0] ?? "");
    const valued = LAUNCHERS[name];
    if (!valued) return [argv, xargs];
    let i = 1;
    while (i < argv.length && argv[i].startsWith("-")) i += valued.includes(argv[i]) ? 2 : 1;
    if (name === "env") while (i < argv.length && ASSIGN.test(argv[i])) i++;
    if (name === "timeout") i++; // the duration
    argv = argv.slice(i);
    xargs ||= name === "xargs";
  }
}

// The programs a command line starts, in order (see Step). `dir` is the folder the line starts in,
// when known. A line cut inside a quote (a record keeps the start of a long line) is read with the
// quote closed. A line no closing makes readable gives nothing.
export function steps(line: string, dir: string | null = null, via: string | null = null, depth = 0): Step[] {
  let simple: { argv: string[]; piped: boolean }[] | undefined;
  for (const close of ["", "'", '"']) {
    try {
      simple = commands(line + close);
      break;
    } catch {}
  }
  if (!simple || depth > 4) return [];
  const out: Step[] = [];
  const vars = new Map<string, string[]>();
  for (const { argv: raw, piped } of simple) {
    const words = raw.flatMap((w) => substitute(w, vars)).flatMap(braces);
    for (const inner of words.flatMap(substitutions)) {
      const file = /^\s*<(?![<(])/.test(inner); // `$(<file)` prints the file
      out.push(...steps(file ? `cat ${inner.trim().slice(1)}` : inner, dir, "$()", depth + 1));
    }
    if (words.length && words.every((w) => ASSIGN.test(w))) {
      for (const w of words) {
        const [key, value] = [w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)];
        if (value.includes("$(")) vars.delete(key); // a command's output: not known here
        else vars.set(key, [value]);
      }
      continue;
    }
    const [kept, input] = redirected(words);
    const [argv, xargs] = launched(kept);
    if (!argv.length) continue;
    const name = basename(argv[0]);
    if (name === "for" && argv[2] === "in") {
      if (argv.slice(3).some((w) => w.includes("$("))) vars.delete(argv[1]); // a command's output: not known here
      else vars.set(argv[1], argv.slice(3, 67));
      continue;
    }
    if (name === "cd") {
      const to = argv[1] ?? "~"; // `~` kept as written, as the log writes folders
      dir = (/^[/~]/.test(to) || !dir ? normalize(to) : join(dir, to)).replace(/(.)\/+$/, "$1");
      continue;
    }
    const flag = SHELLS.has(name) ? argv.findIndex((w, i) => i > 0 && /^-\w*c\w*$/.test(w)) : -1;
    if (flag > 0 && argv[flag + 1] !== undefined) {
      out.push(...steps(argv[flag + 1], dir, "sh", depth + 1));
      continue;
    }
    const exec = name === "find" ? argv.findIndex((w) => EXEC.includes(w)) : -1;
    out.push({ argv: exec > 0 ? argv.slice(0, exec) : argv, piped: piped && !xargs, via: xargs ? "xargs" : via, dir, input });
    if (exec > 0) {
      const end = argv.findIndex((w, i) => i > exec && (w === ";" || w === "+"));
      const run = argv.slice(exec + 1, end < 0 ? argv.length : end);
      if (run.length) out.push({ argv: run, piped: false, via: "find", dir, input: null });
    }
  }
  return out;
}

const TAKES_VALUE = ["-e", "-f", "-g", "-m", "-A", "-B", "-C", "-t", "--glob", "--type"];

// A grep's options, without the values they take (`-e '-r'` names a pattern, not -r), up to `--`.
function grepOptions(args: string[]): string[] {
  const options: string[] = [];
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    if (!args[i].startsWith("-")) continue;
    options.push(args[i]);
    if (TAKES_VALUE.includes(args[i]) || args[i] === "--regexp" || args[i] === "--file") i++;
  }
  return options;
}

// A searcher's pattern and the files or folders it searches. A pattern given with -e (once or more)
// leaves every other operand a target.
export function firstOperand(args: string[], takesValue = TAKES_VALUE): [string | undefined, string[]] {
  let pattern: string | undefined;
  const targets: string[] = [];
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (options && a === "--") options = false;
    else if (options && (a === "-e" || a === "--regexp") && i + 1 < args.length) {
      const value = args[++i]; // read first: `??=` would skip the step past a second pattern
      pattern ??= value;
    }
    else if (options && a.startsWith("-") && a !== "-") {
      if (takesValue.includes(a)) i++;
    } else if (pattern === undefined && !args.slice(0, i).some((w) => w === "-e" || w === "--regexp")) pattern = a;
    else targets.push(a);
  }
  return [pattern, targets];
}

// Whether a searcher reads the pipe it is given, not files: grep -r reads the folder, and git grep never reads one.
export function readsPipe(name: string, args: string[], piped: boolean): boolean {
  return piped && STDIN.has(name) && !(name.endsWith("grep") && grepOptions(args).some((a) => a === "--recursive" || /^-[^-]*[rR]/.test(a)));
}

// The words of a command joined as a shell reads them, each quoted when it needs it.
export function shellJoin(words: unknown[]): string {
  return words.map((w) => {
    const s = String(w);
    return !s ? "''" : /[^\w@%+=:,./-]/.test(s) ? `'${s.replaceAll("'", `'"'"'`)}'` : s;
  }).join(" ");
}

// The exit status in the header a harness writes before a command's output (Codex: `Exit code: 0`,
// `Wall time: ...`, `Output:`). Only that header is read: the command's own output can say anything.
export function headerExit(response: string): number | undefined {
  const start = response.slice(0, 400);
  const at = start.indexOf("\nOutput:");
  const found = at < 0 ? null : HEADER_EXIT.exec(start.slice(0, at));
  return found ? Number(found[1]) : undefined;
}

// Lines of a text; a final line break ends a line, it does not start one.
export const lineCount = (text: string) => (text ? text.split(/\r\n|\r|\n/).length - (/[\r\n]$/.test(text) ? 1 : 0) : 0);

// The number of lines a shell command printed, when the agent reports its output as a field; never
// the output. Grok sends it as a list of byte values. A result that is plain text (Codex) gives none.
export function outputLines(event: Json): number | undefined {
  const response = event.tool_response ?? event.toolResult;
  if (!isObject(response)) return undefined;
  let out = response.stdout ?? response.output;
  if (Array.isArray(out) && out.every((b) => Number.isInteger(b) && b >= 0 && b < 256)) out = Buffer.from(out).toString("utf8");
  return typeof out === "string" ? lineCount(out) : undefined;
}
