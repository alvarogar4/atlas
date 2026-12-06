// Read-only inventory of what an agent was told to remember and how it was told to work.
// The usage is in USAGE below. Nothing is written; every string printed is masked first.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync, statSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import { git, home as userHome, mainCheckout } from "../../setup/tools/config.ts";
import { MARK, SCAN, redact } from "../../setup/tools/redact.ts";

export const USAGE = `bun --no-env-file --config=/dev/null inventory.ts [options]

The default scope, and nothing else, is opened:
    global    ~/.claude/CLAUDE.md and ~/.claude/rules/**/*.md; ~/.codex/AGENTS.md, ~/.grok/AGENTS.md
              and ~/.gemini/GEMINI.md when they exist; Antigravity's ~/.gemini/AGENTS.md,
              ~/.gemini/config/{GEMINI,AGENTS}.md and ~/.gemini/config/rules/*.md
    repo      CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md, AGENTS.md and .claude/rules/**/*.md at the
              root of the repository that holds the current folder; for Antigravity, GEMINI.md,
              .agents/{AGENTS,GEMINI}.md, .agents/rules/*.md and .agent/rules/*.md there
    memory    ~/.claude/projects/<project>/memory/**/*.md of the current project

Options (each one repeatable, except the switches):
    --repo DIR        one more repository
    --project NAME    the memory of one more project, by its folder name under ~/.claude/projects;
                      \`all\` for every project that has memory
    --memory DIR      a memory folder anywhere: one that was moved, a subagent's, another agent's
    --file PATH       one more instruction or rules file, or a folder of them
    --only            leave the default scope out and read only what the options above name
    --entries         add every entry to the table
    --json            print JSON in place of the table

A file reached by two paths is listed once. A link that was not named is followed only to a .md file.
Entries are split on headings and top-level list items. An id is a letter for the kind of file
(m memory, i instructions, r rules) and six hex digits made from the file, the entry's section and
its text; entries with the same digits are numbered (x, x-2) and marked (\`repeats\`). The JSON
carries each file's sha256. A credential is replaced by [redacted] in every field (the redact rules
without the net, so a commit hash or a checksum stays), and the output names its file and line.

Never read: session transcripts, settings files and .env files (also when --file names one), and
anything a file merely mentions (only whether a path exists is checked). Nothing is written.
\`~/.claude\` is \`CLAUDE_CONFIG_DIR\` when that is set.`;

export const LOAD_LINES = 200; // of MEMORY.md, the first 200 lines load ...
export const LOAD_BYTES = 25_000; // ... or the first "25KB", whichever comes first: read here as 25,000 bytes
export const LONG_LINES = 200; // the size Claude Code's documentation advises for one instruction file
export const SKIP_BYTES = 4 * 1024 * 1024; // Claude Code skips an instruction file over 4 MiB; so does this tool
export const MAX_FILES = 2000; // per folder, so a wrong --file or --memory cannot walk a whole disk
export const MAX_DEPTH = 6;
export const MAX_COMPARED = 3000; // entries compared for near-duplicates
export const MAX_PEERS = 20; // other entries named next to one entry as the same or nearly the same
const ID_WIDTH = 6;
const QUOTE = 120;
const PREFIX: Record<string, string> = { "memory-index": "m", memory: "m", instructions: "i", rules: "r" };
export const ANTIGRAVITY_RULE = "Antigravity sessions, as the rule's `trigger` frontmatter says";
export const MASK = MARK;

// Whitespace as Python counts it (str.split, str.strip, \s): it decides the text an id is made from.
const SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const SPACES = new Set([9, 10, 11, 12, 13, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000]);
for (let c = 0x2000; c <= 0x200a; c++) SPACES.add(c);
const MD_LINK = new RegExp(`\\[[^\\]]*\\]\\([${SPACE}]*<?([^)${SPACE}>]+)>?(?:[${SPACE}]+"[^"]*")?[${SPACE}]*\\)`, "g");
const CODE_PATH = new RegExp(`\`(~/[^\`${SPACE}]+|/[^\`${SPACE}]+)\``, "g");
const STOP = new Set(
  ("the and for with that this not are was but you your use when from into all any can has have " +
    "its out one over then than them they always never must should will before after only also").split(" "),
);

// Never opened, whoever names them: session transcripts, settings files and .env files.
export const NEVER = /\.jsonl(?=\n?$)|(?:^|\/)(?:settings(?:\.local)?\.json|\.claude\.json)(?=\n?$)|(?:^|\/)[^/]*\.env(?:\.[^/]*)?(?=\n?$)/iu;

// A private key block: its BEGIN line, then base64 and header lines up to its END line.
const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/y;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/y;

// --- text as Python reads it -------------------------------------------------------------------

const space = (c: string | undefined) => c !== undefined && SPACES.has(c.charCodeAt(0));

// The text without the given characters at either end.
function trim(text: string, drop: string, left = true, right = true): string {
  let a = 0;
  let b = text.length;
  while (left && a < b && drop.includes(text[a])) a++;
  while (right && b > a && drop.includes(text[b - 1])) b--;
  return text.slice(a, b);
}

export function strip(text: string, left = true, right = true): string {
  let a = 0;
  let b = text.length;
  while (left && a < b && space(text[a])) a++;
  while (right && b > a && space(text[b - 1])) b--;
  return text.slice(a, b);
}

// str.split() with no argument: the words between runs of whitespace.
export function words(text: string): string[] {
  const out: string[] = [];
  let start = -1;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || space(text[i])) {
      if (start >= 0) out.push(text.slice(start, i));
      start = -1;
    } else if (start < 0) start = i;
  }
  return out;
}

const chars = (text: string) => Array.from(text);
const decoder = new TextDecoder("utf-8", { ignoreBOM: true }); // invalid bytes become U+FFFD; a BOM stays

// bytes.splitlines(): lines end at \n, \r or \r\n. Each line as [start, end without its break, end].
export function byteLines(data: Uint8Array): [number, number, number][] {
  const out: [number, number, number][] = [];
  let start = 0;
  let i = 0;
  while (i < data.length) {
    if (data[i] !== 10 && data[i] !== 13) {
      i++;
      continue;
    }
    const end = data[i] === 13 && data[i + 1] === 10 ? i + 2 : i + 1;
    out.push([start, i, end]);
    start = i = end;
  }
  if (start < data.length) out.push([start, data.length, data.length]);
  return out;
}

// Python's [a-z0-9]+ over lower-cased text: the words a near-duplicate is judged by.
function tokens(text: string): string[] {
  const out: string[] = [];
  const lower = text.toLowerCase();
  let start = -1;
  for (let i = 0; i <= lower.length; i++) {
    const c = lower.charCodeAt(i);
    const word = (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
    if (word && start < 0) start = i;
    else if (!word && start >= 0) {
      out.push(lower.slice(start, i));
      start = -1;
    }
  }
  return out;
}

// str.expandtabs(4), counting code points.
function expandTabs(line: string): string {
  if (!line.includes("\t")) return line;
  let out = "";
  let column = 0;
  for (const c of line) {
    if (c === "\t") {
      const n = 4 - (column % 4);
      out += " ".repeat(n);
      column += n;
    } else {
      out += c;
      column++;
    }
  }
  return out;
}

// urllib.parse.unquote: %XX runs decoded as UTF-8, invalid bytes as U+FFFD, anything else kept.
export function unquote(text: string): string {
  if (!text.includes("%")) return text;
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) =>
    decoder.decode(Uint8Array.from(run.slice(1).split("%"), (hex) => parseInt(hex, 16))),
  );
}

// Every match of a global pattern, as Python's findall finds them, looking at no more than SCAN
// characters at once: windows overlap by half, so a match shorter than that is never cut.
export function findAll(pattern: RegExp, text: string): RegExpExecArray[] {
  const found: RegExpExecArray[] = [];
  const step = SCAN / 2;
  let from = 0;
  for (let start = 0; ; start += step) {
    const last = start + SCAN >= text.length;
    const window = text.slice(start, start + SCAN);
    pattern.lastIndex = Math.max(0, from - start);
    for (let m = pattern.exec(window); m; m = pattern.exec(window)) {
      if (!last && m.index >= step) break;
      found.push(m);
      from = start + m.index + Math.max(m[0].length, 1);
      if (!m[0].length) pattern.lastIndex++;
    }
    if (last) return found;
  }
}

// --- paths as Python reads them ------------------------------------------------------------------

// Path(text): repeated slashes and `.` parts out, `..` kept as written.
export function clean(path: string): string {
  const lead = path.startsWith("//") && !path.startsWith("///") ? "//" : path.startsWith("/") ? "/" : "";
  return lead + path.split("/").filter((p) => p && p !== ".").join("/") || (lead ? lead : ".");
}

// Path(a) / b: a part that starts with / starts again from there.
export function join(...parts: string[]): string {
  return clean(parts.reduce((done, part) => (part.startsWith("/") || !done ? part : `${done}/${part}`), ""));
}

// os.path.abspath: absolute, `.` and `..` resolved as text.
export const abspath = (path: string) => resolve(path);

// Path.absolute(): absolute, `..` kept as written.
export const absolute = (path: string) => (path.startsWith("/") ? clean(path) : join(process.cwd(), path));

export function home(): string {
  return clean(userHome());
}

// Path.expanduser(): ~ and ~/x.
export function expand(path: string): string {
  return path === "~" || path.startsWith("~/") ? home() + path.slice(1) : path;
}

// os.path.realpath, which is not strict: every link on the way is followed, and a part that does
// not exist is added as written.
export function realpath(path: string): string {
  const rest: (string | null)[] = path.split("/").reverse();
  let count = rest.length;
  let done = path.startsWith("/") ? "/" : process.cwd();
  const seen = new Map<string, string | null>();
  while (count) {
    const name = rest.pop();
    if (name === null) {
      seen.set(rest.pop() as string, done);
      continue;
    }
    count--;
    if (!name || name === ".") continue;
    if (name === "..") {
      done = done.slice(0, done.lastIndexOf("/")) || "/";
      continue;
    }
    const next = done === "/" ? `/${name}` : `${done}/${name}`;
    let target: string;
    try {
      if (!lstatSync(next).isSymbolicLink()) {
        done = next;
        continue;
      }
      if (seen.has(next)) {
        const known = seen.get(next);
        done = known ?? next; // a loop of links stays where it is
        continue;
      }
      target = readlinkSync(next);
    } catch {
      done = next;
      continue;
    }
    if (target.startsWith("/")) done = "/";
    seen.set(next, null);
    rest.push(next, null);
    const parts = target.split("/").reverse();
    rest.push(...parts);
    count += parts.length;
  }
  return done;
}

function statOf(path: string) {
  return statSync(path, { bigint: true });
}

function exists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

function lexists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// The system's words for an error, as Python's strerror gives them.
const STRERROR: Record<string, string> = {
  EACCES: "Permission denied",
  EPERM: "Operation not permitted",
  ENOENT: "No such file or directory",
  ENOTDIR: "Not a directory",
  EISDIR: "Is a directory",
  ELOOP: "Too many levels of symbolic links",
  ENAMETOOLONG: "File name too long",
  EIO: "Input/output error",
  EEXIST: "File exists",
  EINVAL: "Invalid argument",
  ENXIO: "No such device or address",
  ENOSPC: "No space left on device",
  EROFS: "Read-only file system",
};

export function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

export function strerror(error: unknown): string {
  const code = errorCode(error);
  return (code && STRERROR[code]) ?? code ?? String(error);
}

// --- masking -----------------------------------------------------------------------------------

// The text with every credential replaced: the redact rules without the net, so a commit hash or a
// checksum stays. Masking twice changes nothing more.
export function mask(text: string): string {
  return redact(text, false);
}

// A value of the result with every string in it masked: the last step before anything is printed.
export function masked<T>(value: T): T {
  if (typeof value === "string") return mask(value) as T;
  if (Array.isArray(value)) return value.map(masked) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, masked(v)])) as T;
  }
  return value;
}

function keyMark(pattern: RegExp, line: string): boolean {
  const word = pattern === KEY_BEGIN ? "-----BEGIN " : "-----END ";
  for (let at = line.indexOf(word); at >= 0; at = line.indexOf(word, at + 1)) {
    pattern.lastIndex = 0;
    if (pattern.test(line.slice(at, at + SCAN))) return true;
  }
  return false;
}

// A line of a key block's body: base64, a `Name: value` header, or nothing.
function keyBody(line: string): boolean {
  const body = strip(line, true, false);
  if (!body || /^[A-Za-z0-9+/=]+$/.test(strip(body))) return true;
  let n = 0;
  while (n < body.length && /[A-Za-z-]/.test(body[n])) n++;
  return n > 0 && body.startsWith(": ", n);
}

// [the line numbers that hold a credential, the line numbers inside a private key block]. A key
// block runs from its BEGIN line to its END line, over lines that hold no credential of their own.
export function secretLines(lines: string[]): [Set<number>, Set<number>] {
  const found = new Set<number>();
  const body = new Set<number>();
  let inside = false;
  lines.forEach((line, i) => {
    const n = i + 1;
    if (inside) {
      const end = keyMark(KEY_END, line);
      inside = !end && keyBody(line);
      if (inside || end) body.add(n);
    } else if (keyMark(KEY_BEGIN, line)) inside = !keyMark(KEY_END, line);
    if (body.has(n) || mask(line) !== line) found.add(n);
    else if (i > 0 && !found.has(n - 1)) {
      // A name on one line and its value on the next, as YAML writes an env entry.
      const pair = `${lines[i - 1]}\n${line}`;
      if (mask(pair) !== pair) found.add(n - 1).add(n);
    }
  });
  return [found, body];
}

// --- where things are --------------------------------------------------------------------------

export function claudeDir(): string {
  return clean(expand(process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude")));
}

// A path as people read it: the home folder is ~.
export function show(path: string): string {
  const base = home();
  return path === base || path.startsWith(`${base}/`) ? `~${path.slice(base.length)}` : path;
}

// The folder name Claude Code gives a project under projects/. The documentation does not state the
// rule; this is what the folders look like: every character that is not a letter or a digit becomes
// a dash. A guess, so the caller checks that the folder exists.
export function encode(path: string): string {
  return path.replace(/[^A-Za-z0-9]/gu, "-");
}

// The root of the git working tree that holds a folder, or undefined.
function toplevel(folder: string): string | undefined {
  return git(folder, "rev-parse", "--show-toplevel") || undefined;
}

// Python sorts strings by code point; JavaScript's default sort by UTF-16 unit.
export function byCodePoint(a: string, b: string): number {
  const x = chars(a);
  const y = chars(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) return (x[i].codePointAt(0) as number) - (y[i].codePointAt(0) as number);
  }
  return x.length - y.length;
}

function listed(folder: string): string[] {
  return readdirSync(folder).sort(byCodePoint);
}

// The projects that have a memory folder. Only names are listed: a project's own folder, where its
// transcripts sit, is never listed and never opened.
export function projectNames(): string[] {
  const root = join(claudeDir(), "projects");
  let names: string[];
  try {
    names = listed(root);
  } catch {
    return [];
  }
  return names.filter((name) => isDir(join(root, name, "memory")));
}

// The project folder name of the current folder, or null, and the names that were tried. All
// worktrees of a repository share one memory folder, so the main checkout comes first.
export function currentProject(folder: string, names: string[]): [string | null, string[]] {
  const tried: string[] = [];
  if (process.env.CLAUDE_CONFIG_DIR && process.env.CLAUDE_CODE_PROJECT_DIR_NAME) tried.push(process.env.CLAUDE_CODE_PROJECT_DIR_NAME);
  for (const path of [mainCheckout(folder), toplevel(folder), folder]) {
    if (path && !tried.includes(encode(path))) tried.push(encode(path));
  }
  return [tried.find((name) => names.includes(name)) ?? null, tried];
}

// --- reading one file --------------------------------------------------------------------------

export type Loaded = { lines: number; bytes: number; of_lines: number; of_bytes: number; cut: "lines" | "bytes" | null; edge: number | null };

// How much of a MEMORY.md loads at session start: whole lines, up to 200 of them and up to 25,000
// bytes, whichever limit is reached first. `edge` is the line the byte limit falls inside, when it
// falls inside one: some of that line loads, and how much is not documented.
export function loadedPart(data: Uint8Array): Loaded {
  const lines = byteLines(data);
  let count = 0;
  let used = 0;
  let cut: Loaded["cut"] = null;
  let edge: number | null = null;
  for (const [start, , end] of lines) {
    if (count === LOAD_LINES) {
      cut = "lines";
      break;
    }
    if (used + end - start > LOAD_BYTES) {
      cut = "bytes";
      edge = used < LOAD_BYTES ? count + 1 : null;
      break;
    }
    count++;
    used += end - start;
  }
  return { lines: count, bytes: used, of_lines: lines.length, of_bytes: data.length, cut, edge };
}

// The simple `key: value` pairs of a YAML block at the top of a file, and the index of the first
// line after it. Values are kept as written; a key with a list under it has value ''.
export function frontmatter(lines: string[]): [Map<string, string>, number] {
  if (!lines.length || strip(lines[0]) !== "---") return [new Map(), 0];
  for (let end = 1; end < lines.length; end++) {
    const mark = strip(lines[end]);
    if (mark !== "---" && mark !== "...") continue;
    const found = new Map<string, string>();
    for (const line of lines.slice(1, end)) {
      const at = line.indexOf(":");
      if (at > 0 && at <= SCAN && /^[A-Za-z_][\p{L}\p{N}_-]*$/u.test(line.slice(0, at))) {
        found.set(line.slice(0, at), trim(strip(line.slice(at + 1)), `"'`));
      }
    }
    return [found, end + 1];
  }
  return [new Map(), 0];
}

// The Markdown shapes an entry is split on, read from the start of a line.
function fence(line: string): string | null {
  let i = 0;
  while (i < 3 && line[i] === " ") i++;
  const c = line[i];
  if (c !== "`" && c !== "~") return null;
  let j = i;
  while (line[j] === c) j++;
  return j - i >= 3 ? line.slice(i, j) : null;
}

function thematicBreak(line: string): boolean {
  let i = 0;
  while (i < 3 && line[i] === " ") i++;
  const c = line[i];
  if (c !== "-" && c !== "*" && c !== "_") return false;
  let marks = 0;
  for (; i < line.length; i++) {
    if (line[i] === c) marks++;
    else if (line[i] !== " ") return false;
  }
  return marks >= 3;
}

// A heading: up to 3 spaces, 1 to 6 #, a space or tab, then its text without the closing #s.
function heading(line: string): [number, string] | null {
  let i = 0;
  while (i < 3 && line[i] === " ") i++;
  let level = 0;
  while (line[i + level] === "#") level++;
  if (level < 1 || level > 6) return null;
  let j = i + level;
  const gap = j;
  while (line[j] === " " || line[j] === "\t") j++;
  if (j === gap) return null;
  const rest = line.slice(j);
  if (!rest) return j - gap >= 2 ? [level, line[j - 1]] : null; // only spaces after the #s
  let end = rest.length;
  while (end > 0 && (rest[end - 1] === " " || rest[end - 1] === "\t")) end--;
  while (end > 0 && rest[end - 1] === "#") end--;
  while (end > 0 && (rest[end - 1] === " " || rest[end - 1] === "\t")) end--;
  return [level, rest.slice(0, Math.max(end, 1))];
}

// Where a list marker ends (after the spaces or tabs that follow it), or -1. `from` is where the
// marker may start.
function marker(line: string, from: number): number {
  let i = from;
  if (line[i] === "-" || line[i] === "*" || line[i] === "+") i++;
  else {
    let digits = 0; // 1 to 9 decimal digits, as Python's \d counts them, then . or )
    for (const c of line.slice(i, i + 40)) {
      if (!/^\p{Nd}$/u.test(c)) break;
      digits++;
      i += c.length;
    }
    if (!digits || digits > 9 || (line[i] !== "." && line[i] !== ")")) return -1;
    i++;
  }
  const gap = i;
  while (line[i] === " " || line[i] === "\t") i++;
  return i > gap ? i : -1;
}

function item(line: string): boolean {
  let i = 0;
  while (line[i] === " ") i++;
  const end = marker(line, i);
  return end >= 0 && end < line.length && !space(line[end]);
}

// The first line of an entry without its list marker.
function unmarked(line: string): string {
  let i = 0;
  while (i < line.length && space(line[i])) i++;
  const end = marker(line, i);
  return end >= 0 ? line.slice(end) : line;
}

export type Part = { start: number; end: number; kind: "item" | "text"; indent: number; section: string };

// The entries of a Markdown text from line index `start`: one per top-level list item (with the
// lines nested under it) and one per run of other text between headings and list items. Headings
// are not entries: they name the section an entry sits in. Fenced code stays whole.
export function splitEntries(lines: string[], start = 0): Part[] {
  const entries: Part[] = [];
  let section: [number, string][] = [];
  let cur: Part | null = null;
  let open: string | null = null;
  let blank = true;
  const close = () => {
    if (cur) entries.push(cur);
    cur = null;
  };
  const begin = (i: number, kind: Part["kind"], indent = 0): Part => ({ start: i, end: i, kind, indent, section: section.map(([, t]) => t).join(" > ") });
  for (let i = start; i < lines.length; i++) {
    const line = expandTabs(lines[i]);
    const mark = fence(line);
    if (open || mark) {
      if (open === null) open = mark;
      else if (mark && mark[0] === open[0] && mark.length >= open.length && strip(line) === mark) open = null;
      cur ??= begin(i, "text");
      cur.end = i;
      blank = false;
      continue;
    }
    if (!strip(line)) {
      blank = true;
      continue;
    }
    let indent = 0;
    while (line[indent] === " ") indent++;
    const current = cur as Part | null;
    const nested = Boolean(current && current.kind === "item" && indent > current.indent);
    if (thematicBreak(line) && !nested) {
      close();
      blank = true;
      continue;
    }
    const head = nested ? null : heading(line);
    if (head) {
      close();
      section = [...section.filter(([level]) => level < head[0]), head];
      blank = false;
      continue;
    }
    if (item(line) && !nested) {
      close();
      cur = begin(i, "item", indent);
    } else if (current && (current.kind === "text" || nested || !blank)) {
      current.end = i; // the text run goes on; a list item takes its nested and wrapped lines
    } else {
      close();
      cur = begin(i, "text");
    }
    blank = false;
  }
  close();
  return entries;
}

// An entry's id before repeats are numbered: the kind's letter and six hex digits made from the file
// (its real path, ~ for the home folder), the headings the entry sits under and the entry's text with
// spacing evened out. Nothing else goes in. Two entries that get the same digits (the same text twice
// under one heading, or a rare clash) are numbered in the order they are read (x, x-2), so only then
// can an edit to one change the id of the other: the second loses its number. That is why an
// approval is checked against the file's sha256 as well.
export function baseId(kind: string, key: string, section: string, norm: string): string {
  return `${PREFIX[kind]}-${createHash("sha256").update(`${key}\n${section}\n${norm}`).digest("hex").slice(0, ID_WIDTH)}`;
}

export type Ref = { path: string; exists: boolean };

// The paths an entry names that can be checked: Markdown link targets without a scheme, and paths in
// backticks, when they are relative to the file or sit under the home folder. Only whether each one
// exists is looked up; none is opened.
export function referenced(text: string, folder: string): Ref[] {
  const targets: [string, boolean][] = [
    ...findAll(MD_LINK, text).map((m): [string, boolean] => [m[1], true]),
    ...findAll(CODE_PATH, text).map((m): [string, boolean] => [m[1], false]),
  ];
  const found: Ref[] = [];
  const base = home();
  for (const [raw, link] of targets) {
    const target = link ? unquote(raw.split("#")[0]) : trim(raw, ".,;:", false);
    if (!target || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target) || /[*?{}<>$|]|\.\.\./.test(target)) continue;
    let path: string;
    if (target.startsWith("~/")) path = join(base, target.slice(2));
    else if (target.startsWith("/")) {
      if (!(target === base || target.startsWith(`${base}/`))) continue;
      path = target;
    } else path = join(folder, target);
    const ref = { path: target, exists: exists(path) };
    if (!found.some((f) => f.path === ref.path && f.exists === ref.exists)) found.push(ref);
  }
  return found;
}

// --- the inventory -----------------------------------------------------------------------------

export type Finding = { kind: string; path: string; show: string; text: string; line?: number; ids?: string[] };
export type Entry = {
  id: string;
  line: number;
  end: number;
  kind: string;
  section: string;
  quote: string;
  loaded?: "yes" | "partly" | "no";
  secret?: boolean;
  refs?: Ref[];
  repeats?: number;
  same?: string[];
  same_more?: number;
  similar?: string[];
  _norm: string;
  _file: string;
  _base: string;
  _reach?: string;
};
export type FileRecord = {
  path: string;
  show: string;
  kind: string;
  scope: string;
  loads: string;
  bytes: number;
  lines: number | null;
  modified: string;
  also: { path: string; show: string }[];
  entries: Entry[];
  _every: boolean;
  real?: string;
  sha256?: string;
  frontmatter?: Record<string, string>;
  loaded?: Loaded;
  error?: string;
};

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const utc = (seconds: bigint) => new Date(Number(seconds) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

export class Inventory {
  files: FileRecord[] = [];
  findings: Finding[] = [];
  notFound: string[] = [];
  ids = new Map<string, number>();
  private seen = new Map<string, FileRecord>();
  private reported = new Set<string>();

  finding(kind: string, path: string, text: string, line?: number, ids?: string[]): void {
    const item: Finding = { kind, path, show: show(path), text };
    if (line !== undefined) item.line = line;
    if (ids?.length) item.ids = ids;
    const key = JSON.stringify([kind, path, text, line ?? null]);
    if (this.reported.has(key)) return; // a folder reached twice reports once
    this.reported.add(key);
    this.findings.push(item);
  }

  // Add one file. A path with no file is skipped (reported when the caller named it); a file already
  // added under another path is not read twice. `named`: the user gave this path.
  add(given: string, kind: string, scope: string, loads: string, every = false, named = false): FileRecord | null {
    const path = abspath(given);
    let info;
    try {
      info = statOf(path);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") this.finding("unreadable", path, `cannot be looked at: ${strerror(error)}`);
      else if (lexists(path)) this.finding("dangling-link", path, "a link whose target does not exist");
      else if (named) this.notFound.push(path);
      return null;
    }
    if (!info.isFile()) {
      this.finding("not-a-file", path, "not a regular file (a folder, a named pipe or a device): not opened");
      return null;
    }
    const real = realpath(path);
    if (named && (NEVER.test(real) || NEVER.test(path))) {
      this.finding("refused", path, "a session transcript, a settings file or a .env file: never read");
      return null;
    }
    if (real !== path && !named && !real.toLowerCase().endsWith(".md")) {
      this.finding("skipped-link", path, `a link to ${show(real)}, which is not a .md file: not read`); // reached through a link
      return null;
    }
    const key = `${info.dev}:${info.ino}`;
    const first = this.seen.get(key);
    if (first) {
      if (path !== first.path && first.also.every((a) => a.path !== path)) first.also.push({ path, show: show(path) });
      return first;
    }
    const record: FileRecord = {
      path,
      show: show(path),
      kind,
      scope,
      loads,
      bytes: Number(info.size),
      lines: null,
      modified: utc(info.mtimeNs / 1_000_000_000n),
      also: [],
      entries: [],
      _every: every,
    };
    if (real !== path) record.real = real;
    this.seen.set(key, record);
    this.files.push(record);
    if (info.size > SKIP_BYTES) {
      record.error = "over 4 MiB: not read";
      this.finding("too-large", path, "over 4 MiB: Claude Code skips an instruction file of that size");
      return record;
    }
    let data: Uint8Array;
    try {
      data = readFileSync(real);
    } catch (error) {
      record.error = `not readable: ${strerror(error)}`;
      this.finding("unreadable", path, `could not be read: ${strerror(error)}`);
      return record;
    }
    this.fill(record, data);
    return record;
  }

  private fill(record: FileRecord, data: Uint8Array): void {
    const path = record.path;
    const lines = byteLines(data).map(([start, end]) => decoder.decode(data.subarray(start, end)));
    record.bytes = data.length;
    record.lines = lines.length;
    record.sha256 = createHash("sha256").update(data).digest("hex");
    const [front, body] = frontmatter(lines);
    if (front.size) {
      const kept = ["name", "description", "type", "modified", "paths", "trigger"];
      record.frontmatter = Object.fromEntries([...front].filter(([k]) => kept.includes(k)));
    }
    if (record.kind === "rules" && front.has("paths")) {
      record.loads = "when a file that matches its `paths` is read";
      record._every = false;
    }
    let part: Loaded | null = null;
    if (record.kind === "memory-index") {
      part = record.loaded = loadedPart(data);
      const { lines: full, edge, of_lines: total } = part;
      record.loads = `the first ${full} of ${total} lines${edge ? ` and part of line ${edge}` : ""}, every session in its project`;
      const rest = (edge || full) + 1;
      const never = rest > total ? "" : rest === total ? `line ${rest} never loads` : `lines ${rest} to ${total} never load`;
      if (edge) {
        this.finding("past-load", path, `line ${edge} crosses the 25KB limit (read as 25,000 bytes) and loads in part at most${never ? `; ${never}` : ""}`, edge);
      } else if (part.cut) {
        const limit = part.cut === "lines" ? "200-line limit" : "25KB limit, read as 25,000 bytes";
        this.finding("past-load", path, `${never} (the ${limit})`, rest);
      }
    } else if ((record.kind === "instructions" || record.kind === "rules") && lines.length > LONG_LINES) {
      this.finding("long", path, `${lines.length} lines, ${data.length} bytes: over the ${LONG_LINES} lines Claude Code's documentation advises for one instruction file`);
    }
    const [secrets] = secretLines(lines);
    for (const n of [...secrets].sort((a, b) => a - b)) this.finding("secret", path, "looks like a credential; the value is not shown", n);
    const key = show(record.real ?? record.path);
    for (const e of splitEntries(lines, body)) {
      const text = lines.slice(e.start, e.end + 1);
      const norm = words(text.join(" ")).join(" ");
      const base = baseId(record.kind, key, e.section, norm);
      const count = (this.ids.get(base) ?? 0) + 1; // a repeat of an id is numbered: x, x-2, x-3
      this.ids.set(base, count);
      const at = Math.max(0, text.findIndex((t) => !fence(expandTabs(t))));
      // A line with a credential, or inside a private key block, is never quoted.
      const quote = secrets.has(e.start + at + 1) ? MASK : words(unmarked(text[at])).join(" ");
      const cut = chars(quote);
      const entry: Entry = {
        id: count === 1 ? base : `${base}-${count}`,
        line: e.start + 1,
        end: e.end + 1,
        kind: e.kind,
        section: e.section,
        quote: cut.length <= QUOTE ? quote : `${strip(cut.slice(0, QUOTE - 1).join(""), false)}…`,
        _norm: norm,
        _file: record.path,
        _base: base,
      };
      if (part) {
        const full = part.lines;
        // yes: every line of the entry loads. partly: it crosses the limit. no: it starts past it.
        entry.loaded = e.end + 1 <= full ? "yes" : e.start + 1 > (part.edge || full) ? "no" : "partly";
        entry._reach = words(lines.slice(e.start, Math.min(e.end + 1, full)).join(" ")).join(" ");
      }
      if ([...secrets].some((n) => e.start + 1 <= n && n <= e.end + 1)) entry.secret = true;
      const refs = referenced(text.join("\n"), parentOf(path));
      if (refs.length) {
        entry.refs = refs;
        for (const ref of refs.filter((r) => !r.exists)) {
          this.finding("dead-path", path, `${entry.id} names \`${ref.path}\`, which does not exist`, entry.line, [entry.id]);
        }
      }
      record.entries.push(entry);
    }
  }

  // --- the scopes ------------------------------------------------------------------------------

  // Every .md file under a folder, in name order, dot names left out: at most MAX_FILES of them,
  // MAX_DEPTH folders down.
  folder(folder: string, depth = 0, found: string[] = []): string[] {
    let names: string[];
    try {
      names = listed(folder);
    } catch {
      return found;
    }
    for (const name of names.filter((n) => !n.startsWith("."))) {
      const path = join(folder, name);
      if (found.length >= MAX_FILES) {
        this.finding("stopped", folder, `stopped after ${MAX_FILES} files`);
        break;
      }
      if (isDir(path)) {
        if (depth < MAX_DEPTH) this.folder(path, depth + 1, found);
      } else if (name.toLowerCase().endsWith(".md")) found.push(path);
    }
    return found;
  }

  // The .md files right inside a folder: Antigravity reads no subfolder of a rules folder.
  top(folder: string): string[] {
    return this.folder(folder).filter((p) => parentOf(p) === folder);
  }

  addGlobal(): void {
    const base = claudeDir();
    this.add(join(base, "CLAUDE.md"), "instructions", "global", "every Claude Code session", true);
    for (const path of this.folder(join(base, "rules"))) this.add(path, "rules", "global", "every Claude Code session", true);
    for (const [folder, name, agent] of [[".codex", "AGENTS.md", "Codex"], [".grok", "AGENTS.md", "Grok"], [".gemini", "GEMINI.md", "Gemini"]]) {
      this.add(join(home(), folder, name), "instructions", "global", `the global instruction file of ${agent}`);
    }
    // Antigravity: its other global instruction files, and its global rules, top level only.
    const gemini = join(home(), ".gemini");
    for (const rel of ["AGENTS.md", "config/GEMINI.md", "config/AGENTS.md"]) this.add(join(gemini, rel), "instructions", "global", "every Antigravity session");
    for (const path of this.top(join(gemini, "config", "rules"))) this.add(path, "rules", "global", ANTIGRAVITY_RULE);
  }

  addRepo(root: string, current = false, named = false): void {
    if (!isDir(root)) {
      if (named) this.notFound.push(root);
      return;
    }
    const scope = `repository ${show(root)}`;
    const loads = "every Claude Code session in this repository";
    const own = ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"].map((name) => this.add(join(root, name), "instructions", scope, loads, current));
    const alone = !own[0] && !own[1];
    const agents = alone ? "because the repository has no CLAUDE.md" : "only if the repository had no CLAUDE.md";
    this.add(join(root, "AGENTS.md"), "instructions", scope, `other agents, and Claude Code ${agents}`, current && alone);
    for (const path of this.folder(join(root, ".claude", "rules"))) this.add(path, "rules", scope, loads, current);
    // Antigravity, which also reads AGENTS.md: its instruction files and rules folders (`.agent/rules` is the old name).
    for (const rel of ["GEMINI.md", ".agents/AGENTS.md", ".agents/GEMINI.md"]) this.add(join(root, rel), "instructions", scope, "every Antigravity session in this repository");
    for (const rules of [join(root, ".agents", "rules"), join(root, ".agent", "rules")]) {
      for (const path of this.top(rules)) this.add(path, "rules", scope, ANTIGRAVITY_RULE);
    }
  }

  addMemory(folder: string, scope: string, current = false, named = false): void {
    if (!isDir(folder)) {
      if (named) this.notFound.push(folder);
      return;
    }
    const paths = this.folder(folder);
    const index = paths.find((p) => parentOf(p) === folder && nameOf(p) === "MEMORY.md");
    const record = index ? this.add(index, "memory-index", scope, "", current) : null;
    const topics = paths.filter((p) => p !== index).map((p) => this.add(p, "memory", scope, "on demand, when the agent opens it"));
    if (!index) {
      if (topics.some(Boolean)) this.finding("no-index", folder, "memory files and no MEMORY.md: nothing here loads by itself");
      return;
    }
    if (!record || record.error || record.path !== index || record.kind !== "memory-index") return;
    const targets = (field: "_norm" | "_reach") =>
      new Set(record.entries.flatMap((e) => findAll(MD_LINK, e[field] ?? "").map((m) => realpath(join(folder, unquote(m[1].split("#")[0]))))));
    const linked = targets("_norm");
    const reached = targets("_reach");
    for (const topic of topics) {
      if (!topic || topic === record) continue;
      const real = realpath(topic.path);
      if (!linked.has(real)) this.finding("not-indexed", topic.path, "a memory file that MEMORY.md does not link: the agent has no pointer to it");
      else if (!reached.has(real)) {
        this.finding("not-reachable", topic.path, "MEMORY.md links this memory file only from lines that do not load whole: a session starts with no sure pointer to it");
      }
    }
  }

  addFile(path: string): void {
    if (isDir(path)) {
      for (const p of this.folder(path)) this.add(p, "rules", "named", "named by the caller");
    } else {
      this.add(path, path.split("/").includes("rules") ? "rules" : "instructions", "named", "named by the caller", false, true);
    }
  }

  // --- across files ----------------------------------------------------------------------------

  // Mark entries that say the same thing: the same words in the same order (case, list markers and
  // punctuation aside) and, between different files, a large share of the same words. A hint, never
  // a verdict. An entry names at most MAX_PEERS others of each sort.
  relate(): void {
    const entries = this.files.flatMap((f) => f.entries);
    for (const e of entries) {
      const count = this.ids.get(e._base) ?? 1;
      if (count > 1) e.repeats = count; // numbered ids move up when a copy before them goes
    }
    const spoken = entries.map((e) => tokens(unmarked(e._norm)));
    const same = new Map<string, Entry[]>();
    entries.forEach((e, i) => {
      if (spoken[i].length < 3) return;
      const said = spoken[i].join(" ");
      const group = same.get(said);
      if (group) group.push(e);
      else same.set(said, [e]);
    });
    for (const group of same.values()) {
      if (group.length < 2) continue;
      const ids = group.slice(0, MAX_PEERS + 1).map((e) => e.id); // cut before any list is built per entry
      const more = group.length - 1 - MAX_PEERS;
      for (const e of group) {
        e.same = ids.filter((i) => i !== e.id).slice(0, MAX_PEERS);
        if (more > 0) e.same_more = more;
      }
      const rest = group.length > ids.length ? ` and ${group.length - ids.length} more` : "";
      this.finding("duplicate", group[0]._file, `the same words ${group.length} times: ${ids.join(", ")}${rest}`, group[0].line, ids);
    }
    if (entries.length > MAX_COMPARED) {
      this.finding("stopped", claudeDir(), `${entries.length} entries: near-duplicates were not looked for (the limit is ${MAX_COMPARED})`);
      return;
    }
    const sets = spoken.map((said) => new Set(said.filter((w) => w.length > 2 && !STOP.has(w))));
    const joined = spoken.map((said) => said.join(" "));
    for (let a = 0; a < entries.length; a++) {
      if (sets[a].size < 5) continue;
      for (let b = a + 1; b < entries.length; b++) {
        if (sets[b].size < 5 || entries[a]._file === entries[b]._file || joined[a] === joined[b]) continue;
        if ((entries[a].similar?.length ?? 0) >= MAX_PEERS || (entries[b].similar?.length ?? 0) >= MAX_PEERS) continue;
        let shared = 0;
        for (const w of sets[a]) if (sets[b].has(w)) shared++;
        if (shared * 5 >= 3 * (sets[a].size + sets[b].size - shared)) {
          // Jaccard similarity of 0.6 or more
          (entries[a].similar ??= []).push(entries[b].id);
          (entries[b].similar ??= []).push(entries[a].id);
          this.finding("similar", entries[a]._file, `${entries[a].id} and ${entries[b].id} share most of their words`, entries[a].line, [entries[a].id, entries[b].id]);
        }
      }
    }
  }
}

export type Options = { repos?: string[]; projects?: string[]; memories?: string[]; files?: string[]; only?: boolean; cwd?: string };

const publicOnly = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith("_")));

// Read the scope and return the inventory as plain data, every string masked. Nothing is written.
export function collect({ repos = [], projects = [], memories = [], files = [], only = false, cwd }: Options = {}) {
  const here = clean(cwd ?? process.cwd());
  const names = only && !projects.length ? [] : projectNames();
  let current: string | null = null;
  let tried: string[] = [];
  let root: string | null = null;
  const read: string[] = [];
  const roots = repos.map((repo) => absolute(expand(repo))).map((folder) => (isDir(folder) ? toplevel(folder) || folder : folder));
  const inv = new Inventory();
  if (!only) {
    root = toplevel(here) || here;
    inv.addGlobal();
    inv.addRepo(root, true);
    [current, tried] = currentProject(here, names);
    if (current) {
      inv.addMemory(join(claudeDir(), "projects", current, "memory"), `project ${current}`, true);
      read.push(current);
    }
  }
  for (const folder of roots) inv.addRepo(folder, false, true);
  for (const name of projects) {
    for (const one of name === "all" ? names : [name]) {
      if (read.includes(one)) continue;
      const folder = join(claudeDir(), "projects", one, "memory");
      if (!names.includes(one)) {
        inv.notFound.push(folder);
        continue;
      }
      inv.addMemory(folder, `project ${one}`);
      read.push(one);
    }
  }
  for (const folder of memories.map((m) => absolute(expand(m)))) inv.addMemory(folder, `memory ${show(folder)}`, false, true);
  for (const path of files.map((f) => absolute(expand(f)))) inv.addFile(path);
  inv.relate();
  const every = inv.files.filter((f) => f._every && !f.error);
  const result = {
    v: 1,
    scope: only
      ? { only: true, projects_read: read }
      : { only: false, home: home(), claude_dir: claudeDir(), repository: root, current_project: current, current_project_tried: tried, projects_read: read },
    files: inv.files.map((f) => ({ ...publicOnly(f), entries: f.entries.map(publicOnly) })),
    findings: inv.findings,
    every_session: only
      ? null
      : {
          files: every.length,
          lines: every.reduce((n, f) => n + (f.loaded ? f.loaded.lines : (f.lines ?? 0)), 0),
          bytes: every.reduce((n, f) => n + (f.loaded ? f.loaded.bytes : f.bytes), 0),
        },
    other_projects: only ? [] : names.filter((n) => !read.includes(n)),
    not_found: inv.notFound,
  };
  return masked(result); // the output boundary: no field leaves unmasked
}

export type Result = ReturnType<typeof collect>;

// --- command line ------------------------------------------------------------------------------

const width = (text: string) => chars(text).length;
const padEnd = (text: string, n: number) => text + " ".repeat(Math.max(0, n - width(text)));
const padStart = (text: string, n: number) => " ".repeat(Math.max(0, n - width(text))) + text;

export function table(result: Result, withEntries = false): string {
  const scope = result.scope as Record<string, unknown>;
  const out = ["Memory and instruction files (read-only: nothing was changed)"];
  if (scope.only) out.push("scope: only the named paths");
  else {
    const project = (scope.current_project as string | null) ?? `none found (tried ${(scope.current_project_tried as string[]).join(", ")})`;
    out.push(`scope: global files, repository ${show(scope.repository as string)}, memory of project ${project}`);
  }
  out.push("");
  const files = result.files as unknown as FileRecord[];
  const rows: string[][] = [["kind", "lines", "bytes", "modified", "entries", "loads", "path"]];
  for (const f of files) {
    rows.push([f.kind, f.lines === null ? "-" : String(f.lines), String(f.bytes), f.modified.slice(0, 10), String(f.entries.length), f.error || f.loads, f.show]);
    if (f.real) rows.push(["", "", "", "", "", "", `  the real file is ${show(f.real)}`]);
    for (const other of f.also) rows.push(["", "", "", "", "", "", `  the same file as ${other.show}`]);
  }
  if (rows.length === 1) out.push("No memory or instruction file found in this scope.");
  else {
    const w = [0, 1, 2, 3, 4, 5].map((i) => Math.max(...rows.map((r) => width(r[i]))));
    for (const r of rows) {
      const cells = [padEnd(r[0], w[0]), padStart(r[1], w[1]), padStart(r[2], w[2]), padEnd(r[3], w[3]), padStart(r[4], w[4]), padEnd(r[5], w[5]), r[6]];
      out.push(strip(cells.join("  "), false));
    }
  }
  const every = result.every_session;
  if (every?.files) out.push("", `Every Claude Code session here starts with ${every.files} of these files: ${every.lines} lines, ${every.bytes} bytes.`);
  if (result.findings.length) {
    out.push("", "Findings");
    const w = Math.max(...result.findings.map((x) => width(x.kind)));
    for (const x of result.findings) out.push(`  ${padEnd(x.kind, w)}  ${x.show}${x.line !== undefined ? `:${x.line}` : ""}: ${x.text}`);
  }
  if (result.not_found.length) out.push("", `Not found: ${result.not_found.map(show).join(", ")}`);
  if (result.other_projects.length) {
    out.push("", "Other projects with memory, not read (add --project NAME, or --project all):", ...result.other_projects.map((n) => `  ${n}`));
  }
  if (withEntries) {
    for (const f of files) {
      if (!f.entries.length) continue;
      out.push("", f.show);
      const w = Math.max(...f.entries.map((e) => width(e.id)));
      for (const e of f.entries) {
        const flags = [
          e.loaded === "partly" ? " [partly loaded]" : e.loaded === "no" ? " [not loaded]" : "",
          e.secret ? " [secret]" : "",
          e.repeats ? ` [one of ${e.repeats} numbered copies]` : "",
          e.same?.length ? ` [same as ${e.same.join(", ")}${e.same_more ? ` and ${e.same_more} more` : ""}]` : "",
          e.similar?.length ? ` [like ${e.similar.join(", ")}]` : "",
        ].join("");
        out.push(`  ${padEnd(e.id, w)}  ${padStart(String(e.line), 4)}  ${e.quote}${flags}`);
      }
    }
  } else {
    const count = files.reduce((n, f) => n + f.entries.length, 0);
    if (count) out.push("", `${count} entries. Add --entries to list them with their ids, or --json for everything.`);
  }
  return out.join("\n");
}

// Text to a file descriptor in full, before the process exits.
export function print(text: string, fd = 1): void {
  const data = Buffer.from(`${text}\n`);
  for (let at = 0; at < data.length; ) {
    try {
      at += writeSync(fd, data, at);
    } catch (error) {
      if (errorCode(error) !== "EAGAIN") throw error;
    }
  }
}

const VALUED = ["--repo", "--project", "--memory", "--file"];
const SWITCHES = ["--only", "--entries", "--json"];
const LINE = "usage: inventory.ts [-h] [--repo DIR] [--project NAME] [--memory DIR] [--file PATH] [--only] [--entries] [--json]";

export type Args = { repo: string[]; project: string[]; memory: string[]; file: string[]; only: boolean; entries: boolean; json: boolean };

// The command line, or the error that makes it wrong. A value after --project is taken as the
// project's name even when it starts with a dash, as project folder names do.
export function parse(argv: string[]): Args | "help" | string {
  const args: Args = { repo: [], project: [], memory: [], file: [], only: false, entries: false, json: false };
  const extra: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") return "help";
    if (arg === "--") {
      extra.push(...argv.slice(i + 1));
      break;
    }
    const [name, inline] = arg.startsWith("--") && arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    if (SWITCHES.includes(name)) {
      if (inline !== undefined) return `argument ${name}: ignored explicit argument '${inline}'`;
      args[name.slice(2) as "only" | "entries" | "json"] = true;
    } else if (VALUED.includes(name)) {
      let value = inline;
      if (value === undefined) {
        const next = argv[i + 1];
        const option = next === undefined || (next.startsWith("-") && !/^-\d+$|^-\d*\.\d+$/.test(next));
        const known = next !== undefined && [...VALUED, ...SWITCHES, "-h", "--help"].some((o) => next === o || next.startsWith(`${o}=`));
        if (next === undefined || known || (option && name !== "--project")) return `argument ${name}: expected one argument`;
        value = next;
        i++;
      }
      args[name.slice(2) as "repo" | "project" | "memory" | "file"].push(value);
    } else extra.push(arg);
  }
  if (extra.length) return `unrecognized arguments: ${extra.join(" ")}`;
  if (args.only && !(args.repo.length || args.project.length || args.memory.length || args.file.length)) {
    return "--only needs at least one of --repo, --project, --memory, --file";
  }
  return args;
}

export function main(argv: string[]): number {
  const args = parse(argv);
  if (args === "help") {
    print(`${LINE}\n\nRead-only inventory of memory and instruction files.\n\n${USAGE}`);
    return 0;
  }
  if (typeof args === "string") {
    print(`${LINE}\ninventory.ts: error: ${args}`, 2);
    return 2;
  }
  const result = collect({ repos: args.repo, projects: args.project, memories: args.memory, files: args.file, only: args.only });
  print(args.json ? JSON.stringify(result, null, 2) : table(result, args.entries));
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
