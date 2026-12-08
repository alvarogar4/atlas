import { basename } from "node:path";

// Shell words as a POSIX shell splits a line: quotes and backslashes. With `operators`, the
// operators ; & | ( ) < > and line breaks are words of their own and a `#` comment is left out.
// An open quote throws.
const OPERATORS = ";&|()<>\n";

export function shellWords(line, operators = false) {
  const words = [];
  let word = "";
  let quoted = false;
  const push = () => {
    if (word || quoted) words.push(word);
    [word, quoted] = ["", false];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (; j < line.length && line[j] !== c; j++) {
        if (c === '"' && line[j] === "\\" && `"\\`.includes(line[j + 1] ?? "")) j++;
        word += line[j];
      }
      if (j >= line.length) throw new Error("No closing quotation");
      [quoted, i] = [true, j];
    } else if (c === "\\") {
      if (i + 1 >= line.length) throw new Error("No escaped character");
      word += line[++i];
    } else if (operators && OPERATORS.includes(c)) {
      push();
      let op = c;
      while (i + 1 < line.length && OPERATORS.includes(line[i + 1])) op += line[++i];
      words.push(op);
    } else if (" \t\r\n".includes(c)) push();
    else if (operators && c === "#" && !word && !quoted) {
      const end = line.indexOf("\n", i);
      i = end < 0 ? line.length : end - 1;
    } else word += c;
  }
  push();
  return words;
}

const CODEX_TALK = ["agent_message", "reasoning", "error", "todo_list"]; // stream items that are no tool call
export const SHELL = ["bash", "command_execution", "run_terminal_command", "run_command"];
const EXIT_CODE = /^Command exited with code (-?\d+)\b/; // how Antigravity's run_command output starts
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// A JSON object on one line, or null.
function event(line) {
  try {
    const value = JSON.parse(line);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

// Codex wraps a command as `<shell> -lc '...'` or `<shell> -c '...'`.
export function unwrap(cmd) {
  try {
    const parts = shellWords(cmd);
    if (parts.length === 3 && ["bash", "zsh", "sh"].includes(basename(parts[0])) && ["-c", "-lc"].includes(parts[1])) return parts[2];
  } catch {
    // Not a line the shell would run as it is.
  }
  return cmd;
}

const errorText = (error) => typeof error === "string" ? error : error?.message ?? null;

function content(value) {
  if (Array.isArray(value)) return value.map(content).join("\n");
  if (isObject(value)) {
    const text = content("text" in value ? value.text : (value.content ?? value.resource ?? ""));
    return text || (isObject(value.structured_content) ? JSON.stringify(value.structured_content) : "");
  }
  return typeof value === "string" ? value : "";
}

export function recordLines(name, lines, offsets = []) {
  const state = {};
  const record = { agent: name, answer: "", calls: [], usage: {}, cost_usd: null, session_id: null, error: null, session_ok: false, model: null, plugins: null };
  const byId = new Map();
  const results = new Map();
  const start = (key, tool, args, t) => {
    if (byId.has(JSON.stringify(key))) return;
    const value = isObject(args) && typeof args.command === "string" ? unwrap(args.command) : JSON.stringify(args);
    const call = { i: byId.size + 1, t, t_end: null, tool, input: value, output: "", error: false, done: false };
    byId.set(JSON.stringify(key), call);
    record.calls.push(call);
  };
  const result = (key) => results.get(JSON.stringify(key));
  const finish = (key, value) => results.set(JSON.stringify(key), value);
  lines.forEach((line, n) => {
    const e = event(line);
    if (!e) return;
    const t = offsets[n] == null || offsets[n] === "" ? null : Number(offsets[n]);
    if (typeof e.model === "string" && !record.model) record.model = e.model;
    if (name === "claude") claudeEvent(e, t, record, start, finish);
    else if (name === "codex") codexEvent(e, t, record, start, finish);
    else if (name === "grok") grokEvent(e, t, record, start, (key) => byId.get(JSON.stringify(key)), result, finish);
    else if (name === "agy") antigravityEvent(e, t, state, record, start, result, finish);
    else throw new Error(`Unknown agent ${name}`);
  });
  for (const [key, value] of results) {
    const call = byId.get(key);
    if (call) Object.assign(call, value);
  }
  return record;
}

export function piece(agent, event, root) {
  const none = () => {};
  if (agent === "grok") {
    if (event.type === "tool_call" || event.type === "tool_call_update") return { message: "", tool: true, text: "", set: none };
    if (event.type === "text" && typeof event.data === "string") return { message: "", tool: false, text: event.data, set: (text) => (event.data = text) };
    return null;
  }
  if (agent !== "agy") return null;
  if (event.event === "init") root.id = event.conversation_id ?? null;
  const step = event.step_update;
  if (event.event !== "step_update" || !isObject(step)) return null;
  const conversation = step.conversation_id ?? null;
  const message = conversation === null || conversation === (root.id ?? null) ? "" : JSON.stringify(conversation);
  if (step.step_type === "tool") return { message, tool: true, text: "", set: none };
  if (step.step_type === "agent_response" && typeof step.text_delta === "string") return { message, tool: false, text: step.text_delta, set: (text) => (step.text_delta = text) };
  return null;
}

function claudeEvent(event, t, record, start, finish) {
  if (event.type === "error") record.error = errorText(event.error) || event.message || null;
  if (event.session_id) record.session_id = event.session_id;
  if (event.type === "system" && event.subtype === "init" && Array.isArray(event.plugins)) {
    record.plugins = event.plugins.filter(isObject).map((p) => ({ name: p.name ?? null, path: p.path ?? null, source: p.source ?? null }));
  }
  const blocks = isObject(event.message) && Array.isArray(event.message.content) ? event.message.content : [];
  for (const block of blocks.filter(isObject)) {
    if (block.type === "tool_use") start(block.id, String(block.name), block.input ?? {}, t);
    if (block.type === "tool_result") finish(block.tool_use_id, { output: content(block.content), error: Boolean(block.is_error), t_end: t, done: true });
  }
  if (event.type === "result") {
    if (event.is_error) record.error = event.result || event.errors?.join("\n") || record.error;
    Object.assign(record, { answer: event.result ?? "", cost_usd: event.total_cost_usd ?? null, usage: event.usage ?? {}, session_ok: !event.is_error });
  }
}

function codexEvent(event, t, record, start, finish) {
  const kind = event.type;
  if (kind === "thread.started") record.session_id = event.thread_id ?? null;
  if (kind === "error") record.error = event.message ?? null;
  if (kind === "turn.failed") record.error = errorText(event.error) || record.error;
  const item = isObject(event.item) ? event.item : {};
  const what = item.type;
  const step = kind === "item.started" || kind === "item.completed";
  if (what === "command_execution" && step) {
    start(item.id, "command_execution", { command: item.command ?? "" }, t);
    if (kind === "item.completed") {
      const code = item.exit_code ?? null;
      finish(item.id, { output: item.aggregated_output || "", exit_code: code, error: code !== 0 && code !== 1, t_end: t, done: true });
    }
  } else if (what && !CODEX_TALK.includes(what) && step) {
    // Every other tool Codex uses (file_change, mcp_tool_call, web_search...) is a call too.
    const { id, type, status, ...args } = item;
    start(id, String(what), args, t);
    if (kind === "item.completed") { // an MCP call's result, or its error, is its output
      finish(id, { output: content(item.result) || String(item.error?.message ?? ""), error: status === "failed", t_end: t, done: true });
    }
  }
  if (kind === "item.completed" && what === "agent_message") record.answer = item.text ?? null;
  if (kind === "turn.completed") Object.assign(record, { usage: event.usage ?? {}, session_ok: true });
}

function addUsage(record, usage) {
  if (isObject(usage)) for (const [key, value] of Object.entries(usage)) if (typeof value === "number") record.usage[key] = (record.usage[key] ?? 0) + value;
}

function grokEvent(event, t, record, start, call,
  result, finish) {
  const kind = event.type;
  if (event.sessionId) record.session_id = event.sessionId;
  if (kind === "error") record.error = event.message || errorText(event.error);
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
  const value = { output: text || previous?.output || "", error: event.status === "failed", t_end: t, done: final };
  if (final && SHELL.includes(String(call(key)?.tool ?? "").toLowerCase())) {
    // A shell's exit code counts only with its final status. Kept like Codex's: 1 is no error.
    const code = isObject(raw) ? (raw.exit_code ?? null) : null;
    Object.assign(value, { exit_code: code, error: value.error || (code !== 0 && code !== 1) });
  }
  finish(key, value);
}

// One line of `agy --output-format stream-json`: `init`, a `step_update` per step (keyed by conversation
// and index) and `result`. Only the main conversation's text is the answer.
function antigravityEvent(event, t, state, record, start,
  result, finish) {
  if (event.event === "init") {
    record.session_id = state.root = event.conversation_id ?? null;
    if (typeof event.init?.model === "string") record.model = event.init.model;
    return;
  }
  if (event.event === "result") {
    const outcome = isObject(event.result) ? event.result : {};
    if (typeof outcome.response === "string") record.answer = outcome.response;
    if (isObject(outcome.usage)) record.usage = outcome.usage; // the session's total
    record.session_id ??= outcome.conversation_id ?? null;
    record.error = errorText(outcome.error) || record.error;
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
  const info = isObject(step.tool_info) ? step.tool_info : {};
  const tool = String(step.tool_name || info.name || "");
  const shell = SHELL.includes(tool.toLowerCase());
  let args = isObject(info.parameters) ? info.parameters : {};
  if (shell && isObject(args) && typeof args.CommandLine === "string") args = { command: args.CommandLine };
  const key = [conversation, step.step_index ?? null];
  start(key, tool, args, t);
  if ((step.state !== "DONE" && step.state !== "ERROR") || result(key)?.done) return;
  const error = isObject(info.error) ? info.error : null;
  const output = content(info.output) || (error ? String(error.message || "") : "");
  const value = { output, error: step.state === "ERROR" || error !== null, t_end: t, done: true };
  if (shell) {
    const code = EXIT_CODE.exec(output);
    value.exit_code = code ? Number(code[1]) : null;
    value.error ||= code !== null && Number(code[1]) !== 0 && Number(code[1]) !== 1;
  }
  finish(key, value);
}
