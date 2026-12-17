// Translate each CLI's stream into calls in start order, keeping result text for scoring.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { expandUser, GIT_PLACE, realpathLoose } from "../../setup/tools/config.ts";
import { head, MARK, redact, SCAN } from "../../setup/tools/redact.ts";
import { cli, piece, recordLines, shellWords, SHELL, unwrap } from "./atlas-agents.ts";
import { type Step, steps } from "./shell.ts";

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

// The class of a declared program's command: the longest declared command its words start with, options
// (`-n`) and `key=value` words left out; `other` when none does; undefined when the program is none of
// the suite's. A program is known by its file name, or the file name of the path the run gave it, case aside. One named
// by a variable the line does not set is the declared program whose command it runs: one the run gave a
// path first, then the first declared.
function declared(argv: string[], kit: Toolkit): string | undefined {
  const [first, ...args] = argv;
  const name = basename(first).toLowerCase();
  const path = (program: string) => (Object.hasOwn(kit.paths, program) ? kit.paths[program] : undefined);
  const named = (program: string) => name === program.toLowerCase() || name === basename(path(program) ?? "").toLowerCase();
  const unset = /^\$\{?\w+\}?$/.test(first);
  const plain = args.filter((a) => !a.startsWith("-") && !/^[\w.-]+=/.test(a));
  const fits = kit.commands.filter((c) => (unset || named(c.program)) && c.words.every((word, i) => plain[i] === word));
  const best = fits.sort((a, b) => Number(path(b.program) !== undefined) - Number(path(a.program) !== undefined) || b.words.length - a.words.length)[0];
  return best?.kind ?? (!unset && Object.keys(kit.programs).some(named) ? "other" : undefined);
}

const edits = (argv: string[]) => basename(argv[0]) === "sed" && argv.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a)); // `sed -i`

// The files a text search (grep and its kin, `git grep`) reads, `.` when it names none; null when it only
// filters the output of the program before it (`tool status | grep Path`); undefined for any other program.
function textSearch({ argv, piped }: Step): string[] | null | undefined {
  const [name, rest] = [basename(argv[0]), argv.slice(1)];
  const git = name === "git" ? rest.indexOf("grep") : -1;
  if (!GREPS.includes(name) && git < 0) return undefined;
  const args = rest.slice(git + 1);
  const words = args.filter((a, i) => !a.startsWith("-") && !GREP_VALUED.test(args[i - 1] ?? ""));
  const files = args.some((a) => /^-[a-zA-Z]*[ef]|^--(?:regexp|file)\b/.test(a)) ? words : words.slice(1); // `-e` and `-f` give the pattern
  if (piped && !files.length && git < 0 && (name === "rg" || !args.some((a) => /^-[a-zA-Z]*[rR]/.test(a)))) return null;
  return files.length ? files : ["."];
}

// A filter that only drops lines (`ls | grep -v tmp`): it finds nothing.
const drops = (step: Step) => textSearch(step) === null && step.argv.some((a) => /^-[a-zA-Z]*v|^--invert-match$/.test(a));

// Whether a call searches text, whatever else it runs. A search by file name (Glob, `find -name`) is not one.
export function grepsText(call: Call): boolean {
  const tool = call.tool.toLowerCase();
  if (!SHELL.includes(tool)) return NATIVE[tool] === "grep" && !["glob", "find_by_name"].includes(tool);
  return steps(unwrap(call.input.trim())).some((step) => Boolean(textSearch(step)));
}

// What one program of a shell line does, undefined when it looks nothing up: `cd`, `echo`, or a filter of
// another program's output. A filter of a list of files (`find . | grep x`) searches their names.
function stepClass(step: Step, before: Step | undefined, kit: Toolkit, folder: string): string | undefined {
  const { argv } = step;
  const own = declared(argv, kit);
  if (own !== undefined) return own;
  const [name, rest] = [basename(argv[0]), argv.slice(1)];
  const skill = (files: string[]) => files.length > 0 && files.every((file) => SKILL_PATH.test(/^[/~$]/.test(file) ? file : join(folder, file)));
  const searched = textSearch(step);
  if (searched) return skill(searched) ? "skill" : "grep";
  if (searched === null) {
    const source = before && !drops(step) ? [basename(before.argv[0]), before.argv[1]] : [];
    return LISTERS.includes(source[0]) || (source[0] === "git" && source[1] === "ls-files") ? "grep" : undefined;
  }
  if (name === "fd" || (name === "find" && rest.some((a, i) => FIND_TESTS.includes(a) && !["-not", "!"].includes(rest[i - 1])))) return "grep";
  if (READ_PROGRAMS.includes(name) && !edits(argv)) {
    const files = operands(name, argv);
    return skill(files) ? "skill" : files.length ? "read" : undefined;
  }
  return name === "ls" || name === "tree" ? "list" : undefined;
}

// What a call did, in order: one class per program of a shell call (shell.ts splits it), the call's own
// class for any other tool. `kit` holds the suite's own tools.
export function actions(call: Call, kit = NO_TOOLS): string[] {
  const tool = call.tool.toLowerCase();
  if (tool === "skill" || (READ_TOOLS.includes(tool) && readPaths(call).some((path) => SKILL_FILE.test(path)))) return ["skill"];
  if (Object.hasOwn(NATIVE, tool)) return [NATIVE[tool] === "grep" && SKILL_PATH.test(searchPath(call)) ? "skill" : NATIVE[tool]];
  if (!SHELL.includes(tool)) return ["other"];
  const all = steps(unwrap(call.input.trim()));
  let folder = ""; // where the line's `cd`s lead: `cd …/skills/x && grep y reference/z.md` reads the skill
  const found = all.flatMap((step, i) => {
    const to = step.argv[1];
    if (step.argv[0] === "cd" && to) folder = /^[/~$]/.test(to) ? to : join(folder, to);
    const kind = stepClass(step, all.slice(0, i).findLast((s) => !drops(s)), kit, folder);
    if (kind === "grep" && all[i + 1]?.exec && stepClass(all[i + 1], step, kit, folder) === "grep") return []; // `find -name x -exec grep` is one search
    return kind ?? [];
  });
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
const GREPS = ["grep", "egrep", "fgrep", "rg", "ag", "ack"];
const GREP_VALUED = /^-(?:[a-zA-Z]*[ABCmefgtdjM]|-(?:regexp|file|glob|type|max-count|after-context|before-context|context|color))$/; // options whose value is the next word
const READ_PROGRAMS = ["cat", "head", "tail", "less", "more", "bat", "nl", "sed"];
const VALUED: Record<string, string[]> = { head: ["-n", "-c"], tail: ["-n", "-c"], sed: ["-e", "-f", "-l"], nl: ["-b", "-d", "-f", "-h", "-i", "-n", "-s", "-v", "-w"] };

// The files a shell line hands to a program that prints them (cat, head, sed...) or reads with `$(<file)`: options, sed's
// script, redirections and comments are no read; a path after `cd <folder>` is taken from there, and
// `$name` takes the value a `name=...` command or a `for name in ...` loop set earlier in the line. The words
// a suite's own read command is given count too (`pier-find get notes/a.md`). `folder` is where the line starts.
export function shellReads(line: string, kit: Toolkit = NO_TOOLS, folder: string | null = null): string[] {
  let words: string[];
  try {
    words = shellWords(closed(line), true);
  } catch {
    return [];
  }
  const found: string[] = [];
  let heredoc = false;
  let command: string[] = [];
  const vars = new Map<string, string[]>();
  const read = (word: string) => {
    for (const path of substitute(word, vars).flatMap((w) => braces(w)).map(expandUser)) found.push(/^\/|^[\w.+-]+:\/\//.test(path) || !folder ? path : join(folder, path));
  };
  const flush = () => {
    while (["do", "then", "else", "{"].includes(command[0])) command.shift();
    if (command.length && command.every((word) => /^\w+=/.test(word))) {
      for (const word of command) vars.set(word.slice(0, word.indexOf("=")), substitute(word.slice(word.indexOf("=") + 1), vars));
    } else if (command[0] === "for" && command[2] === "in") {
      vars.set(command[1], command.slice(3).flatMap((w) => substitute(w, vars)).flatMap((w) => braces(w)).slice(0, WORDS));
    }
    while (command.length && (/^\w+=/.test(command[0]) || command[0] === "command" || command[0] === "env")) command.shift();
    const program = basename(command[0] ?? "");
    const [first, to] = command.slice(0, 2).map((word) => substitute(word, vars)[0]); // undefined in a loop over nothing
    if (program === "cd" && command.length === 2 && to !== undefined) folder = /^[/~$]/.test(to) || !folder ? expandUser(to) : join(folder, to);
    const own = first !== undefined ? declared([first, ...command.slice(1)], kit) : undefined;
    if (own !== undefined && kit.read.includes(own)) command.slice(1).filter((word) => !/^-|^[\w.-]+=/.test(word)).forEach(read);
    if (READ_PROGRAMS.includes(program) && !edits(command)) operands(program, command).forEach(read);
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

const WORDS = 64; // words one word becomes, at most
const LENGTH = 4096; // characters a word is expanded to, at most: `a=$a$a` doubles

// Each word `parts` gives, expanded by `next` while there is room, so no line makes it slow.
function spread(parts: string[], room: number, next: (part: string, room: number) => string[]): string[] {
  const out: string[] = [];
  for (const part of parts) if (out.length < room) out.push(...next(part, room - out.length));
  return out;
}

// A word with each `$name` or `${name}` that `vars` holds replaced by its values, one word per value.
function substitute(word: string, vars: Map<string, string[]>, from = 0, room = WORDS): string[] {
  const ref = /\$(?:\{(\w+)\}|(\w+))/g;
  ref.lastIndex = from;
  for (let m = ref.exec(word); m; m = ref.exec(word)) {
    const values = vars.get(m[1] ?? m[2]);
    const at = m.index, end = at + m[0].length;
    if (values && word.length <= LENGTH) return spread(values, room, (v, left) => substitute(word.slice(0, at) + v + word.slice(end), vars, at + v.length, left));
  }
  return [word];
}

// A word with its brace groups expanded as the shell does: `/s/{a,b}/SKILL.md` is two paths. `${...}`
// and a group with no comma stay as written. The words come unquoted, so a quoted group is expanded too:
// the shell reads that literal path, which fails, and a failed read loads nothing.
export function braces(word: string, room = WORDS): string[] {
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
        return spread(parts, room, (part, left) => braces(word.slice(0, i) + part + word.slice(j + 1), left));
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
