// Helpers for the analytics tests: a throwaway config and the folders it names, log lines made by the
// hook's own record builder, and eval runs and feedback entries as their tools write them. Every id,
// path and name is invented; the real config and home are never touched.
import { afterAll } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { build, encode, stem } from "../../../scripts/log/record.ts";
import { makeBrain } from "../../../scripts/log/lookup.ts";

export const TOOLS = import.meta.dir;
export const DAY = 86400;
export const NOTE = "query.ts: left out "; // how query.ts starts a line about an input file it left out
export const HAS_DUCKDB = Bun.which("duckdb") !== null;
export const HAS_RSYNC = Bun.which("rsync") !== null;

const made: string[] = [];
// A scratch folder, removed after the run.
export function fresh(name: string): string {
  const folder = join(realpathSync(tmpdir()), `analytics-${name}-${randomBytes(4).toString("hex")}`);
  mkdirSync(folder, { mode: 0o700 });
  made.push(folder);
  return folder;
}
// This process too gets a scratch home and state folder while these tests run (the record builder
// reads HOME), and its own environment back after.
const BEFORE = { ...process.env };
const SELF = fresh("self");
for (const name of Object.keys(process.env)) if (name.startsWith("ATLAS_") || name === "CODEX_HOME") delete process.env[name];
Object.assign(process.env, {
  HOME: join(SELF, "home"), XDG_STATE_HOME: join(SELF, "state"), XDG_CACHE_HOME: join(SELF, "cache"),
  XDG_CONFIG_HOME: join(SELF, "config"), ATLAS_CONFIG: join(SELF, "none.env"), CLAUDE_CONFIG_DIR: join(SELF, "claude"),
});
mkdirSync(process.env.HOME!);
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
  for (const name of Object.keys(process.env)) if (!(name in BEFORE)) delete process.env[name];
  Object.assign(process.env, BEFORE);
});

export type Done = { status: number; stdout: string; stderr: string };

// The processes still running whose command line names DuckDB and a path inside `folder`.
export function duckdbLeft(folder: string): string[] {
  const listed = Bun.spawnSync(["ps", "-A", "-ww", "-o", "pid=,args="]).stdout.toString();
  return listed.split("\n").filter((line) => line.includes("duckdb") && line.includes(`${folder}/`)).map((line) => line.trim());
}

// Every file under a folder with a digest of its content: to show nothing was changed.
export function tree(folder: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const path of readdirSync(folder, { recursive: true }).map(String).sort()) {
    const full = join(folder, path);
    if (statSync(full, { throwIfNoEntry: false })?.isFile()) found.set(path, createHash("sha256").update(readFileSync(full)).digest("hex"));
  }
  return found;
}

export const changed = (before: Map<string, string>, after: Map<string, string>) =>
  [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name)).sort();

// [question, SQL] for every query of the cookbook: each SQL block under its own `###` question.
export function cookbook(): [string, string][] {
  const text = readFileSync(join(TOOLS, "..", "reference", "queries.md"), "utf8");
  return [...text.matchAll(/^### (.+)\n[\s\S]*?^```sql\n([\s\S]*?)^```/gm)].map((m) => [m[1].trim(), m[2].trimEnd()]);
}

// A throwaway config and the folders it names; run() starts a tool in it.
export class World {
  readonly root: string;
  readonly data: string;
  readonly cfg: string;
  readonly repo: string;
  readonly temp: string;
  lines: string[];

  constructor(parent: string, name: string) {
    this.root = join(parent, name);
    this.data = join(this.root, "data");
    this.cfg = join(this.root, "atlas.env");
    this.repo = join(this.root, "tool-shed");
    this.temp = join(this.root, "temp");
    for (const folder of [join(this.root, "home"), join(this.root, "state"), this.temp, this.data]) mkdirSync(folder, { recursive: true });
    this.lines = [`ATLAS_COMPOUND_DATA=${this.data}`, "ATLAS_MACHINE=laptop"];
    this.write();
  }

  write(): void {
    writeFileSync(this.cfg, this.lines.join("\n") + "\n");
  }

  // A private folder of the world's checkout, as its tools see it.
  private_(plugin: string | null, ...parts: string[]): string {
    return join(this.repo, ".compound", ".local", plugin ?? "_repo", ...parts);
  }

  env(more: Record<string, string> = {}): Record<string, string> {
    return {
      PATH: process.env.PATH ?? "", HOME: join(this.root, "home"), XDG_STATE_HOME: join(this.root, "state"),
      XDG_CACHE_HOME: join(this.root, "cache"), XDG_CONFIG_HOME: join(this.root, "config"), ATLAS_CONFIG: this.cfg, TMPDIR: this.temp,
      TZ: "UTC", AI_AGENT: "selftest", ATLAS_SECRET_PROBE: "ENV-VALUE-TEXT", ...more,
    };
  }

  run(args: string[], options: { tool?: string; stdin?: string; env?: Record<string, string> } = {}): Done {
    const done = Bun.spawnSync([process.execPath, "--no-env-file", "--config=/dev/null", join(TOOLS, options.tool ?? "query.ts"), ...args], {
      env: this.env(options.env), cwd: this.root, stdin: options.stdin === undefined ? "ignore" : Buffer.from(options.stdin), stdout: "pipe", stderr: "pipe",
    });
    return { status: done.exitCode ?? -1, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
  }

  // A script that imports the tools, run in this world: for what the command line cannot reach.
  script(code: string, args: string[] = [], env: Record<string, string> = {}): Done {
    const done = Bun.spawnSync([process.execPath, "--no-env-file", "--config=/dev/null", "-e", code, ...args], {
      env: this.env(env), cwd: this.root, stdout: "pipe", stderr: "pipe",
    });
    return { status: done.exitCode ?? -1, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
  }

  // The rows of one statement (a line about an input file left out is not an error).
  rows(sql: string): Record<string, unknown>[] {
    const done = this.run(["--json", sql]);
    if (done.status || errors(done)) throw new Error(`query failed (${done.status}): ${sql}\n${done.stderr}`);
    return done.stdout.trim() ? JSON.parse(done.stdout) : [];
  }

  // A checkout with the plugins {name: skills}, configured as a source.
  marketplace(skills = ["demo", "old-skill", "unused", "typed"], plugin = "demo-plugin"): string {
    const source = join(this.repo, "plugins", plugin);
    for (const skill of skills) {
      mkdirSync(join(source, "skills", skill), { recursive: true });
      writeFileSync(join(source, "skills", skill, "SKILL.md"), `---\nname: ${skill}\ndescription: An invented skill.\n---\n`);
    }
    mkdirSync(join(this.repo, ".claude-plugin"), { recursive: true });
    writeFileSync(join(this.repo, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "tool-shed", plugins: [{ name: plugin, source: `./plugins/${plugin}` }] }));
    const done = Bun.spawnSync(["git", "-C", this.repo, "init", "-q", "-b", "main"], { stdout: "pipe", stderr: "pipe" });
    if (done.exitCode) throw new Error(done.stderr.toString());
    this.lines.push(`ATLAS_COMPOUND_REPO=${this.repo}`);
    this.write();
    return source;
  }
}

// What a query said on stderr, without its lines about input files it left out.
export const errors = (done: Done) => done.stderr.split("\n").filter((line) => line && !line.startsWith(NOTE)).join("\n");
export const values = (rows: Record<string, unknown>[]) => rows.map((row) => Object.values(row));

// Writes log files the way the hook does, with the hook's own record builder.
export class Log {
  constructor(readonly data: string, readonly machine: string, readonly brain?: string) {}

  add(when: number, event: Record<string, unknown>, machine = this.machine): void {
    const record = build(event, machine, this.brain ? () => makeBrain(this.brain!, "", "") : undefined, Math.round(when * 1000));
    if (!record) return; // an event the log does not keep
    const folder = join(this.data, "logs", this.machine, String(record.ts).slice(0, 7));
    mkdirSync(folder, { recursive: true });
    appendFileSync(join(folder, `${stem(String(record.session))}.jsonl`), encode(record)!);
  }
}

export const claude = (session: string, name: string, cwd: string, fields: Record<string, unknown> = {}) =>
  ({ hook_event_name: name, session_id: session, cwd, ...fields });
export const codex = (session: string, name: string, cwd: string, fields: Record<string, unknown> = {}) =>
  ({ hook_event_name: name, session_id: session, cwd, turn_id: "turn-1", model: "gpt-test-1", ...fields });
export const grok = (session: string, name: string, cwd: string, fields: Record<string, unknown> = {}) =>
  ({ hookEventName: name, sessionId: session, cwd, workspaceRoot: cwd, ...fields });

export const now = () => Date.now() / 1000;

// An eval run's folder: manifest.json and derived/*.jsonl, each line an object or a raw line.
export function evalRun(folder: string, manifest: Record<string, unknown>, trials: (string | object)[] = [], pairs: (string | object)[] = []): void {
  mkdirSync(join(folder, "derived"), { recursive: true });
  writeFileSync(join(folder, "manifest.json"), JSON.stringify(manifest, null, 1));
  for (const [file, rows] of [["trials.jsonl", trials], ["pairs.jsonl", pairs]] as const) {
    writeFileSync(join(folder, "derived", file), rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row)) + "\n").join(""));
  }
}

// A feedback entry as the feedback tool writes it: front matter, private part, then the issue text,
// which is not the entry's own record and may name another session.
export function entry(folder: string, session: string, meta: Record<string, unknown>, issueSession?: string, agent = "Claude Code"): string {
  mkdirSync(folder, { recursive: true });
  const all: Record<string, unknown> = { machine: "laptop", repo: "example/tool-shed", category: "missing-check", ...meta };
  const head = Object.entries(all).map(([k, v]) => `${k}: ${/^[A-Za-z0-9][\w ./:#@+-]*$/.test(String(v)) && !/: | $/.test(String(v)) ? v : JSON.stringify(String(v))}`).join("\n");
  const mine = `# ${all.title}\n\n## Session\n\n- Agent: ${agent}\n- Session id: ${session}\n`;
  const issue = "## What happened\n\nThe skill skipped a step.\n" + (issueSession ? `\n- Session id: ${issueSession}\n` : "");
  const slug = String(all.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const path = join(folder, `${String(all.created).slice(0, 10)}-${slug}-${all.id}.md`);
  writeFileSync(path, `---\n${head}\n---\n\n${mine}\n<!-- issue-body:begin -->\n${issue}<!-- issue-body:end -->\n`);
  return path;
}

// --- the generated world ---------------------------------------------------------------------

export const S0 = "00000000-aaaa-4bbb-8ccc-000000000000"; // laptop, Claude Code, 40 days ago
export const S1 = "11111111-aaaa-4bbb-8ccc-000000000001"; // laptop, Claude Code, 3 days ago
export const S2 = "22222222-aaaa-7bbb-8ccc-000000000002"; // laptop, Codex, 2 days ago
export const S3 = "33333333-aaaa-7bbb-8ccc-000000000003"; // laptop, Grok, yesterday
export const S3_CHILD = "33333333-aaaa-7bbb-8ccc-00000000c411";
export const S4 = "44444444-aaaa-4bbb-8ccc-000000000004"; // server, Claude Code, yesterday

const json = (value: unknown) => JSON.stringify(value);

// A log of four sessions on `laptop` (Claude Code twice, Codex, Grok with a subagent) in the world's
// data folder, and a second machine's tree (`server`) in its own folder, to be pulled in. Returns
// the second machine's data folder.
export function generate(world: World, tmp: string, at: number): string {
  const brain = join(tmp, "brain");
  mkdirSync(join(brain, "inbox"), { recursive: true });
  writeFileSync(join(brain, "inbox", "a.md"), "note\n");
  const work = world.repo;
  const transcript = join(tmp, "transcript.jsonl");
  writeFileSync(transcript, json({ type: "assistant", message: { role: "assistant", model: "claude-test-9", content: [] } }) + "\n"
    + json({ type: "cost-state", totalCostUSD: 0.5, modelUsage: { "claude-test-9": { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 800, cacheCreationInputTokens: 100 } } }) + "\n");
  const rollout = join(tmp, "rollout-2030-01-02T03-04-05-22222222.jsonl");
  writeFileSync(rollout, json({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 2000, cached_input_tokens: 1500, output_tokens: 40 } } } }) + "\n");
  const log = new Log(world.data, "laptop", brain);
  // instruction files the sessions load: the checkout's CLAUDE.md and rule, the AGENTS.md where Codex runs
  mkdirSync(join(world.repo, ".claude", "rules"), { recursive: true });
  writeFileSync(join(world.repo, "CLAUDE.md"), "Be brief.\n");
  writeFileSync(join(world.repo, ".claude", "rules", "a.md"), "Use tabs.\n");
  writeFileSync(join(brain, "AGENTS.md"), "Notes only.\n");

  let t = at - 40 * DAY;
  log.add(t, claude(S0, "SessionStart", work, { source: "startup" }));
  log.add(t + 1, claude(S0, "PostToolUse", work, { tool_name: "Skill", tool_use_id: "t0-1", duration_ms: 3, tool_input: { skill: "demo-plugin:old-skill" }, tool_response: { success: true } }));
  log.add(t + 2, claude(S0, "SessionEnd", work, { reason: "other" }));

  t = at - 3 * DAY;
  const sub = { agent_id: "sub1", agent_type: "Explore" };
  log.add(t, claude(S1, "SessionStart", work, { source: "startup" }));
  log.add(t + 1, claude(S1, "UserPromptSubmit", work, { prompt: "/demo-plugin:demo run it" }));
  log.add(t + 2, claude(S1, "PostToolUse", work, { tool_name: "Bash", tool_use_id: "t1-1", duration_ms: 100, tool_input: { command: "echo hi" }, tool_response: { stdout: "hi\n" } }));
  log.add(t + 3, claude(S1, "PostToolUseFailure", work, { tool_name: "Bash", tool_use_id: "t1-2", duration_ms: 20, tool_input: { command: "ls /nowhere-zzz" }, error: "Exit code 1\nls: no such file" }));
  log.add(t + 4, claude(S1, "PostToolUse", work, { tool_name: "Skill", tool_use_id: "t1-3", duration_ms: 5, tool_input: { skill: "demo-plugin:demo" }, tool_response: { success: true } }));
  log.add(t + 5, claude(S1, "PostToolUse", work, { tool_name: "Bash", tool_use_id: "t1-4", duration_ms: 40, tool_input: { command: `grep -rn 'acme' ${brain}` },
    tool_response: { stdout: "", returnCodeInterpretation: "No matches found" } }));
  log.add(t + 6, claude(S1, "PostToolUse", work, { tool_name: "Bash", tool_use_id: "t1-5", duration_ms: 900,
    tool_input: { command: `cd ${brain} && qmd query -c ${relative(join(brain, ".."), brain)} 'acme price'` }, tool_response: { stdout: "a\nb\n" } }));
  log.add(t + 9, claude(S1, "PostToolUse", work, { tool_name: "Read", tool_use_id: "t1-6", duration_ms: 4, tool_input: { file_path: join(brain, "inbox", "a.md") },
    tool_response: { file: { numLines: 1 } } }));
  log.add(t + 10, claude(S1, "SubagentStart", work, sub));
  log.add(t + 11, claude(S1, "PostToolUse", work, { tool_name: "Bash", tool_use_id: "t1-7", duration_ms: 10, tool_input: { command: "echo sub" }, tool_response: { stdout: "sub\n" }, ...sub }));
  log.add(t + 12, claude(S1, "PostToolUseFailure", work, { tool_name: "Read", tool_use_id: "t1-8", duration_ms: 2, tool_input: { file_path: "/nowhere-zzz.txt" }, error: "File does not exist.", ...sub }));
  log.add(t + 13, claude(S1, "SubagentStop", work, sub));
  log.add(t + 14, claude(S1, "PostToolUse", work, { tool_name: "Agent", tool_use_id: "t1-9", duration_ms: 3100,
    tool_input: { description: "Look around", prompt: "x".repeat(40), subagent_type: "Explore" },
    tool_response: { agentId: "sub1", agentType: "Explore", resolvedModel: "claude-test-1", totalTokens: 1000, totalToolUseCount: 2, totalDurationMs: 3000 } }));
  log.add(t + 20, claude(S1, "UserPromptSubmit", work, { prompt: "thanks" }));
  log.add(t + 60, claude(S1, "SessionEnd", work, { reason: "other", transcript_path: transcript }));

  t = at - 2 * DAY;
  const cx = (name: string, fields: Record<string, unknown> = {}) => codex(S2, name, brain, { transcript_path: rollout, ...fields });
  log.add(t, cx("SessionStart", { source: "startup" }));
  log.add(t + 1, cx("UserPromptSubmit", { prompt: "/typed now" }));
  log.add(t + 2, cx("PostToolUse", { tool_name: "Bash", tool_use_id: "t2-1", tool_response: "text\n", tool_input: { command: "cat /opt/plugins/demo-plugin/skills/demo/SKILL.md" } }));
  log.add(t + 3, cx("PostToolUse", { tool_name: "Bash", tool_use_id: "t2-2", tool_response: "inbox/a.md\n", tool_input: { command: "rg -il acme ." } }));
  log.add(t + 5, cx("PostToolUse", { tool_name: "Bash", tool_use_id: "t2-3", tool_response: "note\n", tool_input: { command: "sed -n 1,5p inbox/a.md" } }));
  log.add(t + 6, cx("PostToolUse", { tool_name: "apply_patch", tool_use_id: "t2-4", tool_input: { command: "*** Begin Patch\n*** Add File: made.txt\n+text\n*** End Patch" },
    tool_response: "Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess.\n" }));
  log.add(t + 7, cx("PostToolUse", { tool_name: "apply_patch", tool_use_id: "t2-5", tool_input: { command: "*** Begin Patch\n*** Delete File: gone.txt\n*** End Patch" },
    tool_response: "Exit code: 1\nWall time: 0 seconds\nOutput:\n" }));
  const end: Record<string, unknown> = cx("SessionEnd", { reason: "other" });
  delete end.turn_id; // Codex sends neither on a session end
  delete end.model;
  log.add(t + 8, end);

  t = at - DAY;
  const kid = { subagentType: "general-purpose" };
  const shell = (code: number) => ({ type: "Bash", exit_code: code, output: [104, 105], timed_out: false });
  log.add(t, grok(S3, "session_start", work, { source: "new" }));
  log.add(t + 1, grok(S3, "user_prompt_submit", work, { prompt: "do the thing" }));
  log.add(t + 2, grok(S3, "post_tool_use", work, { toolName: "run_terminal_command", toolUseId: "t3-1", durationMs: 135, toolInput: { command: "echo hi" }, toolResult: shell(0) }));
  log.add(t + 3, grok(S3, "post_tool_use", work, { toolName: "run_terminal_command", toolUseId: "t3-2", durationMs: 128, toolInput: { command: "ls /nowhere-zzz" }, toolResult: shell(1) }));
  log.add(t + 4, grok(S3, "post_tool_use", work, { toolName: "read_file", toolUseId: "t3-3", durationMs: 4, toolInput: { target_file: "/opt/plugins/demo-plugin/skills/demo/SKILL.md" },
    toolResult: { type: "ReadFile", FileContent: { total_lines: 5 } } }));
  log.add(t + 5, grok(S3, "subagent_start", work, { subagentId: S3_CHILD, subagentType: "general-purpose" }));
  log.add(t + 6, grok(S3_CHILD, "user_prompt_submit", work, { prompt: "look around", ...kid }));
  log.add(t + 7, grok(S3_CHILD, "post_tool_use", work, { toolName: "run_terminal_command", toolUseId: "t3-4", durationMs: 126, toolInput: { command: "echo sub" }, toolResult: shell(0), ...kid }));
  log.add(t + 8, grok(S3_CHILD, "subagent_stop", work, { subagentId: S3_CHILD, ...kid }));
  log.add(t + 8.5, grok(S3_CHILD, "session_end", work, { reason: "shutdown", ...kid }));
  log.add(t + 9, grok(S3, "post_tool_use", work, { toolName: "spawn_subagent", toolUseId: "t3-5", durationMs: 4473, toolInput: { description: "Look around", prompt: "y".repeat(30) },
    toolResult: { type: "SubagentCompleted", subagent_id: S3_CHILD, subagent_type: "general-purpose", tool_calls: 1, duration_ms: 4008 } }));
  log.add(t + 10, grok(S3, "session_end", work, { reason: "shutdown" }));

  // What a log folder can also hold: none of it may break a query or show up in one.
  const month = new Date((at - 3 * DAY) * 1000).toISOString().slice(0, 7);
  appendFileSync(join(world.data, "logs", "laptop", month, `${S1}.jsonl`), 'this line is not JSON\n{"v":1,"ts":"2030-01-01T00:00:00.000Z","machine":"lapt\n[1,2]\n{"v":1}\n\n');
  mkdirSync(join(world.data, "logs", "Not A Machine", "2030-01"), { recursive: true });
  writeFileSync(join(world.data, "logs", "Not A Machine", "2030-01", "x.jsonl"), '{"v":1,"ts":"2030-01-01T00:00:00Z","event":"prompt"}\n');

  // The second machine: its own data folder, with one session and two session ids that the laptop
  // also has (the latest session of all is one of them), and a record whose `machine` says another
  // machine than the folder it sits in.
  const other = join(tmp, "server-data");
  const far = new Log(other, "server", brain);
  t = at - 3 * DAY; // at the laptop's S1 moments: the same day
  far.add(t + 1, claude(S1, "UserPromptSubmit", "/srv/work", { prompt: "/demo-plugin:demo here too" }));
  far.add(t + 4, claude(S1, "PostToolUse", "/srv/work", { tool_name: "Skill", tool_use_id: "t5-1", duration_ms: 5, tool_input: { skill: "demo-plugin:demo" }, tool_response: { success: true } }));
  far.add(t + 9, claude(S1, "PostToolUse", "/srv/work", { tool_name: "Read", tool_use_id: "t5-2", duration_ms: 4, tool_input: { file_path: join(brain, "inbox", "a.md") }, tool_response: { file: { numLines: 1 } } }));
  t = at - DAY + 3600;
  far.add(t, claude(S4, "SessionStart", "/srv/work", { source: "startup" }));
  far.add(t + 1, claude(S4, "UserPromptSubmit", "/srv/work", { prompt: "/clear" }));
  far.add(t + 2, claude(S4, "PostToolUse", "/srv/work", { tool_name: "Bash", tool_use_id: "t4-1", duration_ms: 50, tool_input: { command: "echo far" }, tool_response: { stdout: "far\n" } }));
  far.add(t + 3, claude(S4, "SessionEnd", "/srv/work", { reason: "other" }));
  far.add(at - 3 * DAY, claude(S1, "UserPromptSubmit", "/srv/work", { prompt: "same id, other machine" }));
  far.add(t + 3600, claude(S3, "UserPromptSubmit", "/srv/work", { prompt: "the latest session, an id the laptop has too" }));
  far.add(t + 4, claude(S4, "UserPromptSubmit", "/srv/work", { prompt: "tagged as the laptop" }), "laptop");
  return other;
}

// Runs in both places a run can live: in the plugin's private folder, and in compound's own data
// folder for a plugin that no configured checkout holds; one still running, one with a broken
// manifest, one with a broken trial line.
export function generateEvals(world: World): void {
  const head = { machine: "laptop", plugin: "demo-plugin", suite: "demo" };
  const row = (run: string, fields: Record<string, unknown>) => ({ ...head, run_id: run, kind: "lookup", split: "dev", rep: 1, ...fields });
  const first = "2030-01-02-0900-demo";
  evalRun(world.private_("demo-plugin", "evals", "laptop", first), {
    ...head, run_id: first, scorer: "retrieval", status: "complete", complete: true, started: "2030-01-02T09:00:00Z",
    ended: "2030-01-02T09:30:00Z", versions: { main: { kind: "ref" }, pr: { kind: "worktree" } },
    agents: { claude: { cli: "1.0", model: "claude-test-9" } }, baseline: "main", primary: "claude", reps: 1, cases: 2,
  }, [
    row(first, { agent: "claude", version: "main", case: "c1", status: "ok", secs: 10.5, passed: true, found: 1, counts_grep: 2, graders: [{ name: "g", ok: true }] }),
    row(first, { agent: "claude", version: "main", case: "c2", status: "ok", secs: 12, passed: false, found: 0, counts_grep: 0 }),
    row(first, { agent: "claude", version: "pr", case: "c1", status: "ok", secs: 8, passed: true, found: 1, counts_grep: 1 }),
    row(first, { agent: "claude", version: "pr", case: "c2", status: "timeout", secs: null, passed: null }),
  ], [
    { ...head, run_id: first, level: "trial", agent: "claude", case: "c1", rep: 1, a: "main", b: "pr", winner: "tie" },
    { ...head, run_id: first, level: "case", agent: "claude", case: "c1", rep: null, a: "main", b: "pr", winner: "pr", a_share: 0.25, b_share: 0.75 },
  ]);
  const second = "2030-01-03-0900-demo";
  evalRun(world.private_("demo-plugin", "evals", "laptop", second), {
    ...head, run_id: second, scorer: "retrieval", status: "running", complete: false, started: "2030-01-03T09:00:00Z", ended: null,
  }, [row(second, { agent: "claude", version: "main", case: "c1", status: "ok", secs: 9, passed: true, found: "one" })],
  [{ ...head, run_id: second, level: "case", agent: "claude", case: "c1", rep: null, a: "main", b: "pr", winner: "main" }]);
  const broken = world.private_("demo-plugin", "evals", "laptop", "2030-01-05-0900-demo");
  mkdirSync(broken, { recursive: true });
  writeFileSync(join(broken, "manifest.json"), '{"run_id": "2030-01-05-0900-demo", "complete": tr');
  const loose = "2030-01-04-0900-loose";
  const looseFolder = join(world.data, "evals", "loose-plugin", "laptop", loose);
  evalRun(looseFolder, {
    run_id: "claimed", machine: "elsewhere", plugin: "loose-plugin", suite: "loose", scorer: "content", status: "complete", complete: true,
    started: "2030-01-04T09:00:00Z", ended: "not a time", versions: { v1: {} }, agents: { codex: {} },
  }, [
    { run_id: loose, agent: "codex", version: "v1", case: "k1", rep: 1, status: "ok", secs: 3.5, passed: true, score: 0.75, failed: [] },
    { run_id: loose, agent: "codex", version: "v1", case: "k2", rep: "two", status: "ok", secs: "slow", passed: "yes", score: 1, note: "\ud800" },
  ], [{ run_id: loose, level: "case", agent: "codex", case: "k1", a: "v1", b: "v1", winner: "tie" }]);
  appendFileSync(join(looseFolder, "derived", "trials.jsonl"), "not JSON\n");
}

// Entries as the feedback tool writes them, one per status, and two it did not write.
export function generateFeedback(world: World): void {
  const folder = world.private_("demo-plugin", "feedback", "laptop");
  const url = "https://github.com/example/tool-shed/issues/";
  entry(folder, S1, { id: "ab12cd34", status: "pending", created: "2030-01-05T10:00:00Z", plugin: "demo-plugin", title: "The skill missed a step: twice", issue_url: url + "12", issue_number: 12 });
  entry(folder, "not known", { id: "cd34ef56", status: "applied", created: "2030-01-03T08:00:00Z", plugin: "demo-plugin", title: "Sorting drops nested items",
    issue_url: url + "10", issue_number: 10, pr: "https://github.com/example/tool-shed/pull/11", applied: "2030-01-04T08:00:00Z" }, S2);
  entry(folder, "not known", { id: "ef56ab12", status: "dismissed", created: "2030-01-02T08:00:00Z", plugin: "demo-plugin", category: "other", title: "Not a problem",
    reason: "not a problem after all", dismissed: "2030-01-02T09:00:00Z" });
  entry(world.private_(null, "feedback", "laptop"), "not known", { id: "0a1b2c3d", status: "draft", created: "2030-01-01T08:00:00Z", category: "missing-context", title: "About the checkout" }, undefined, "Codex");
  const other = world.private_(null, "feedback", "server");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "2030-01-06-odd-entry.md"), "---\nstatus: 'fixed'\ndate: 2030-01-06\nthis line is not a field\nissue_number: 7\n---\n\n- Session id: not known\n");
  writeFileSync(join(other, "2030-01-07-no-front-matter.md"), "# Only a title\n");
}
