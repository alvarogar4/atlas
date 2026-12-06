// Brain lookups in a tool call: what an agent searched for or read in the user's notes (the folder
// ATLAS_BRAIN_PATH names). One item per search or read: kind (qmd_query, qmd_search, grep, obsidian,
// read), the tool, the query or pattern, brain-relative paths. A path is kept only when it resolves
// inside the brain. The tool's output never goes in.
import { existsSync, lstatSync, readlinkSync, realpathSync, type Stats, statSync } from "node:fs";
import { basename, relative, resolve, sep } from "node:path";
import { head } from "../../skills/setup/tools/redact";

export const QUERY_MAX = 300; // characters kept of a search phrase, the mark of a cut included
const SCAN = 4096; // characters of a command line the parser reads
const FILE_KEYS = ["file_path", "target_file", "path"]; // where a read tool names its file
const SEARCHERS = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd"]);
const READERS = new Set(["cat", "sed", "head", "tail", "less", "more", "bat", "nl", "awk", "wc"]);
const OPERATOR = ";&|()\n"; // the characters of an operator, when no quote or backslash covers them
// The header a harness puts before a command's output when it reports the exit status in text.
const HEADER_EXIT = /(?:Exit code|Process exited with code)[: ]+(\d{1,9})\b/;
const OBSIDIAN = new Set(["search", "search:context", "backlinks", "links", "tags", "tag", "read", "files", "outline"]);

export type Lookup = { kind: string; tool: string; query?: string; paths?: string[]; exit?: number; hits?: number };
export type Brain = { root: string; qmd: string; obsidian: string; vaults: Set<string> };
type Token = { text: string; kind: "op" | "word" | "quoted" };
type Json = Record<string, unknown>;

export function home(): string {
  return process.env.HOME || "/";
}

export function expandUser(path: string): string {
  return path === "~" || path.startsWith("~/") ? home() + path.slice(1) : path;
}

// A file's details, or undefined when they cannot be read for any reason (as os.path.isfile reads them).
export function statOf(path: string, link = false): Stats | undefined {
  try {
    return (link ? lstatSync : statSync)(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

// A value Python reads as true: an empty list or object is false too.
export const truthy = (value: unknown) => (typeof value === "object" && value !== null ? Object.keys(value).length > 0 : Boolean(value));

// os.path.join: `path` after `base`, nothing normalized, so a link is followed before a `..` after it.
const glue = (base: string, path: string) => (path.startsWith("/") ? path : `${base}/${path}`);

// os.path.realpath: the system resolves the longest start of the path it can; the rest is worked out
// as Python 3.13 does, each part in turn, a link replaced by where it leads (also a link to a path not
// made yet), a part that cannot be read kept as written, a loop left at its link.
export function realpath(path: string): string {
  if (path.includes("\0")) throw new Error("a path with a NUL in it"); // Python's ValueError
  const parts = path.split("/");
  for (let n = parts.length; n > 0; n--) {
    let start: string;
    try {
      start = realpathSync.native(parts.slice(0, n).join("/") || (path.startsWith("/") ? "/" : "."));
    } catch {
      continue;
    }
    return n === parts.length ? start : follow(start, parts.slice(n).join("/"), new Map());
  }
  return follow(process.cwd(), path, new Map());
}

function follow(start: string, rest: string, seen: Map<string, string | undefined>): string {
  let path = start;
  for (const name of rest.split("/")) {
    if (!name || name === ".") continue;
    if (name === "..") {
      path = path.slice(0, path.lastIndexOf("/")) || "/";
      continue;
    }
    const next = path === "/" ? `/${name}` : `${path}/${name}`;
    let target: string | undefined;
    if (statOf(next, true)?.isSymbolicLink() && !seen.has(next)) {
      try {
        target = readlinkSync(next);
      } catch {}
    }
    if (target === undefined) {
      path = seen.get(next) ?? next; // a link already followed, a loop, or no link
      continue;
    }
    seen.set(next, undefined);
    path = follow(target.startsWith("/") ? "/" : path, target, seen);
    seen.set(next, path);
  }
  return path;
}

const isFile = (path: string) => statOf(path)?.isFile() ?? false;
const isDir = (path: string) => statOf(path)?.isDirectory() ?? false;
const inside = (path: string, root: string) => path.startsWith(root + sep);

export function makeBrain(path: string, qmd: string, obsidian: string): Brain {
  const root = realpath(path);
  const plain = path.replace(/\/+$/, "");
  return { root, qmd, obsidian, vaults: new Set([basename(root), basename(plain)]) };
}

export function brainFolder(path: string | undefined): boolean {
  return Boolean(path) && isDir(String(path));
}

// A brain-relative path, or undefined outside the brain. `guess` takes a relative path that names
// nothing in `cwd` and a file of the brain as the brain's: Claude Code reports the session's folder,
// not the shell's after a `cd` into the brain.
function rel(brain: Brain, path: string, cwd: string, guess = true): string | undefined {
  if (path.startsWith("qmd://")) {
    // QMD's own name for a note, qmd://<collection>/<path>: the brain's when that path is a file in it.
    const rest = path.slice(6);
    const at = rest.indexOf("/");
    const full = realpath(glue(brain.root, at < 0 ? "" : rest.slice(at + 1)));
    return inside(full, brain.root) && isFile(full) ? relative(brain.root, full) : undefined;
  }
  const full = realpath(glue(cwd, expandUser(path)));
  if (full === brain.root || inside(full, brain.root)) return relative(brain.root, full) || ".";
  if (guess && path && !path.startsWith("/") && !path.startsWith("~") && !path.startsWith("..") && !existsSync(glue(cwd, path))) {
    const there = realpath(glue(brain.root, path));
    if (inside(there, brain.root) && existsSync(there)) return relative(brain.root, there);
  }
  return undefined;
}

// The shell words and operators of a command line. Kind `op` for a run of ;&|() and newlines that no
// quote or backslash covers, `word` for a plain word, `quoted` for one with a quote or a backslash
// (its text without them). A backslash-newline joins lines; a `#` that starts a word starts a
// comment; & and | next to < or > belong to the redirection; $'..' reads like '..' with \' for a
// quote. An unclosed quote or a final backslash throws, unless `partial`: then the tokens before it.
export function lex(command: string, partial = false): Token[] {
  const start = head(command, SCAN);
  if (start.length < command.length) command = start.slice(0, start.lastIndexOf(" ") + 1);
  const found: Token[] = [];
  const n = command.length;
  let word: string[] = [];
  let kind: Token["kind"] | undefined;
  let last = "";
  let i = 0;
  const flush = () => {
    if (kind) found.push({ text: word.join(""), kind });
    word = [];
    kind = undefined;
    last = "";
  };
  try {
    while (i < n) {
      const c = command[i];
      if (c === "\\") {
        if (command.startsWith("\n", i + 1) || command.startsWith("\r\n", i + 1)) {
          i += command[i + 1] === "\n" ? 2 : 3;
          continue;
        }
        if (i + 1 >= n) throw new Error("no escaped character");
        word.push(command[i + 1]);
        kind = "quoted";
        last = "";
        i += 2;
      } else if (c === "'" || (c === "$" && command.startsWith("'", i + 1))) {
        const ansi = c === "$";
        i += ansi ? 2 : 1;
        for (;;) {
          if (i >= n) throw new Error("no closing quotation");
          if (command[i] === "'") break;
          if (ansi && command[i] === "\\" && i + 1 < n) {
            if (command[i + 1] !== "'") word.push("\\"); // kept: a QMD query's \n is read later
            i++;
          }
          word.push(command[i]);
          i++;
        }
        kind = "quoted";
        last = "";
        i++;
      } else if (c === '"') {
        i++;
        for (;;) {
          if (i >= n) throw new Error("no closing quotation");
          if (command[i] === '"') break;
          if (command[i] === "\\" && i + 1 < n && '"\\$`\n'.includes(command[i + 1])) {
            i++;
            if (command[i] === "\n") {
              i++;
              continue;
            }
          }
          word.push(command[i]);
          i++;
        }
        kind = "quoted";
        last = "";
        i++;
      } else if (c === " " || c === "\t" || c === "\r") {
        flush();
        i++;
      } else if (c === "#" && !kind) {
        const end = command.indexOf("\n", i);
        i = end < 0 ? n : end;
      } else if (OPERATOR.includes(c) && !("&|".includes(c) && (last === "<" || last === ">")) && !(c === "&" && command.startsWith(">", i + 1))) {
        flush();
        let end = i;
        while (end < n && OPERATOR.includes(command[end])) end++;
        found.push({ text: command.slice(i, end), kind: "op" });
        i = end;
      } else {
        word.push(c);
        kind ??= "word";
        last = c;
        i++;
      }
    }
    flush();
  } catch (error) {
    if (!partial) throw error;
  }
  return found;
}

// The simple commands of a command line as shell words: what stands before its first `<<` (a heredoc
// or a here-string carries text). A `(` starts a command of its own and the words after its `)` go on
// with the command it stood in; ((..)) and name=(..) hold no command. Inside [[ .. ]] an operator is a
// word. The reading stops at a `case`: its patterns look like commands.
export function commands(command: string, partial = true): string[][] {
  let current: string[] = [];
  const outer: string[][] = [];
  const found = [current];
  let skip = 0;
  let test = false;
  const at = command.indexOf("<<");
  for (const { text, kind } of lex(at < 0 ? command : command.slice(0, at), partial)) {
    if (kind === "word" && text === "case") {
      if (!skip) current.push(text);
      break;
    }
    if (kind !== "op" || test) {
      if (!skip) current.push(text);
      if (kind === "word") test = text === "[[" || (test && text !== "]]");
      continue;
    }
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (skip) skip += c === "(" ? 1 : c === ")" ? -1 : 0;
      else if (c === "(" && (text.startsWith("((", i) || (current.length > 0 && current[current.length - 1].endsWith("=")))) skip = 1;
      else if (c === "(") {
        outer.push(current);
        current = [];
        found.push(current);
      } else if (c === ")" && outer.length) {
        const back = outer.pop() ?? [];
        current = back.length ? back : []; // after a subshell: redirections, no command
      }
      else {
        current = [];
        found.push(current);
      }
    }
  }
  return found.filter((argv) => argv.length);
}

const TAKES_VALUE = ["-e", "-f", "-g", "-m", "-A", "-B", "-C", "-t", "--glob", "--type"];

function firstOperand(args: string[], takesValue = TAKES_VALUE): [string | undefined, string[]] {
  let skip = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (skip) {
      skip = false;
      continue;
    }
    if ((a === "-e" || a === "--regexp") && i + 1 < args.length) return [args[i + 1], args.slice(i + 2)];
    if (a.startsWith("-")) {
      skip = takesValue.includes(a);
      continue;
    }
    return [a, args.slice(i + 1)];
  }
  return [undefined, []];
}

export function shellEvents(command: string, cwd: string, brain: Brain): Lookup[] {
  const events: Lookup[] = [];
  let here = cwd;
  const folders = new Map<string, boolean>();
  const inBrain = () => {
    if (!folders.has(here)) folders.set(here, rel(brain, here, "/", false) !== undefined);
    return folders.get(here) ?? false;
  };
  let simple: string[][];
  try {
    simple = commands(command, false);
  } catch {
    return events;
  }
  for (let argv of simple) {
    let first = 0;
    while (first < argv.length && /^\w+=/.test(argv[first])) first++; // VAR=value prefixes
    argv = argv.slice(first);
    if (!argv.length) continue;
    const name = basename(argv[0]);
    let args = argv.slice(1);
    if (name === "cd" && args.length) {
      // As bash's cd: the logical folder (a `..` after a link leaves the link) when it exists, else the physical one.
      const logical = resolve(here, expandUser(args[0]));
      here = existsSync(logical) ? logical : glue(here, expandUser(args[0]));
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
      const touched = targets.length ? targets.some((t) => rel(brain, t, here, false) !== undefined) : inBrain();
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

// The words of a command, joined as a shell reads them (Python's shlex.join).
export function shellJoin(words: unknown[]): string {
  return words
    .map((w) => {
      const s = String(w);
      if (!s) return "''";
      return /[^\w@%+=:,./-]/.test(s) ? `'${s.replaceAll("'", `'"'"'`)}'` : s;
    })
    .join(" ");
}

const record = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : undefined;

// The lookups of one tool call. `kind` is the tool's class in the log (shell, read or search).
export function toolEvents(event: Json, brain: Brain, kind: string): Lookup[] {
  const or = (...values: unknown[]) => values.find(truthy) ?? values.at(-1); // Python's `a or b`
  const name = String(or(event.tool_name, event.toolName, ""));
  const data = record(or(event.tool_input, event.toolInput, {}));
  let cwd = typeof event.cwd === "string" && event.cwd ? event.cwd : "/";
  if (!data) return [];
  if (kind === "shell") {
    let command = or(data.command, data.cmd, "");
    if (Array.isArray(command)) command = shellJoin(command);
    if (typeof data.cwd === "string" && data.cwd) cwd = data.cwd;
    else if (typeof data.workdir === "string" && data.workdir) cwd = data.workdir;
    return typeof command === "string" ? shellEvents(command, cwd, brain) : [];
  }
  if (kind === "read") {
    const named = FILE_KEYS.map((key) => data[key]).find(truthy);
    const path = typeof named === "string" ? rel(brain, named, cwd) : undefined;
    return path?.endsWith(".md") ? [{ kind: "read", tool: name, paths: [path] }] : [];
  }
  if (kind === "search") {
    const where = typeof data.path === "string" && data.path ? data.path : cwd;
    if (rel(brain, where, cwd, false) === undefined) return [];
    return [{ kind: "grep", tool: name, query: String(or(data.pattern, data.query, "")) }];
  }
  return [];
}

// The exit status in the header a harness writes before a command's output (Codex: `Exit code: 0`,
// `Wall time: ...`, `Output:`). Only that header is read: the command's own output can say anything.
export function headerExit(response: string): number | undefined {
  const start = head(response, 400);
  const at = start.indexOf("\nOutput:");
  const found = at < 0 ? null : HEADER_EXIT.exec(start.slice(0, at));
  return found ? Number(found[1]) : undefined;
}

// Lines as Python's str.splitlines() counts them.
export function lineCount(text: string): number {
  let lines = 0;
  let open = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13 && text.charCodeAt(i + 1) === 10) continue;
    if ((c >= 10 && c <= 13) || (c >= 0x1c && c <= 0x1e) || c === 0x85 || c === 0x2028 || c === 0x2029) {
      lines++;
      open = false;
    } else open = true;
  }
  return lines + (open ? 1 : 0);
}

// Exit code and number of output lines, when the agent reports them; never the output. Grok sends a
// command's output as a list of byte values. A result that is plain text (Codex) gives neither.
export function outcome(event: Json): [unknown, number | undefined] {
  const response = record(event.tool_response ?? event.toolResult);
  if (!response) return [undefined, undefined];
  let code = "exit_code" in response ? response.exit_code : response.exitCode;
  if (response.returnCodeInterpretation === "No matches found") code = 1;
  let out = "stdout" in response ? response.stdout : response.output;
  if (Array.isArray(out) && out.every((b) => Number.isInteger(b) && b >= 0 && b < 256)) out = Buffer.from(out).toString("utf8");
  return [code, typeof out === "string" ? lineCount(out) : undefined];
}
