// Read-only inventory of what an agent was told to remember and how it was told to work.
// The usage is in USAGE below. Nothing is written; every string printed is masked first.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { git, home, mainCheckout } from "../../setup/tools/config.ts";
import { MARK, redact } from "../../setup/tools/redact.ts";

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
const QUOTE = 120;
const PREFIX: Record<string, string> = { "memory-index": "m", memory: "m", instructions: "i", rules: "r" };
export const ANTIGRAVITY_RULE = "Antigravity sessions, as the rule's `trigger` frontmatter says";
export const MASK = MARK;

const MD_LINK = /\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const CODE_PATH = /`(~\/[^`\s]+|\/[^`\s]+)`/g;
const STOP = new Set(
  ("the and for with that this not are was but you your use when from into all any can has have " +
    "its out one over then than them they always never must should will before after only also").split(" "),
);

// Never opened, whoever names them: session transcripts, settings files and .env files.
export const NEVER = /\.jsonl$|(?:^|\/)(?:settings(?:\.local)?\.json|\.claude\.json)$|(?:^|\/)[^/]*\.env(?:\.[^/]*)?$/i;

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;

const words = (text: string) => text.split(/\s+/).filter(Boolean);
const even = (text: string) => words(text).join(" ");
const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

// --- paths -------------------------------------------------------------------------------------

export const expand = (path: string) => (path === "~" || path.startsWith("~/") ? home() + path.slice(1) : path);

// The real path behind a path; a path that does not exist stays as written, made absolute.
export function realpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

export function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

const exists = (path: string) => {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
};

const code = (error: unknown) => (error as { code?: string }).code ?? String(error);

// --- masking -----------------------------------------------------------------------------------

// The text with every credential replaced: the redact rules without the net, so a commit hash or a
// checksum stays.
export const mask = (text: string) => redact(text, false);

// A value with every string in it masked: the last step before anything is printed.
export function masked<T>(value: T): T {
  if (typeof value === "string") return mask(value) as T;
  if (Array.isArray(value)) return value.map(masked) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, masked(v)])) as T;
  return value;
}

// The line numbers that hold a credential: a line the mask changes, every line of a private key
// block, and a name and its value on two lines, as YAML writes an env entry.
export function secretLines(lines: string[]): Set<number> {
  const found = new Set<number>();
  let inside = false;
  lines.forEach((line, i) => {
    const n = i + 1;
    if (inside) {
      found.add(n);
      inside = !KEY_END.test(line);
    } else if (KEY_BEGIN.test(line)) inside = !KEY_END.test(line);
    if (inside || mask(line) !== line) found.add(n);
    else if (i > 0 && !found.has(n - 1) && mask(`${lines[i - 1]}\n${line}`) !== `${lines[i - 1]}\n${line}`) found.add(n - 1).add(n);
  });
  return found;
}

// --- where things are --------------------------------------------------------------------------

export const claudeDir = () => resolve(expand(process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude")));

// A path as people read it: the home folder is ~.
export function show(path: string): string {
  const base = home();
  return path === base || path.startsWith(`${base}/`) ? `~${path.slice(base.length)}` : path;
}

// The folder name Claude Code gives a project under projects/: every character that is not a letter
// or a digit becomes a dash. A guess, so the caller checks that the folder exists.
export const encode = (path: string) => path.replace(/[^A-Za-z0-9]/g, "-");

const toplevel = (folder: string) => git(folder, "rev-parse", "--show-toplevel") || undefined;

// The projects that have a memory folder. Only names are listed: a project's own folder, where its
// transcripts sit, is never listed and never opened.
export function projectNames(): string[] {
  const root = join(claudeDir(), "projects");
  try {
    return readdirSync(root).sort().filter((name) => isDir(join(root, name, "memory")));
  } catch {
    return [];
  }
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

// A file's lines as [start, end without its break, end], in bytes.
function byteLines(data: Uint8Array): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let start = 0; start < data.length; ) {
    const at = data.indexOf(10, start);
    const end = at < 0 ? data.length : at + 1;
    out.push([start, at < 0 ? end : at, end]);
    start = end;
  }
  return out;
}

// How much of a MEMORY.md loads at session start: whole lines, up to 200 of them and up to 25,000
// bytes, whichever limit is reached first. `edge` is the line the byte limit falls inside, when it
// falls inside one: some of that line loads, and how much is not documented.
export function loadedPart(data: Uint8Array): Loaded {
  const lines = byteLines(data);
  let [count, used] = [0, 0];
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
  if (lines[0]?.trim() !== "---") return [new Map(), 0];
  const end = lines.findIndex((line, i) => i > 0 && (line.trim() === "---" || line.trim() === "..."));
  if (end < 0) return [new Map(), 0];
  const found = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z_][\w-]*):(.*)$/.exec(line);
    if (m) found.set(m[1], m[2].trim().replace(/^["']+|["']+$/g, ""));
  }
  return [found, end + 1];
}

// The Markdown shapes an entry is split on, read from the start of a line.
const fence = (line: string) => /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
const thematicBreak = (line: string) => /^ {0,3}([-*_])(?: *\1){2,} *$/.test(line);
// A heading as [level, text], its closing #s left out.
function heading(line: string): [number, string] | null {
  const m = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line);
  if (!m) return null;
  const text = m[2].trimEnd();
  const bare = text.replace(/#+$/, "");
  return [m[1].length, /^$|[ \t]$/.test(bare) ? bare.trimEnd() || text : text];
}
const MARKER = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const item = (line: string) => /^ *(?:[-*+]|\d{1,9}[.)])[ \t]+\S/.test(line);
const unmarked = (line: string) => line.replace(MARKER, "");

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
    const line = lines[i].replace(/\t/g, "    ");
    const mark = fence(line);
    if (open || mark) {
      if (open === null) open = mark;
      else if (mark && mark[0] === open[0] && mark.length >= open.length && line.trim() === mark) open = null;
      cur ??= begin(i, "text");
      cur.end = i;
      blank = false;
      continue;
    }
    if (!line.trim()) {
      blank = true;
      continue;
    }
    const indent = line.length - line.trimStart().length;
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
// spacing evened out. Two entries that get the same digits are numbered in the order they are read
// (x, x-2), so only then can an edit to one change the id of the other. That is why an approval is
// checked against the file's sha256 as well.
export function baseId(kind: string, key: string, section: string, norm: string): string {
  return `${PREFIX[kind]}-${createHash("sha256").update(`${key}\n${section}\n${norm}`).digest("hex").slice(0, 6)}`;
}

export type Ref = { path: string; exists: boolean };

const linkTarget = (raw: string) => {
  const target = raw.split("#")[0];
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
};

// The paths an entry names that can be checked: Markdown link targets without a scheme, and paths in
// backticks, when they are relative to the file or sit under the home folder. Only whether each one
// exists is looked up; none is opened.
export function referenced(text: string, folder: string): Ref[] {
  const targets = [...[...text.matchAll(MD_LINK)].map((m) => linkTarget(m[1])), ...[...text.matchAll(CODE_PATH)].map((m) => m[1].replace(/[.,;:]+$/, ""))];
  const found: Ref[] = [];
  const base = home();
  for (const target of targets) {
    if (!target || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target) || /[*?{}<>$|]|\.\.\./.test(target)) continue;
    if (target.startsWith("/") && !(target === base || target.startsWith(`${base}/`))) continue;
    const path = target.startsWith("~/") ? join(base, target.slice(2)) : resolve(folder, target);
    const ref = { path: target, exists: exists(path) };
    if (!found.some((f) => f.path === ref.path)) found.push(ref);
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

export class Inventory {
  files: FileRecord[] = [];
  findings: Finding[] = [];
  notFound: string[] = [];
  ids = new Map<string, number>();
  private seen = new Map<string, FileRecord>();
  private reported = new Set<string>();

  finding(kind: string, path: string, text: string, line?: number, ids?: string[]): void {
    const key = JSON.stringify([kind, path, text, line ?? null]);
    if (this.reported.has(key)) return; // a folder reached twice reports once
    this.reported.add(key);
    this.findings.push({ kind, path, show: show(path), text, ...(line !== undefined && { line }), ...(ids?.length && { ids }) });
  }

  // Add one file. A path with no file is skipped (reported when the caller named it); a file already
  // added under another path is not read twice. `named`: the user gave this path.
  add(given: string, kind: string, scope: string, loads: string, every = false, named = false): FileRecord | null {
    const path = resolve(given);
    let info;
    try {
      info = statSync(path, { bigint: true });
    } catch (error) {
      if (code(error) !== "ENOENT") this.finding("unreadable", path, `cannot be looked at: ${code(error)}`);
      else if (lstatSync(path, { throwIfNoEntry: false })) this.finding("dangling-link", path, "a link whose target does not exist");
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
      this.finding("skipped-link", path, `a link to ${show(real)}, which is not a .md file: not read`);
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
      modified: info.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
      also: [],
      entries: [],
      _every: every,
      ...(real !== path && { real }),
    };
    this.seen.set(key, record);
    this.files.push(record);
    if (info.size > SKIP_BYTES) {
      record.error = "over 4 MiB: not read";
      this.finding("too-large", path, "over 4 MiB: Claude Code skips an instruction file of that size");
      return record;
    }
    try {
      this.fill(record, readFileSync(real));
    } catch (error) {
      record.error = `not readable: ${code(error)}`;
      this.finding("unreadable", path, `could not be read: ${code(error)}`);
    }
    return record;
  }

  private fill(record: FileRecord, data: Uint8Array): void {
    const path = record.path;
    const text = new TextDecoder().decode(data);
    const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
    if (text.endsWith("\n") || !text) lines.pop();
    record.lines = lines.length;
    record.sha256 = sha(data);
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
    const secrets = secretLines(lines);
    for (const n of [...secrets].sort((a, b) => a - b)) this.finding("secret", path, "looks like a credential; the value is not shown", n);
    const key = show(record.real ?? record.path);
    for (const e of splitEntries(lines, body)) {
      const text = lines.slice(e.start, e.end + 1);
      const norm = even(text.join(" "));
      const base = baseId(record.kind, key, e.section, norm);
      const count = (this.ids.get(base) ?? 0) + 1; // a repeat of an id is numbered: x, x-2, x-3
      this.ids.set(base, count);
      const at = Math.max(0, text.findIndex((t) => !fence(t)));
      // A line with a credential, or inside a private key block, is never quoted.
      const quote = secrets.has(e.start + at + 1) ? MASK : even(unmarked(text[at]));
      const cut = Array.from(quote);
      const entry: Entry = {
        id: count === 1 ? base : `${base}-${count}`,
        line: e.start + 1,
        end: e.end + 1,
        kind: e.kind,
        section: e.section,
        quote: cut.length <= QUOTE ? quote : `${cut.slice(0, QUOTE - 1).join("").trimEnd()}…`,
        _norm: norm,
        _file: record.path,
        _base: base,
      };
      if (part) {
        const full = part.lines;
        // yes: every line of the entry loads. partly: it crosses the limit. no: it starts past it.
        entry.loaded = e.end + 1 <= full ? "yes" : e.start + 1 > (part.edge || full) ? "no" : "partly";
        entry._reach = even(lines.slice(e.start, Math.min(e.end + 1, full)).join(" "));
      }
      if ([...secrets].some((n) => e.start + 1 <= n && n <= e.end + 1)) entry.secret = true;
      const refs = referenced(text.join("\n"), dirname(path));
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
      names = readdirSync(folder).sort();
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
    return this.folder(folder).filter((p) => dirname(p) === folder);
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
    const index = paths.find((p) => p === join(folder, "MEMORY.md"));
    const record = index ? this.add(index, "memory-index", scope, "", current) : null;
    const topics = paths.filter((p) => p !== index).map((p) => this.add(p, "memory", scope, "on demand, when the agent opens it"));
    if (!index) {
      if (topics.some(Boolean)) this.finding("no-index", folder, "memory files and no MEMORY.md: nothing here loads by itself");
      return;
    }
    if (!record || record.error || record.path !== index || record.kind !== "memory-index") return;
    const targets = (field: "_norm" | "_reach") =>
      new Set(record.entries.flatMap((e) => [...(e[field] ?? "").matchAll(MD_LINK)].map((m) => realpath(join(folder, linkTarget(m[1]))))));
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
    const spoken = entries.map((e) => unmarked(e._norm).toLowerCase().match(/[a-z0-9]+/g) ?? []);
    const same = new Map<string, Entry[]>();
    entries.forEach((e, i) => {
      if (spoken[i].length < 3) return;
      const said = spoken[i].join(" ");
      same.set(said, [...(same.get(said) ?? []), e]);
    });
    for (const group of same.values()) {
      if (group.length < 2) continue;
      const ids = group.slice(0, MAX_PEERS + 1).map((e) => e.id);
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
  const here = resolve(cwd ?? process.cwd());
  const names = only && !projects.length ? [] : projectNames();
  let current: string | null = null;
  let tried: string[] = [];
  let root: string | null = null;
  const read: string[] = [];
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
  for (const folder of repos.map((repo) => resolve(expand(repo)))) inv.addRepo((isDir(folder) && toplevel(folder)) || folder, false, true);
  for (const one of projects.flatMap((name) => (name === "all" ? names : [name]))) {
    if (read.includes(one)) continue;
    const folder = join(claudeDir(), "projects", one, "memory");
    if (!names.includes(one)) {
      inv.notFound.push(folder);
      continue;
    }
    inv.addMemory(folder, `project ${one}`);
    read.push(one);
  }
  for (const folder of memories.map((m) => resolve(expand(m)))) inv.addMemory(folder, `memory ${show(folder)}`, false, true);
  for (const path of files.map((f) => resolve(expand(f)))) inv.addFile(path);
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

const width = (text: string) => Array.from(text).length;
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
      out.push(cells.join("  ").trimEnd());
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
      if (code(error) !== "EAGAIN") throw error;
    }
  }
}

const LINE = "usage: inventory.ts [-h] [--repo DIR] [--project NAME] [--memory DIR] [--file PATH] [--only] [--entries] [--json]";

export type Args = { repo: string[]; project: string[]; memory: string[]; file: string[]; only: boolean; entries: boolean; json: boolean };

// The command line, or the error that makes it wrong. A value after --project may start with a
// dash, as project folder names do.
export function parse(argv: string[]): Args | "help" | string {
  const args: Args = { repo: [], project: [], memory: [], file: [], only: false, entries: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") return "help";
    const [name, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    const key = name.slice(2);
    if (["--only", "--entries", "--json"].includes(arg)) args[key as "only" | "entries" | "json"] = true;
    else if (["--repo", "--project", "--memory", "--file"].includes(name)) {
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith("--") || (value.startsWith("-") && name !== "--project")) return `argument ${name}: expected one argument`;
      args[key as "repo" | "project" | "memory" | "file"].push(value);
    } else return `unrecognized arguments: ${arg}`;
  }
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
