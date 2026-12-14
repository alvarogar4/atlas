// Brain lookups in a tool call: what an agent searched for or read in the user's notes (the folder
// ATLAS_BRAIN_PATH names). One item per search or read: kind (qmd_query, qmd_search, grep, obsidian,
// read), the tool, the query or pattern, brain-relative paths. A path is kept only when it resolves
// inside the brain. The tool's output never goes in.
import { existsSync, lstatSync, realpathSync, type Stats, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

export const QUERY_MAX = 300; // characters kept of a search phrase, the mark of a cut included
const SCAN = 4096; // characters of a command line the parser reads
const FILE_KEYS = ["file_path", "target_file", "path"]; // where a read tool names its file
const SEARCHERS = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd"]);
const STDIN = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack"]); // with no file, these read a pipe they are given
const READERS = new Set(["cat", "sed", "head", "tail", "less", "more", "bat", "nl", "awk", "wc"]);
const OPERATOR = ";&|()\n"; // the characters of an operator, when no quote or backslash covers them
// The header a harness puts before a command's output when it reports the exit status in text.
const HEADER_EXIT = /(?:Exit code|Process exited with code)[: ]+(\d{1,9})\b/;
export const OBSIDIAN = new Set(["search", "search:context", "backlinks", "links", "tags", "tag", "read", "files", "outline"]);

export type Lookup = { kind: string; tool: string; query?: string; paths?: string[]; exit?: number; hits?: number };
export type Brain = { root: string; qmd: string; obsidian: string; vaults: Set<string> };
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

// An absolute path with its links resolved as far as it exists; the rest is kept as written.
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
}

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const isFile = (path: string) => statOf(path)?.isFile() ?? false;
const inside = (path: string, root: string) => path.startsWith(root + sep);

export function makeBrain(path: string, qmd: string, obsidian: string): Brain {
  const root = real(resolve(path));
  return { root, qmd, obsidian, vaults: new Set([basename(root), basename(path.replace(/\/+$/, ""))]) };
}

// A brain-relative path, or undefined outside the brain. `guess` takes a relative path that names
// nothing in `cwd` and a file of the brain as the brain's: Claude Code reports the session's folder,
// not the shell's after a `cd` into the brain.
function rel(brain: Brain, path: string, cwd: string, guess = true): string | undefined {
  if (path.startsWith("qmd://")) {
    // QMD's own name for a note, qmd://<collection>/<path>: the brain's when that path is a file in it.
    const rest = path.slice(6);
    const full = real(join(brain.root, rest.includes("/") ? rest.slice(rest.indexOf("/") + 1) : ""));
    return inside(full, brain.root) && isFile(full) ? relative(brain.root, full) : undefined;
  }
  const full = real(resolve(cwd, expandUser(path)));
  if (full === brain.root || inside(full, brain.root)) return relative(brain.root, full) || ".";
  if (guess && path && !/^[/~]|^\.\./.test(path) && !existsSync(resolve(cwd, path))) {
    const there = real(resolve(brain.root, path));
    if (inside(there, brain.root) && existsSync(there)) return relative(brain.root, there);
  }
  return undefined;
}

// The simple commands of a command line as shell words, read up to its first `<<` (a heredoc or a
// here-string carries text). Quotes and backslashes are read as a shell reads them, $'..' as '..'
// with \' for a quote, a `#` that starts a word starts a comment; a run of ;&|() and newlines outside
// quotes ends a command, but & and | after < or > belong to the redirection. An unclosed quote throws. A command
// after `|` or `|&`, or in a group a pipe opens (`| (head)`), reads the one before it: `piped`.
export function commands(line: string): { argv: string[]; piped: boolean }[] {
  if (line.includes("<<")) line = line.slice(0, line.indexOf("<<"));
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
          if (ansi && line[i + 1] !== "'") word += "\\"; // kept: a QMD query's \n is read later
          i++;
        }
        word += line[i];
      }
      [open, last] = [true, ""];
    } else if (c === " " || c === "\t" || c === "\r") flush();
    else if (c === "#" && !open) i = (line.includes("\n", i) ? line.indexOf("\n", i) : line.length) - 1; // a comment, to its line's end
    else if (OPERATOR.includes(c) && !("&|".includes(c) && (last === "<" || last === ">")) && !(c === "&" && line[i + 1] === ">")) {
      flush();
      const start = i;
      while (OPERATOR.includes(line[i + 1] ?? "x")) i++;
      const before = found[found.length - 1];
      found.push({ argv: [], piped: /^\|(?!\|)/.test(line.slice(start, i + 1).trim()) || (!before.argv.length && before.piped) });
    } else [word, open, last] = [word + c, true, c];
  }
  flush();
  return found.filter((c) => c.argv.length);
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

export function firstOperand(args: string[], takesValue = TAKES_VALUE): [string | undefined, string[]] {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === "-e" || a === "--regexp") && i + 1 < args.length) return [args[i + 1], args.slice(i + 2)];
    if (!a.startsWith("-")) return [a, args.slice(i + 1)];
    if (takesValue.includes(a)) i++;
  }
  return [undefined, []];
}

// Whether a searcher reads the pipe it is given, not files: grep -r reads the folder, and git grep never reads one.
export function readsPipe(name: string, args: string[], piped: boolean): boolean {
  return piped && STDIN.has(name) && !(name.endsWith("grep") && grepOptions(args).some((a) => a === "--recursive" || /^-[^-]*[rR]/.test(a)));
}

export function shellEvents(command: string, cwd: string, brain: Brain): Lookup[] {
  const events: Lookup[] = [];
  let here = cwd;
  const inBrain = () => rel(brain, here, "/", false) !== undefined;
  let simple: { argv: string[]; piped: boolean }[];
  try {
    simple = commands(command);
  } catch {
    return events;
  }
  for (let { argv, piped } of simple) {
    while (argv.length && /^\w+=/.test(argv[0])) argv = argv.slice(1); // VAR=value prefixes
    if (!argv.length) continue;
    const name = basename(argv[0]);
    let args = argv.slice(1);
    if (name === "cd" && args.length) {
      here = resolve(here, expandUser(args[0]));
      continue;
    }
    // QMD and Obsidian can serve other vaults: count them only when they are the brain's. A QMD search
    // is the brain's when each collection it names with -c is named like the brain's folder.
    const isQmd = (brain.qmd && argv[0] === brain.qmd) || ((name === "qmd" || /^\$\{?\w+\}?$/.test(argv[0])) && inBrain());
    if (isQmd && ["query", "search", "vsearch", "get"].includes(args[0])) {
      const sub = args[0];
      const rest = args.slice(1);
      const [operand] = firstOperand(rest, ["-n", "-c", "--format", "--collection", "--min-score"]);
      if (sub === "get") {
        // A note by its path, with or without a line number, or by QMD's own name for it.
        const path = operand && !operand.startsWith("#") ? rel(brain, operand.replace(/:\d+$/, ""), here) : undefined;
        if (path) events.push({ kind: "read", tool: "qmd", paths: [path] });
        continue;
      }
      const named = rest.flatMap((a, i) => ((a === "-c" || a === "--collection") && i + 1 < rest.length ? [rest[i + 1]] : []));
      named.push(...rest.filter((a) => a.startsWith("--collection=")).map((a) => a.slice(a.indexOf("=") + 1)));
      if (!named.length || named.some((c) => !brain.vaults.has(c))) continue;
      events.push({ kind: sub === "search" ? "qmd_search" : "qmd_query", tool: "qmd", query: (operand ?? "").replaceAll("\\n", "\n") });
      continue;
    }
    if ((brain.obsidian && argv[0] === brain.obsidian) || name.toLowerCase() === "obsidian") {
      const sub = args.find((a) => !a.includes("=") && !a.startsWith("-")) ?? "";
      const opts = new Map(args.filter((a) => a.includes("=")).map((a) => [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]));
      if (!brain.vaults.has(opts.get("vault") ?? "") || !OBSIDIAN.has(sub)) continue;
      const event: Lookup = { kind: sub === "read" ? "read" : "obsidian", tool: `obsidian ${sub}` };
      const query = opts.get("query") || opts.get("name");
      if (query) event.query = query;
      const file = opts.get("file");
      const path = opts.get("path")
        ? rel(brain, opts.get("path") ?? "", here)
        : file // a note's name, with or without .md, from the vault's root
          ? rel(brain, file.endsWith(".md") ? file : `${file}.md`, brain.root)
          : undefined;
      if (path) event.paths = [path];
      events.push(event);
      continue;
    }
    let tool = name;
    if (name === "git" && args[0] === "grep") {
      tool = "grep";
      args = args.slice(1);
    }
    if (SEARCHERS.has(tool)) {
      let [pattern, targets] = firstOperand(args);
      if (tool === "find" || tool === "fd") {
        const names = args.flatMap((a, i) => (["-name", "-iname", "-path"].includes(a) && i + 1 < args.length ? [args[i + 1]] : []));
        if (tool === "find") targets = args.filter((a) => !a.startsWith("-")).slice(0, 1);
        pattern = names.length ? names[0] : tool === "fd" ? pattern : undefined;
      }
      const fromPipe = readsPipe(name, args, piped);
      const touched = targets.length ? targets.some((t) => rel(brain, t, here, false) !== undefined) : !fromPipe && inBrain();
      if (touched && pattern) events.push({ kind: "grep", tool, query: pattern });
      continue;
    }
    if (READERS.has(tool)) {
      if (args.some((a) => a.startsWith(">") || a === "-i" || a === "--in-place")) continue; // writes a file: not a lookup
      const paths = args.filter((a) => a.endsWith(".md") && !a.startsWith("-")).flatMap((a) => rel(brain, a, here) ?? []);
      if (paths.length) events.push({ kind: "read", tool, paths });
    }
  }
  return events;
}

// The words of a command joined as a shell reads them, each quoted when it needs it.
export function shellJoin(words: unknown[]): string {
  return words.map((w) => {
    const s = String(w);
    return !s ? "''" : /[^\w@%+=:,./-]/.test(s) ? `'${s.replaceAll("'", `'"'"'`)}'` : s;
  }).join(" ");
}

// The lookups of one tool call. `kind` is the tool's class in the log (shell, read or search).
export function toolEvents(event: Json, brain: Brain, kind: string): Lookup[] {
  const name = String(event.tool_name || event.toolName || "");
  const data = event.tool_input ?? event.toolInput;
  const cwd = typeof event.cwd === "string" && event.cwd ? event.cwd : "/";
  if (!isObject(data)) return [];
  if (kind === "shell") {
    const where = [data.cwd, data.workdir].find((d) => typeof d === "string" && d);
    const line = shellLine(data);
    return line !== undefined ? shellEvents(line, String(where ?? cwd), brain) : [];
  }
  if (kind === "read") {
    const named = FILE_KEYS.map((key) => data[key]).find(Boolean);
    const path = typeof named === "string" ? rel(brain, named, cwd) : undefined;
    return path?.endsWith(".md") ? [{ kind: "read", tool: name, paths: [path] }] : [];
  }
  if (kind === "search") {
    const where = typeof data.path === "string" && data.path ? data.path : cwd;
    if (rel(brain, where, cwd, false) === undefined) return [];
    return [{ kind: "grep", tool: name, query: String(data.pattern || data.query || "") }];
  }
  return [];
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

function shellLine(data: Json): string | undefined {
  const command = data.command || data.cmd;
  const line = Array.isArray(command) ? shellJoin(command) : command;
  return typeof line === "string" ? line : undefined;
}

// Exit code and number of output lines, when the agent reports them; never the output. Grok sends a
// command's output as a list of byte values. A result that is plain text (Codex) gives neither, and
// neither does a pipeline: its exit code and output are its last command's.
export function outcome(event: Json): [unknown, number | undefined] {
  const response = event.tool_response ?? event.toolResult;
  const data = event.tool_input ?? event.toolInput;
  const line = isObject(data) ? shellLine(data) : undefined;
  let piped = false;
  try {
    piped = line !== undefined && commands(line).some((c) => c.piped);
  } catch {
    piped = true; // a line the parser cannot read: no outcome to trust
  }
  if (!isObject(response) || piped) return [undefined, undefined];
  const code = response.returnCodeInterpretation === "No matches found" ? 1 : (response.exit_code ?? response.exitCode);
  let out = response.stdout ?? response.output;
  if (Array.isArray(out) && out.every((b) => Number.isInteger(b) && b >= 0 && b < 256)) out = Buffer.from(out).toString("utf8");
  return [code, typeof out === "string" ? lineCount(out) : undefined];
}
