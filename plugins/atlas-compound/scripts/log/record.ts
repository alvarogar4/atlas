// One log record from one hook event of Claude Code, Codex, Grok or Antigravity
// (skills/analytics/reference/schema.md). build() turns the event into a flat record; encode() makes
// it one line of at most LINE_MAX bytes.
//
// A record holds what happened and the text that says what it was about (a shell command, a search
// pattern, a web query or address, a skill's arguments, a subagent's description, the start of an
// error, a prompt), each through keep(): credentials replaced, then a cap. Never kept: tool output,
// file content, the text of an edit, an environment value, anything from a transcript but a model id
// and token counts. A tool it does not know gets its input's key names and string lengths.
import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { basename, dirname, join, normalize } from "node:path";
import { instructions } from "./instructions";
import { type Brain, expandUser, headerExit, home, lineCount, type Lookup, outcome as lookupOutcome, QUERY_MAX, shellJoin, statOf, toolEvents, truthy } from "./lookup";
import { head, keep, MARK, redact, SCAN } from "../../skills/setup/tools/redact";

export const LINE_MAX = 16384; // bytes of one record, its newline included
export const COMMAND_MAX = 2000; // every cap counts the mark of a cut
export const PATH_MAX = 300;
export const TEXT_MAX = 500; // a pattern, a query, an address, a description, an error, a prompt
export const ID_MAX = 120; // an id or a name
const WORD_START = 256; // characters of a command's word read to see whether it is a credential's value
const STEM_MAX = 64; // characters of a log file's name, before .jsonl
const BIG = 2 ** 53; // numbers kept are below this: past it JSON.parse may have rounded them
const TAIL = 256 * 1024; // bytes read from the end of a transcript
const AGY_TRANSCRIPT = 8 * 1024 * 1024; // an Antigravity transcript is read whole, up to this size
export const LOOKUPS = 8; // lookups kept per tool call, and paths per lookup

export type Json = Record<string, unknown>;
type Value = unknown;

// The hook events that become a record, by name with case and underscores dropped.
const EVENTS: Record<string, string> = {
  sessionstart: "session_start", sessionend: "session_end", userpromptsubmit: "prompt", posttooluse: "tool",
  posttoolusefailure: "tool", subagentstart: "subagent_start", subagentstop: "subagent_stop", turnend: "turn_end",
};
// One vocabulary for the tools of the four agents, by lower-cased name.
const CLASSES: Record<string, string> = {
  bash: "shell", run_terminal_command: "shell", shell: "shell", exec_command: "shell", run_command: "shell",
  read: "read", read_file: "read", hashline_read: "read", view_file: "read",
  write: "write", write_file: "write", write_to_file: "write",
  edit: "edit", multiedit: "edit", notebookedit: "edit", search_replace: "edit", hashline_edit: "edit",
  apply_patch: "edit", replace_file_content: "edit", multi_replace_file_content: "edit", notebook_edit: "edit",
  grep: "search", glob: "search", hashline_grep: "search", grep_search: "search", find_by_name: "search",
  ls: "list", list_dir: "list", skill: "skill",
  agent: "agent", task: "agent", spawn_subagent: "agent", invoke_subagent: "agent",
  webfetch: "web", websearch: "web", web_fetch: "web", web_search: "web", search_web: "web", read_url_content: "web",
  call_mcp_tool: "mcp",
};
// Antigravity's events and what they stand for. Its Stop ends a turn; PreInvocation comes before
// every model call of a turn, and only the first (invocationNum 0) is the user's prompt.
const AGY_EVENTS: Record<string, string> = { sessionstart: "SessionStart", preinvocation: "UserPromptSubmit", posttooluse: "PostToolUse", stop: "TurnEnd" };
const AGY_KEYS: Record<string, string> = {
  CommandLine: "command", Path: "path", AbsolutePath: "path", TargetFile: "path", DirectoryPath: "path", SearchPath: "path",
  SearchDirectory: "path", Query: "query", Pattern: "pattern", Url: "url", CodeContent: "content", Description: "description", Prompt: "prompt",
};
const AGY_EXIT = /^Command exited with code (\d{1,9})\.(\n\nCommand output:\n)?/;
const PATH_KEYS = ["file_path", "path", "target_file", "notebook_path", "target_notebook", "target_directory", "dir_path"];
const OLD_KEYS = ["old_string", "old_str"];
const NEW_KEYS = ["new_string", "new_str", "new_source", "content", "contents"];
const PATCH_HEADERS = ["*** Add File: ", "*** Update File: ", "*** Delete File: ", "*** Move to: "];
// The command a prompt starts with: `name` or `plugin:skill`.
const COMMAND = /^\/([a-z0-9][a-z0-9_-]{0,63}(?::[a-z0-9][a-z0-9_-]{0,63})?)(?:[\t\n\v\f\r ]|$)/;
const STEM = new RegExp(`^[A-Za-z0-9_][A-Za-z0-9_.-]{0,${STEM_MAX - 1}}$`);

// --- small readers ---------------------------------------------------------------------------

export const isObject = (value: Value): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const asObject = (value: Value): Json => (isObject(value) ? value : {});

function pick(data: Json, ...names: string[]): Value {
  for (const name of names) if (data[name] !== undefined && data[name] !== null) return data[name];
  return undefined;
}

// A table's entry for a name an event sent; never one Object has itself, such as `constructor`.
const own = <T>(table: Record<string, T>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);

// What a part of the record found, or undefined when reading it failed: the event is logged without it.
function safely<T>(part: () => T): T | undefined {
  try {
    return part();
  } catch {
    return undefined;
  }
}

// Characters (code points) of a string.
export function chars(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++, n++) {
    const c = text.charCodeAt(i);
    const low = text.charCodeAt(i + 1);
    if (c >= 0xd800 && c < 0xdc00 && low >= 0xdc00 && low < 0xe000) i++;
  }
  return n;
}

const size = (text: string) => Buffer.byteLength(text, "utf8");

// An id or a name a harness sent, cut at ID_MAX; undefined for anything else.
export const ident = (value: Value) => (typeof value === "string" && value ? head(value, ID_MAX) : undefined);

// A model's name, through keep() as any text the log holds; undefined for anything else.
const modelId = (value: Value) => (typeof value === "string" && value ? keep(value, ID_MAX) : undefined);

function firstText(data: Json, names: string[]): string | undefined {
  for (const name of names) if (typeof data[name] === "string") return String(data[name]);
  return undefined;
}

const text = (data: Json, names: string[], limit = TEXT_MAX) => keep(firstText(data, names), limit);

// A path as the log holds it: from `~` when it is in the home folder, then keep().
export function place(path: Value, limit = PATH_MAX): string | undefined {
  if (typeof path !== "string") return undefined;
  const mine = home().replace(/\/+$/, "");
  return keep(mine.startsWith("/") && (path === mine || path.startsWith(`${mine}/`)) ? `~${path.slice(mine.length)}` : path, limit);
}

// The name of a session's log file, without `.jsonl`: the id when it is a plain file name of at most
// STEM_MAX characters, else its start and a hash of all of it, so two ids never share a file.
export function stem(session: string): string {
  if (STEM.test(session)) return session;
  const start = session.replace(/[^A-Za-z0-9_.-]/gu, "-").slice(0, STEM_MAX - 9).replace(/^[.-]+/, "") || "x";
  return `${start}-${createHash("sha256").update(session).digest("hex").slice(0, 8)}`;
}

// A number the log can hold: finite and within ±2^53.
export const number = (value: Value) => (typeof value === "number" && Number.isFinite(value) && Math.abs(value) < BIG ? value : undefined);
const whole = (value: Value) => (number(value) === undefined ? undefined : Math.trunc(Number(value)));
// A count: a whole number, zero or more; undefined (unknown, not 0) for anything else.
const count = (value: Value) => (number(value) !== undefined && Number(value) >= 0 && Number.isInteger(value) ? Number(value) : undefined);

// --- which harness, which repository ---------------------------------------------------------

// The harness, told from the event alone. Antigravity names the session conversationId; Grok sends
// camelCase keys beside the snake_case ones; Codex puts turn_id on turn events and names its
// transcript rollout-...; Claude Code is what is left.
export function agentOf(event: Json): string {
  if ("conversationId" in event) return "antigravity";
  if ("hookEventName" in event) return "grok";
  const transcript = event.transcript_path;
  if ("turn_id" in event || (typeof transcript === "string" && basename(transcript).startsWith("rollout-"))) return "codex";
  return "claude";
}

// An Antigravity tool's arguments under the names the summaries read; an edit's chunks become `edits`.
function agyArgs(data: Json): Json {
  return Object.fromEntries(Object.entries(data).map(([name, value]) =>
    name === "ReplacementChunks" && Array.isArray(value)
      ? ["edits", value.map((c: Value) => (isObject(c) ? { old_string: c.TargetContent, new_string: c.ReplacementContent } : c))]
      : [own(AGY_KEYS, name) ?? name, value]));
}

// An Antigravity payload in the shape of the other harnesses, or undefined for an event not kept.
function antigravityEvent(event: Json): Json | undefined {
  const name = event.hookEventName;
  const hook = typeof name === "string" ? own(AGY_EVENTS, name.replaceAll("_", "").toLowerCase()) : undefined;
  if (!hook) return undefined;
  const out: Json = { hook_event_name: hook, session_id: event.conversationId, cwd: event.cwd, model: event.modelName, transcript_path: event.transcriptPath };
  const root = event.rootConversationId;
  if (typeof root === "string" && root && root !== event.conversationId) {
    out.session_id = root; // a subagent's conversation: its events belong to the root's session
    out.agent_id = event.conversationId;
  }
  if (hook === "UserPromptSubmit") {
    if (event.invocationNum === undefined || event.invocationNum === null || number(event.invocationNum) !== 0) return undefined;
    out.prompt = event.lastUserInput;
  } else if (hook === "TurnEnd") out.reason = event.terminationReason;
  else if (hook === "PostToolUse") {
    const call = asObject(event.toolCall);
    out.tool_name = call.name;
    out.tool_use_id = call.id;
    out.tool_input = isObject(call.args) ? agyArgs(call.args) : call.args;
    if (typeof event.error === "string" && event.error) {
      out.hook_event_name = "PostToolUseFailure";
      out.error = event.error;
    }
    const found = typeof event.result === "string" && call.name === "run_command" ? AGY_EXIT.exec(event.result) : null;
    if (found && typeof event.result === "string") {
      out.tool_response = { exit_code: Number(found[1]), stdout: found[2] ? event.result.slice(found[0].length) : null };
    }
  }
  return out;
}

// The name of the git checkout a folder is in, by walking up for `.git`; a linked worktree gets
// its main checkout's name.
function repoOf(cwd: Value): string | undefined {
  if (typeof cwd !== "string" || !cwd.startsWith("/") || cwd.includes("\0")) return undefined;
  let folder = normalize(cwd).replace(/(.)\/+$/, "$1"); // os.path.normpath: no final slash
  for (let level = 0; level < 64; level++) {
    const marker = join(folder, ".git");
    const info = statOf(marker, true);
    if (info) {
      if (info.isFile()) {
        const pointer = readStart(marker, 4096).toString("utf8");
        const main = /^gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\]/.exec(pointer);
        if (main) folder = main[1].replace(/[/\\]+$/, "");
      }
      return keep(basename(place(folder) ?? ""), ID_MAX) || undefined; // the name as the folder is logged
    }
    const parent = dirname(folder);
    if (parent === folder) return undefined;
    folder = parent;
  }
  return undefined;
}

function readStart(path: string, limit: number): Buffer {
  try {
    const fd = openSync(path, "r");
    try {
      const data = Buffer.alloc(limit);
      return data.subarray(0, readSync(fd, data, 0, limit, 0));
    } finally {
      closeSync(fd);
    }
  } catch {
    return Buffer.alloc(0);
  }
}

// --- what a tool call was about: a summary by allowlist, never the input ---------------------

export function toolClass(tool: string, agent: string): string {
  const known = own(CLASSES, tool.toLowerCase());
  if (known) return known;
  return tool.startsWith("mcp__") || (agent === "grok" && tool.includes("__")) ? "mcp" : "other";
}

// A word of a command sent as words, as the log may hold it: redacted alone, before the quoting a
// join adds, and replaced whole when the words before it take it as a credential's value
// (`--password`, then the word). `context` is the words before it (shellWords).
function shellWord(word: string, context: string): string {
  const alone = keep(word, SCAN) ?? "";
  if (!context) return alone;
  const start = head(word, WORD_START);
  return redact(`${context} ${start}`).endsWith(` ${redact(start)}`) ? alone : MARK;
}

// The words of a command, each text word as shellWord stores it. The context of a word is the text
// words before it joined by spaces, or their first and last WORD_START characters when they are
// longer. It is carried from word to word, so the time grows with the words and not with their square.
function shellWords(words: unknown[]): unknown[] {
  let length = 0; // of the text words so far, joined by spaces
  let first = ""; // their first 2 × WORD_START characters
  let last = ""; // their last WORD_START characters
  let texts = 0;
  return words.map((word) => {
    if (typeof word !== "string") return word;
    const stored = shellWord(word, length > 2 * WORD_START ? `${first.slice(0, WORD_START)} ${last}` : first);
    const space = texts++ ? " " : "";
    length += space.length + word.length;
    if (first.length < 2 * WORD_START) first = `${first}${space}${word.slice(0, 2 * WORD_START)}`.slice(0, 2 * WORD_START);
    last = `${last}${space}${word.slice(-WORD_START)}`.slice(-WORD_START);
    return stored;
  });
}

function shellArgs(data: Json): Json {
  const sent = pick(data, "command", "cmd");
  // Codex sends the words of a command: each is redacted before the join (shellWords).
  const command = Array.isArray(sent) ? shellJoin(shellWords(sent)) : sent;
  if (typeof command !== "string") return {};
  const length = Array.isArray(sent) ? chars(shellJoin(sent)) : chars(command);
  const args: Json = { command: keep(command, COMMAND_MAX), command_chars: length };
  if (pick(data, "run_in_background", "background") === true) args.background = true;
  return args;
}

// The patch of a Codex apply_patch sent as a shell command (["apply_patch", "<patch>"]).
function patchOf(data: Json): string | undefined {
  const command = pick(data, "command", "cmd");
  return Array.isArray(command) && command.length === 2 && command[0] === "apply_patch" && typeof command[1] === "string" ? command[1] : undefined;
}

function readArgs(data: Json, response: Value): Json {
  const args: Json = { path: place(firstText(data, PATH_KEYS)) };
  if (isObject(response)) {
    const shape = isObject(response.file) ? response.file : response.FileContent;
    if (isObject(shape)) args.lines = whole(pick(shape, "numLines", "total_lines"));
  }
  return args;
}

function writeArgs(data: Json): Json {
  const content = firstText(data, NEW_KEYS);
  const args: Json = { path: place(firstText(data, PATH_KEYS)) };
  if (content !== undefined) Object.assign(args, { bytes: size(content), lines: lineCount(content) });
  return args;
}

// A Codex patch: the files its header lines name and its size. Content lines start with a space, + or -.
function patchArgs(patch: string): Json {
  const paths = patch.split("\n").flatMap((line) => PATCH_HEADERS.filter((h) => line.startsWith(h)).map((h) => line.slice(h.length).trim()));
  return { paths: paths.slice(0, LOOKUPS).map((p) => place(p)), files: paths.length, bytes: size(patch) };
}

function editArgs(data: Json): Json {
  if (typeof data.command === "string" && !firstText(data, PATH_KEYS)) return patchArgs(data.command);
  const args: Json = { path: place(firstText(data, PATH_KEYS)) };
  const edits = Array.isArray(data.edits) ? data.edits : undefined;
  const parts = edits ? edits.filter(isObject) : [data];
  const sizes = (part: Json, names: string[]) => names.reduce((sum, name) => sum + (typeof part[name] === "string" ? size(String(part[name])) : 0), 0);
  args.old_bytes = parts.reduce((sum, part) => sum + sizes(part, OLD_KEYS), 0);
  args.new_bytes = parts.reduce((sum, part) => sum + sizes(part, NEW_KEYS), 0);
  if (edits) args.edits = edits.length;
  if (data.replace_all === true) args.replace_all = true;
  return args;
}

function agentArgs(data: Json): Json {
  const args: Json = { description: text(data, ["description"]) };
  if (typeof data.prompt === "string") args.prompt_chars = chars(data.prompt);
  if (pick(data, "run_in_background", "background") === true) args.background = true;
  return args;
}

// An MCP tool or one not known: the names of its first 20 input keys and each string's length.
function keyArgs(data: Json): Json {
  return { keys: Object.fromEntries(Object.entries(data).slice(0, 20).map(([name, value]) => [name, typeof value === "string" ? chars(value) : null])) };
}

const SUMMARIES: Record<string, (data: Json, response: Value) => Json> = {
  shell: shellArgs,
  read: readArgs,
  write: writeArgs,
  edit: editArgs,
  search: (data) => ({ pattern: text(data, ["pattern", "query", "regex"]), path: place(firstText(data, PATH_KEYS)), glob: text(data, ["glob", "include"]) }),
  list: (data) => ({ path: place(firstText(data, PATH_KEYS)) }),
  skill: (data) => ({ args: text(data, ["args"]) }),
  agent: agentArgs,
  web: (data) => ({ query: text(data, ["query", "search_term", "q"]), url: text(data, ["url"]) }),
  mcp: keyArgs,
  other: keyArgs,
};

// --- how a tool call ended: derived facts, never the output ----------------------------------

// ok, exit, error, error_chars and interrupted, as far as the harness says. Claude Code sends
// PostToolUseFailure with an `error` for a call that failed; Grok puts a shell command's exit_code in
// the result; Codex sends text, whose status is known only from the header of a patch's result;
// Antigravity sends an `error` that is empty when the call worked.
function outcome(event: Json, agent: string, failed: boolean, kind: string): Json {
  if (failed) {
    const facts: Json = { ok: false };
    const error = pick(event, "error", "toolError");
    if (typeof error === "string" && error) Object.assign(facts, { error: keep(error, TEXT_MAX), error_chars: chars(error) });
    if (typeof error === "string" && kind === "shell") {
      const first = head(error, SCAN + 1).split(/\r\n|[\n\v\f\r\x1c-\x1e\x85\u2028\u2029]/, 1)[0].trim();
      const code = error ? /^Exit code:? (\d{1,9})$/.exec(first) : null;
      if (code) facts.exit = Number(code[1]);
    }
    if (pick(event, "is_interrupt", "isInterrupt") === true) facts.interrupted = true;
    return facts;
  }
  const response = pick(event, "tool_response", "toolResult");
  const facts: Json = {};
  let code: number | undefined;
  if (isObject(response)) {
    code = whole(pick(response, "exit_code", "exitCode"));
    if (response.interrupted === true) facts.interrupted = true;
    if (response.timed_out === true) facts.ok = false;
  } else if (typeof response === "string" && kind === "edit") code = headerExit(response);
  if (code !== undefined) facts.exit = code;
  if (!("ok" in facts)) facts.ok = code !== undefined ? code === 0 : agent === "claude" || agent === "antigravity" ? true : undefined;
  return facts;
}

// --- the end of a transcript: a model id and token counts, never text ------------------------

// The last lines of a transcript, newest first, from at most `limit` bytes at its end. With `entire`,
// a longer file gives none: a part would undercount what it adds up.
function tailLines(path: Value, limit = TAIL, entire = false): Buffer[] {
  if (typeof path !== "string") return [];
  const file = expandUser(path);
  if (!file.startsWith("/") || !(statOf(file)?.isFile() ?? false)) return [];
  let data: Buffer;
  let start: number;
  try {
    const fd = openSync(file, "r");
    try {
      const total = fstatSync(fd).size;
      if (entire && total > limit) return [];
      start = Math.max(0, total - limit);
      const buffer = Buffer.alloc(Math.min(limit, total));
      data = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, start));
    } finally {
      closeSync(fd);
    }
  } catch {
    return [];
  }
  const lines: Buffer[] = [];
  for (let end = data.length; end >= 0; ) {
    const from = end > 0 ? data.lastIndexOf(10, end - 1) : -1; // a negative offset counts from the end
    if (from < 0 && start > 0) break; // the end of a line that began before the window
    const line = data.subarray(from + 1, end);
    if (line.toString("latin1").trim()) lines.push(line);
    if (from < 0) break;
    end = from;
  }
  return lines;
}

function parsed(line: Buffer): Json {
  try {
    return asObject(JSON.parse(line.toString("utf8")));
  } catch {
    return {};
  }
}

// What the end of a session's transcript says about the whole session: the model and the token
// totals. Claude Code closes it with a `cost-state` line; Codex writes a running `token_count` and the
// model in `turn_context`; Antigravity's steps are added up; Grok's is not read.
function transcriptFacts(path: Value, agent: string): Json {
  if (agent === "antigravity") return agyTranscriptFacts(path);
  const facts: Json = {};
  if (agent !== "claude" && agent !== "codex") return facts;
  for (const line of tailLines(path)) {
    if (agent === "claude") {
      if (line.includes('"cost-state"') && !("tokens_out" in facts)) {
        const entry = parsed(line);
        const usage = isObject(entry.modelUsage) ? Object.values(entry.modelUsage).filter(isObject) : [];
        if (entry.type === "cost-state" && usage.length) {
          // A count that is not there adds 0; one that is there and invalid makes the total unknown.
          const total = (...keys: string[]) => {
            const found = usage.flatMap((u) => keys.filter((k) => u[k] !== undefined && u[k] !== null).map((k) => count(u[k])));
            return found.includes(undefined) ? undefined : count(found.reduce((sum: number, v) => sum + Number(v), 0));
          };
          Object.assign(facts, {
            tokens_in: total("inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"),
            tokens_cached: total("cacheReadInputTokens"),
            tokens_out: total("outputTokens"),
          });
          const cost = number(entry.totalCostUSD);
          if (cost !== undefined) facts.cost_usd = Math.round(cost * 1e6) / 1e6;
        }
      } else if (line.includes('"assistant"') && !("model" in facts)) {
        const entry = parsed(line);
        const model = asObject(entry.message).model;
        if (entry.type === "assistant" && typeof model === "string" && model && !model.startsWith("<")) facts.model = modelId(model);
      }
    } else if (line.includes('"token_count"') && !("tokens_out" in facts)) {
      const payload = asObject(parsed(line).payload);
      const info = payload.type === "token_count" ? asObject(payload.info) : {};
      if (isObject(info.total_token_usage)) {
        const total = info.total_token_usage;
        Object.assign(facts, { tokens_in: count(total.input_tokens), tokens_cached: count(total.cached_input_tokens), tokens_out: count(total.output_tokens) });
      }
    } else if (line.includes('"turn_context"') && !("model" in facts)) {
      const entry = parsed(line);
      const model = asObject(entry.payload).model;
      if (entry.type === "turn_context" && typeof model === "string" && model) facts.model = modelId(model);
    }
    if ("model" in facts && "tokens_out" in facts) break;
  }
  return facts;
}

// Antigravity's totals: every step's counts added up (one that is invalid makes its total unknown),
// the newest step that names a model gives the model. tokens_in counts the cached tokens too.
function agyTranscriptFacts(path: Value): Json {
  const facts: Json = {};
  const totals: Record<string, number | undefined> = { tokens_in: 0, tokens_cached: 0, tokens_out: 0 };
  const adds: [string, string[]][] = [["tokens_in", ["input_tokens", "cache_read_tokens"]], ["tokens_cached", ["cache_read_tokens"]], ["tokens_out", ["output_tokens"]]];
  let seen = false;
  for (const line of tailLines(path, AGY_TRANSCRIPT, true)) {
    if (!['"input_tokens"', '"output_tokens"', '"cache_read_tokens"', '"model"'].some((key) => line.includes(key))) continue;
    const entry = parsed(line);
    if (!("model" in facts) && typeof entry.model === "string" && entry.model) facts.model = modelId(entry.model);
    const present = ["input_tokens", "cache_read_tokens", "output_tokens"].filter((k) => entry[k] !== undefined && entry[k] !== null);
    if (!present.length) continue;
    seen = true;
    for (const [name, keys] of adds) {
      for (const key of keys) {
        const sofar = totals[name];
        if (present.includes(key) && sofar !== undefined) {
          const value = count(entry[key]);
          totals[name] = value === undefined ? undefined : count(sofar + value);
        }
      }
    }
  }
  if (seen) Object.assign(facts, totals);
  return facts;
}

// --- the record ------------------------------------------------------------------------------

function toolRecord(event: Json, agent: string, failed: boolean, brain: (() => Brain | undefined) | undefined): Json {
  const named = pick(event, "tool_name", "toolName");
  const tool = typeof named === "string" && named ? named : "unknown";
  let data = asObject(pick(event, "tool_input", "toolInput"));
  const response = pick(event, "tool_response", "toolResult");
  let kind = toolClass(tool, agent);
  const patch = kind === "shell" ? patchOf(data) : undefined;
  if (patch !== undefined) {
    kind = "edit";
    data = { command: patch };
  }
  const fields: Json = { tool: ident(tool), tool_class: kind, tool_use_id: ident(pick(event, "tool_use_id", "toolUseId")) };
  Object.assign(fields, outcome(event, agent, failed, kind));
  fields.duration_ms = whole(pick(event, "duration_ms", "durationMs"));
  if (kind === "skill") fields.skill = ident(data.skill);
  if (kind === "agent") {
    const result = asObject(response);
    Object.assign(fields, {
      subagent_type: ident([pick(data, "subagent_type"), pick(result, "subagent_type", "agentType")].find(truthy)),
      sub_id: ident(pick(result, "agentId", "subagent_id")),
      sub_model: modelId(result.resolvedModel),
      sub_tokens: whole(result.totalTokens),
      sub_tool_calls: whole(pick(result, "totalToolUseCount", "tool_calls")),
      sub_duration_ms: whole(pick(result, "totalDurationMs", "duration_ms")),
    });
  }
  const args = Object.fromEntries(Object.entries(SUMMARIES[kind](data, response)).filter(([, v]) => v !== undefined));
  if (Object.keys(args).length) fields.args = args;
  const found = ["shell", "read", "search"].includes(kind) && brain ? brain() : undefined;
  if (found) {
    let lookups: Lookup[];
    let code: Value;
    let lines: number | undefined;
    try {
      lookups = toolEvents(event, found, kind).slice(0, LOOKUPS);
      [code, lines] = lookups.length === 1 ? lookupOutcome(event) : [undefined, undefined];
    } catch {
      lookups = []; // a command the parser cannot read is a command with no lookup
    }
    for (const item of lookups) {
      if (kind !== "shell") item.tool = String(fields.tool);
      if (item.query !== undefined) item.query = keep(item.query, QUERY_MAX);
      if (item.paths) item.paths = item.paths.slice(0, LOOKUPS).flatMap((p) => place(String(p)) ?? []);
      if (lookups.length === 1) {
        // the agent reports one exit code and one output for the whole command
        if (whole(code) !== undefined) item.exit = whole(code);
        if (lines !== undefined && item.kind !== "read") item.hits = lines;
      }
    }
    if (lookups.length) fields.lookup = lookups;
  }
  return fields;
}

// The record for one hook event, or undefined for an event the log does not keep. `brain` returns
// the user's notes folder; it is called only for a tool that can search or read. `now` is in ms.
export function build(input: Json, machine: string, brain?: () => Brain | undefined, now = Date.now()): Json | undefined {
  const agent = agentOf(input);
  const event = agent === "antigravity" ? antigravityEvent(input) : input;
  if (!event) return undefined;
  const name = pick(event, "hook_event_name", "hookEventName");
  const kind = typeof name === "string" ? own(EVENTS, name.replaceAll("_", "").toLowerCase()) : undefined;
  if (!kind || typeof name !== "string") return undefined;
  const cwd = event.cwd;
  const record: Json = {
    v: 1, ts: new Date(now).toISOString(), machine, agent, session: ident(pick(event, "session_id", "sessionId")) ?? "unknown",
    event: kind, cwd: place(cwd) ?? null, repo: safely(() => repoOf(cwd)) ?? null,
  };
  const fields: Json = {};
  if (kind === "session_start") {
    Object.assign(fields, { source: ident(event.source), model: modelId(event.model) });
    const listed = safely(() => instructions(agent, cwd, home()));
    fields.instructions = listed?.length ? listed : undefined;
  } else if (kind === "session_end" || kind === "turn_end") {
    Object.assign(fields, { reason: ident(event.reason), model: modelId(event.model) });
    const facts = safely(() => transcriptFacts(pick(event, "transcript_path", "transcriptPath"), agent)) ?? {};
    for (const [key, value] of Object.entries(facts)) if (fields[key] === undefined) fields[key] = value;
  } else if (kind === "prompt") {
    if (typeof event.prompt === "string") {
      Object.assign(fields, { prompt: keep(event.prompt, TEXT_MAX), prompt_chars: chars(event.prompt), command: COMMAND.exec(event.prompt)?.[1] });
    }
    fields.model = modelId(event.model);
  } else if (kind === "tool") {
    Object.assign(fields, toolRecord(event, agent, name.replaceAll("_", "").toLowerCase() === "posttoolusefailure", brain));
    fields.model = modelId(event.model);
  } else {
    Object.assign(fields, { agent_id: ident(pick(event, "agent_id", "subagentId")), agent_type: ident(pick(event, "agent_type", "subagentType")) });
    if (kind === "subagent_stop") fields.model = safely(() => transcriptFacts(event.agent_transcript_path, agent))?.model;
  }
  // An event from inside a subagent. Claude Code runs a subagent in its parent's session and marks
  // its calls with agent_id; Grok gives it a session of its own and marks every event with subagentType.
  const inside =
    agent === "grok"
      ? truthy(event.subagentType) && kind !== "subagent_start" ? record.session : undefined
      : kind !== "subagent_start" && kind !== "subagent_stop" ? ident(event.agent_id) : undefined;
  if (inside) Object.assign(fields, { in_subagent: true, agent_id: inside });
  if (fields.agent_type === undefined) fields.agent_type = ident(pick(event, "agent_type", "subagentType"));
  for (const [key, value] of Object.entries(fields)) if (value !== undefined && value !== null) record[key] = value;
  return record;
}

// Half a character (a lone surrogate) becomes U+FFFD, in a key too, so a line is always valid UTF-8.
const wellFormed = (_key: string, value: unknown) =>
  typeof value === "string" ? value.toWellFormed()
  : isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key.toWellFormed(), v]))
  : value;

function lineOf(record: Json): Buffer | undefined {
  const line = Buffer.from(`${JSON.stringify(record, wellFormed)}\n`, "utf8");
  return line.length <= LINE_MAX ? line : undefined;
}

// The record as one line of at most LINE_MAX bytes, or undefined. One that is too long loses its
// lookups, then its arguments, then its instruction files, then its folder, and says so with `cut`;
// one still too long is written as the event alone.
export function encode(record: Json): Buffer | undefined {
  let current = record;
  for (const drop of [undefined, "lookup", "args", "instructions", "cwd"]) {
    if (drop !== undefined) {
      if (!(drop in current)) continue;
      current = Object.fromEntries(Object.entries(current).filter(([key]) => key !== drop));
      current.cut = true;
    }
    const line = lineOf(current);
    if (line) return line;
  }
  const small = Object.fromEntries(["v", "ts", "machine", "agent", "session", "event"].filter((k) => k in current).map((k) => [k, current[k]]));
  return lineOf({ ...small, cut: true });
}
