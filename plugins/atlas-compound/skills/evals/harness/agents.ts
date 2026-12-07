// Translate each CLI's stream into calls in start order, keeping result text for scoring.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { expandUser, GIT_PLACE, realpathLoose } from "../../setup/tools/config.ts";
import { head, MARK, redact, SCAN } from "../../setup/tools/redact.ts";
import { parsePy } from "../../setup/tools/pyjson.ts";
import { shellWords, shlexSplit } from "./shlex.ts";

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
// These load a plugin's skills and nothing else of it. Antigravity's stream lists no plugins: a read
// of SKILL.md is the evidence.
export const SKILLS_ONLY = ["codex", "grok", "antigravity"];
const CODEX_TALK = ["agent_message", "reasoning", "error", "todo_list"]; // stream items that are no tool call
export const SHELL = ["bash", "command_execution", "run_terminal_command", "run_command"];
export const READ_TOOLS = ["read", "read_file", "view_file"];
// The first harness named the Claude Code agent after its model; `agy` is Antigravity's CLI.
const ALIASES: Record<string, string> = { opus: "claude", agy: "antigravity" };
export const DEFAULT_MODEL: Record<string, string> = { claude: "opus" };
const EXIT_CODE = /^Command exited with code (-?\d+)\b/; // how Antigravity's run_command output starts
export const HARNESS = "atlas-compound-evals/2";
// The statuses a trial's marker may end with: a marker with any other status is pending, never a result.
export const TERMINAL = ["ok", "error", "timeout", "quota", "skipped"];
// No trial, judge or native eval gets a telemetry switch: these variables and every OTEL_* one never
// reach an agent, and Claude Code's run settings set its exporters to `none`.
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
    const value: unknown = parsePy(line);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

// The id a summary of a private or mixed run is filed under: `<date>-<time>-private-<8 random hex
// digits>`, from the run's start (`now()` form). Kept in the run's manifest (`public_id`).
export function publicId(started?: string | null): string {
  const stamp = started || now();
  return `${stamp.slice(0, 10)}-${stamp.slice(11, 19).replaceAll(":", "")}-private-${randomBytes(4).toString("hex")}`;
}

// What an agent under test inherits: your environment without any Atlas key and without the
// variables that point git at another repository, plus the run's own config file and the variables
// the suite states, less any telemetry switch.
export function agentEnv(config: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...process.env, ATLAS_CONFIG: config, ...extra })) {
    const atlas = key.startsWith("ATLAS_") && key !== "ATLAS_CONFIG";
    if (value === undefined || atlas || GIT_PLACE.includes(key) || key.startsWith("OTEL_") || key.startsWith("ANT_OTEL_") || TELEMETRY.includes(key)) continue;
    env[key] = value;
  }
  return env;
}

// What a judge inherits of your environment: where it finds its sign-in and the network, nothing
// that changes where the evidence goes or what the judge reads besides it.
export const JUDGE_ENV = ["HOME", "USER", "LOGNAME", "PATH", "SHELL", "TERM", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy",
  "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"];
// Each judge gets its own provider's sign-in variables and no other's.
export const JUDGE_KEYS: Record<string, string[]> = {
  codex: ["OPENAI_API_KEY"], sonnet: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"],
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

// Settings for one Claude run: every installed id of the plugin under test, and any other plugin the
// run must not load, switched off; no memory carried from one trial to the next; telemetry off.
export function claudeSettings(ids: Iterable<string>): string {
  const enabledPlugins = Object.fromEntries([...ids].map((id) => [id, false]));
  return JSON.stringify({ enabledPlugins, autoMemoryEnabled: false, env: TELEMETRY_OFF });
}

// What Claude Code says about the plugins it loaded (in its first stream event): true when the
// plugin under test comes from the version's folder and nowhere else, false when another copy or a
// switched-off plugin is loaded, null when the stream does not say.
export function isolation(agent: string, record: Data, plugin: string, folder: string | null, off: Iterable<string>): boolean | null {
  const listed = record.plugins;
  if (canonical(agent) !== "claude" || !Array.isArray(listed)) return null;
  const switched = new Set(off);
  if (listed.some((p: Data) => switched.has(p.source))) return false;
  const mine = listed.filter((p: Data) => p.name === plugin);
  if (folder === null) return mine.length === 0;
  return mine.length === 1 && realpathLoose(String(mine[0].path)) === realpathLoose(folder);
}

export function command(agent: string, prompt: string, cwd: string, pluginDir: string | null = null,
  workspace: string | null = null, model: string | null = null, settings = "{}"): string[] {
  const name = canonical(agent);
  const m = (flag: string) => (model ? [flag, model] : []);
  if (name === "claude") {
    return ["claude", "-p", prompt, "--model", model || DEFAULT_MODEL.claude, ...(pluginDir ? ["--plugin-dir", pluginDir] : []),
      "--settings", settings, ...(workspace ? ["--add-dir", workspace] : []), "--output-format", "stream-json", "--verbose",
      "--permission-mode", "bypassPermissions", "--no-session-persistence"];
  }
  if (name === "codex") return ["codex", "exec", "--json", "-s", "danger-full-access", "--skip-git-repo-check", ...m("-m"), prompt];
  if (name === "grok") return ["grok", "-p", prompt, "--output-format", "streaming-json", "--always-approve", "--no-memory", ...m("-m"), "--cwd", cwd];
  // Antigravity runs in its default mode: with stdin closed, simple commands run without asking. The
  // workspace is the working folder (workspaceCopies).
  if (name === "antigravity") return ["agy", "-p", prompt, "--output-format", "stream-json", ...m("--model")];
  throw new Error(`Unknown agent ${name}`);
}

// Codex wraps a command as `<shell> -lc '...'` or `<shell> -c '...'`.
export function unwrap(cmd: string): string {
  try {
    const parts = shlexSplit(cmd);
    if (parts.length === 3 && ["bash", "zsh", "sh"].includes(basename(parts[0])) && ["-c", "-lc"].includes(parts[1])) return parts[2];
  } catch {
    // Not a line the shell would run as it is.
  }
  return cmd;
}

export function content(value: unknown): string {
  if (Array.isArray(value)) return value.map(content).join("\n");
  if (isObject(value)) return content("text" in value ? value.text : (value.content ?? ""));
  return typeof value === "string" ? value : "";
}

type Result = { output: string; error: boolean; t_end: number | null; done: boolean; exit_code?: number | null };
type Start = (key: unknown, tool: string, args: unknown, t: number | null) => void;
type Finish = (key: unknown, value: Result) => void;

const lines = (path: string) => readFileSync(path, "utf8").split("\n").filter((line, n, all) => line || n < all.length - 1);

// A trial's stream, read from its files: the stream and the arrival times, one per line.
export function parse(agent: string, jsonlPath: string, timesPath: string): TrialRecord {
  return parseLines(agent, lines(jsonlPath), existsSync(timesPath) ? lines(timesPath) : []);
}

// The record of one stream: its answer, its calls in start order with their results, usage and
// cost. Every string of it, keys included, is redacted once the stream is put together, so the record
// is safe to write or show as it is.
export function parseLines(agent: string, lines: string[], offsets: string[]): TrialRecord {
  const name = canonical(agent);
  const record: TrialRecord = { agent: name, answer: "", calls: [], usage: {}, cost_usd: null, session_ok: false, model: null, plugins: null };
  const byId = new Map<string, Call>();
  const results = new Map<string, Result>();
  const state = { root: null as unknown };
  const start: Start = (key, tool, args, t) => {
    if (byId.has(JSON.stringify(key))) return;
    const value = isObject(args) && typeof args.command === "string" ? unwrap(args.command) : JSON.stringify(args);
    const call: Call = { i: byId.size + 1, t, t_end: null, tool, input: value, output: "", error: false, done: false };
    byId.set(JSON.stringify(key), call);
    record.calls.push(call);
  };
  const result = (key: unknown) => results.get(JSON.stringify(key));
  const finish: Finish = (key, value) => results.set(JSON.stringify(key), value);
  lines.forEach((line, n) => {
    const e = event(line);
    if (!e) return;
    const t = offsets[n] ? Number(offsets[n]) : null;
    if (typeof e.model === "string" && !record.model) record.model = e.model;
    if (name === "claude") claudeEvent(e, t, record, start, finish);
    else if (name === "codex") codexEvent(e, t, record, start, finish);
    else if (name === "grok") grokEvent(e, t, record, start, (key) => byId.get(JSON.stringify(key)), result, finish);
    else if (name === "antigravity") antigravityEvent(e, t, state, record, start, result, finish);
    else throw new Error(`Unknown agent ${name}`);
  });
  for (const [key, value] of results) {
    const call = byId.get(key);
    if (call) Object.assign(call, value);
  }
  const cleaned: TrialRecord = clean(record);
  for (const call of cleaned.calls) call.output = head(call.output, OUTPUT);
  return cleaned;
}

// Where a stream sends one message in pieces: Grok's `text` events between two of its tool events,
// and Antigravity's `text_delta` of one conversation between two of its tool steps. A tool event ends
// the message open before it. Claude Code and Codex send each message whole.
export type Piece = { message: string; tool: boolean; text: string; set: (text: string) => void };

export function piece(agent: string, event: Data, root: { id: unknown }): Piece | null {
  const none = () => {};
  if (agent === "grok") {
    if (event.type === "tool_call" || event.type === "tool_call_update") return { message: "", tool: true, text: "", set: none };
    if (event.type === "text" && typeof event.data === "string") return { message: "", tool: false, text: event.data, set: (text) => (event.data = text) };
    return null;
  }
  if (agent !== "antigravity") return null;
  if (event.event === "init") root.id = event.conversation_id ?? null;
  const step = event.step_update;
  if (event.event !== "step_update" || !isObject(step)) return null;
  const conversation = step.conversation_id ?? null;
  const message = conversation === null || conversation === (root.id ?? null) ? "" : JSON.stringify(conversation);
  if (step.step_type === "tool") return { message, tool: true, text: "", set: none };
  if (step.step_type === "agent_response" && typeof step.text_delta === "string") return { message, tool: false, text: step.text_delta, set: (text) => (step.text_delta = text) };
  return null;
}

// The lines of a stream with each message sent in pieces carried whole by its first piece, the other
// pieces empty: same lines in the same order, and parseLines reads the same record from them. `root`
// is the main conversation as it stands before the first of `lines`.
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
    const found = e ? piece(name, e, root) : null;
    if (found?.tool) close(found.message);
    else if (found) open.set(found.message, [...(open.get(found.message) ?? []), [n, found]]);
  });
  for (const message of [...open.keys()]) close(message);
  return out;
}

// A call's output as the record keeps it until it is redacted: enough past the cut for a value that
// straddles it to be seen whole.
const bounded = (text: string) => head(text, OUTPUT + SCAN);

function claudeEvent(event: Data, t: number | null, record: TrialRecord, start: Start, finish: Finish): void {
  if (event.type === "system" && event.subtype === "init" && Array.isArray(event.plugins)) {
    record.plugins = event.plugins.filter(isObject).map((p: Data) => ({ name: p.name ?? null, path: p.path ?? null, source: p.source ?? null }));
  }
  const blocks = isObject(event.message) && Array.isArray(event.message.content) ? event.message.content : [];
  for (const block of blocks.filter(isObject)) {
    if (block.type === "tool_use") start(block.id, String(block.name), block.input ?? {}, t);
    if (block.type === "tool_result") finish(block.tool_use_id, { output: bounded(content(block.content)), error: Boolean(block.is_error), t_end: t, done: true });
  }
  if (event.type === "result") {
    Object.assign(record, { answer: event.result ?? "", cost_usd: event.total_cost_usd ?? null, usage: event.usage ?? {}, session_ok: !event.is_error });
  }
}

function codexEvent(event: Data, t: number | null, record: TrialRecord, start: Start, finish: Finish): void {
  const kind = event.type;
  const item: Data = isObject(event.item) ? event.item : {};
  const what = item.type;
  const step = kind === "item.started" || kind === "item.completed";
  if (what === "command_execution" && step) {
    start(item.id, "command_execution", { command: item.command ?? "" }, t);
    if (kind === "item.completed") {
      const code = item.exit_code ?? null;
      finish(item.id, { output: bounded(item.aggregated_output || ""), exit_code: code, error: code !== 0 && code !== 1, t_end: t, done: true });
    }
  } else if (what && !CODEX_TALK.includes(what) && step) {
    // Every other tool Codex uses (file_change, mcp_tool_call, web_search...) is a call too.
    const { id, type, status, ...args } = item;
    start(id, String(what), args, t);
    if (kind === "item.completed") finish(id, { output: "", error: status === "failed", t_end: t, done: true });
  }
  if (kind === "item.completed" && what === "agent_message") record.answer = item.text ?? null;
  if (kind === "turn.completed") Object.assign(record, { usage: event.usage ?? {}, session_ok: true });
}

function addUsage(record: TrialRecord, usage: unknown): void {
  if (isObject(usage)) for (const [key, value] of Object.entries(usage)) if (typeof value === "number") record.usage[key] = (record.usage[key] ?? 0) + value;
}

function grokEvent(event: Data, t: number | null, record: TrialRecord, start: Start, call: (key: unknown) => Call | undefined,
  result: (key: unknown) => Result | undefined, finish: Finish): void {
  const kind = event.type;
  const key = event.toolCallId;
  if (kind === "text" && typeof event.data === "string") record.answer += event.data;
  if (kind === "usage") addUsage(record, event.usage);
  if (kind === "end") record.session_ok = event.stopReason === "end_turn";
  if (kind === "tool_call" || kind === "tool_call_update") record.answer = "";
  if (kind === "tool_call") start(key, String(event.toolName || (event.title ?? "")), event.rawInput ?? {}, t);
  if (kind !== "tool_call_update" || result(key)?.done) return;
  // Output may arrive before the end: only a final status completes the call.
  const raw = event.rawOutput;
  let output = isObject(raw) ? raw.stdout : raw;
  if (Array.isArray(output) && output.every((b) => Number.isInteger(b) && b >= 0 && b < 256)) output = Buffer.from(output).toString("utf8");
  const text = content(output) || content(event.content);
  const final = event.status === "completed" || event.status === "failed";
  if (!text && !final) return;
  const previous = result(key);
  const value: Result = { output: bounded(text || previous?.output || ""), error: event.status === "failed", t_end: t, done: final };
  if (final && SHELL.includes(String(call(key)?.tool ?? "").toLowerCase())) {
    // A shell's exit code counts only with its final status. Kept like Codex's: 1 is no error.
    const code = isObject(raw) ? (raw.exit_code ?? null) : null;
    Object.assign(value, { exit_code: code, error: value.error || (code !== 0 && code !== 1) });
  }
  finish(key, value);
}

// One line of `agy --output-format stream-json`: `init` names the conversation and the model, each
// `step_update` is a step of the agent's turn (a tool call, or text in `text_delta`) and `result`
// ends the session. A step is keyed by its conversation and index; only the main conversation's text
// is the answer.
function antigravityEvent(event: Data, t: number | null, state: { root: unknown }, record: TrialRecord, start: Start,
  result: (key: unknown) => Result | undefined, finish: Finish): void {
  if (event.event === "init") {
    state.root = event.conversation_id ?? null;
    if (typeof event.init?.model === "string") record.model = event.init.model;
    return;
  }
  if (event.event === "result") {
    const outcome: Data = isObject(event.result) ? event.result : {};
    if (typeof outcome.response === "string") record.answer = outcome.response;
    if (isObject(outcome.usage)) record.usage = outcome.usage; // the session's total
    record.session_ok = outcome.status === "SUCCESS";
    return;
  }
  const step = event.step_update;
  if (event.event !== "step_update" || !isObject(step)) return;
  const conversation = step.conversation_id ?? null;
  const main = conversation === null || conversation === (state.root ?? null);
  if (step.state === "DONE") addUsage(record, step.usage);
  if (step.step_type === "agent_response" && main && typeof step.text_delta === "string") record.answer += step.text_delta;
  if (step.step_type !== "tool") return;
  if (main) record.answer = ""; // only the text after the last tool call is the answer
  const info: Data = isObject(step.tool_info) ? step.tool_info : {};
  const tool = String(step.tool_name || info.name || "");
  const shell = SHELL.includes(tool.toLowerCase());
  let args: unknown = isObject(info.parameters) ? info.parameters : {};
  if (shell && isObject(args) && typeof args.CommandLine === "string") args = { command: args.CommandLine };
  const key = [conversation, step.step_index ?? null];
  start(key, tool, args, t);
  if ((step.state !== "DONE" && step.state !== "ERROR") || result(key)?.done) return;
  const error = isObject(info.error) ? info.error : null;
  const output = content(info.output) || (error ? String(error.message || "") : "");
  const value: Result = { output: bounded(output), error: step.state === "ERROR" || error !== null, t_end: t, done: true };
  if (shell) {
    const code = EXIT_CODE.exec(output);
    value.exit_code = code ? Number(code[1]) : null;
    value.error ||= code !== null && Number(code[1]) !== 0 && Number(code[1]) !== 1;
  }
  finish(key, value);
}

// [record, files] of a finished trial: its parsed stream, which must show the session reached its
// end, and the listing of its working folder. Null when either is missing or unreadable.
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
  grep: "grep", glob: "grep", grep_search: "grep", find_by_name: "grep", list_dir: "list",
  ...Object.fromEntries(READ_TOOLS.map((name) => [name, "read"])),
};
// Executables at command boundaries, so a search term like "cat" stays a search.
const BOUNDARY = String.raw`(?:^|[;&|(]\s*|\n\s*)(?:(?:command|env)\s+)?(?:/[\w./-]*/)?`;
const OBSIDIAN = /\bobsidian\b["']?(?:\s+vault=(?:"[^"]*"|'[^']*'|\S+))?\s+(?:search|backlinks|links|tags?|read|files)\b/i;
const QMD = /(?:[\w./-]*qmd|\$\{?\w+\}?)["']?\s+(query|vsearch|search|get)\b/i;
const GREP = new RegExp(BOUNDARY + String.raw`(?:grep|rg|ag|git\s+grep)\b|\bfind\b[^;&|]*\s-i?name\b`);
const READ = new RegExp(BOUNDARY + String.raw`(?:cat|head|tail|less|bat|nl|sed\s+-n)\b`);
const LIST = new RegExp(BOUNDARY + String.raw`(?:ls|tree)\b`);

// What a call was: a skill load (the skill tool, or a read of a skill's file), a search, a read, a
// listing, or other.
export function classify(call: Call): string {
  const tool = call.tool.toLowerCase();
  if (tool === "skill" || readPaths(call).some((path) => SKILL_FILE.test(path))) return "skill";
  if (Object.hasOwn(NATIVE, tool)) return NATIVE[tool];
  if (!SHELL.includes(tool)) return "other";
  const cmd = unwrap(call.input).trim();
  if (OBSIDIAN.test(cmd)) return "obsidian";
  const match = QMD.exec(cmd);
  if (match) return ({ search: "qmd_search", get: "qmd_get" } as Data)[match[1].toLowerCase()] ?? "qmd_query";
  if (GREP.test(cmd)) return "grep";
  if (READ.test(cmd)) return "read";
  if (LIST.test(cmd)) return "list";
  return "other";
}

export const READ_KEYS = ["file_path", "path", "target_file", "Path", "AbsolutePath", "TargetFile", "file"]; // the path argument of a read tool
const READ_PROGRAMS = ["cat", "head", "tail", "less", "more", "bat", "nl", "sed"];
const VALUED: Record<string, string[]> = { head: ["-n", "-c"], tail: ["-n", "-c"], sed: ["-e", "-f", "-l"], nl: ["-b", "-d", "-f", "-h", "-i", "-n", "-s", "-v", "-w"] };

// The files a shell line hands to a program that prints one (cat, head, sed...), as that program's
// own operands: options and their values, sed's script, redirection targets and comments are no
// file read, and a path after `cd <folder>` is taken from there. A here-document's text is no command.
export function shellReads(line: string): string[] {
  let words: string[];
  try {
    words = shellWords(line, true);
  } catch {
    return [];
  }
  const found: string[] = [];
  let folder: string | null = null;
  let heredoc = false;
  let command: string[] = [];
  const flush = () => {
    while (command.length && (/^\w+=/.test(command[0]) || command[0] === "command" || command[0] === "env")) command.shift();
    const program = basename(command[0] ?? "");
    if (program === "cd" && command.length === 2) folder = expandUser(command[1]);
    for (const word of READ_PROGRAMS.includes(program) ? operands(program, command) : []) {
      const path = expandUser(word);
      found.push(path.startsWith("/") || !folder ? path : join(folder, path));
    }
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
  return found;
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
  return SHELL.includes(tool) ? shellReads(unwrap(call.input)) : [];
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

// A call that completed without an error. A started call with no result read nothing; a shell read
// that exits 1 found no file.
export function succeeded(call: Call): boolean {
  return call.done === true && !call.error && (call.exit_code === undefined || call.exit_code === null || call.exit_code === 0);
}

// A file written whole or not at all: staged beside the target (mode 0600) and renamed over it, so
// resume never mistakes half a write for completion.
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
  return parsePy(readFileSync(path, "utf8"));
}

export function artifact(base: string, suffix: string): string {
  return base + suffix;
}

export const SECRET_KEY = /(?:password|passwd|passphrase|(?<![a-z])pass|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?|authorization|auth|cookies?)(?:[_-]?(?:key|value))?$/i;

const empty = (value: unknown) => value === null || value === undefined || value === ""
  || (Array.isArray(value) && value.length === 0) || (isObject(value) && Object.keys(value).length === 0);

// `value` with credentials redacted in every string it holds, keys included, and masked whole where it
// is a non-empty value under a key named like a credential (`password`, `api_key`, `cookies`) or beside
// a name or key that names one (`{"name": "DB_PASSWORD", "value": ...}`).
export function clean(value: any): any {
  if (typeof value === "string") return redact(value, false);
  if (Array.isArray(value)) return value.map(clean);
  if (!isObject(value)) return value;
  const entries = Object.entries(value);
  const pair = entries.some(([key, item]) => /^(?:name|key)$/i.test(key) && typeof item === "string" && SECRET_KEY.test(item.trim()));
  return Object.fromEntries(entries.map(([key, item]) => [redact(key, false),
    !empty(item) && typeof item !== "boolean" && (SECRET_KEY.test(key) || (pair && /^value$/i.test(key))) ? MARK : clean(item)]));
}

// Rewrite a captured file with its credentials redacted: a JSON file, and each JSON line of a
// stream, keeps its structure; any other text is redacted as it is.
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
