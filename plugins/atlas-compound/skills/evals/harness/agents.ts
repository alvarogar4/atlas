// Translate each CLI's stream into calls in start order, keeping result text for scoring.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { expandUser, GIT_PLACE, realpathLoose } from "../../setup/tools/config.ts";
import { head, MARK, redact, SCAN } from "../../setup/tools/redact.ts";
import { type Step, steps, textSearch } from "../../../scripts/log/shell.ts";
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
export const HARNESS = "atlas-compound-evals/7";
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
// A path among a skill's files: a search or a read there reads the skill, it does not search the notes.
const SKILL_PATH = /(?:^|\/)skills\/[^"\s]*$|(?:^|\/)SKILL\.md$/;
const searchPath = (call: Call): string => {
  const args = event(call.input);
  const path = args ? ["path", "Path", "SearchPath", "SearchDirectory"].map((key) => args[key]).find((p) => typeof p === "string") : undefined;
  return typeof path === "string" ? path : "";
};
const LISTERS = ["find", "fd", "ls", "tree"]; // a search of their output searches file names
const FIND_TESTS = ["-name", "-iname", "-path", "-ipath", "-regex", "-iregex"];
export const BUILT_IN = ["grep", "read", "list", "skill", "other"];
const ROLES = ["search", "read", "other"] as const;

// The tools a suite declares (`tools` in its cases file, reference/cases.md): its own programs, each
// with the config key that may hold its path, and the classes their commands make. `paths` is where
// the run found each program. A call is classed by these and the shell's own programs, nothing else.
export type Toolkit = {
  commands: { kind: string; role: string; program: string; words: string[] }[];
  programs: Record<string, string | null>; paths: Record<string, string>; search: string[]; read: string[]; other: string[];
};

// A suite's `tools`, checked, with the run's program paths. Throws on a declaration it cannot use.
export function toolkit(tools: unknown = {}, paths: Record<string, unknown> = {}): Toolkit {
  if (!isObject(tools)) throw new Error("`tools` is a JSON object (reference/cases.md, \"Tools\")");
  const programs = tools.programs ?? {};
  if (!isObject(programs) || Object.entries(programs).some(([name, key]) => !/^[\w.+-]+$/.test(name) || !(key === null || (typeof key === "string" && /^ATLAS_[A-Z0-9_]+$/.test(key))))) {
    throw new Error("`tools.programs` maps each program's name to the Atlas config key that holds its path, or null");
  }
  const kit: Toolkit = { commands: [], programs: programs as Record<string, string | null>, paths: {}, search: ["grep"], read: ["read"], other: [] };
  for (const [name, path] of Object.entries(paths)) if (Object.hasOwn(programs, name) && typeof path === "string" && path) kit.paths[name] = expandUser(path);
  const seen = new Set(BUILT_IN);
  for (const role of ROLES) {
    const classes = tools[role] ?? {};
    if (!isObject(classes)) throw new Error(`\`tools.${role}\` maps class names to commands`);
    for (const [kind, list] of Object.entries(classes)) {
      if (seen.has(kind) || !/^[a-z0-9_.-]+$/.test(kind)) throw new Error(`\`tools\`: the class ${kind} is taken, or not a lower-case name`);
      seen.add(kind);
      if (!Array.isArray(list) || !list.length || list.some((c) => typeof c !== "string" || !Object.hasOwn(programs, c.split(" ")[0]))) {
        throw new Error(`\`tools.${role}.${kind}\` lists commands, each starting with a program of \`tools.programs\``);
      }
      for (const command of list as string[]) {
        const [program, ...words] = command.split(" ").filter(Boolean);
        kit.commands.push({ kind, role, program, words });
      }
      kit[role].push(kind);
    }
  }
  return kit;
}

export const NO_TOOLS = toolkit();

// The classes a declared program's command makes, its words matched against the program's words that
// are no option (`-n`) and no `key=value`, the longest command first; `other` for a declared program
// running a command no class names; undefined when the program is none of the suite's. A program is
// known by its file name, case aside, or by the path the run gave it. A program named by a variable
// the line never sets is the declared one whose command it runs: when several fit, the ones the run
// gave a path, and when that leaves more than one, each of their classes.
function declared(step: Step, kit: Toolkit): string[] | undefined {
  const [first, ...args] = step.argv;
  const name = basename(first).toLowerCase();
  const path = (program: string) => kit.paths[program];
  const named = (program: string) => name === program.toLowerCase() || (path(program) !== undefined && (expandUser(first) === path(program) || name === basename(path(program)).toLowerCase()));
  const unset = /^\$\{?\w+\}?$/.test(first);
  const plain = args.filter((a) => !a.startsWith("-") && !/^[\w.-]+=/.test(a));
  const fits = kit.commands.filter((c) => (unset || named(c.program)) && c.words.every((word, i) => plain[i] === word));
  if (!unset) {
    const best = fits.sort((a, b) => b.words.length - a.words.length)[0];
    return best ? [best.kind] : Object.keys(kit.programs).some(named) ? ["other"] : undefined;
  }
  let programs = [...new Set(fits.map((c) => c.program))];
  if (programs.some((p) => path(p) !== undefined)) programs = programs.filter((p) => path(p) !== undefined);
  const kinds = programs.map((p) => fits.filter((c) => c.program === p).sort((a, b) => b.words.length - a.words.length)[0].kind);
  return kinds.length ? kinds : undefined;
}

// What one program of a shell line does, none when it looks nothing up: `cd`, `echo`, or a search of
// the output of the program before it (`tool status | grep Path`). A search of a list of files (`find
// . | grep x`) searches their names; a reader that `xargs` or `find -exec` hands the files reads them.
function stepClass(step: Step, before: Step | undefined, kit: Toolkit, skill: (path: string) => boolean): string[] {
  const own = declared(step, kit);
  if (own !== undefined) return own;
  const [first, ...rest] = step.argv;
  const name = basename(first);
  const search = textSearch(step);
  if (search) {
    if (search.fromPipe) {
      const lister = before && basename(before.argv[0]);
      return lister && (LISTERS.includes(lister) || (lister === "git" && before.argv[1] === "ls-files")) ? ["grep"] : [];
    }
    return [search.targets.length && search.targets.every(skill) ? "skill" : "grep"];
  }
  if (name === "find" || name === "fd") return name === "fd" || rest.some((a) => FIND_TESTS.includes(a)) ? ["grep"] : [];
  if (READ_PROGRAMS.includes(name)) {
    if (name === "sed" && rest.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a))) return []; // edits the file
    const files = [...operands(name, step.argv), ...(step.input ? [step.input] : [])];
    if (!files.length) return step.via === "xargs" || step.via === "find" ? ["read"] : [];
    return [files.every(skill) ? "skill" : "read"];
  }
  return name === "ls" || name === "tree" ? ["list"] : [];
}

// What a call did, in order: one class per program of a shell call (the session log's parser reads
// it), the call's own class for any other tool. `kit` holds the suite's own tools.
export function actions(call: Call, kit = NO_TOOLS): string[] {
  const tool = call.tool.toLowerCase();
  if (tool === "skill" || (READ_TOOLS.includes(tool) && readPaths(call).some((path) => SKILL_FILE.test(path)))) return ["skill"];
  if (Object.hasOwn(NATIVE, tool)) return [NATIVE[tool] === "grep" && SKILL_PATH.test(searchPath(call)) ? "skill" : NATIVE[tool]];
  if (!SHELL.includes(tool)) return ["other"];
  const found: string[] = [];
  const all = steps(unwrap(call.input.trim()));
  let held: string[] = []; // a find's own class, until the program its -exec runs is classed
  for (const [i, step] of all.entries()) {
    const skill = (path: string) => SKILL_PATH.test(/^[/~]/.test(path) || !step.dir ? path : join(step.dir, path));
    const kinds = stepClass(step, all[i - 1], kit, skill);
    if (all[i + 1]?.via === "find") held = kinds; // `find -name x -exec grep` is one search
    else if (step.via === "find") found.push(...(kinds.length ? kinds : held));
    else found.push(...kinds);
  }
  return found.length ? found : ["other"];
}

// What a call was, one class: the first of its actions in this order: the suite's own searches and
// reads, a text search, a read, a listing, the suite's other commands, a skill load or read, other. A
// call that reads a skill and searches is a search.
export function classify(call: Call, kit = NO_TOOLS): string {
  const found = actions(call, kit);
  const order = [[...kit.search.slice(1), ...kit.read.slice(1)], ["grep"], ["read"], ["list"], kit.other, ["skill"]];
  return order.map((kinds) => found.find((k) => kinds.includes(k))).find(Boolean) ?? found[0];
}

export const READ_KEYS = ["file_path", "path", "target_file", "Path", "AbsolutePath", "TargetFile", "file"]; // the path argument of a read tool
const READ_PROGRAMS = ["cat", "head", "tail", "less", "more", "bat", "nl", "sed"];
const VALUED: Record<string, string[]> = { head: ["-n", "-c"], tail: ["-n", "-c"], sed: ["-e", "-f", "-l"], nl: ["-b", "-d", "-f", "-h", "-i", "-n", "-s", "-v", "-w"] };

// The files a shell line hands to a program that prints them (cat, head, sed...) or reads with
// `$(<file)`, and the words a suite's own read command is given (`pier-find get notes/a.md`), as the
// session log's parser reads the line: options, sed's script, an edit (`sed -i`), redirections,
// here-documents, comments and quoted text are no read; a relative path is taken from the folder the
// line's `cd`s reach, from `dir` when it starts there, and `$name` takes the value the line set.
export function shellReads(line: string, kit: Toolkit = NO_TOOLS, dir: string | null = null): string[] {
  return steps(line, dir).flatMap((step) => {
    const name = basename(step.argv[0]);
    const own = declared(step, kit);
    const files = own !== undefined
      ? (own.some((kind) => kit.read.includes(kind)) ? step.argv.slice(1).filter((a) => !a.startsWith("-") && !/^[\w.-]+=/.test(a)) : [])
      : READ_PROGRAMS.includes(name) && !(name === "sed" && step.argv.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a)))
        ? [...operands(name, step.argv), ...(step.input ? [step.input] : [])] : [];
    return files.map((path) => (/^[/~]|^[\w.+-]+:\/\//.test(path) || !step.dir ? expandUser(path) : join(expandUser(step.dir), path)));
  });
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

// The operands of one program that prints files, its options and their values left out.
function operands(program: string, command: string[]): string[] {
  const found: string[] = [];
  let script = program === "sed";
  for (let i = 1; i < command.length; i++) {
    const word = command[i];
    if (word.startsWith("-") && word.length > 1) {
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
