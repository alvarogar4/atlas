// Translate each CLI's stream into calls in start order, keeping result text for scoring.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { expandUser, GIT_PLACE, realpathLoose } from "../../setup/tools/config.ts";
import { head, MARK, redact, SCAN } from "../../setup/tools/redact.ts";
import { cli, piece, recordLines, shellWords, SHELL, unwrap } from "./atlas-agents.ts";

export type Data = Record<string, any>; // a JSON object read from a file or a stream
export type Call = {
  i: number; t: number | null; t_end: number | null; tool: string; input: string; output: string;
  error: boolean; done: boolean; exit_code?: number | null;
};
export type TrialRecord = {
  agent: string; answer: string; calls: Call[]; usage: Record<string, any>; cost_usd: number | null;
  session_ok: boolean; model: string | null; plugins: Data[] | null;
};

export const AGENTS = ["claude", "codex", "grok", "antigravity"];
// These load a plugin's skills and nothing else; for Antigravity a read of SKILL.md is the evidence.
export const SKILLS_ONLY = ["codex", "grok", "antigravity"];
export const READ_TOOLS = ["read", "read_file", "view_file"];
// The first harness named the Claude Code agent after its model; `agy` is Antigravity's CLI.
const ALIASES: Record<string, string> = { opus: "claude", agy: "antigravity" };
export const DEFAULT_MODEL: Record<string, string> = { claude: "opus" };
export const HARNESS = "atlas-compound-evals/6";
// The statuses a trial's marker may end with: a marker with any other status is pending, never a result.
export const TERMINAL = ["ok", "error", "timeout", "quota", "skipped"];
// No agent gets a telemetry switch: these and every OTEL_* variable are dropped, and Claude's exporters are `none`.
export const TELEMETRY = ["CLAUDE_CODE_ENABLE_TELEMETRY", "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA", "ENABLE_ENHANCED_TELEMETRY_BETA",
  "ENABLE_BETA_TRACING_DETAILED", "BETA_TRACING_ENDPOINT", "GROK_EXTERNAL_OTEL", "GROK_TELEMETRY_TRACE_UPLOAD"];
export const TELEMETRY_OFF = { OTEL_METRICS_EXPORTER: "none", OTEL_LOGS_EXPORTER: "none", OTEL_TRACES_EXPORTER: "none" };
const OUTPUT = 20000; // characters of a call's output a record keeps

export const isObject = (value: unknown): value is Data => typeof value === "object" && value !== null && !Array.isArray(value);

export const canonical = (agent: string): string => (Object.hasOwn(ALIASES, agent) ? ALIASES[agent] : agent);

export function now(): string {
  return new Date().toISOString().slice(0, 19) + "Z";
}

// A JSON object on one line, or null.
export function event(line: string): Data | null {
  try {
    const value: unknown = JSON.parse(line);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

// What an agent under test inherits: your environment without Atlas keys, git's location variables
// and telemetry switches, plus the run's config file and the suite's variables.
export function agentEnv(config: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...process.env, ATLAS_CONFIG: config, ...extra })) {
    const atlas = key.startsWith("ATLAS_") && key !== "ATLAS_CONFIG";
    if (value === undefined || atlas || GIT_PLACE.includes(key) || key.startsWith("OTEL_") || key.startsWith("ANT_OTEL_") || TELEMETRY.includes(key)) continue;
    env[key] = value;
  }
  return env;
}

// What a judge inherits of your environment: its sign-in and the network, nothing that redirects the evidence.
export const JUDGE_ENV = ["HOME", "USER", "LOGNAME", "PATH", "SHELL", "TERM", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy",
  "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"];
// Each judge gets its own provider's sign-in variables and no other's.
export const JUDGE_KEYS: Record<string, string[]> = {
  codex: ["OPENAI_API_KEY", "CODEX_API_KEY"], sonnet: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"],
};

// One judge's environment: JUDGE_ENV and its JUDGE_KEYS from yours, and the run's own empty config.
export function judgeEnv(config: string, judge: string): Record<string, string> {
  if (!Object.hasOwn(JUDGE_KEYS, judge)) throw new Error(`Unknown judge ${judge}`);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && (JUDGE_ENV.includes(key) || JUDGE_KEYS[judge].includes(key))) env[key] = value;
  }
  env.ATLAS_CONFIG = config;
  return env;
}

// Settings for one Claude run: the given plugin ids off, no memory carried over, telemetry off.
export function claudeSettings(ids: Iterable<string>): string {
  const enabledPlugins = Object.fromEntries([...ids].map((id) => [id, false]));
  return JSON.stringify({ enabledPlugins, autoMemoryEnabled: false, env: TELEMETRY_OFF });
}

// Whether Claude Code (in its first event) loaded the plugin from the version's folder and nowhere else,
// each dependency from the run's copy and nowhere else, and no switched-off plugin; null when the stream does not say.
export function isolation(agent: string, record: Data, plugin: string, folder: string | null, off: Iterable<string>, deps: Record<string, string> = {}): boolean | null {
  const listed = record.plugins;
  if (canonical(agent) !== "claude" || !Array.isArray(listed)) return null;
  const switched = new Set(off);
  if (listed.some((p: Data) => switched.has(p.source))) return false;
  const once = (name: string, path: string) => {
    const found = listed.filter((p: Data) => p.name === name);
    return found.length === 1 && realpathLoose(String(found[0].path)) === realpathLoose(path);
  };
  if (!Object.entries(deps).every(([name, path]) => once(name, path))) return false;
  const mine = listed.filter((p: Data) => p.name === plugin);
  if (folder === null) return mine.length === 0;
  return once(plugin, folder);
}

const lines = (path: string) => readFileSync(path, "utf8").split("\n").filter((line, n, all) => line || n < all.length - 1);

// A trial's stream, read from its files: the stream and the arrival times, one per line.
export function parse(agent: string, jsonlPath: string, timesPath: string): TrialRecord {
  return parseLines(agent, lines(jsonlPath), existsSync(timesPath) ? lines(timesPath) : []);
}

// The record of one stream: answer, calls in start order with results, usage and cost. Every string of
// it, keys included, is redacted once the stream is put together.
export function parseLines(agent: string, lines: string[], offsets: string[]): TrialRecord {
  const name = canonical(agent);
  const record: TrialRecord = { ...recordLines(cli(name), lines, offsets), agent: name };
  for (const call of record.calls) call.output = head(call.output, OUTPUT + SCAN);
  const cleaned: TrialRecord = clean(record);
  for (const call of cleaned.calls) call.output = head(call.output, OUTPUT);
  return cleaned;
}

// Where a stream sends one message in pieces: Grok's `text` events and Antigravity's `text_delta`
// between two tool events. Claude Code and Codex send each message whole.
export type Piece = { message: string; tool: boolean; text: string; set: (text: string) => void };

// The lines of a stream with each message sent in pieces carried whole by its first piece and the
// others empty. `root` is the main conversation before the first of `lines`.
export function wholeMessages(agent: string, lines: string[], root: { id: unknown } = { id: null }): string[] {
  const name = canonical(agent);
  const events = lines.map(event);
  const out = [...lines];
  const open = new Map<string, [number, Piece][]>();
  const close = (message: string) => {
    const pieces = open.get(message) ?? [];
    open.delete(message);
    if (pieces.length < 2) return;
    const whole = pieces.map(([, p]) => p.text).join("");
    pieces.forEach(([n, p], i) => {
      p.set(i === 0 ? whole : "");
      out[n] = JSON.stringify(events[n]);
    });
  };
  events.forEach((e, n) => {
    const found = e ? piece(cli(name), e, root) : null;
    if (found?.tool) close(found.message);
    else if (found) open.set(found.message, [...(open.get(found.message) ?? []), [n, found]]);
  });
  for (const message of [...open.keys()]) close(message);
  return out;
}

// [record, files] of a finished trial whose stream shows the end of the session, or null.
export function evidence(base: string): [TrialRecord, string[]] | null {
  try {
    const record = loadJson(artifact(base, ".record.json"));
    const files = loadJson(artifact(base, ".files.json"));
    const sound = isObject(record) && typeof record.answer === "string" && Array.isArray(record.calls) && record.session_ok === true && Array.isArray(files);
    return sound ? [record as TrialRecord, files] : null;
  } catch {
    return null;
  }
}

// A read of a skill's file: SKILL.md, or a page under a `skills/` folder.
const SKILL_FILE = /(?:^|\/)SKILL\.md$|(?:^|[^\w])skills\/[^"\s]+\.md$/;
const NATIVE: Record<string, string> = {
  grep: "grep", glob: "grep", grep_search: "grep", hashline_grep: "grep", find_by_name: "grep", list_dir: "list",
  ...Object.fromEntries(READ_TOOLS.map((name) => [name, "read"])),
};
// A native search scoped to a skill's files reads the skill, it does not search the notes.
const SKILL_SEARCH = /(?:^|\/)skills\/[^"\s]*$|(?:^|\/)SKILL\.md$/;
const searchPath = (call: Call): string => {
  const args = event(call.input);
  const path = args ? ["path", "Path", "SearchPath", "SearchDirectory"].map((key) => args[key]).find((p) => typeof p === "string") : undefined;
  return typeof path === "string" ? path : "";
};
// Executables at command boundaries, so a search term like "cat" stays a search.
const BOUNDARY = String.raw`(?:^|[;&|(]\s*|\n\s*)(?:(?:command|env)\s+)?(?:/[\w./-]*/)?`;
// The CLI by its name, or a variable that holds it when `vault=` follows.
const OBSIDIAN = /(?:\bobsidian\b["']?(?:\s+vault=(?:"[^"]*"|'[^']*'|\S+))?|\$\{?\w+\}?["']?\s+vault=(?:"[^"]*"|'[^']*'|\S+))\s+(?:search|backlinks|links|tags?|read|files)\b/i;
const QMD = /(?:[\w./-]*qmd|\$\{?\w+\}?)["']?\s+(query|vsearch|search|get)\b/i;
// The QMD check (`status`, `collection list|show`), often piped into grep or head to pick out lines: a check, not a search.
const QMD_CHECK = /(?:[\w./-]*qmd|\$\{?\w+\}?)["']?\s+(?:status|collection\s+(?:list|show))\b/i;
const PIPED_FILTER = /(?<![|>])\|(?![|&])\s*(?:(?:command|env)\s+)?(?:\/[\w./-]*\/)?(?:grep|rg|ag|head|tail)\b[^;&|\n]*/g;
// A piped `grep -v` drops lines (a listing without `.git`): it finds nothing, so it is no search.
const EXCLUDING = /(?<!\|)\|(?!\|)\s*(?:\/[\w./-]*\/)?(?:grep|rg)\s+(?:-[a-zA-Z]*v[a-zA-Z]*|--invert-match)\b[^;&|\n]*/g;
const GREP = new RegExp(BOUNDARY + String.raw`(?:grep|rg|ag|git\s+grep)\b|\bfind\b[^;&|]*\s-i?name\b`);
const READ = new RegExp(BOUNDARY + String.raw`(?:cat|head|tail|less|bat|nl|sed\s+-n)\b`);
const LIST = new RegExp(BOUNDARY + String.raw`(?:ls|tree)\b`);

// Whether a call searches text with grep, whatever else it runs. A search by file name (Glob, `find -name`) is not one.
export function grepsText(call: Call): boolean {
  const tool = call.tool.toLowerCase();
  if (!SHELL.includes(tool)) return NATIVE[tool] === "grep" && !["glob", "find_by_name"].includes(tool);
  return /\b(?:grep|rg|ag)\b/.test(unwrap(call.input).replace(EXCLUDING, "").replace(/\becho\s+(?:"[^"]*"|'[^']*')/g, ""));
}

// What a call was: a skill load (the skill tool, or a read of a skill's file), a search, a read, a listing, or other.
export function classify(call: Call): string {
  const tool = call.tool.toLowerCase();
  if (tool === "skill" || readPaths(call).some((path) => SKILL_FILE.test(path))) return "skill";
  if (Object.hasOwn(NATIVE, tool)) return NATIVE[tool] === "grep" && SKILL_SEARCH.test(searchPath(call)) ? "skill" : NATIVE[tool];
  if (!SHELL.includes(tool)) return "other";
  const cmd = unwrap(call.input).replace(EXCLUDING, "").trim();
  if (OBSIDIAN.test(cmd)) return "obsidian";
  const match = QMD.exec(cmd);
  if (match) return ({ search: "qmd_search", get: "qmd_get" } as Data)[match[1].toLowerCase()] ?? "qmd_query";
  const rest = cmd.replace(PIPED_FILTER, ""); // what the command does besides filtering a check's lines
  const checked = QMD_CHECK.test(rest) && /qmd/i.test(rest);
  if (checked && ![GREP, READ, LIST].some((r) => r.test(rest))) return "qmd_check";
  const line = checked ? rest : cmd; // a check's filter is no search
  if (GREP.test(line)) return "grep";
  if (READ.test(line)) return "read";
  if (LIST.test(line)) return "list";
  return "other";
}

export const READ_KEYS = ["file_path", "path", "target_file", "Path", "AbsolutePath", "TargetFile", "file"]; // the path argument of a read tool
const READ_PROGRAMS = ["cat", "head", "tail", "less", "more", "bat", "nl", "sed"];
const VALUED: Record<string, string[]> = { head: ["-n", "-c"], tail: ["-n", "-c"], sed: ["-e", "-f", "-l"], nl: ["-b", "-d", "-f", "-h", "-i", "-n", "-s", "-v", "-w"] };

// The files a shell line hands to a program that prints them (cat, head, sed...) or reads with `$(<file)`: options, sed's
// script, redirections and comments are no read; a path after `cd <folder>` is taken from there, and
// `$name` takes the value a `name=...` command or a `for name in ...` loop set earlier in the line.
export function shellReads(line: string): string[] {
  let words: string[];
  try {
    words = shellWords(closed(line), true);
  } catch {
    return [];
  }
  const found: string[] = [];
  let folder: string | null = null;
  let heredoc = false;
  let command: string[] = [];
  const vars = new Map<string, string[]>();
  const read = (word: string) => {
    for (const path of substitute(word, vars).flatMap(braces).map(expandUser)) found.push(path.startsWith("/") || !folder ? path : join(folder, path));
  };
  const flush = () => {
    while (["do", "then", "else", "{"].includes(command[0])) command.shift();
    if (command.length && command.every((word) => /^\w+=/.test(word))) {
      for (const word of command) vars.set(word.slice(0, word.indexOf("=")), substitute(word.slice(word.indexOf("=") + 1), vars));
    } else if (command[0] === "for" && command[2] === "in") {
      vars.set(command[1], command.slice(3).flatMap((word) => substitute(word, vars)).flatMap(braces).slice(0, 64));
    }
    while (command.length && (/^\w+=/.test(command[0]) || command[0] === "command" || command[0] === "env")) command.shift();
    const program = basename(command[0] ?? "");
    if (program === "cd" && command.length === 2) folder = expandUser(substitute(command[1], vars)[0]);
    if (READ_PROGRAMS.includes(program)) operands(program, command).forEach(read);
    command = [];
  };
  for (const word of [...words, ";"]) {
    if (/^[;&|()\n]+$/.test(word)) {
      flush();
      if (heredoc && word.includes("\n")) break; // the rest is a here-document's text
    } else {
      heredoc ||= word.startsWith("<<") && !word.startsWith("<<<");
      command.push(word);
    }
  }
  // `$(<file)` prints a file with no program named, in zsh and bash alike.
  for (const m of closed(line).matchAll(/\$\(\s*<\s*("[^"]*"|'[^']*'|[^\s)]+)\s*\)/g)) read(m[1].replace(/^(["'])(.*)\1$/, "$2"));
  return found;
}

// A line cut inside a quote (a record redacts the rest of a line) with that quote closed, so the commands
// before the cut read as the shell would run them.
function closed(line: string): string {
  for (const close of ["", "'", '"']) {
    try {
      shellWords(line + close);
      return line + close;
    } catch {}
  }
  return line;
}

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
// and a group with no comma stay as written. The words come unquoted, so a quoted group is expanded too:
// the shell reads that literal path, which fails, and a failed read loads nothing.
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

// The operands of one program that prints files, its options and their values left out.
function operands(program: string, command: string[]): string[] {
  const found: string[] = [];
  let script = program === "sed";
  for (let i = 1; i < command.length; i++) {
    const word = command[i];
    if (/^[<>&]+$/.test(word)) {
      if (word === "<" && i + 1 < command.length) found.push(command[i + 1]); // a file on the program's input is read too
      i++;
    } else if (word.startsWith("-") && word.length > 1) {
      if (program === "sed" && /^(-e|-f|--expression|--file)/.test(word)) script = false;
      if (VALUED[program]?.includes(word)) i++;
    } else if (script) script = false; // sed's first operand is its script, when no -e or -f gave one
    else found.push(word);
  }
  return found;
}

// The paths a call reads: the path arguments of a read tool, or the files a shell command prints.
function readPaths(call: Call): string[] {
  const tool = call.tool.toLowerCase();
  if (READ_TOOLS.includes(tool)) {
    const args = event(call.input);
    return args ? READ_KEYS.map((key) => args[key]).filter((p): p is string => typeof p === "string") : [];
  }
  return SHELL.includes(tool) ? shellReads(unwrap(closed(call.input))) : [];
}

// Whether a call loaded the named skill: the skill tool with that name (alone or after a plugin
// prefix), or a read of that skill's SKILL.md.
export function loadsSkill(call: Call, skill: string): boolean {
  if (call.tool.toLowerCase() === "skill") {
    const args = event(call.input);
    const name = args ? String(args.skill || args.name || "") : "";
    return name === skill || name.endsWith(":" + skill);
  }
  return readPaths(call).some((path) => path === `${skill}/SKILL.md` || path.endsWith(`/${skill}/SKILL.md`));
}

// Whether a call loaded the named skill and its read worked: the call succeeded, or it is a shell line that
// failed after the read (`cat .../SKILL.md; git log` with no commits yet) and its output holds the skill's
// own `name:` line.
export function gotSkill(call: Call, skill: string): boolean {
  if (!loadsSkill(call, skill)) return false;
  if (succeeded(call)) return true;
  return call.done && SHELL.includes(call.tool.toLowerCase()) && (call.output ?? "").split("\n").some((l) => l.trim() === `name: ${skill}`);
}

// A call that completed without an error. A started call with no result read nothing; a shell read
// that exits 1 found no file.
export function succeeded(call: Call): boolean {
  return call.done === true && !call.error && (call.exit_code === undefined || call.exit_code === null || call.exit_code === 0);
}

// A file written whole or not at all (mode 0600): resume never mistakes half a write for completion.
function staged(path: string, text: string): void {
  const tmp = join(dirname(path), `${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function writeJson(path: string, data: unknown): void {
  staged(path, JSON.stringify(data, null, 2) + "\n");
}

export function writeText(path: string, text: string): void {
  writeFileSync(path, text);
}

export function writeJsonl(path: string, rows: Iterable<unknown>): void {
  staged(path, Array.from(rows, (row) => JSON.stringify(row) + "\n").join(""));
}

export function loadJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function artifact(base: string, suffix: string): string {
  return base + suffix;
}

export const SECRET_KEY = /(?:password|passwd|passphrase|(?<![a-z])pass|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?|authorization|auth|cookies?)(?:[_-]?(?:key|value))?$/i;

const empty = (value: unknown) => value === null || value === undefined || value === ""
  || (Array.isArray(value) && value.length === 0) || (isObject(value) && Object.keys(value).length === 0);

const HEADER = /^(?:proxy-)?authorization$|^(?:set-)?cookie$/i;
const JWK_PRIVATE = ["d", "p", "q", "dp", "dq", "qi", "k"];

// `value` with credentials redacted in every string, keys included, and masked whole under a key named like
// a credential (`password`, `api_key`), beside a name that names one (`{"name": "DB_PASSWORD", "value": ...}`),
// after a header name in a pair (`["Authorization", ...]`), as a JSON web key's private member or a SecureString's Value.
export function clean(value: any): any {
  if (typeof value === "string") return redact(value, false);
  if (Array.isArray(value)) return value.length === 2 && HEADER.test(String(value[0])) && typeof value[1] === "string" ? [clean(value[0]), MARK] : value.map(clean);
  if (!isObject(value)) return value;
  const entries = Object.entries(value);
  const pair = value.Type === "SecureString" || entries.some(([key, item]) => /^(?:name|key)$/i.test(key) && typeof item === "string" && SECRET_KEY.test(item.trim()));
  const jwk = typeof value.kty === "string";
  return Object.fromEntries(entries.map(([key, item]) => [redact(key, false), !empty(item) && typeof item !== "boolean"
    && (SECRET_KEY.test(key) || (pair && /^value$/i.test(key)) || (jwk && JWK_PRIVATE.includes(key))) ? MARK : clean(item)]));
}

// Rewrite a captured file with credentials redacted: JSON, and each JSON line of a stream, keeps its structure.
export function redactFile(path: string): void {
  const text = readFileSync(path, "utf8");
  const json = (line: string) => {
    try {
      return clean(JSON.parse(line));
    } catch {
      return undefined;
    }
  };
  const whole = extname(path) === ".json" ? json(text) : undefined;
  if (whole !== undefined) return writeJson(path, whole);
  const parts = extname(path) === ".jsonl" ? text.split("\n") : [text];
  writeText(path, parts.map((line) => {
    const value = line.trim() ? json(line) : undefined;
    return value === undefined ? redact(line, false) : JSON.stringify(value);
  }).join("\n"));
}
