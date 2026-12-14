// Shell command lines read as a shell reads them: the simple commands a line runs, in order, and the
// program each one starts. The session log, the analytics `commands` table and the eval harness all
// read commands here, and none of them knows any program but the shell's own words and launchers.
import { lstatSync, type Stats, statSync } from "node:fs";
import { basename, join, normalize } from "node:path";

const SCAN = 16384; // characters of a command line the parser reads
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
    } else if (line.startsWith("<<<", i)) { // a here-string: a word, no here-document
      out += "<<<";
      i += 2;
    } else if (c === "<" && line[i + 1] === "<") {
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

// A word as the shell reads it: its text, quotes taken off, and for each character how it was written:
// `u` bare, `d` inside double quotes, `q` taken as it is (single quotes, a backslash, a variable's
// value), `x` the text of a `$( )`. Only bare text is expanded as braces or read as a redirection, and
// only bare or double-quoted text takes a variable's value.
type Word = { text: string; how: string };
// A simple command: its words, whether it reads the pipe of the one before it, the `( )` groups it runs
// in (an id each, outermost first) and the commands of its `$( )`s.
type Simple = { words: Word[]; piped: boolean; groups: number[]; subs: string[] };

// The simple commands of a command line, here-documents left out. Quotes and backslashes are read as a
// shell reads them, $'..' as '..' with \' for a quote; a `$( .. )`, bare or in double quotes, stays in
// its word and its command is listed; a `#` that starts a word starts a comment; a run of ;&|() and
// newlines outside quotes ends a command, but & and | after < or > belong to the redirection. An
// unclosed quote throws. A command after a pipe (`|`, `|&`, `)|`, or a group a pipe opens,
// `| ( head )`) reads the one before it: `piped`.
function commands(line: string): Simple[] {
  line = withoutHeredocs(line);
  if (line.length > SCAN) line = line.slice(0, line.lastIndexOf(" ", SCAN) + 1);
  const found: Simple[] = [{ words: [], piped: false, groups: [], subs: [] }];
  const stack: number[] = [];
  let made = 0;
  let [text, how, open, last] = ["", "", false, ""];
  const add = (chars: string, kind: string) => {
    [text, how, open] = [text + chars, how + kind.repeat(chars.length), true];
  };
  const flush = () => {
    const current = found[found.length - 1];
    if (open) {
      if (!current.words.length) current.groups = [...stack];
      current.words.push({ text, how });
    }
    [text, how, open, last] = ["", "", false, ""];
  };
  // The `$( )` whose `$` is at `at`: kept in the word as written, its command listed. Returns its end.
  const substitution = (at: number): number => {
    const end = closing(line, at + 1);
    const inner = line.slice(at + 2, end);
    if (!inner.startsWith("(")) found[found.length - 1].subs.push(inner); // `$(( ))` is arithmetic
    add(line.slice(at, end + 1), "x");
    return end;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") {
      if (line[i + 1] === "\n") {
        i++;
        continue;
      }
      if (i + 1 >= line.length) throw new Error("no escaped character");
      add(line[++i], "q");
      last = "";
    } else if (c === "'" || (c === "$" && line[i + 1] === "'")) {
      const ansi = c === "$";
      for (i += ansi ? 2 : 1; line[i] !== "'"; i++) {
        if (i >= line.length) throw new Error("no closing quotation");
        if (ansi && line[i] === "\\") {
          if (line[i + 1] !== "'") add("\\", "q"); // kept: a query's \n is read later
          i++;
        }
        add(line[i], "q");
      }
      [open, last] = [true, ""];
    } else if (c === '"') {
      for (i++; line[i] !== '"'; i++) {
        if (i >= line.length) throw new Error("no closing quotation");
        if (line[i] === "\\" && '"\\$`'.includes(line[i + 1])) add(line[++i], "q");
        else if (line[i] === "$" && line[i + 1] === "(") i = substitution(i);
        else add(line[i], "d");
      }
      [open, last] = [true, ""];
    } else if (c === "$" && line[i + 1] === "(") {
      i = substitution(i);
      last = "";
    } else if (c === " " || c === "\t" || c === "\r") flush();
    else if (c === "#" && !open) i = (line.includes("\n", i) ? line.indexOf("\n", i) : line.length) - 1; // a comment, to its line's end
    else if (OPERATOR.includes(c) && !("&|".includes(c) && (last === "<" || last === ">")) && !(c === "&" && line[i + 1] === ">")) {
      flush();
      const start = i;
      for (;; i++) {
        if (line[i] === "(") stack.push(++made);
        else if (line[i] === ")") stack.pop();
        if (!OPERATOR.includes(line[i + 1] ?? "x")) break;
      }
      const before = found[found.length - 1];
      found.push({ words: [], piped: /(?<!\|)\|(?!\|)/.test(line.slice(start, i + 1)) || (!before.words.length && before.piped), groups: [...stack], subs: [] });
    } else {
      add(c, "u");
      last = c;
    }
  }
  flush();
  return found.filter((c) => c.words.length);
}

// One program a command line starts. `argv` starts with the program as written, after the shell's
// keywords, variable assignments, redirections and the launchers that run another program
// (`timeout 60 x`, `bunx x`, `env A=1 x`). `via` names what started it when that was not the shell
// line itself: `xargs`, `find` (its -exec), `sh` (`bash -c '...'`) or `$()` (a command substitution
// in a word). `dir` is the folder it runs in, as far as the line's `cd`s tell (`~` kept). `input` is a file
// given on its standard input (`< file`).
export type Step = { argv: string[]; piped: boolean; via: string | null; dir: string | null; input: string | null };

const LEAD = /^(?:if|then|elif|else|while|until|do|done|fi|time|!|\{|\}|exec|builtin|nohup)$/;
const DECLARE = new Set(["export", "local", "declare", "readonly", "typeset"]);
// Programs that start the program named after their own options, with the options that take a value.
const LAUNCHERS: Record<string, string[]> = {
  env: ["-u", "-C", "-S", "--unset", "--chdir"], timeout: ["-s", "-k", "--signal", "--kill-after"], nice: ["-n"],
  npx: ["-p", "--package"], bunx: ["-p", "--package"], pnpx: [], xargs: ["-I", "-i", "-n", "-P", "-L", "-l", "-d", "-s", "-E", "-a"],
  command: [],
};
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const EXEC = ["-exec", "-execdir", "-ok", "-okdir"];
const MAX = 64; // words one word expands to, at most: braces and a list's values

const bare = (word: Word, n: number) => /^u*$/.test(word.how.slice(0, n));
const assignment = (word: Word) => /^[A-Za-z_]\w*=/.test(word.text) && bare(word, word.text.indexOf("=") + 1);

// The first brace group the shell expands in a word: a bare `{` with a bare `,` of its own before its
// `}`, the outermost first; `${...}` names a variable. Its `{`, commas and `}`, or null.
function group(word: Word): number[] | null {
  const open: { cuts: number[]; variable: boolean }[] = [];
  let first: number[] | null = null;
  for (let i = 0; i < word.text.length; i++) {
    if (word.how[i] !== "u") continue;
    const c = word.text[i];
    if (c === "{") open.push({ cuts: [i], variable: word.text[i - 1] === "$" && word.how[i - 1] === "u" });
    else if (c === "," && open.length) open[open.length - 1].cuts.push(i);
    else if (c === "}" && open.length) {
      const g = open.pop()!;
      if (!g.variable && g.cuts.length > 1 && (!first || g.cuts[0] < first[0])) first = [...g.cuts, i];
    }
  }
  return first;
}

// A word with its brace groups expanded, as the shell does first: `/s/{a,b}/SKILL.md` is two paths.
// Stops at `budget` words, so no line makes it slow.
function braced(word: Word, budget: number, level = 0): Word[] {
  const g = level < 32 ? group(word) : null;
  if (!g) return [word];
  const out: Word[] = [];
  for (let k = 1; k < g.length && out.length < budget; k++) {
    const cut = (s: string) => s.slice(0, g[0]) + s.slice(g[k - 1] + 1, g[k]) + s.slice(g[g.length - 1] + 1);
    out.push(...braced({ text: cut(word.text), how: cut(word.how) }, budget - out.length, level + 1));
  }
  return out;
}

// A word with each bare or double-quoted `$name` or `${name}` that `vars` holds replaced by its values,
// one word per value, `budget` words at most. A value is taken as it is.
function substituted(word: Word, vars: Map<string, string[]>, budget: number, from = 0, level = 0): Word[] {
  const ref = /\$(?:\{(\w+)\}|(\w+))/g;
  ref.lastIndex = from;
  for (let m = ref.exec(word.text); m && level < 32; m = ref.exec(word.text)) {
    const values = "ud".includes(word.how[m.index]) ? vars.get(m[1] ?? m[2]) : undefined;
    if (!values) continue;
    const [at, end] = [m.index, m.index + m[0].length];
    const out: Word[] = [];
    for (const value of values) {
      if (out.length >= budget) break;
      const next = { text: word.text.slice(0, at) + value + word.text.slice(end), how: word.how.slice(0, at) + "q".repeat(value.length) + word.how.slice(end) };
      out.push(...substituted(next, vars, budget - out.length, at + value.length, level + 1));
    }
    return out;
  }
  return [word];
}

const expanded = (word: Word, vars: Map<string, string[]>): Word[] =>
  braced(word, MAX).reduce<Word[]>((out, w) => (out.length < MAX ? [...out, ...substituted(w, vars, MAX - out.length)] : out), []);

// The words of a command without redirections, and the file a `<` gives it.
function redirected(words: Word[]): [Word[], string | null] {
  const kept: Word[] = [];
  let input: string | null = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const t = w.text;
    const to = /^(?:\d*|&)>/.exec(t);
    if ((t === "<" || t === "<<<") && bare(w, t.length)) {
      if (t === "<") input = words[i + 1]?.text ?? null;
      i++;
    } else if (/^<(?![<(])/.test(t) && bare(w, 1)) input = t.slice(1);
    else if (t.startsWith("<<<") && bare(w, 3)) continue;
    else if (to && bare(w, to[0].length)) {
      if (/^(?:\d*|&)>>?(?:&\d*-?)?$/.test(t) && !/&\d/.test(t)) i++; // its target is the next word
    } else kept.push(w);
  }
  return [kept, input];
}

// The words of a command with the shell's keywords and assignments in front taken off and each
// launcher passed through, and whether `xargs` started the program. `command -v x` runs nothing.
function launched(argv: Word[]): [Word[], boolean] {
  let xargs = false;
  for (;;) {
    while (argv.length && ((LEAD.test(argv[0].text) && bare(argv[0], argv[0].text.length)) || assignment(argv[0]))) argv = argv.slice(1);
    const name = basename(argv[0]?.text ?? "");
    if (!Object.hasOwn(LAUNCHERS, name)) return [argv, xargs];
    if (name === "command" && /^-[vV]$/.test(argv[1]?.text ?? "")) return [[], xargs];
    const valued = LAUNCHERS[name];
    let i = 1;
    while (i < argv.length && argv[i].text.startsWith("-")) i += valued.includes(argv[i].text) ? 2 : 1;
    if (name === "env") while (i < argv.length && assignment(argv[i])) i++;
    if (name === "timeout") i++; // the duration
    argv = argv.slice(i);
    xargs ||= name === "xargs";
  }
}

// The programs a command line starts, in order (see Step). `dir` is the folder the line starts in,
// when known. A line cut inside a quote (a record keeps the start of a long line) is read with the
// quote closed. A line no closing makes readable gives nothing. A `( )` group's `cd` and variables end
// with the group.
export function steps(line: string, dir: string | null = null, via: string | null = null): Step[] {
  return walk(line, dir, via, 0, new Map());
}

function walk(line: string, dir: string | null, via: string | null, depth: number, vars: Map<string, string[]>): Step[] {
  let simple: Simple[] | undefined;
  for (const close of ["", "'", '"']) {
    try {
      simple = commands(line + close);
      break;
    } catch {}
  }
  if (!simple || depth > 4) return [];
  const out: Step[] = [];
  const inside: number[] = []; // the groups the last command ran in
  const saved: [string | null, Map<string, string[]>][] = []; // the folder and variables as each group began
  for (const { words: raw, piped, groups, subs } of simple) {
    let keep = 0;
    while (keep < inside.length && inside[keep] === groups[keep]) keep++;
    while (inside.length > keep) {
      inside.pop();
      [dir, vars] = saved.pop()!;
    }
    while (inside.length < groups.length) {
      inside.push(groups[inside.length]);
      saved.push([dir, new Map(vars)]);
    }
    for (const inner of subs) {
      const file = /^\s*<(?![<(])/.test(inner); // `$(<file)` prints the file
      out.push(...walk(file ? `cat ${inner.trim().slice(1)}` : inner, dir, "$()", depth + 1, new Map(vars)));
    }
    const words = raw.flatMap((w) => expanded(w, vars));
    const declare = words.length > 1 && DECLARE.has(words[0].text) && bare(words[0], words[0].text.length);
    if (declare || (words.length && words.every(assignment))) {
      for (const w of words.slice(declare ? 1 : 0).filter(assignment)) {
        const at = w.text.indexOf("=");
        if (w.how.includes("x", at)) vars.delete(w.text.slice(0, at)); // a command's output: not known here
        else vars.set(w.text.slice(0, at), [w.text.slice(at + 1)]);
      }
      continue;
    }
    const [kept, input] = redirected(words);
    const [launch, xargs] = launched(kept);
    const argv = launch.map((w) => w.text);
    if (!argv.length) continue;
    const name = basename(argv[0]);
    if (name === "for" && argv[2] === "in") {
      if (launch.slice(3).some((w) => w.how.includes("x"))) vars.delete(argv[1]); // a command's output: not known here
      else vars.set(argv[1], argv.slice(3, 3 + MAX));
      continue;
    }
    if (name === "cd") {
      const to = argv.slice(1).filter((a) => !/^-[LPe@]+$|^--$/.test(a))[0] ?? "~"; // `~` kept as written, as the log writes folders
      dir = to === "-" ? null : (/^[/~]/.test(to) || !dir ? normalize(to) : join(dir, to)).replace(/(.)\/+$/, "$1");
      continue;
    }
    const flag = SHELLS.has(name) ? argv.findIndex((w, i) => i > 0 && /^-\w*c\w*$/.test(w)) : -1;
    if (flag > 0 && argv[flag + 1] !== undefined) {
      out.push(...walk(argv[flag + 1], dir, "sh", depth + 1, new Map()));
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

// The options of each text search that take a value: one letter (`-e pat`, `-epat`, `-ie pat`), or a
// long name (`--max-count 1`, `--max-count=1`).
const SHORT_VALUED: Record<string, string> = { grep: "efmABCdD", rg: "efgmABCtTMjdEr", ag: "efgmABCG", ack: "efgmABC" };
const LONG_VALUED = ["--regexp", "--file", "--glob", "--iglob", "--type", "--type-not", "--type-add", "--max-count", "--after-context",
  "--before-context", "--context", "--max-depth", "--include", "--exclude", "--exclude-dir", "--replace", "--encoding", "--max-columns",
  "--threads", "--sort", "--sortr", "--max-filesize", "--ignore", "--file-search-regex"];
const GIT_VALUED = ["-C", "-c", "--git-dir", "--work-tree", "--namespace"];

// A text search: grep and its kin, rg, ag, ack or `git grep`. `pattern` is its first pattern, `targets`
// the files and folders it searches (a file given with `<` included), `fromPipe` whether it searches
// the output of the program before it instead (`tool status | grep Path`).
export type TextSearch = { program: string; pattern: string | null; targets: string[]; fromPipe: boolean };

export function textSearch(step: Step): TextSearch | null {
  let [first, ...args] = step.argv;
  let program = basename(first ?? "");
  if (program === "git") {
    let i = 0;
    while (i < args.length && args[i].startsWith("-")) i += GIT_VALUED.includes(args[i]) ? 2 : 1;
    if (args[i] !== "grep") return null;
    [program, args] = ["git grep", args.slice(i + 1)];
  }
  const kind = ["egrep", "fgrep", "git grep"].includes(program) ? "grep" : program;
  if (!Object.hasOwn(SHORT_VALUED, kind)) return null;
  const positional: string[] = [];
  let pattern: string | null = null;
  let given = false; // a pattern came with -e or -f: every operand is a target
  let recursive = false;
  for (let i = 0, options = true; i < args.length; i++) {
    const a = args[i];
    if (!options || a === "-" || !a.startsWith("-")) positional.push(a);
    else if (a === "--") options = false;
    else if (a.startsWith("--")) {
      const at = a.indexOf("=");
      const key = at < 0 ? a : a.slice(0, at);
      const value = at < 0 ? (LONG_VALUED.includes(key) ? args[++i] : undefined) : a.slice(at + 1);
      if (key === "--regexp" || key === "--file") given = true;
      if (key === "--regexp" && pattern === null) pattern = value ?? null;
      recursive ||= key === "--recursive" || key === "--dereference-recursive";
    } else {
      for (let k = 1; k < a.length; k++) {
        if (SHORT_VALUED[kind].includes(a[k])) {
          const value = k + 1 < a.length ? a.slice(k + 1) : args[++i];
          if (a[k] === "e" || a[k] === "f") given = true;
          if (a[k] === "e" && pattern === null) pattern = value ?? null;
          break;
        }
        recursive ||= kind === "grep" && (a[k] === "r" || a[k] === "R");
      }
    }
  }
  if (!given) pattern = positional.shift() ?? null;
  const targets = [...positional, ...(step.input ? [step.input] : [])];
  const fromPipe = step.piped && !targets.length && program !== "git grep" && !recursive;
  return { program, pattern, targets, fromPipe };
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
