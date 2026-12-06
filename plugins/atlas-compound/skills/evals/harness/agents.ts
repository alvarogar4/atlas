// Translate each CLI's stream into calls in start order, keeping result text for scoring.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { expandUser, GIT_PLACE } from "../../setup/tools/config.ts";
import { parsePy } from "../../setup/tools/pyjson.ts";
import { head, MARK, redact, SCAN } from "../../setup/tools/redact.ts";
import { joinPure, realpath } from "./paths.ts";
import { Lexer, shlexSplit } from "./shlex.ts";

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
// These load a plugin's skills and nothing else of it. Antigravity may also load the plugin from its
// workspace `.agents/plugins` folder, but its stream lists no plugins: a read of SKILL.md is the evidence.
export const SKILLS_ONLY = ["codex", "grok", "antigravity"];
const CODEX_TALK = ["agent_message", "reasoning", "error", "todo_list"]; // stream items that are no tool call
export const SHELL = ["bash", "command_execution", "run_terminal_command", "run_command"];
export const READ_TOOLS = ["read", "read_file", "view_file"];
// The first harness named the Claude Code agent after its model; `agy` is Antigravity's CLI.
const ALIASES: Record<string, string> = { opus: "claude", agy: "antigravity" };
export const DEFAULT_MODEL: Record<string, string> = { claude: "opus" };
const EXIT_CODE = /^Command exited with code (-?\d+)\b/; // how Antigravity's run_command output starts
export const HARNESS = "atlas-compound-evals/2";
// The statuses a trial's marker may end with. Resume and scoring read the same list: a marker with
// any other status is pending, never a result.
export const TERMINAL = ["ok", "error", "timeout", "quota", "skipped"];
// No trial, smoke check, judge or native eval gets a telemetry switch: these variables of Claude Code
// and Grok, and every OTEL_* variable (Codex and Grok read them too), never reach an agent, and
// Claude Code's run settings set its exporters to `none`. Antigravity runs on your own home and
// settings, and the harness only keeps these variables from it (reference/harness.md).
export const TELEMETRY = ["CLAUDE_CODE_ENABLE_TELEMETRY", "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA", "ENABLE_ENHANCED_TELEMETRY_BETA",
  "ENABLE_BETA_TRACING_DETAILED", "BETA_TRACING_ENDPOINT", "GROK_EXTERNAL_OTEL", "GROK_TELEMETRY_TRACE_UPLOAD"];
export const TELEMETRY_OFF = { OTEL_METRICS_EXPORTER: "none", OTEL_LOGS_EXPORTER: "none", OTEL_TRACES_EXPORTER: "none" };
const OUTPUT = 20000; // characters of a call's output a record keeps

export const isObject = (value: unknown): value is Data => typeof value === "object" && value !== null && !Array.isArray(value);
const own = <T>(table: Record<string, T>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);

export function canonical(agent: string): string {
  return own(ALIASES, agent) ?? agent;
}

export function now(): string {
  return new Date().toISOString().slice(0, 19) + "Z";
}

// The parts of a `now()` stamp, read as Python's strptime reads "%Y-%m-%dT%H:%M:%SZ".
const STAMP = /^(\d{4})-(1[0-2]|0[1-9]|[1-9])-(3[01]|[12]\d|0[1-9]|[1-9]| [1-9])T(2[0-3]|[01]\d|\d):([0-5]\d|\d):(6[01]|[0-5]\d|\d)Z$/;

// The id a summary of a private or mixed run is filed under: `<date>-<time>-private-<8 random hex
// digits>`, from the run's start (`now()` form) and never from its folder's name. Made once and kept
// in the run's manifest (`public_id`), so a resume or a new scoring files the same id.
export function publicId(started?: string | null): string {
  let parts: string[];
  if (started) {
    const match = STAMP.exec(started);
    if (!match) throw new Error(`time data '${started}' does not match format '%Y-%m-%dT%H:%M:%SZ'`);
    parts = match.slice(1).map((part) => part.trim().padStart(2, "0"));
  } else {
    const stamp = now();
    parts = [stamp.slice(0, 4), stamp.slice(5, 7), stamp.slice(8, 10), stamp.slice(11, 13), stamp.slice(14, 16), stamp.slice(17, 19)];
  }
  const [year, month, day, hour, minute, second] = parts;
  return `${year}-${month}-${day}-${hour}${minute}${second}-private-${randomBytes(4).toString("hex")}`;
}

// What an agent under test inherits: your environment without any Atlas key (they would name your
// folders or log the run) and without the variables that point git at another repository, plus the
// run's own config file and the variables the suite states, less any telemetry switch.
export function agentEnv(config: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("ATLAS_") && !GIT_PLACE.includes(key)) env[key] = value;
  }
  env.ATLAS_CONFIG = config;
  Object.assign(env, extra);
  for (const key of Object.keys(env)) {
    if (key.startsWith("OTEL_") || key.startsWith("ANT_OTEL_") || TELEMETRY.includes(key)) delete env[key]; // the suite's own variables included
  }
  return env;
}

// What a judge inherits of your environment: where it finds its sign-in and the network, nothing
// that changes where the evidence goes (ANTHROPIC_BASE_URL, OPENAI_BASE_URL, a cloud provider
// switch) or what the judge reads besides it.
export const JUDGE_ENV = ["HOME", "USER", "LOGNAME", "PATH", "SHELL", "TERM", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy",
  "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"];
// Each judge gets its own provider's sign-in variables and no other's.
export const JUDGE_KEYS: Record<string, string[]> = {
  codex: ["OPENAI_API_KEY"], sonnet: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"],
};

// One judge's environment: JUDGE_ENV and its JUDGE_KEYS from yours, and the run's own empty config,
// no other variable.
export function judgeEnv(config: string, judge: string): Record<string, string> {
  const keys = own(JUDGE_KEYS, judge);
  if (!keys) throw new Error(`Unknown judge ${judge}`);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && (JUDGE_ENV.includes(key) || keys.includes(key))) env[key] = value;
  }
  env.ATLAS_CONFIG = config;
  return env;
}

// Settings for one Claude run: every installed id of the plugin under test, and any other plugin the
// run must not load, switched off; no memory carried from one trial to the next; the telemetry
// exporters off.
export function claudeSettings(ids: Iterable<string>): string {
  const enabledPlugins = Object.fromEntries([...ids].map((id) => [id, false]));
  return JSON.stringify({ enabledPlugins, autoMemoryEnabled: false, env: TELEMETRY_OFF });
}

// What the CLI itself says about the plugins it loaded (Claude Code lists them, with their folders,
// in its first stream event): true when the plugin under test comes from the version's folder and
// from nowhere else, false when another copy or a switched-off plugin is loaded, null when the
// stream does not say.
export function isolation(agent: string, record: Data, plugin: string, folder: string | null,
  off: Iterable<string>): boolean | null {
  const listed = record.plugins;
  if (canonical(agent) !== "claude" || listed === null || listed === undefined) return null;
  const switched = new Set(off);
  if (listed.some((p: Data) => switched.has(p.source))) return false;
  const mine = listed.filter((p: Data) => p.name === plugin);
  if (folder === null) return mine.length === 0;
  return mine.length === 1 && realpath(String(mine[0].path)) === realpath(folder);
}

export function command(agent: string, prompt: string, cwd: string, pluginDir: string | null = null,
  workspace: string | null = null, model: string | null = null, settings = "{}"): string[] {
  const name = canonical(agent);
  if (name === "claude") {
    const argv = ["claude", "-p", prompt, "--model", model || DEFAULT_MODEL.claude];
    if (pluginDir) argv.push("--plugin-dir", pluginDir);
    argv.push("--settings", settings);
    if (workspace) argv.push("--add-dir", workspace);
    return [...argv, "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions",
      "--no-session-persistence"];
  }
  if (name === "codex") {
    return ["codex", "exec", "--json", "-s", "danger-full-access", "--skip-git-repo-check", ...(model ? ["-m", model] : []), prompt];
  }
  if (name === "grok") {
    return ["grok", "-p", prompt, "--output-format", "streaming-json", "--always-approve", "--no-memory",
      ...(model ? ["-m", model] : []), "--cwd", cwd];
  }
  if (name === "antigravity") {
    // Its default mode, request-review: `--mode auto` is not open to every account, and `--mode`
    // takes no `request-review`. With stdin closed, simple commands run without asking. The
    // workspace is the working folder (workspace_copies).
    return ["agy", "-p", prompt, "--output-format", "stream-json", ...(model ? ["--model", model] : [])];
  }
  throw new Error(`Unknown agent ${name}`);
}

export function unwrap(cmd: string): string {
  let parts: string[];
  try {
    parts = shlexSplit(cmd);
  } catch {
    return cmd;
  }
  // Codex wraps a command as `<shell> -lc '...'` or `<shell> -c '...'`.
  if (parts.length === 3 && ["bash", "zsh", "sh"].includes(basename(parts[0])) && ["-c", "-lc"].includes(parts[1])) return parts[2];
  return cmd;
}

export function content(value: unknown): string {
  if (Array.isArray(value)) return value.map(content).join("\n");
  if (isObject(value)) return content("text" in value ? value.text : (value.content ?? ""));
  return typeof value === "string" ? value : "";
}

const dumps = (value: unknown): string => JSON.stringify(value) ?? "null";

// Python's str.splitlines(): every line break it knows, no empty last line.
export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

type Result = { output: string; error: boolean; t_end: number | null; done: boolean; exit_code?: number | null };
type State = { root?: unknown };
type Start = (key: unknown, tool: string, args: unknown, t: number | null) => void;

// A trial's stream, read from its files: the stream as text (a byte that is not UTF-8 replaced,
// line ends as Python's text mode reads them) and the arrival times, one per line.
export function parse(agent: string, jsonlPath: string, timesPath: string): TrialRecord {
  const text = new TextDecoder().decode(readFileSync(jsonlPath)).replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const offsets = existsSync(timesPath) ? splitLines(readFileSync(timesPath, "utf8")) : [];
  return parseLines(agent, lines, offsets);
}

// The record of one stream: its answer, its calls in start order with their results, usage and
// cost. Every string of it, keys included, is redacted once the stream is put together (a Grok byte
// list decoded, text deltas joined), so the record is safe to write or show as it is.
export function parseLines(agent: string, lines: string[], offsets: string[]): TrialRecord {
  const name = canonical(agent);
  const record: TrialRecord = { agent: name, answer: "", calls: [], usage: {}, cost_usd: null, session_ok: false, model: null, plugins: null };
  const byId = new Map<string, Call>();
  const results = new Map<string, Result>();
  const state: State = {};
  const keyOf = (key: unknown) => dumps(key);
  const start: Start = (key, tool, args, t) => {
    if (byId.has(keyOf(key))) return;
    const value = isObject(args) && "command" in args && typeof args.command === "string" ? unwrap(args.command) : dumps(args);
    const call: Call = { i: byId.size + 1, t, t_end: null, tool, input: value, output: "", error: false, done: false };
    byId.set(keyOf(key), call);
    record.calls.push(call);
  };
  const result = (key: unknown) => results.get(keyOf(key));
  const finish = (key: unknown, value: Result) => results.set(keyOf(key), value);
  for (let n = 0; n < Math.max(lines.length, offsets.length); n++) {
    let event: unknown;
    try {
      event = parsePy(lines[n] ?? "");
    } catch {
      continue;
    }
    if (!isObject(event)) continue;
    const stamp = offsets[n];
    const t = stamp ? Number(stamp) : null;
    const kind = event.type;
    if (typeof event.model === "string" && !record.model) record.model = event.model;
    if (name === "claude") claudeEvent(event, t, record, start, finish);
    else if (name === "codex") codexEvent(event, t, record, start, finish);
    else if (name === "grok") {
      if (kind === "tool_call" || kind === "tool_call_update") {
        record.answer = "";
        const key = event.toolCallId;
        if (kind === "tool_call") start(key, String(event.toolName || (event.title ?? "")), event.rawInput ?? {}, t);
        else if (!result(key)?.done) grokUpdate(event, t, byId.get(keyOf(key)), result(key), (value) => finish(key, value));
      }
      if (kind === "text" && typeof event.data === "string") record.answer += event.data;
      if (kind === "usage" && isObject(event.usage)) {
        for (const [key, value] of Object.entries(event.usage)) {
          if (typeof value === "number") record.usage[key] = (record.usage[key] ?? 0) + value;
        }
      }
      if (kind === "end") record.session_ok = event.stopReason === "end_turn";
    } else if (name === "antigravity") antigravityEvent(event, t, state, record, start, result, finish);
    else throw new Error(`Unknown agent ${name}`);
  }
  for (const [key, value] of results) {
    const call = byId.get(key);
    if (call) Object.assign(call, value);
  }
  const cleaned: TrialRecord = clean(record);
  for (const call of cleaned.calls) call.output = head(call.output, OUTPUT);
  return cleaned;
}

// Where a stream sends one message in pieces, as parseLines joins them: Grok's `text` events
// between two of its tool events, and Antigravity's `text_delta` of one conversation between two
// of its tool steps (the main conversation's under one key, as the answer takes them). A tool
// event ends the message open before it. Claude Code and Codex send each message whole.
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
  const message = conversation === null || conversation === (root.id ?? null) ? "" : dumps(conversation);
  if (step.step_type === "tool") return { message, tool: true, text: "", set: none };
  if (step.step_type === "agent_response" && typeof step.text_delta === "string") return { message, tool: false, text: step.text_delta, set: (text) => (step.text_delta = text) };
  return null;
}

// The lines of a stream with each message sent in pieces carried whole by its first piece, the
// other pieces empty, where the joined text redacts differently from its pieces one by one. Same
// lines in the same order, and parseLines reads the same record from them. Null when no message
// needs it. `root` is the main conversation as it stands before the first of `lines` (piece() reads
// and sets it), for lines taken from the middle of a stream.
export function wholeMessages(agent: string, lines: string[], root: { id: unknown } = { id: null }): string[] | null {
  const name = canonical(agent);
  const events = lines.map((line) => {
    try {
      const event: unknown = parsePy(line);
      return isObject(event) ? event : null;
    } catch {
      return null;
    }
  });
  const open = new Map<string, [number, Piece][]>();
  const messages: [number, Piece][][] = [];
  const close = (message: string) => {
    const pieces = open.get(message) ?? [];
    if (pieces.length > 1) messages.push(pieces);
    open.delete(message);
  };
  events.forEach((event, n) => {
    const found = event ? piece(name, event, root) : null;
    if (!found) return;
    if (found.tool) close(found.message);
    else if (open.has(found.message)) open.get(found.message)?.push([n, found]);
    else open.set(found.message, [[n, found]]);
  });
  for (const message of [...open.keys()]) close(message);
  const out = [...lines];
  for (const pieces of messages) {
    const texts = pieces.map(([, p]) => p.text);
    const whole = texts.join("");
    if (redact(whole, false) === texts.map((text) => redact(text, false)).join("")) continue;
    pieces.forEach(([n, p], i) => {
      p.set(i === 0 ? whole : "");
      out[n] = JSON.stringify(events[n]);
    });
  }
  return out.some((line, n) => line !== lines[n]) ? out : null;
}

// A call's output as the record keeps it until it is redacted: enough past the cut for a value that
// straddles it to be seen whole.
const bounded = (text: string) => head(text, OUTPUT + SCAN);

function claudeEvent(event: Data, t: number | null, record: TrialRecord, start: Start, finish: (key: unknown, value: Result) => void): void {
  if (event.type === "system" && event.subtype === "init" && Array.isArray(event.plugins)) {
    // Claude Code names every plugin it loaded and the folder it came from.
    record.plugins = event.plugins.filter(isObject).map((p: Data) => ({ name: p.name ?? null, path: p.path ?? null, source: p.source ?? null }));
  }
  const message = event.message;
  const blocks = isObject(message) && Array.isArray(message.content) ? message.content : [];
  for (const block of blocks) {
    if (!isObject(block)) continue;
    if (block.type === "tool_use") start(block.id, String(block.name), "input" in block ? block.input : {}, t);
    if (block.type === "tool_result") {
      finish(block.tool_use_id, { output: bounded(content(block.content)), error: Boolean(block.is_error), t_end: t, done: true });
    }
  }
  if (event.type === "result") {
    Object.assign(record, { answer: "result" in event ? event.result : "", cost_usd: event.total_cost_usd ?? null,
      usage: "usage" in event ? event.usage : {}, session_ok: !event.is_error });
  }
}

function codexEvent(event: Data, t: number | null, record: TrialRecord, start: Start, finish: (key: unknown, value: Result) => void): void {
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
  } else if (what !== undefined && what !== null && !CODEX_TALK.includes(what) && step) {
    // Every other tool Codex uses (file_change, mcp_tool_call, web_search...) is a call too.
    const args = Object.fromEntries(Object.entries(item).filter(([key]) => !["id", "type", "status"].includes(key)));
    start(item.id, String(what), args, t);
    if (kind === "item.completed") finish(item.id, { output: "", error: item.status === "failed", t_end: t, done: true });
  }
  if (kind === "item.completed" && what === "agent_message") record.answer = item.text ?? null;
  if (kind === "turn.completed") Object.assign(record, { usage: "usage" in event ? event.usage : {}, session_ok: true });
}

// One update of a Grok call that has not reached its final status.
function grokUpdate(event: Data, t: number | null, call: Call | undefined, previous: Result | undefined, save: (value: Result) => void): void {
  const raw = event.rawOutput;
  let output = isObject(raw) ? raw.stdout : raw;
  if (Array.isArray(output) && output.every((b) => Number.isInteger(b) && b >= 0 && b < 256)) {
    output = new TextDecoder().decode(new Uint8Array(output));
  }
  const text = content(output) || content(event.content);
  const final = event.status === "completed" || event.status === "failed";
  if (!text && !final) return;
  // Output may arrive before the end: only a final status completes the call.
  const value: Result = { output: bounded(text || previous?.output || ""), error: event.status === "failed", t_end: t, done: Boolean(previous?.done) || final };
  if (final && SHELL.includes(String(call?.tool ?? "").toLowerCase())) {
    // A shell's exit code counts only with its final status (an update in progress says 0).
    // Kept like Codex's: 1 is no error, but no read either; none at all is an error.
    const code = isObject(raw) ? (raw.exit_code ?? null) : null;
    Object.assign(value, { exit_code: code, error: value.error || (code !== 0 && code !== 1) });
  }
  save(value);
}

// One line of `agy --output-format stream-json`: `init` names the conversation and the model, each
// `step_update` is a step of the agent's turn (a tool call, or text in `text_delta`) and `result`
// ends the session. A step is keyed by its conversation and index, so a subagent's steps never
// merge with the main ones; only the main conversation's text is the answer.
function antigravityEvent(event: Data, t: number | null, state: State, record: TrialRecord, start: Start,
  result: (key: unknown) => Result | undefined, finish: (key: unknown, value: Result) => void): void {
  const kind = event.event;
  if (kind === "init") {
    const init: Data = isObject(event.init) ? event.init : {};
    state.root = event.conversation_id ?? null;
    if (typeof init.model === "string") record.model = init.model;
    return;
  }
  if (kind === "result") {
    const outcome: Data = isObject(event.result) ? event.result : {};
    if (typeof outcome.response === "string") record.answer = outcome.response;
    if (isObject(outcome.usage)) record.usage = outcome.usage; // the session's total: the sum of its steps' usage
    record.session_ok = outcome.status === "SUCCESS";
    return;
  }
  const step = event.step_update;
  if (kind !== "step_update" || !isObject(step)) return;
  const conversation = step.conversation_id ?? null;
  const main = conversation === null || conversation === (state.root ?? null);
  if (step.state === "DONE" && isObject(step.usage)) {
    for (const [name, value] of Object.entries(step.usage)) {
      if (typeof value === "number") record.usage[name] = (record.usage[name] ?? 0) + value;
    }
  }
  if (step.step_type === "agent_response" && main && typeof step.text_delta === "string") record.answer += step.text_delta;
  if (step.step_type !== "tool") return;
  if (main) record.answer = ""; // only the text after the last tool call is the answer
  const info: Data = isObject(step.tool_info) ? step.tool_info : {};
  const tool = String(step.tool_name || info.name || "");
  let args: unknown = isObject(info.parameters) ? info.parameters : {};
  if (SHELL.includes(tool.toLowerCase()) && isObject(args) && typeof args.CommandLine === "string") args = { command: args.CommandLine };
  const key = [conversation, step.step_index ?? null];
  start(key, tool, args, t);
  if ((step.state !== "DONE" && step.state !== "ERROR") || result(key)?.done) return;
  const error = isObject(info.error) ? info.error : null;
  const output = content(info.output) || (error ? String(error.message || "") : "");
  const value: Result = { output: bounded(output), error: step.state === "ERROR" || error !== null, t_end: t, done: true };
  if (SHELL.includes(tool.toLowerCase())) {
    // Kept like Codex's: 1 is no error, but no read either.
    const code = EXIT_CODE.exec(output);
    value.exit_code = code ? Number(code[1]) : null;
    value.error ||= code !== null && Number(code[1]) !== 0 && Number(code[1]) !== 1;
  }
  finish(key, value);
}

// [record, files] of a finished trial: its parsed stream, which must show the session reached its
// end, and the listing of its working folder. Null when either is missing or unreadable: a trial
// without them has no result, whatever its marker says.
export function evidence(base: string): [TrialRecord, string[]] | null {
  let record: any;
  let files: any;
  try {
    record = loadJson(artifact(base, ".record.json"));
    files = loadJson(artifact(base, ".files.json"));
  } catch {
    return null;
  }
  const sound = isObject(record) && typeof record.answer === "string" && Array.isArray(record.calls)
    && record.session_ok === true && Array.isArray(files);
  return sound ? [record, files] : null;
}

// A read of a skill's file: SKILL.md, or a page under a `skills/` folder.
const SKILL_FILE = /(?:^|\/)SKILL\.md$|(?:^|[^\p{L}\p{N}_])skills\/[^"\s]+\.md$/u;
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

// What a call was, for the counts and the steps: a skill load (the skill tool, or a read of a skill's
// file: listing or searching one is no load), a search, a read, a listing, or other.
export function classify(call: Call): string {
  const tool = call.tool.toLowerCase();
  if (tool === "skill" || readPaths(call).some((path) => SKILL_FILE.test(path))) return "skill";
  const native = own(NATIVE, tool);
  if (native) return native;
  if (!SHELL.includes(tool)) return "other";
  const cmd = unwrap(call.input).trim();
  if (OBSIDIAN.test(cmd)) return "obsidian";
  const match = QMD.exec(cmd);
  if (match) return own({ search: "qmd_search", get: "qmd_get" }, match[1].toLowerCase()) ?? "qmd_query";
  if (GREP.test(cmd)) return "grep";
  if (READ.test(cmd)) return "read";
  if (LIST.test(cmd)) return "list";
  return "other";
}

export const READ_KEYS = ["file_path", "path", "target_file", "Path", "AbsolutePath", "TargetFile", "file"]; // the path argument of a read tool
const READ_PROGRAMS = ["cat", "head", "tail", "less", "more", "bat", "nl", "sed"];
const VALUED: Record<string, string[]> = {
  head: ["-n", "-c"], tail: ["-n", "-c"], sed: ["-l"], nl: ["-b", "-d", "-f", "-h", "-i", "-n", "-s", "-v", "-w"],
};
const SED_SCRIPT = ["-e", "-f", "--expression", "--file"];
const ASSIGNMENT = /^[A-Za-z_][\p{L}\p{N}_]*=[^\n]*$/u;
const SEPARATOR = new Set("();|&\n");

// The files a shell line hands to a program that prints one (cat, head, sed...), as that program's
// own operands: the line is split as the shell splits it, so a comment, an option's value, sed's
// script, a quoted program text of another command, an output redirection's target, a here-string
// and a here-document are no file read. A path after `cd <folder>` earlier in the line is taken from
// there. Only a command that ran counts: none after `||`, and one after `&&` only when the line
// exited 0 or reports no status (`ran`), its list is the line's last and holds no `||`. Everything
// after a here-document's first line is its text.
export function shellReads(line: string, ran = false): string[] {
  let words: string[];
  try {
    words = new Lexer(line, { punctuation: "();<>|&\n", whitespace: " \t\r", commenters: "#" }).tokens();
  } catch {
    return [];
  }
  const found: string[] = [];
  let folder: string | null = null;
  const flush = (command: string[]) => {
    while ((command.length && ASSIGNMENT.test(command[0])) || command[0] === "command" || command[0] === "env") command.shift();
    if (!command.length) return;
    const program = basename(command[0]);
    if (program === "cd" && command.length === 2) folder = command[1];
    if (!READ_PROGRAMS.includes(program)) return;
    for (const word of operands(program, command)) {
      const path = expandUser(word);
      found.push(path.startsWith("/") || !folder ? path : joinPure(expandUser(folder), path));
    }
  };
  // Each command with what stands before it in its list (the commands up to a `;`, a line break or a
  // lone `&`): an `||` before it (it may not have run), an `&&` before it (it ran when the line
  // exited 0, its list is the last one and holds no `||`).
  const commands: [string[], boolean, boolean, number][] = [];
  const guessed = new Set<number>();
  let command: string[] = [];
  let either = false;
  let both = false;
  let lists = 0;
  let heredoc = false;
  let ended = true;
  for (const word of words) {
    if (word && [...word].every((c) => SEPARATOR.has(c))) {
      commands.push([command, either, both, lists]);
      command = [];
      if (word.includes("||")) {
        either = true;
        guessed.add(lists); // the line's status no longer says that a command after an `&&` ran
      }
      both ||= word.includes("&&");
      if (/[;\n]/.test(word) || word.replaceAll("&&", "").includes("&")) {
        if (heredoc && word.includes("\n")) {
          ended = false;
          break; // the rest is a here-document's text
        }
        [either, both, lists] = [false, false, lists + 1];
      }
    } else {
      heredoc ||= word.startsWith("<<") && !word.startsWith("<<<");
      command.push(word);
    }
  }
  if (ended) commands.push([command, either, both, lists]);
  for (const [words_, either_, both_, at] of commands) {
    if (!either_ && (!both_ || (ran && at === lists && !guessed.has(at)))) flush(words_);
  }
  return found;
}

// The operands of one program that prints files, its options and their values left out.
function operands(program: string, command: string[]): string[] {
  const found: string[] = [];
  let script = program === "sed";
  let skip: string | null = null;
  let afterOptions = false;
  for (let i = 1; i < command.length; i++) {
    const word = command[i];
    if (skip) {
      if (SED_SCRIPT.includes(skip)) script = false;
      skip = null;
      continue;
    }
    if ([...word].every((c) => "<>&".includes(c)) && /[<>]/.test(word)) {
      skip = word.includes("<") ? "<" : ">";
      if ((word === "<" || word === "<>") && i + 1 < command.length) found.push(command[i + 1]); // a file on the program's input is read too; `<<` and `<<<` read none
      continue;
    }
    if (word === "--") {
      afterOptions = true;
      continue;
    }
    if (word.startsWith("-") && word.length > 1 && !afterOptions) {
      if (program === "sed" && (SED_SCRIPT.includes(word) || word.startsWith("--expression=") || word.startsWith("--file="))) {
        script = false;
        skip = word.includes("=") ? null : word;
      } else if ((own(VALUED, program) ?? []).includes(word)) skip = word;
      continue;
    }
    if (script) {
      script = false; // sed's first operand is its script, when no -e or -f gave one
      continue;
    }
    found.push(word);
  }
  return found;
}

// The paths a call reads: the path arguments of a read tool, or the files a shell command prints
// (shellReads). A listing or a search reads nothing.
function readPaths(call: Call): string[] {
  const tool = call.tool.toLowerCase();
  if (READ_TOOLS.includes(tool)) {
    let args: unknown;
    try {
      args = parsePy(call.input);
    } catch {
      return [];
    }
    return isObject(args) ? READ_KEYS.map((key) => args[key]).filter((p): p is string => typeof p === "string") : [];
  }
  if (SHELL.includes(tool)) return shellReads(unwrap(call.input), call.exit_code === undefined || call.exit_code === null || call.exit_code === 0); // none: the agent reports no status (succeeded())
  return [];
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

// The paths of that skill's SKILL.md that a call reads: the path argument of a read tool, or an
// operand of a shell command that prints a file (shellReads). A listing or a search of the path, a
// comment or a word inside another command's text reads nothing.
export function skillPaths(call: Call, skill: string): string[] {
  const target = new RegExp(`^(?:[^\\n]*/)?${escapeRegExp(skill)}/SKILL\\.md$`);
  return readPaths(call).filter((path) => target.test(path));
}

// Whether a call loaded the named skill: the skill tool with that name (alone or after a plugin
// prefix), or a read of that skill's SKILL.md.
export function loadsSkill(call: Call, skill: string): boolean {
  if (call.tool.toLowerCase() === "skill") {
    let args: unknown;
    try {
      args = parsePy(call.input);
    } catch {
      return false;
    }
    const name = isObject(args) ? String(args.skill || args.name || "") : "";
    return name === skill || name.endsWith(":" + skill);
  }
  return skillPaths(call, skill).length > 0;
}

// A call that completed without an error. A started call with no result read nothing; a shell read
// that exits 1 found no file (the stream parser keeps exit 1 as "no match").
export function succeeded(call: Call): boolean {
  return call.done === true && !call.error && (call.exit_code === undefined || call.exit_code === null || call.exit_code === 0);
}

const NAME_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789_";

// A file written whole or not at all: staged beside the target (mode 0600) and renamed over it.
function staged(path: string, prefix: string, suffix: string, text: string): void {
  const bytes = randomBytes(8);
  const name = prefix + Array.from(bytes, (b) => NAME_CHARS[b % NAME_CHARS.length]).join("") + suffix;
  const tmp = join(dirname(path), name);
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// Publish complete JSON so resume never mistakes half a write for completion. The staging file
// carries the target's name, so a kill between write and rename leaves a file that the next cleanup
// can tell apart and remove.
export function writeJson(path: string, data: unknown): void {
  staged(path, basename(path) + ".", ".tmp", JSON.stringify(data, null, 2) + "\n");
}

export function writeText(path: string, text: string): void {
  writeFileSync(path, text);
}

export function writeJsonl(path: string, rows: Iterable<unknown>): void {
  staged(path, "tmp", "", Array.from(rows, (row) => dumps(row) + "\n").join(""));
}

// A JSON file as Python's json module reads it (parsePy): files the earlier harness wrote may hold
// NaN or Infinity.
export function loadJson(path: string): any {
  return parsePy(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path)));
}

export function artifact(base: string, suffix: string): string {
  return join(dirname(base), basename(base) + suffix);
}

export const SECRET_KEY = /(?:password|passwd|passphrase|(?<![a-z])pass|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?|authorization|auth|cookies?)(?:[_-]?(?:key|value))?$/i;
// The two halves of a pair such as {"name": "Authorization", "value": "..."} (HAR headers, a
// container's environment list), in any case.
const PAIR_NAME = /^(?:name|key)$/i;
const PAIR_VALUE = /^value$/i;

const empty = (value: unknown) => value === null || value === undefined || value === ""
  || (Array.isArray(value) && value.length === 0) || (isObject(value) && Object.keys(value).length === 0);

// `value` with credentials redacted in every string it holds, keys included (the shared rules
// without the net), and masked whole where it holds a number or a non-empty string, list or object
// under a key named like a credential (`password`, `api_key`, `cookies`) or beside a name or key
// that names one (`{"name": "DB_PASSWORD", "value": ...}`).
export function clean(value: any): any {
  if (typeof value === "string") return redact(value, false);
  if (Array.isArray(value)) return value.map(clean);
  if (isObject(value)) {
    const entries = Object.entries(value);
    const pair = entries.some(([key, item]) => PAIR_NAME.test(key) && typeof item === "string" && SECRET_KEY.test(item.trim()));
    return Object.fromEntries(entries.map(([key, item]) => [redact(key, false),
      !empty(item) && typeof item !== "boolean" && (SECRET_KEY.test(key) || (pair && PAIR_VALUE.test(key))) ? MARK : clean(item)]));
  }
  return value;
}

// Rewrite a captured file with its credentials redacted: a JSON file, and each JSON line of a
// stream, keeps its structure; any other text is redacted as it is.
export function redactFile(path: string): void {
  const text = new TextDecoder().decode(readFileSync(path)).replace(/\r\n?/g, "\n");
  if (extname(path) === ".json") {
    try {
      writeJson(path, clean(parsePy(text)));
      return;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const lines = extname(path) === ".jsonl" ? text.split("\n") : [text];
  const out = lines.map((line) => {
    if (!line.trim()) return line;
    try {
      return dumps(clean(parsePy(line)));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return clean(line);
    }
  });
  writeText(path, out.join("\n"));
}
