// Checks for the session and tool-call log hook: `bun test scripts/log` from the plugin's folder.
//
// Feeds events in the shapes Claude Code, Codex, Grok and Antigravity send to the real hook
// (log-hook.sh, then hook.ts) and checks what lands in the log, and above all that no credential
// does. Every test runs in a folder of its own with a scratch config, home and state folder: the
// real config, the real home and the network are never touched. Every id, path and name is invented.
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { instructions } from "./instructions";
import { build, COMMAND_MAX, encode, ID_MAX, LINE_MAX, PATH_MAX, PATHS, stem, TEXT_MAX } from "./record";
import { steps, textSearch } from "./shell";
import { MARK } from "../../skills/setup/tools/redact";
import { COMMAND_PLAIN, COMMAND_SECRETS } from "../../skills/setup/tools/redact-corpus";

type Json = Record<string, any>;

const HERE = import.meta.dir;
const PLUGIN = resolve(HERE, "..", "..");
const LAUNCHER = join(PLUGIN, "scripts", "log-hook.sh");
const HOOK = join(HERE, "hook.ts");
const BUN = process.execPath;
const BUN_PATH = `${dirname(BUN)}:/usr/bin:/bin`;

// Who runs the checks, read before anything else: none of it may reach the log.
const REAL = { user: userInfo().username, home: userInfo().homedir.replace(/\/+$/, ""), host: hostname().split(".")[0] };
const REAL_NAMES = [REAL.home, `/${REAL.user}/`, REAL.host].filter((name) => name.replaceAll("/", "").length >= 3);

const made: string[] = [];
// A scratch folder named in lower case and digits: a name with both cases could read as a token.
function fresh(name = "t"): string {
  const folder = join(realpathSync(tmpdir()), `log-hook-${name}-${randomBytes(4).toString("hex")}`);
  mkdirSync(folder, { mode: 0o700 });
  made.push(folder);
  return folder;
}
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

// This process too gets a scratch home and state folder: build() reads HOME.
const SELF = fresh("self");
process.env.HOME = join(SELF, "home");
process.env.XDG_STATE_HOME = join(SELF, "state");
mkdirSync(process.env.HOME);
for (const name of Object.keys(process.env)) if (name.startsWith("ATLAS_") || name === "CODEX_HOME") delete process.env[name];

const month = () => new Date().toISOString().slice(0, 7);
const sorted = (items: unknown[]) => items.map((i) => JSON.stringify(i)).sort();
const chars = (text: string) => [...text].length;

// Every file under a folder (links included, folders not), as paths relative to it.
function files(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true }).map(String).filter((p) => !lstatSync(join(folder, p)).isDirectory()).sort();
}

const logText = (folder: string) => files(folder).filter((p) => p.endsWith(".jsonl")).map((p) => readFileSync(join(folder, p), "utf8")).join("");
// Every record under a data folder, in file then line order; throws on a line that is not JSON.
const records = (folder: string): Json[] => logText(folder).split("\n").filter(Boolean).map((line) => JSON.parse(line));

function write(path: string, text: string | Buffer): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const input = (event: unknown) => (typeof event === "string" || event instanceof Uint8Array ? event : JSON.stringify(event));

// A scratch home, state folder, cache, config and data folder, and the ways to run the hook in them.
class Box {
  readonly root = fresh("box");
  readonly data = join(this.root, "data");
  readonly home = join(this.root, "home");
  readonly state = join(this.root, "state");
  readonly cfg = join(this.root, "atlas.env");

  constructor({ log = "1" as string | null, machine = "box-a" as string | null, extra = "" } = {}) {
    for (const part of ["home", "state", "cache"]) mkdirSync(join(this.root, part));
    const lines = [`ATLAS_COMPOUND_DATA=${this.data}`];
    if (machine) lines.push(`ATLAS_MACHINE=${machine}`);
    if (log !== null) lines.push(`ATLAS_COMPOUND_LOG=${log}`);
    this.config(`${lines.join("\n")}\n${extra}`);
  }

  config = (text: string) => writeFileSync(this.cfg, text);

  env(more: Record<string, string> = {}): Record<string, string> {
    return { PATH: BUN_PATH, HOME: this.home, XDG_STATE_HOME: this.state, XDG_CACHE_HOME: join(this.root, "cache"), ATLAS_CONFIG: this.cfg, ...more };
  }

  // The hook as a harness runs it: log-hook.sh, the event on stdin. It exits 0, prints nothing
  // (`{}` for Antigravity) and writes nothing to the home folder.
  run(event: unknown, { args = [] as string[], cwd = this.root, env = {} as Record<string, string>, launcher = LAUNCHER } = {}): void {
    const before = files(this.home);
    const done = spawnSync("/bin/sh", [launcher, ...args], { input: input(event), env: this.env(env), cwd, timeout: 30_000 });
    expect([done.status, done.stdout.toString(), done.stderr.toString()]).toEqual([0, args[0] === "antigravity" ? "{}\n" : "", ""]);
    expect(files(this.home)).toEqual(before);
  }

  // The hook for each event at once, each run as `run` runs it and each quiet.
  async together(events: unknown[]): Promise<void> {
    const procs = events.map((event) => Bun.spawn({ cmd: ["/bin/sh", LAUNCHER], stdin: new Blob([input(event)]), stdout: "pipe", stderr: "pipe", env: this.env(), cwd: this.root }));
    const outputs = await Promise.all(procs.map(async (p) => [await p.exited, await new Response(p.stdout).text(), await new Response(p.stderr).text()]));
    expect(new Set(outputs.map((o) => JSON.stringify(o)))).toEqual(new Set([JSON.stringify([0, "", ""])]));
  }
}

// Text the log keeps, through the redaction rules.
const KEPT = { prompt: "PROMPT-TEXT fix the flaky test in the billing module", skill_args: "SKILL-ARGS-TEXT", error: "ERROR-TEXT of a failed call" };
// Text that stands for what the log must never hold, each in a place the hook is given and must not copy.
const NEVER = {
  output: "OUTPUT-TEXT of a command", file: "FILE-CONTENT line one", old: "OLD-CONTENT to replace",
  agent_prompt: "AGENT-PROMPT-TEXT look at the parser", agent_reply: "AGENT-REPLY-TEXT all done", last: "LAST-MESSAGE-TEXT of the turn",
  description: "SHELL-DESCRIPTION-TEXT", mcp: "MCP-VALUE-TEXT", heredoc: "HEREDOC-BODY-TEXT", herestring: "HERE-STRING-TEXT",
  patch: "PATCH-BODY-TEXT", query_string: "QUERY-STRING-TEXT", fetch_prompt: "FETCH-PROMPT-TEXT", env: "ENV-VALUE-TEXT",
  transcript: "TRANSCRIPT-TEXT of an answer", secret: "hunter2-SECRET-VALUE",
};
// Keys whose value says what the event is, names a file the hook reads, or is an id or a name a harness
// makes: the privacy test leaves them as the fixtures have them.
const UNPLANTED = new Set([
  "hook_event_name", "hookEventName", "tool_name", "toolName", "name", "cwd", "transcript_path", "transcriptPath", "agent_transcript_path",
  "session_id", "sessionId", "conversationId", "rootConversationId", "tool_use_id", "toolUseId", "id", "agent_id", "agentId", "subagentId",
  "subagent_id", "model", "modelName", "resolvedModel", "skill", "subagent_type", "agentType", "agent_type", "subagentType", "source", "reason",
  "terminationReason",
]);

// --- events in the shapes the four harnesses send (every value invented) ----------------------

function claudeEvents(work: string, transcript: string, agentTranscript: string): Json[] {
  const base = { session_id: "11111111-2222-4333-8444-555555555555", transcript_path: transcript, cwd: work };
  const turn = { ...base, prompt_id: "aaaaaaaa-1111-4222-8333-444444444444", permission_mode: "default", effort: { level: "medium" } };
  const sub = { ...turn, agent_id: "a1b2c3d4e5f6a7b8c", agent_type: "general-purpose" };
  const agentInput = { description: "Check the parser", prompt: NEVER.agent_prompt, subagent_type: "general-purpose", run_in_background: false };
  return [
    { ...base, hook_event_name: "SessionStart", source: "startup" },
    { ...turn, hook_event_name: "UserPromptSubmit", prompt: KEPT.prompt },
    { ...turn, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "echo hi" }, tool_use_id: "toolu_01" },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "toolu_01", duration_ms: 697,
      tool_input: { command: "echo hi", description: NEVER.description },
      tool_response: { stdout: NEVER.output, stderr: "", interrupted: false, isImage: false } },
    { ...turn, hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_use_id: "toolu_02", duration_ms: 17,
      tool_input: { command: "ls /nowhere-zzz" }, is_interrupt: false, error: `Exit code 1\nls: /nowhere-zzz: ${KEPT.error}` },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Read", tool_use_id: "toolu_03", duration_ms: 4, tool_input: { file_path: `${work}/note.txt` },
      tool_response: { type: "text", file: { filePath: `${work}/note.txt`, content: NEVER.file, numLines: 2, startLine: 1, totalLines: 2 } } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Write", tool_use_id: "toolu_04", duration_ms: 9,
      tool_input: { file_path: `${work}/new.txt`, content: `${NEVER.file}\nline two\n` },
      tool_response: { type: "create", filePath: `${work}/new.txt`, content: NEVER.file } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Edit", tool_use_id: "toolu_05", duration_ms: 6,
      tool_input: { file_path: `${work}/new.txt`, old_string: NEVER.old, new_string: NEVER.file, replace_all: true },
      tool_response: { filePath: `${work}/new.txt`, oldString: NEVER.old, newString: NEVER.file } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Skill", tool_use_id: "toolu_06", duration_ms: 7,
      tool_input: { skill: "demo-plugin:demo", args: KEPT.skill_args }, tool_response: { success: true, commandName: "demo-plugin:demo" } },
    { ...base, prompt_id: turn.prompt_id, hook_event_name: "SubagentStart", agent_id: sub.agent_id, agent_type: "general-purpose" },
    { ...sub, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "toolu_07", duration_ms: 13,
      tool_input: { command: "echo sub" }, tool_response: { stdout: NEVER.output, stderr: "" } },
    { ...sub, hook_event_name: "SubagentStop", stop_hook_active: false, agent_transcript_path: agentTranscript,
      last_assistant_message: NEVER.last, background_tasks: [], session_crons: [] },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Agent", tool_use_id: "toolu_08", duration_ms: 1570, tool_input: agentInput,
      tool_response: { status: "completed", prompt: NEVER.agent_prompt, agentId: sub.agent_id, agentType: "general-purpose",
        content: [{ type: "text", text: NEVER.agent_reply }], resolvedModel: "claude-test-1", totalDurationMs: 1568, totalTokens: 34694,
        totalToolUseCount: 1, usage: { input_tokens: 2, output_tokens: 4 } } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Grep", tool_use_id: "toolu_09", duration_ms: 21,
      tool_input: { pattern: "def main", path: `${work}/src`, glob: "*.txt", output_mode: "content" },
      tool_response: { mode: "content", content: NEVER.output, numLines: 3 } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Glob", tool_use_id: "toolu_10", duration_ms: 5,
      tool_input: { pattern: "**/*.md" }, tool_response: { filenames: [`${work}/a.md`], numFiles: 1 } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "WebFetch", tool_use_id: "toolu_11", duration_ms: 800,
      tool_input: { url: `https://bob:${NEVER.secret}@docs.example.com:8443/guide/start?q=${NEVER.query_string}#top`, prompt: NEVER.fetch_prompt },
      tool_response: { bytes: 1200, code: 200, result: NEVER.output } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "WebSearch", tool_use_id: "toolu_12", duration_ms: 900,
      tool_input: { query: "posix append atomic" }, tool_response: { results: [NEVER.output] } },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "mcp__notes__create_page", tool_use_id: "toolu_13", duration_ms: 40,
      tool_input: { title: NEVER.mcp, body: NEVER.mcp.repeat(3), tags: ["a", "b"], draft: true }, tool_response: [{ type: "text", text: NEVER.output }] },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "NoteBoard", tool_use_id: "toolu_14", duration_ms: 1,
      tool_input: { items: [{ content: NEVER.mcp }] }, tool_response: { ok: true } },
    { ...turn, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: NEVER.last },
    { ...base, prompt_id: turn.prompt_id, hook_event_name: "SessionEnd", reason: "other" },
  ];
}

function codexEvents(work: string, transcript: string): Json[] {
  const base = { session_id: "0aaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee", transcript_path: transcript, cwd: work };
  const turn = { ...base, turn_id: "0aaaaaaa-0000-7111-8222-333333333333", model: "gpt-test-1", permission_mode: "bypassPermissions" };
  const patch = `*** Begin Patch\n*** Add File: made.txt\n+${NEVER.patch}\n*** Update File: src/app.txt\n@@\n-${NEVER.old}\n+${NEVER.patch}\n`
    + " *** Add File: not-a-header.txt\n*** Move to: src/main.txt\n*** Delete File: old.txt\n*** End Patch";
  return [
    { ...base, hook_event_name: "SessionStart", model: "gpt-test-1", permission_mode: "bypassPermissions", source: "startup" },
    { ...turn, hook_event_name: "UserPromptSubmit", prompt: KEPT.prompt },
    { ...turn, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "echo hi" }, tool_use_id: "exec-01" },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "echo hi" }, tool_use_id: "exec-01", tool_response: `${NEVER.output}\n` },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat build.log" }, tool_use_id: "exec-02",
      tool_response: "a log that says Exit code: 7 in its own text\n" },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "apply_patch", tool_input: { command: patch }, tool_use_id: "exec-03",
      tool_response: "Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess. Updated the following files:\nA made.txt\n" },
    { ...turn, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat build.log" }, tool_use_id: "exec-04",
      tool_response: "Exit code: 7\nWall time: 0 seconds\nOutput:\n" },
    { ...turn, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: NEVER.last },
    { ...base, hook_event_name: "SessionEnd", reason: "other" },
  ];
}

// A Grok event: camelCase keys, plus the snake_case copies Grok adds for the keys Claude Code uses.
function grok(event: string, pascal: string, fields: Json): Json {
  const mirror: Record<string, string> = { sessionId: "session_id", transcriptPath: "transcript_path", permissionMode: "permission_mode",
    toolName: "tool_name", toolInput: "tool_input", toolResult: "tool_response", toolUseId: "tool_use_id", durationMs: "duration_ms",
    lastAssistantMessage: "last_assistant_message" };
  const full: Json = { hookEventName: event, hook_event_name: pascal, timestamp: "2030-01-02T03:04:05.000000+00:00", permissionMode: "default", ...fields };
  for (const [camel, snake] of Object.entries(mirror)) if (camel in full) full[snake] = full[camel];
  return full;
}

function grokEvents(work: string): Json[] {
  const [parent, child] = ["0bbbbbbb-1111-7222-8333-444444444444", "0bbbbbbb-5555-7666-8777-888888888888"];
  const main = { sessionId: parent, cwd: work, workspaceRoot: work, transcriptPath: `${work}/.grok-session/updates.jsonl` };
  const kid = { sessionId: child, cwd: work, workspaceRoot: work, subagentType: "general-purpose" };
  const shell = (command: string, code: number) => ({ type: "Bash", output: [104, 105, 10], output_for_prompt: `exit: ${code}\n${NEVER.output}`,
    exit_code: code, command, timed_out: false, current_dir: work });
  const spawn = { description: "Check the parser", prompt: NEVER.agent_prompt, background: false };
  return [
    grok("session_start", "SessionStart", { source: "new", sessionId: parent, cwd: work, workspaceRoot: work }),
    grok("user_prompt_submit", "UserPromptSubmit", { prompt: KEPT.prompt, promptId: "p-1", sessionId: parent, cwd: work }),
    grok("pre_tool_use", "PreToolUse", { toolName: "run_terminal_command", toolUseId: "call-01", toolInput: { command: "echo hi" }, ...main }),
    grok("post_tool_use", "PostToolUse", { toolName: "run_terminal_command", toolUseId: "call-01", durationMs: 135,
      toolInput: { command: "echo hi", description: NEVER.description }, toolResult: shell("echo hi", 0), ...main }),
    grok("post_tool_use", "PostToolUse", { toolName: "run_terminal_command", toolUseId: "call-02", durationMs: 128,
      toolInput: { command: "ls /nowhere-zzz" }, toolResult: shell("ls /nowhere-zzz", 1), ...main }),
    grok("post_tool_use", "PostToolUse", { toolName: "read_file", toolUseId: "call-03", durationMs: 4, toolInput: { target_file: "./note.txt" },
      toolResult: { type: "ReadFile", FileContent: { content: NEVER.file, raw_output: NEVER.file, total_lines: 1, absolute_path: `${work}/note.txt` } }, ...main }),
    grok("post_tool_use", "PostToolUse", { toolName: "notes__create_page", toolUseId: "call-04", durationMs: 30,
      toolInput: { title: NEVER.mcp }, toolResult: NEVER.output, ...main }),
    grok("post_tool_use_failure", "PostToolUseFailure", { toolName: "grep", toolUseId: "call-05", toolInput: { pattern: "x(" },
      error: `Tool \`grep\` failed to start\n${KEPT.error}`, ...main }),
    grok("subagent_start", "SubagentStart", { subagentId: child, subagentType: "general-purpose", description: "Check the parser", ...main }),
    grok("user_prompt_submit", "UserPromptSubmit", { prompt: KEPT.prompt, promptId: "p-2", ...kid }),
    grok("post_tool_use", "PostToolUse", { toolName: "run_terminal_command", toolUseId: "call-06", durationMs: 126,
      toolInput: { command: "echo sub" }, toolResult: shell("echo sub", 0), ...kid }),
    grok("subagent_stop", "SubagentStop", { subagentId: child, phase: "gate", stopHookActive: false, lastAssistantMessage: NEVER.last, ...kid }),
    grok("session_end", "SessionEnd", { reason: "shutdown", ...kid }),
    grok("post_tool_use", "PostToolUse", { toolName: "spawn_subagent", toolUseId: "call-07", durationMs: 4473, toolInput: spawn,
      toolResult: { type: "SubagentCompleted", output: NEVER.agent_reply, subagent_id: child, subagent_type: "general-purpose", tool_calls: 1, turns: 1, duration_ms: 4008 },
      ...main }),
    grok("stop", "Stop", { reason: "end_turn", lastAssistantMessage: NEVER.last, ...main }),
    grok("session_end", "SessionEnd", { reason: "shutdown", ...main }),
  ];
}

const [AGY_PARENT, AGY_CHILD] = ["0ccccccc-1111-4222-8333-444444444444", "0ccccccc-5555-4666-8777-888888888888"];

// An Antigravity session in the shape agy 1.5.25 sends (synthetic: names and texts made up).
function agyEvents(work: string, transcript: string): Json[] {
  const base = { conversationId: AGY_PARENT, rootConversationId: AGY_PARENT, cwd: work, workspacePaths: [work], modelName: "gemini-test-high",
    transcriptPath: transcript, artifactDirectoryPath: `${work}/.artifacts`, lastUserInput: KEPT.prompt };
  const kid = { ...base, conversationId: AGY_CHILD };
  const call = (name: string, args: Json, id: string, more: Json) => ({ ...base, hookEventName: "PostToolUse", stepIdx: 2, toolCall: { args, id, name }, ...more });
  return [
    { ...base, hookEventName: "SessionStart" },
    { ...base, hookEventName: "PreInvocation", invocationNum: 0, initialNumSteps: 1 },
    { ...base, hookEventName: "PreToolUse", stepIdx: 2, toolCall: { args: { CommandLine: "echo hi" }, id: "call_01", name: "run_command" } },
    call("run_command", { CommandLine: "echo hi", WaitMsBeforeAsync: 5000, toolSummary: NEVER.description }, "call_01",
      { error: "", result: `Command exited with code 0.\n\nCommand output:\n${NEVER.output}\r\n` }),
    { ...base, hookEventName: "PostInvocation", invocationNum: 0, initialNumSteps: 1 },
    { ...base, hookEventName: "PreInvocation", invocationNum: 1, initialNumSteps: 3 },
    call("run_command", { CommandLine: "ls /nowhere-zzz" }, "call_02", { error: "", result: `Command exited with code 2.\n\nCommand output:\n${NEVER.output}` }),
    call("read_file", { Path: `${work}/note.txt` }, "call_03", { error: "", result: NEVER.file }),
    call("replace_file_content", { TargetFile: `${work}/note.txt`, Instruction: NEVER.description,
      ReplacementChunks: [{ TargetContent: NEVER.old, ReplacementContent: NEVER.file }] }, "call_04", { error: "", result: NEVER.output }),
    call("grep_search", { SearchPath: work, Query: "def main" }, "call_05", { error: `grep failed\n${KEPT.error}`, result: "" }),
    call("call_mcp_tool", { ServerName: "notes", ToolName: "create_page", Arguments: { title: NEVER.mcp } }, "call_06", { error: "", result: NEVER.output }),
    { ...kid, hookEventName: "PostToolUse", toolCall: { args: { CommandLine: "echo sub" }, id: "call_07", name: "run_command" },
      error: "", result: "Command exited with code 0.\n\nCommand output:\nsub\n" },
    { ...base, hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", fullyIdle: true, continuationActive: false, error: "", executionNum: 0 },
  ];
}

// transcript_full.jsonl as agy writes it: one step a line, a model call's tokens on its step.
function agyTranscript(path: string, pad = ""): void {
  const step = (i: number, type: string, more: Json) => JSON.stringify({ step_index: i, source: "MODEL", type, status: "DONE", created_at: "2030-01-02T03:04:05Z", ...more });
  write(path, [
    JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", content: KEPT.prompt }),
    step(1, "PLANNER_RESPONSE", { model: "gemini-test-low", input_tokens: 14000, cache_read_tokens: 0, output_tokens: 200,
      thinking: NEVER.transcript, tool_calls: [{ name: "run_command", args: { CommandLine: "echo hi" } }] }),
    step(2, "GENERIC", { status: "ERROR", error: NEVER.output, ...(pad ? { pad } : {}) }),
    step(3, "PLANNER_RESPONSE", { model: "gemini-test-high", input_tokens: 2300, cache_read_tokens: 11900, output_tokens: 40, thinking: NEVER.transcript }),
  ].join("\n") + "\n");
}

// Each record as its event, or for a tool call as [tool, class, ok, exit, duration_ms].
const brief = (r: Json) => (r.event === "tool" ? [r.tool, r.tool_class, r.ok ?? null, r.exit ?? null, r.duration_ms ?? null] : r.event);
const _ = null;

const CLAUDE_WANT = ["session_start", "prompt", ["Bash", "shell", true, _, 697], ["Bash", "shell", false, 1, 17], ["Read", "read", true, _, 4],
  ["Write", "write", true, _, 9], ["Edit", "edit", true, _, 6], ["Skill", "skill", true, _, 7], "subagent_start", ["Bash", "shell", true, _, 13], "subagent_stop",
  ["Agent", "agent", true, _, 1570], ["Grep", "search", true, _, 21], ["Glob", "search", true, _, 5], ["WebFetch", "web", true, _, 800],
  ["WebSearch", "web", true, _, 900], ["mcp__notes__create_page", "mcp", true, _, 40], ["NoteBoard", "other", true, _, 1], "session_end"];
const CODEX_WANT = ["session_start", "prompt",
  ["Bash", "shell", _, _, _], // Codex does not say how a command ended
  ["Bash", "shell", _, _, _], // "Exit code: 7" in the command's own output is not a status
  ["apply_patch", "edit", true, 0, _], // the header Codex writes is
  ["Bash", "shell", _, _, _], // nor is a file that starts like that header
  "session_end"];
const GROK_WANT = ["session_start", "prompt", ["run_terminal_command", "shell", true, 0, 135], ["run_terminal_command", "shell", false, 1, 128],
  ["read_file", "read", _, _, 4], // Grok does not say whether a read worked
  ["notes__create_page", "mcp", _, _, 30], ["grep", "search", false, _, _], "subagent_start", "prompt", ["run_terminal_command", "shell", true, 0, 126],
  "subagent_stop", "session_end", ["spawn_subagent", "agent", _, _, 4473], "session_end"];
const AGY_WANT = ["session_start", "prompt", // the first model call of the turn only
  ["run_command", "shell", true, 0, _], ["run_command", "shell", false, 2, _], ["read_file", "read", true, _, _], // an empty error: it worked
  ["replace_file_content", "edit", true, _, _], ["grep_search", "search", false, _, _], ["call_mcp_tool", "mcp", true, _, _], ["run_command", "shell", true, 0, _], "turn_end"];

const tool = (more: Json) => build({ hook_event_name: "PostToolUse", session_id: "s", cwd: "/w", ...more }, "box-a", 0) as Json;
const bash = (command: unknown, more: Json = {}) => tool({ tool_name: "Bash", tool_input: { command }, ...more });

// --- one record, built in this process -------------------------------------------------------

describe("record", () => {
  test("a shell command keeps its text, redacted and capped, and its length", () => {
    expect(bash("ls -la").args).toEqual({ command: "ls -la", command_chars: 6 });
    for (const [text, secret] of COMMAND_SECRETS) {
      const args = bash(text).args;
      expect([text, args.command.includes(secret), args.command_chars]).toEqual([text, false, chars(text)]);
    }
    for (const text of COMMAND_PLAIN) expect(bash(text).args.command).toBe(text);
    expect(tool({ tool_name: "Bash", tool_input: { command: "sleep 9", run_in_background: true } }).args.background).toBe(true);
    const long = bash(`echo ${"word ".repeat(1000)}`).args;
    expect([chars(long.command), long.command.at(-1), long.command_chars]).toEqual([COMMAND_MAX, "…", 5005]);
  });

  test("a command sent as words: each word redacted before the join, a credential flag's value replaced whole", () => {
    expect(bash(["bash", "-lc", "git log --oneline | head -3"]).args).toEqual({ command: "bash -lc 'git log --oneline | head -3'", command_chars: 38 });
    expect(bash(["bash", "-lc", "export DATABASE_PASSWORD='plain word' && ./migrate"]).args)
      .toEqual({ command: `bash -lc 'export DATABASE_PASSWORD=[redacted] && ./migrate'`, command_chars: 69 });
    const secret = "tail of the value";
    for (const words of [["tool", "--password", `it's ${secret}`], ["mysql", "-u", "root", "-p", `it's ${secret}`], ["curl", "-u", `alice:it's ${secret}`, "https://e.com"],
      ["tool", "--token", `"${secret}"`], ["tool", "--password", secret], ["docker", "login", "-u", "bob", "-p", `it's ${secret}`], ["sudo", "mysql", "-p", `it's ${secret}`]]) {
      const command = String(bash(words).args.command);
      expect([words, command.includes("tail"), command.includes(MARK)]).toEqual([words, false, true]);
    }
    expect(bash(["git", "commit", "-m", "it's done"]).args.command).toBe(`git commit -m 'it'"'"'s done'`);
    expect(bash(["bash", "-lc", "grep -rn \"it's\" docs"]).args.command).toBe(`bash -lc 'grep -rn "it'"'"'s" docs'`);
  });

  test("a model's name is kept with credentials redacted", () => {
    const token = `gh${"p_"}${"Zq3".repeat(12)}`;
    const models = ["UserPromptSubmit", "SessionStart", "SessionEnd", "PostToolUse"].map((name) => build({ hook_event_name: name, session_id: "s", model: token }, "box-a")?.model);
    expect([...models, bash("ls", { model: "gpt-test-1" }).model]).toEqual([MARK, MARK, MARK, MARK, "gpt-test-1"]);
  });

  test("codex: apply_patch under a shell tool is an edit, by its headers", () => {
    const patch = `*** Begin Patch\n*** Update File: a.py\n@@\n-x\n+${NEVER.patch}\n*** End Patch`;
    const r = tool({ turn_id: "t", tool_name: "shell", tool_input: { command: ["apply_patch", patch] }, tool_response: "Exit code: 0\nWall time: 1\nOutput:\nok" });
    expect([r.tool_class, r.args, r.exit, JSON.stringify(r).includes(NEVER.patch)]).toEqual(["edit", { paths: ["a.py"], files: 1, bytes: patch.length }, 0, false]);
  });

  test("the repository: found without git, a worktree named after its main checkout", () => {
    const folder = fresh("repos");
    const main = join(folder, "repos", "tool-shed");
    mkdirSync(join(main, ".git", "worktrees", "side"), { recursive: true });
    mkdirSync(join(main, "src", "deep"), { recursive: true });
    const side = join(folder, "repos", "tool-shed-side");
    write(join(side, ".git"), `gitdir: ${main}/.git/worktrees/side\n`);
    const repo = (cwd: unknown) => tool({ cwd, tool_name: "LS" }).repo;
    expect([main, join(main, "src", "deep"), side, folder, "relative/path", null].map(repo)).toEqual(["tool-shed", "tool-shed", "tool-shed", null, null, null]);
  });

  test("a prompt: its text redacted and capped, its length, the command it starts with", () => {
    const prompt = (text: string) => build({ hook_event_name: "UserPromptSubmit", session_id: "s", prompt: text }, "box-a") as Json;
    expect(["/atlas-compound:status now", "/clear", "/work/x is broken", "hello /status"].map((t) => prompt(t).command)).toEqual(["atlas-compound:status", "clear", undefined, undefined]);
    const said = prompt(`deploy with password=plainword and ghp_${"a1".repeat(18)} please ${"x".repeat(600)}`);
    expect([said.prompt.slice(0, 46), chars(said.prompt), said.prompt_chars]).toEqual(["deploy with password=[redacted] and [redacted]", TEXT_MAX, 683]);
  });

  test("encode(): a line of the cap is kept whole, a longer record loses parts in order and says so", () => {
    const edge = (more: number) => encode({ v: 1, session: "s", pad: "p".repeat(LINE_MAX - 31 + more) });
    expect([edge(0)?.length, JSON.parse(String(edge(1)))]).toEqual([LINE_MAX, { v: 1, session: "s", cut: true }]);
    const fat: Json = { v: 1, ts: "2030-01-02T03:04:05.000Z", machine: "box-a", agent: "claude", session: "s", event: "tool", cwd: "c".repeat(100),
      error_chars: 100, args: { path: "a".repeat(LINE_MAX * 0.6) }, instructions: [{ path: "q".repeat(LINE_MAX * 0.6) }] };
    const first = JSON.parse(String(encode({ ...fat })));
    expect([Object.keys(first).sort(), first.cut]).toEqual([["agent", "cut", "cwd", "error_chars", "event", "instructions", "machine", "session", "ts", "v"], true]);
    expect(String(encode({ x: "\ud83d", ["k\udc00"]: { a: 1 } }))).toBe('{"x":"\ufffd","k\ufffd":{"a":1}}\n');
    fat.tool = "x".repeat(LINE_MAX);
    expect(JSON.parse(String(encode({ ...fat })))).toEqual({ v: 1, ts: fat.ts, machine: "box-a", agent: "claude", session: "s", event: "tool", cut: true });
  });
});

// --- the hook, through log-hook.sh --------------------------------------------------------------

test("each event of each harness gives the expected record", () => {
  const folder = fresh("records");
  const work = join(folder, "work");
  mkdirSync(work);
  const filler = JSON.stringify({ type: "user", message: { role: "user", content: NEVER.transcript.repeat(40) } });
  const transcript = write(join(folder, "claude-transcript.jsonl"), [...Array(400).fill(filler),
    JSON.stringify({ type: "assistant", message: { role: "assistant", model: "claude-test-9", id: "msg_1", content: [{ type: "text", text: NEVER.transcript }], usage: { input_tokens: 3, output_tokens: 9 } } }),
    JSON.stringify({ type: "assistant", message: { role: "assistant", model: "<synthetic>", content: [] } }),
    JSON.stringify({ type: "last-prompt", lastPrompt: KEPT.prompt }),
    JSON.stringify({ type: "cost-state", totalCostUSD: 0.2809205, totalDuration: 10491, modelUsage: {
      "claude-test-9": { inputTokens: 18, outputTokens: 564, cacheReadInputTokens: 232405, cacheCreationInputTokens: 76009 },
      "claude-test-small": { inputTokens: 2, outputTokens: 36, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } }),
  ].join("\n") + "\n");
  expect(statSync(transcript).size).toBeGreaterThan(256 * 1024); // longer than the part that is read
  const agentTranscript = write(join(folder, "agent-transcript.jsonl"), `${JSON.stringify({ type: "assistant", isSidechain: true,
    message: { role: "assistant", model: "claude-test-small", content: [{ type: "text", text: NEVER.transcript }] } })}\n`);
  const count = (total: number) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: {
    input_tokens: total, cached_input_tokens: total - 100, output_tokens: Math.floor(total / 100), total_tokens: total } } } });
  const rollout = write(join(folder, "sessions", "2030", "01", "02", "rollout-2030-01-02T03-04-05-0aaaaaaa.jsonl"), [
    JSON.stringify({ type: "turn_context", payload: { model: "gpt-test-1", cwd: work, summary: NEVER.transcript } }), count(19370),
    JSON.stringify({ type: "response_item", payload: { type: "message", content: NEVER.transcript } }), count(117564),
    JSON.stringify({ type: "event_msg", payload: { type: "task_complete", last_agent_message: NEVER.last } }),
  ].join("\n") + "\n");
  const agyFile = join(folder, "agy", "transcript_full.jsonl");
  agyTranscript(agyFile);

  const box = new Box();
  // What a harness leaves in a hook's environment: none of it may reach the log.
  const env = { CLAUDE_CODE_MESSAGING_TOKEN: NEVER.env, ATLAS_SECRET_PROBE: NEVER.env };
  const sets: [string, Json[], unknown[]][] = [["claude", claudeEvents(work, transcript, agentTranscript), CLAUDE_WANT], ["codex", codexEvents(work, rollout), CODEX_WANT],
    ["grok", grokEvents(work), GROK_WANT], ["antigravity", agyEvents(work, agyFile), AGY_WANT]];
  for (const [agent, events, want] of sets) {
    for (const event of events) box.run(event, { env });
    expect(sorted(records(box.data).filter((r) => r.agent === agent).map(brief))).toEqual(sorted(want));
  }
  const logged = records(box.data);
  expect([new Set(logged.map((r) => r.machine)), new Set(logged.map((r) => r.v))]).toEqual([new Set(["box-a"]), new Set([1])]);
  expect(files(box.data)).toEqual(["11111111-2222-4333-8444-555555555555", "0aaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee", "0bbbbbbb-1111-7222-8333-444444444444",
    "0bbbbbbb-5555-7666-8777-888888888888", AGY_PARENT].map((s) => `logs/box-a/${month()}/${s}.jsonl`).sort()); // an Antigravity subagent's calls in its root's file
  for (const path of [box.data, ...files(box.data).map((p) => join(box.data, p))]) {
    for (let at = path; at.startsWith(box.data); at = dirname(at)) expect([at, statSync(at).mode & 0o777]).toEqual([at, statSync(at).isDirectory() ? 0o700 : 0o600]);
  }
  const text = logText(box.data);
  for (const [what, marker] of Object.entries(NEVER)) expect([what, text.includes(marker)]).toEqual([what, false]);
  for (const banned of ["OUTPUT", "CONTENT", "last_assistant_message", "tool_response", "toolResult", "output_for_prompt"]) expect([banned, text.includes(banned)]).toEqual([banned, false]);
  for (const [what, marker] of Object.entries(KEPT)) expect([what, text.includes(marker)]).toEqual([what, true]);
  for (const real of [...REAL_NAMES, box.home]) expect(text.includes(real)).toBe(false);

  const by = (agent: string, match: Json = {}) => logged.filter((r) => r.agent === agent && Object.entries(match).every(([k, v]) => r[k] === v));
  // [agent, what picks out exactly one record, fields it holds]
  const error = `Exit code 1\nls: /nowhere-zzz: ${KEPT.error}`;
  const gerror = `Tool \`grep\` failed to start\n${KEPT.error}`;
  const [gparent, gchild, sub] = ["0bbbbbbb-1111-7222-8333-444444444444", "0bbbbbbb-5555-7666-8777-888888888888", "a1b2c3d4e5f6a7b8c"];
  const ONE: [string, Json, Json][] = [
    ["claude", { event: "session_start" }, { source: "startup" }],
    ["claude", { event: "prompt" }, { prompt: KEPT.prompt, prompt_chars: KEPT.prompt.length }],
    ["claude", { tool_use_id: "toolu_01" }, { args: { command: "echo hi", command_chars: 7, out_lines: 1 }, in_subagent: undefined }],
    ["claude", { tool_use_id: "toolu_02" }, { error, error_chars: error.length, exit: 1 }],
    ["claude", { tool_use_id: "toolu_03" }, { args: { path: `${work}/note.txt`, lines: 2 } }],
    ["claude", { tool_use_id: "toolu_04" }, { args: { path: `${work}/new.txt`, bytes: NEVER.file.length + 10, lines: 2 } }],
    ["claude", { tool_use_id: "toolu_05" }, { args: { path: `${work}/new.txt`, old_bytes: NEVER.old.length, new_bytes: NEVER.file.length, replace_all: true } }],
    ["claude", { tool_use_id: "toolu_06" }, { skill: "demo-plugin:demo", args: { args: KEPT.skill_args } }],
    ["claude", { tool_use_id: "toolu_07" }, { in_subagent: true, agent_id: sub, agent_type: "general-purpose" }],
    ["claude", { event: "subagent_stop" }, { agent_id: sub, agent_type: "general-purpose", model: "claude-test-small", in_subagent: undefined }],
    ["claude", { tool_use_id: "toolu_08" }, { subagent_type: "general-purpose", sub_id: sub, sub_model: "claude-test-1", sub_tokens: 34694, sub_tool_calls: 1,
      sub_duration_ms: 1568, args: { description: "Check the parser", prompt_chars: NEVER.agent_prompt.length } }],
    ["claude", { tool_use_id: "toolu_09" }, { args: { pattern: "def main", path: `${work}/src`, glob: "*.txt" } }],
    ["claude", { tool_use_id: "toolu_11" }, { args: { url: "https://[redacted]@docs.example.com:8443/guide/start?q=[redacted]#top" } }],
    ["claude", { tool_use_id: "toolu_12" }, { args: { query: "posix append atomic" } }],
    ["claude", { tool_use_id: "toolu_13" }, { args: { keys: { title: NEVER.mcp.length, body: 3 * NEVER.mcp.length, tags: null, draft: null } } }],
    ["claude", { tool_use_id: "toolu_14" }, { args: { keys: { items: null } } }],
    ["claude", { event: "session_end" }, { reason: "other", model: "claude-test-9", tokens_in: 18 + 232405 + 76009 + 2, tokens_cached: 232405, tokens_out: 600, cost_usd: 0.280921 }],
    ["codex", { tool_use_id: "exec-01" }, { model: "gpt-test-1" }],
    // a header inside a file's content is not one
    ["codex", { tool_use_id: "exec-03" }, { args: { paths: ["made.txt", "src/app.txt", "src/main.txt", "old.txt"], files: 4, bytes: expect.any(Number) } }],
    ["codex", { event: "session_end" }, { reason: "other", model: "gpt-test-1", tokens_in: 117564, tokens_cached: 117464, tokens_out: 1175 }],
    ["grok", { event: "session_start" }, { source: "new", model: undefined }],
    ["grok", { tool_use_id: "call-03" }, { args: { path: "./note.txt", lines: 1 } }],
    ["grok", { tool_use_id: "call-04" }, { args: { keys: { title: NEVER.mcp.length } } }],
    ["grok", { tool_use_id: "call-05" }, { error: gerror, error_chars: gerror.length }],
    ["grok", { event: "subagent_start" }, { session: gparent, agent_id: gchild, in_subagent: undefined }],
    ["grok", { tool_use_id: "call-07" }, { subagent_type: "general-purpose", sub_id: gchild, sub_tool_calls: 1, sub_duration_ms: 4008, sub_model: undefined }],
    ["antigravity", { event: "prompt" }, { prompt_chars: KEPT.prompt.length, model: "gemini-test-high" }],
    ["antigravity", { tool_use_id: "call_01" }, { args: { command: "echo hi", command_chars: 7, out_lines: 1 } }],
    ["antigravity", { tool_use_id: "call_03" }, { args: { path: `${work}/note.txt` } }],
    ["antigravity", { tool_use_id: "call_04" }, { args: { path: `${work}/note.txt`, old_bytes: NEVER.old.length, new_bytes: NEVER.file.length, edits: 1 } }],
    ["antigravity", { tool_use_id: "call_05" }, { args: { pattern: "def main", path: work }, error: `grep failed\n${KEPT.error}` }],
    ["antigravity", { tool_use_id: "call_06" }, { args: { keys: { ServerName: 5, ToolName: 11, Arguments: null } } }],
    ["antigravity", { tool_use_id: "call_07" }, { session: AGY_PARENT, in_subagent: true, agent_id: AGY_CHILD }],
    ["antigravity", { event: "turn_end" }, { reason: "NO_TOOL_CALL", model: "gemini-test-high", tokens_in: 28200, tokens_cached: 11900, tokens_out: 240 }],
  ];
  for (const [agent, match, want] of ONE) {
    const found = by(agent, match);
    expect([agent, match, found.length, Object.fromEntries(Object.keys(want).map((k) => [k, found[0]?.[k]]))]).toEqual([agent, match, 1, want]);
  }
  // A Grok subagent has a session of its own, every event in it marked
  const child = by("grok", { session: gchild });
  expect(child.map((r) => [r.event, r.in_subagent, r.agent_id, r.agent_type])).toEqual(["prompt", "tool", "subagent_stop", "session_end"].map((e) => [e, true, gchild, "general-purpose"]));
}, 120_000);

describe("the gate", () => {
  const event = { hook_event_name: "PostToolUse", session_id: "off", cwd: "/w", tool_name: "Bash", tool_input: { command: "echo hi" } };
  const agy = { conversationId: "c-deliver", hookEventName: "PostToolUse", cwd: "/w", toolCall: { name: "run_command", args: { CommandLine: "ls" } } };

  test("on only when the config file says ATLAS_COMPOUND_LOG=1, in the forms the launcher and hook.ts both read", () => {
    const forms: [string, boolean][] = [["", false], ["ATLAS_COMPOUND_LOG=0", false], ["ATLAS_COMPOUND_LOG=yes", false], ["ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_LOG=", false],
      ["ATLAS_COMPOUND_LOG=1", true], ["export ATLAS_COMPOUND_LOG=1", true], ['ATLAS_COMPOUND_LOG="1"', true], ["ATLAS_COMPOUND_LOG='1'", true],
      ["ATLAS_COMPOUND_LOG=0\nATLAS_COMPOUND_LOG=1", true]];
    for (const [form, want] of forms) {
      const box = new Box({ log: null });
      box.config(`ATLAS_COMPOUND_DATA=${box.data}\nATLAS_MACHINE=box-a\n${form}\n`);
      box.run(event, { env: { ATLAS_COMPOUND_LOG: "1" } }); // the environment does not turn it on: the file only
      box.run(agy, { args: ["antigravity"], cwd: "/" }); // `{}` on stdout, log on or off
      expect([form, records(box.data).length, files(box.root).filter((p) => !p.startsWith("data/")).length]).toEqual([form, want ? 2 : 0, 1]);
    }
    const missing = new Box();
    unlinkSync(missing.cfg);
    missing.run(event);
    expect(files(missing.root)).toEqual([]);
  }, 60_000);

  test("Bun from $HOME/.bun/bin when PATH has none, with its flags from the launcher alone (a BUN_OPTIONS preload never runs)", () => {
    const box = new Box();
    mkdirSync(join(box.home, ".bun", "bin"), { recursive: true });
    symlinkSync(BUN, join(box.home, ".bun", "bin", "bun"));
    const marker = join(box.root, "preloaded");
    const preload = write(join(box.root, "preload.ts"), `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x");\n`);
    box.run(event, { env: { PATH: fresh("path"), BUN_OPTIONS: `--preload ${preload}` } });
    expect([existsSync(marker), records(box.data).length]).toEqual([false, 1]);
  }, 30_000);

  test("run by its own path, by a path from the plugin's folder (Antigravity), never by a bare name", () => {
    const box = new Box();
    box.run(event, { launcher: "log-hook.sh", cwd: dirname(LAUNCHER) });
    expect(records(box.data).length).toBe(0);
    box.run(event, { launcher: "./scripts/log-hook.sh", cwd: PLUGIN });
    box.run(event);
    expect(records(box.data).length).toBe(2);
  }, 60_000);

  test("the hooks files run log-hook.sh on the logged events, never on PreToolUse", () => {
    const read = (path: string) => JSON.parse(readFileSync(join(PLUGIN, path), "utf8"));
    const agy: Record<string, Json[]> = read("hooks.json")["atlas-compound"];
    const claude: Record<string, Json[]> = read(read(".claude-plugin/plugin.json").hooks).hooks;
    expect([Object.keys(agy).sort(), [...new Set(Object.values(agy).flat().flatMap((e) => e.hooks ?? [e]).map((h: Json) => h.command))], Object.keys(claude).sort()])
      .toEqual([["PostToolUse", "PreInvocation", "SessionStart", "Stop"], ['"./scripts/log-hook.sh" antigravity'],
        ["PostToolUse", "PostToolUseFailure", "SessionEnd", "SessionStart", "SubagentStart", "SubagentStop", "UserPromptSubmit"]]);
    // Every hook in the background but the session end's, which could be cut short when the session closes.
    for (const [name, groups] of Object.entries(claude)) expect([name, groups.flatMap((g) => g.hooks.map((h: Json) => h.async === true))]).toEqual([name, groups.flatMap((g) => g.hooks.map(() => name !== "SessionEnd"))]);
  });
});

test("where the log goes: the pinned folder, else the state folder, never a configured checkout", () => {
  const event = { hook_event_name: "SessionStart", session_id: "where/../odd id", cwd: "/w" };
  const odd = stem("where/../odd id");
  const pinned = new Box({ machine: "box-b" });
  pinned.run(event);
  expect([files(pinned.data), records(pinned.data)[0].session]).toEqual([[`logs/box-b/${month()}/${odd}.jsonl`], "where/../odd id"]);
  const market = fresh("market");
  write(join(market, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "m", plugins: [{ name: "atlas-compound", source: "./plugins/atlas-compound" }] }));
  const box = new Box({ machine: null });
  box.config(`ATLAS_COMPOUND_LOG=1\nATLAS_COMPOUND_REPO=${market}\n`);
  box.run(event);
  const tag = readFileSync(join(box.state, "atlas", "compound", "machine-id"), "utf8").trim();
  expect(files(box.state)).toEqual([`atlas/compound/logs/${tag}/${month()}/${odd}.jsonl`, "atlas/compound/machine-id"]);
  expect([files(market), files(box.home)]).toEqual([[".claude-plugin/marketplace.json"], []]);
  expect(REAL.host.length >= 3 && tag.includes(REAL.host.toLowerCase())).toBe(false);
}, 60_000);

describe("shell lines", () => {
  // [line, the programs it starts as program words, via, piped]
  const run = (line: string, dir: string | null = null) => steps(line, dir).map((s) => [s.argv.join(" "), s.via, s.piped]);

  test("each simple command in order: pipes, launchers, find -exec, xargs, sh -c and $()", () => {
    for (const [line, want] of [
      ["pier-find status | grep Path; pier-find query 'lex: x'", [["pier-find status", null, false], ["grep Path", null, true], ["pier-find query lex: x", null, false]]],
      ["a |& grep x; b | ( head -3 ); (c)| tail -1; d || (e)", [["a", null, false], ["grep x", null, true], ["b", null, false], ["head -3", null, true],
        ["c", null, false], ["tail -1", null, true], ["d", null, false], ["e", null, false]]],
      ["cd /v && find . -type f -name '*.md' -exec grep -nHF 'QY 4' {} +", [["find . -type f -name *.md", null, false], ["grep -nHF QY 4 {}", "find", false]]],
      ["find . -maxdepth 1 -name '-exec'; find . -exec", [["find . -maxdepth 1 -name", null, false], ["find .", null, false]]],
      ["rg -l felt . | xargs -n1 cat", [["rg -l felt .", null, false], ["cat", "xargs", false]]],
      ["timeout 60 bunx pier-find query x; env A=1 nice -n 5 rg y; command -v pier-find; command rg z", [["pier-find query x", null, false], ["rg y", null, false],
        ["rg z", null, false]]], // `command -v` prints a path and runs nothing
      ["/bin/zsh -lc 'cd /v && rg felt .'", [["rg felt .", "sh", false]]],
      ['x="$(pier-find query y)"; pier-find get "$(cat <<\'EOF\'\nlex: a\nEOF\n)"', [["pier-find query y", "$()", false], ["cat", "$()", false],
        ["pier-find get $(cat <<'EOF'\nlex: a\nEOF\n)", null, false]]],
      ["cat > note.md <<'END'\nrg secret .\nEND\nrg felt .; rg -F '<<' .", [["cat", null, false], ["rg felt .", null, false], ["rg -F << .", null, false]]],
      ['Q=/opt/pier-find; "$Q" status; for f in a b; do cat "$f.md"; done; cat {c,d}.md 2>/dev/null < in.txt', [["/opt/pier-find status", null, false],
        ["cat a.md b.md", null, false], ["cat c.md d.md", null, false]]],
    ] as [string, unknown[]][]) expect([line, run(line)]).toEqual([line, want]);
    expect(run("for f in $(find . -name '*.md'); do cat \"$f\"; done; s=$(<a.md); echo \"$s\"")).toEqual([["find . -name *.md", "$()", false], ["cat $f", null, false],
      ["cat a.md", "$()", false], ["echo $s", null, false]]); // a command's output is never a known value: its command runs once
    expect(steps("cat < in.txt")[0].input).toBe("in.txt");
    expect(steps("cd notes && cat a.md; cd /etc; ls", "/w").map((s) => s.dir)).toEqual(["/w/notes", "/etc"]);
    expect(run("rg 'unclosed")).toEqual([["rg unclosed", null, false]]); // a line cut inside a quote
  });

  test("quotes: quoted text is never a command, a redirection, a brace group or a variable", () => {
    for (const [line, want] of [
      [`R="$(pier-find query "frost sleeve")"`, [["pier-find query frost sleeve", "$()", false]]], // a $( ) in double quotes runs, its quotes its own
      [`echo '$(pier-find query felt)' "\\$(rg x)"`, [["echo $(pier-find query felt) $(rg x)", null, false]]],
      [`rg -F '<path>' x.md '>' "2>y"`, [["rg -F <path> x.md > 2>y", null, false]]],
      [`echo "{a,b}" '{c,d}' {e,f}`, [["echo {a,b} {c,d} e f", null, false]]],
      [`A=x; cat "$A/1" '$A/2' $A/3 \\$A`, [["cat x/1 $A/2 x/3 $A", null, false]]],
      ["rg felt .; cat <<<text\npier-find query x", [["rg felt .", null, false], ["cat", null, false], ["pier-find query x", null, false]]], // a here-string is a word
      ["export Q=/opt/pier-find; local -r D=/v; \"$Q\" status \"$D\"", [["/opt/pier-find status /v", null, false]]],
      ["(cd notes && cat a.md); cat b.md; ( cd y; c ); d", [["cat a.md", null, false], ["cat b.md", null, false], ["c", null, false], ["d", null, false]]],
      ["constructor --help; toString", [["constructor --help", null, false], ["toString", null, false]]],
    ] as [string, unknown[]][]) expect([line, run(line)]).toEqual([line, want]);
    expect(steps("(cd notes && cat a.md); cat b.md; ( cd y; c ); d", "/w").map((s) => s.dir)).toEqual(["/w/notes", "/w", "/w/y", "/w"]); // a group's cd ends with it
    expect(steps("cd - && cat a; cd -- x && cat b", "/w").map((s) => s.dir)).toEqual([null, "x"]);
  });

  test("expansion stays small: a word expands to 64 words at most, and no line is slow", () => {
    const start = performance.now();
    const json = `curl -s -d '[${Array.from({ length: 40 }, (_, i) => `{"id":${i},"ok":true}`).join(",")}]' x`;
    expect(steps(json)[0].argv.length).toBe(5); // quoted: no brace group
    expect(steps(`printf ${"{a,b}".repeat(400)}`)[0].argv.length).toBe(65);
    expect(steps(`for a in ${Array.from({ length: 64 }, (_, i) => `w${i}`).join(" ")}; do echo $a$a$a$a$a$a; done`)[0].argv.length).toBe(65);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test("text searches: the pattern, the files searched, and whether a pipe is searched", () => {
    const search = (line: string) => {
      const found = textSearch(steps(line).at(-1)!);
      return found && [found.program, found.pattern, found.targets, found.fromPipe];
    };
    for (const [line, want] of [
      ["printf x | grep -e '-r'", ["grep", "-r", [], true]], // a pattern, no -r
      ["ls | grep -r x", ["grep", "x", [], false]],
      ["printf x | git grep acme", ["git grep", "acme", [], false]], // git grep searches the repository
      ["git -C /n --no-pager grep -n felt", ["git grep", "felt", [], false]],
      ["rg --max-count 1 Path; rg --max-count=1 -g '*.md' felt notes", ["rg", "felt", ["notes"], false]],
      ["grep -ePath x; grep -ie pat f", ["grep", "pat", ["f"], false]],
      ["grep acme < /o/a.md", ["grep", "acme", ["/o/a.md"], false]],
      ["rg -r X felt a.md", ["rg", "felt", ["a.md"], false]], // rg's -r takes a replacement
      ["git log", null], ["cat a.md", null],
    ] as [string, unknown][]) expect([line, search(line)]).toEqual([line, want]);
  });

  test("a shell call's record keeps the size of its output, never the output", () => {
    const box = new Box();
    box.run({ hook_event_name: "PostToolUse", session_id: "s", cwd: "/w", tool_name: "Bash", tool_input: { command: "rg -n felt ." }, tool_response: { stdout: `${NEVER.output}\nb\n` } });
    const [r] = records(box.data);
    expect([r.args.out_lines, "lookup" in r, JSON.stringify(r).includes(NEVER.output)]).toEqual([2, false, false]);
  }, 60_000);
});

test("caps hold and no line is over the cap, whatever the event carries", () => {
  const box = new Box();
  const big = "x".repeat(200_000);
  const base = { hook_event_name: "PostToolUse", session_id: "caps", cwd: "/w" };
  const events = [
    { ...base, cwd: `/w/${"x".repeat(2000)}`, tool_name: "Bash", tool_use_id: "t".repeat(5000),
      tool_input: { command: `echo ${Array.from({ length: 50_000 }, (_, i) => `word${i}`).join(" ")}` }, tool_response: { stdout: big } },
    { ...base, tool_name: "Write", tool_input: { file_path: `/w/${"p".repeat(3000)}`, content: big } },
    { ...base, hook_event_name: "PostToolUseFailure", tool_name: "M".repeat(900), error: "error ".repeat(1500),
      tool_input: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`key${i}-${"k".repeat(90)}`, big])) },
    { ...base, tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n${Array.from({ length: 80 }, (_, i) => `*** Add File: ${"f".repeat(400)}${i}.txt\n+${big.slice(0, 50)}\n`).join("")}` } },
    { hook_event_name: "UserPromptSubmit", session_id: "s".repeat(5000), cwd: "/w", prompt: `/${"c".repeat(5000)}` },
  ];
  for (const event of events) box.run(event);
  const lines = logText(box.data).split("\n").slice(0, -1);
  expect(lines.length).toBe(events.length);
  expect(Math.max(...lines.map((l) => Buffer.byteLength(l) + 1))).toBeLessThanOrEqual(LINE_MAX);
  const logged = lines.map((l) => JSON.parse(l));
  const byTool = Object.fromEntries(logged.map((r) => [String(r.tool ?? r.event).slice(0, 5), r]));
  const shell = logged.filter((r) => r.tool === "Bash");
  expect([chars(shell[0].args.command), shell[0].args.command_chars > 300_000, chars(shell[0].cwd), shell[0].tool_use_id]).toEqual([COMMAND_MAX, true, PATH_MAX, "t".repeat(ID_MAX)]);
  expect([chars(byTool.Write.args.path), byTool.Write.args.bytes]).toEqual([PATH_MAX, 200_000]);
  const failure = logged.find((r) => r.event === "tool" && r.ok === false) as Json;
  expect([failure.tool, chars(failure.error), failure.error_chars, Object.keys(failure.args.keys).length]).toEqual(["M".repeat(ID_MAX), TEXT_MAX, 9000, 20]);
  expect([byTool.apply.args.paths.length, byTool.apply.args.files]).toEqual([PATHS, 80]);
  expect([byTool.promp.session, "command" in byTool.promp, byTool.promp.prompt_chars]).toEqual(["s".repeat(ID_MAX), false, 5001]);
}, 60_000);

describe("input", () => {
  test("malformed input logs nothing; fields of the wrong types give a record with what can be trusted", () => {
    const box = new Box();
    for (const data of ["this is not json", "", "[1, 2]", "null", '{"session_id": "s"}', JSON.stringify({ hook_event_name: ["PostToolUse"] })]) box.run(data);
    expect(files(box.data)).toEqual([]);
    box.run({ hook_event_name: "PostToolUse", session_id: 7, cwd: ["x"], tool_name: { a: 1 }, tool_input: "text", tool_response: 5, duration_ms: "fast", agent_id: 3 });
    const [r] = records(box.data);
    expect(r).toEqual({ v: 1, ts: r.ts, machine: "box-a", agent: "claude", session: "unknown", event: "tool", cwd: null, repo: null, tool: "unknown", tool_class: "other", ok: true, args: { keys: {} } });
  }, 60_000);

  test("a credential in a multi-MB prompt or command is redacted or cut, never kept", () => {
    const secret = `gh${"p_"}abcdefghijklmnopqrstuvwxyz0123456789`;
    const word = "fakepass739";
    const filler = "lorem ".repeat(500_000); // 3 MB
    const texts = [`deploy --password ${word} and ${secret} ${filler}`, `${"x ".repeat(2045)}${secret} --password ${word} ${filler}`,
      `${"y".repeat(4090)}${secret} ${filler}`, `${"😀".repeat(3000)} --password ${word} ${filler}`];
    const box = new Box();
    for (const [i, text] of texts.entries()) {
      box.run({ hook_event_name: "UserPromptSubmit", session_id: `p${i}`, cwd: "/w", prompt: text });
      box.run({ hook_event_name: "PostToolUse", session_id: `c${i}`, cwd: "/w", tool_name: "Bash", tool_input: { command: `echo ${text}` } });
      box.run({ hook_event_name: "PostToolUse", session_id: `w${i}`, cwd: "/w", turn_id: "t", tool_name: "exec_command", tool_input: { cmd: ["bash", "-lc", text] } });
    }
    const logged = logText(box.data);
    expect(records(box.data).length).toBe(3 * texts.length);
    for (const part of [word, secret.slice(0, 8), secret.slice(-8)]) expect([part, logged.includes(part)]).toEqual([part, false]);
  }, 60_000);
});

describe("files", () => {
  test("stdin held open: the hook ends at its deadline, quietly", async () => {
    const box = new Box();
    const started = performance.now();
    const held = Bun.spawn({ cmd: [BUN, "--no-env-file", "--no-install", HOOK, box.cfg], stdin: "pipe", stdout: "pipe", stderr: "pipe",
      env: { ...box.env(), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" }, cwd: "/" });
    held.stdin.write('{"hook_event_name": "UserPromptSubmit"');
    held.stdin.flush();
    const code = await held.exited; // stdin stays open: only the deadline can end it
    held.stdin.end();
    expect([code, await new Response(held.stdout).text(), performance.now() - started < 3500, files(box.data)]).toEqual([0, "", true, []]);
  }, 30_000);

  test("many hooks into one session file at once: every line whole JSON, the count exact", async () => {
    const box = new Box();
    const event = (i: number) => ({ hook_event_name: "PostToolUse", session_id: "burst", cwd: "/w", tool_name: "Bash", tool_use_id: `t${i}`,
      tool_input: { command: `echo ${i} ${"y".repeat(1900)}` } });
    await box.together(Array.from({ length: 32 }, (_, i) => event(i)));
    expect([files(box.data).length, logText(box.data).endsWith("}\n")]).toEqual([1, true]);
    expect(records(box.data).map((r) => Number(r.tool_use_id.slice(1))).sort((x, y) => x - y)).toEqual(Array.from({ length: 32 }, (_, i) => i));
  }, 120_000);
});

describe("machine", () => {
  const event = { hook_event_name: "UserPromptSubmit", session_id: "m", cwd: "/w", prompt: "hi" };
  const idFile = (box: Box) => join(box.state, "atlas", "compound", "machine-id");

  test("made when missing, then kept, by hooks that make it at once; a bad machine-id or ATLAS_MACHINE logs nothing", async () => {
    const box = new Box({ machine: null });
    await box.together(Array(8).fill(event));
    box.run(event);
    const tag = readFileSync(idFile(box), "utf8").trim();
    expect([tag, records(box.data).map((r) => r.machine), files(join(box.state, "atlas", "compound"))]).toEqual([expect.stringMatching(/^machine-[0-9a-f]{8}$/), Array(9).fill(tag), ["machine-id"]]);
    const bad = new Box({ machine: null });
    write(idFile(bad), "Not A Tag!\n");
    bad.run(event);
    const named = new Box({ machine: "Bad Tag" });
    named.run(event);
    expect([files(bad.data), readFileSync(idFile(bad), "utf8"), files(named.data)]).toEqual([[], "Not A Tag!\n", []]);
  }, 60_000);
});

test("instruction files: kind, path, size and hash, never a word of them", () => {
  const tmp = fresh("instr");
  const [home, repo] = [join(tmp, "home"), join(tmp, "instr", "repo")];
  const sub = join(repo, "sub");
  const texts: [string, string][] = [[join(home, ".claude", "CLAUDE.md"), `user rules ${NEVER.file}`], [join(home, ".claude", "rules", "a.md"), "rule a"],
    [join(home, ".claude", "rules", "deep", "b.md"), "rule b"], [join(home, ".claude", "rules", "later.md"), "---\npaths: src/**\n---\nlater"],
    [join(repo, "CLAUDE.md"), `project ${NEVER.file}`], [join(sub, "CLAUDE.local.md"), "local"], [join(repo, ".claude", "rules", "r.md"), "---\nname: r\n---\nr"],
    [join(repo, "AGENTS.md"), "agents root"], [join(sub, "AGENTS.md"), "agents sub"], [join(sub, "AGENTS.override.md"), "override sub"],
    [join(home, ".codex", "AGENTS.override.md"), "codex user override"], [join(home, ".codex", "AGENTS.md"), "codex user"],
    [join(home, ".gemini", "config", "rules", "g.md"), "gemini rule"], [join(repo, ".agents", "rules", "y.md"), "agy rule"],
    [join(repo, ".grok", "rules", "k.md"), "grok rule"], [join(repo, ".cursor", "rules", "c.md"), "cursor rule"]];
  for (const [path, text] of texts) write(path, text);
  mkdirSync(join(repo, ".git"));
  symlinkSync(join(home, ".claude", "CLAUDE.md"), join(home, ".gemini", "GEMINI.md"));
  const project = repo.replace(/[^A-Za-z0-9]/g, "-");
  write(join(home, ".claude", "projects", project, "memory", "MEMORY.md"), "- [x](x.md) one memory");
  const side = join(tmp, "instr", "side");
  write(join(side, ".git"), `gitdir: ${repo}/.git/worktrees/side\n`);
  const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 16);
  const found = (agent: string, cwd: unknown) => instructions(agent, cwd, home);
  const listed = (agent: string, cwd: string) => found(agent, cwd).filter((e) => e.kind !== "managed").map((e) => [e.kind, e.path]);
  const memory = ["memory", `~/.claude/projects/${project}/memory/MEMORY.md`];

  // Claude Code: a rule with paths: is not loaded at start; a linked worktree shares its main checkout's auto memory.
  expect(listed("claude", sub)).toEqual([["user", "~/.claude/CLAUDE.md"], ["user-rule", "~/.claude/rules/a.md"], ["user-rule", "~/.claude/rules/deep/b.md"],
    ["project", "CLAUDE.md"], ["project-local", "sub/CLAUDE.local.md"], ["rule", ".claude/rules/r.md"], memory]);
  expect(listed("claude", side).slice(-1)).toEqual([memory]);
  expect(found("claude", sub).find((e) => e.path === "CLAUDE.md")).toEqual({ kind: "project", path: "CLAUDE.md", bytes: statSync(join(repo, "CLAUDE.md")).size, sha: sha(join(repo, "CLAUDE.md")) });
  expect(listed("codex", sub)).toEqual([["user", "~/.codex/AGENTS.override.md"], ["project", "AGENTS.md"], ["project", "sub/AGENTS.override.md"]]);
  expect(listed("grok", sub)).toEqual([["project", "AGENTS.md"], ["project", "CLAUDE.md"], ["rule", ".grok/rules/k.md"], ["project", "sub/AGENTS.md"],
    ["project-local", "sub/CLAUDE.local.md"], ["rule", ".claude/rules/r.md"], ["rule", ".cursor/rules/c.md"]]);
  const gemini = found("antigravity", sub);
  expect(gemini.map((e) => [e.kind, e.path])).toEqual([["user", "~/.gemini/GEMINI.md"], ["user-rule", "~/.gemini/config/rules/g.md"], ["project", "sub/AGENTS.md"],
    ["project", "AGENTS.md"], ["rule", ".agents/rules/y.md"]]);
  expect(gemini[0].sha).toBe(sha(join(home, ".claude", "CLAUDE.md"))); // a link is followed
  unlinkSync(join(repo, "CLAUDE.md"));
  unlinkSync(join(sub, "CLAUDE.local.md"));
  expect(listed("claude", sub).filter(([k]) => k === "project").map(([, p]) => p)).toEqual(["AGENTS.md", "sub/AGENTS.md"]); // AGENTS.md when no CLAUDE.md is there
  for (let i = 0; i < 30; i++) write(join(repo, ".claude", "rules", `n${String(i).padStart(2, "0")}.md`), String(i));
  expect(found("claude", sub).length).toBe(16);

  const box = new Box();
  box.run({ hook_event_name: "SessionStart", session_id: "instr", cwd: sub, source: "startup" }, { env: { HOME: home } });
  const text = JSON.stringify(records(box.data)[0]);
  expect([records(box.data)[0].instructions?.length, text.includes(NEVER.file), text.includes("user rules")]).toEqual([16, false, false]);
}, 60_000);

// --- privacy -----------------------------------------------------------------------------------

// `value` with the canary in every string but the UNPLANTED keys, as a patch where a patch stands
// and as a shell's script where Codex sends a command as words.
function planted(value: unknown, key: string, canary: string): unknown {
  if (Array.isArray(value)) {
    if ((key === "command" || key === "cmd") && value.length && value.every((v) => typeof v === "string")) {
      return value[0] === "apply_patch" ? ["apply_patch", `*** Begin Patch\n*** Add File: ${canary}\n+${canary}\n*** End Patch`] : ["bash", "-lc", canary];
    }
    return value.map((v) => planted(v, key, canary));
  }
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, UNPLANTED.has(k) ? v : planted(v, k, canary)]));
  return typeof value === "string" ? canary : value;
}

test("privacy: a credential in every string of every event never reaches the log", () => {
  let seed = 20261205;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = (from: string, n: number) => Array.from({ length: n }, () => from[Math.floor(random() * from.length)]).join("");
  const alnum = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const tokens = [`ghp_${pick(alnum, 36)}`, `github_pat_${pick(alnum, 30)}`, `sk-${pick(alnum, 30)}`, `AKIA${pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 16)}`,
    `xoxb-${pick("0123456789", 12)}-${pick(alnum, 20)}`, `glpat-${pick(alnum, 24)}`, `hf_${pick(alnum, 34)}`,
    `eyJ${pick(alnum, 20)}.${pick(alnum, 20)}.${pick(alnum, 20)}`];
  const words = [`plainpass${pick("0123456789", 6)}`, `userpart${pick("0123456789", 6)}`];
  const canary = `run ${tokens[0]} --password ${words[0]} https://${words[1]}@example.com/x ${tokens.slice(1).join(" ")}`;
  const box = new Box();
  const work = join(box.home, "proj"); // written from ~ in the log
  const events = [...claudeEvents(work, `${work}/t.jsonl`, `${work}/a.jsonl`), ...codexEvents(work, `${work}/rollout-1.jsonl`), ...grokEvents(work),
    ...agyEvents(work, `${work}/t.jsonl`),
    { hook_event_name: "PostToolUse", session_id: "s", turn_id: "t", tool_name: "shell", cwd: work, tool_input: { command: ["apply_patch", "*** Begin Patch\n*** End Patch"] } },
    { hook_event_name: "PostToolUse", session_id: "s", tool_name: "LS", tool_input: { path: "x" } },
    { hook_event_name: "PostToolUseFailure", session_id: "s", tool_name: "Skill", tool_input: { skill: "x" }, error: "e" }];
  for (const event of events) box.run(planted(event, "", canary));
  const looked = new Box();
  looked.run({ hook_event_name: "PostToolUse", session_id: "b", cwd: "/w", tool_name: "Bash", tool_input: { command: `grep -rn '${canary}' /w` }, tool_response: { stdout: canary } });
  const text = logText(box.data);
  expect(text.split("\n").length - 1).toBe(events.filter((e) => build(e, "box-a") !== undefined).length); // a planted event is logged as the plain one is
  expect(text.split("run [redacted] --password [redacted]").length - 1).toBeGreaterThan(10); // the text around a credential is kept
  for (const logged of [text, logText(looked.data)]) {
    for (const secret of [...tokens, ...words]) expect([secret.slice(0, 6), logged.includes(secret)]).toEqual([secret.slice(0, 6), false]);
    for (const real of [...REAL_NAMES, box.home, looked.home]) expect(logged.includes(real)).toBe(false);
  }
}, 120_000);
