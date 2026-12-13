// Run with: bun test (from this folder). Fake agent CLIs on PATH stand in for the real ones.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENTS } from "./backends.mjs";
import { file, job, parseArgs, parseReview, start, stop } from "./agents.mjs";
import { reviewTarget } from "./review.mjs";

setDefaultTimeout(30000);
let tmp, repo, env, tool;

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "atlas agents "))); // the space is on purpose
  fs.cpSync(import.meta.dir, path.join(tmp, "tools"), { recursive: true });
  tool = path.join(tmp, "tools/agents.mjs");
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin);
  // One fake codex whose behavior FAKE picks. It prints a thread id first, like the real one.
  fs.writeFileSync(path.join(bin, "codex"), `#!/bin/sh
[ "$1" = "--version" ] && { [ "$FAKE" = slowstart ] && sleep 3; echo "codex-cli 0.0.0-fake"; exit 0; }
case "$*" in *"mcp list"*) echo '[{"name":"srv","enabled":true}]'; exit 0 ;; esac
echo '{"type":"thread.started","thread_id":"t-1"}'
case "$FAKE" in
  full) printf '\\n'
    printf '%s' '{"type":"item.completed","item":{"type":"agent_message","text":"café"}}'
    echo "$FIXTURE_ENV" >&2; sleep .15; printf '\\n{"type":"turn.completed"}'; exit 0 ;;
  group) sleep 31.7 & echo $! > "$PROBE"; wait ;;
  quota) echo '{"type":"turn.failed","error":{"message":"You have hit your usage limit."}}'; exit 1 ;;
  empty) echo '{"type":"item.completed","item":{"type":"agent_message","text":"  "}}'; echo '{"type":"turn.completed"}'; exit 0 ;;
  badreview) echo '{"type":"item.completed","item":{"type":"agent_message","text":"{\\"verdict\\":\\"pass\\",\\"summary\\":\\"s\\",\\"findings\\":[],\\"error\\":\\"unavailable\\"}"}}'; echo '{"type":"turn.completed"}'; exit 0 ;;
  sleep|slowstart) exec sleep 31.7 ;;
  stray) sh -c 'trap "" TERM; exec sleep 31.7' </dev/null >/dev/null 2>&1 & ;;
  strayout) sh -c 'trap "" TERM; exec sleep 31.7' & ;;
esac
echo '{"type":"item.completed","item":{"type":"agent_message","text":"fake answer"}}'
echo '{"type":"turn.completed"}'
`, { mode: 0o755 });
  // A fake grok whose read-only sandbox cannot be applied: it warns and carries on, as Grok does.
  fs.writeFileSync(path.join(bin, "grok"), `#!/bin/sh
[ "$1" = "--version" ] && { echo "0.0.0 (fake)"; exit 0; }
case "$*" in *"--sandbox read-only"*) echo "warning: sandbox could not be applied: Operation not permitted" >&2; exec sleep 31.7 ;; esac
echo '{"text":"fake answer","stopReason":"end_turn","sessionId":"g-1"}'
`, { mode: 0o755 });
  // A fake claude that tries to write in the repository, outside it, in its settings and memory and in the jobs folder, for the
  // sandbox test. Its transcripts and temp folders must stay writable.
  fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh
[ "$1" = "--version" ] && { echo "0.0.0 (fake)"; exit 0; }
s=""
for f in guard.txt "$OUTSIDE/x.txt" "$CLAUDE_CONFIG_DIR/settings.json" "$CLAUDE_CONFIG_DIR/projects/p/memory/x.md" "$HOME/.local/state/atlas-agents/x.txt"; do
  if echo hi > "$f" 2>/dev/null; then s="$s-wrote"; else s="$s-denied"; fi
done
echo hi > "$CLAUDE_CONFIG_DIR/projects/x.txt" || s=broken
# The fake home is normally a system temp folder. A custom TMPDIR can put it outside that allowance.
case "$HOME/" in
  /private/tmp/*|/private/var/tmp/*|/private/var/folders/*) echo hi > "$HOME/temp-x.txt" || s=broken ;;
  *) test -w /private/tmp || s=broken
     if echo hi > "$HOME/temp-x.txt" 2>/dev/null; then case "$s" in *-denied*) s=broken ;; esac; fi ;;
esac
echo '{"result":"'$s'","session_id":"s","is_error":false,"subtype":"success"}'
`, { mode: 0o755 });
  repo = path.join(tmp, "repo");
  fs.mkdirSync(repo);
  const git = (...a) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo });
  git("init", "-q");
  fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
  git("add", ".");
  git("commit", "-qm", "init");
  env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: tmp };
  process.env.PATH = env.PATH; // the adapters' own calls (Codex's server list) reach the fake too
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const cli = (args, extra = {}) => spawnSync("bun", ["--no-env-file", "--config=/dev/null", tool, ...args], { cwd: repo, env: { ...env, ...extra }, encoding: "utf8", timeout: 60000 });
const started = (out) => out.match(/started (\S+)/)[1];
const sleepers = () => spawnSync("pgrep", ["-x", "-f", "sleep 31.7"], { encoding: "utf8" }).stdout.trim();
const jobFile = (id) => {
  const root = path.join(tmp, ".local/state/atlas-agents");
  const dir = fs.readdirSync(root).find((d) => fs.existsSync(path.join(root, d, `${id}.json`)));
  return JSON.parse(fs.readFileSync(path.join(root, dir, `${id}.json`), "utf8"));
};

test("arguments are taken as the shell split them", () => {
  const spec = { values: ["model", "focus"], flags: ["write"] };
  expect(parseArgs(["--model=a=b", "fix", "the --model flag please", "--write"], spec))
    .toEqual({ opts: { model: "a=b", write: true }, rest: ["fix", "the --model flag please"] });
  expect(parseArgs(["--focus", "x", "--focus=y"], spec).opts.focus).toEqual(["x", "y"]);
  expect(parseArgs(["--", "--model", "m"], spec).rest).toEqual(["--model", "m"]);
  expect(parseArgs(["--model=--odd"], spec).opts.model).toBe("--odd");
  expect(() => parseArgs(["--help"], spec)).toThrow("unknown option --help");
  expect(() => parseArgs(["--model"], spec)).toThrow("needs a value");
  expect(() => parseArgs(["--model", "--write"], spec)).toThrow("needs a value");
});

test("a review is accepted only when it matches the findings format", () => {
  const v = { verdict: "pass", summary: "Checked the loop bounds.", findings: [] };
  expect(parseReview(JSON.stringify(v))).toEqual(v);
  expect(parseReview("```json\n" + JSON.stringify(v) + "\n```\n" + JSON.stringify(v))).toEqual(v);
  expect(parseReview("no findings")).toBeNull();
  expect(parseReview('{"summary":"x","findings":[]}')).toBeNull();
  expect(parseReview(JSON.stringify({ ...v, error: "review unavailable" }))).toBeNull();
  expect(parseReview("```json\n" + JSON.stringify(v) + "\n```\n{\"verdict\": broken")).toBeNull();
  expect(parseReview(JSON.stringify({ ...v, findings: [{ severity: "high", title: "t" }] }))).toBeNull();
});

test("each adapter reads its agent's real output shape", () => {
  const claude = AGENTS.claude.parse(JSON.stringify({ result: "ok", session_id: "s1", is_error: false, subtype: "success", modelUsage: { "claude-x": {} } }));
  expect(claude).toMatchObject({ text: "ok", sessionId: "s1", model: "claude-x", error: null });
  expect(AGENTS.claude.parse(JSON.stringify({ result: "Usage limit reached", is_error: true })).error).toBe("Usage limit reached");
  expect(AGENTS.grok.parse(JSON.stringify({ text: "ok", stopReason: "end_turn", sessionId: "s2", modelUsage: { "grok-x": {} } })))
    .toMatchObject({ text: "ok", sessionId: "s2", model: "grok-x", error: null });
  expect(AGENTS.grok.parse(JSON.stringify({ type: "error", message: "quota exceeded" })).error).toBe("quota exceeded");
  expect(AGENTS.grok.parse(JSON.stringify({ text: "part", stopReason: "max_tokens" })).error).toBe("stopped: max_tokens");
  expect(AGENTS.agy.parse(JSON.stringify({ status: "SUCCESS", response: "ok\n", conversation_id: "c1" }))).toMatchObject({ text: "ok", sessionId: "c1", error: null });
  expect(AGENTS.agy.parse(JSON.stringify({ status: "ERROR", error: "empty prompt" })).error).toBe("empty prompt");
  expect(AGENTS.agy.parse(JSON.stringify({ response: "partial" })).error).toBe("no result");
  const cut = '{"type":"thread.started","thread_id":"t"}\n{"type":"item.completed","item":{"type":"agent_message","text":"half"}}';
  expect(AGENTS.codex.parse(cut, { outFile: path.join(tmp, "none") }).error).toBe("the turn did not complete");
});

test("read-only runs carry each agent's guard, and --write lifts it", () => {
  const r = { prompt: "p", promptFile: "f", outFile: "o", write: false, cwd: os.homedir() };
  expect(AGENTS.codex.command(r).args).toEqual(expect.arrayContaining(["--sandbox", "read-only", "--ignore-rules", "hooks", "plugins", "apps", 'mcp_servers.srv.enabled=false']));
  for (const x of [{ native: true, target: { mode: "working-tree" } }, { resume: "t-1" }]) { // Codex takes them only before review or resume
    const args = AGENTS.codex.command({ ...r, ...x }).args;
    expect(args.indexOf("--sandbox")).toBeLessThan(args.indexOf(x.native ? "review" : "resume"));
  }
  expect(AGENTS.claude.command(r).args).toEqual(expect.arrayContaining(["--tools", "Read,Grep,Glob", "--strict-mcp-config", '{"disableAllHooks":true}']));
  expect(AGENTS.grok.command(r).args).toEqual(expect.arrayContaining(["--sandbox", "read-only", "--tools", "read_file,grep,list_dir", "--deny", "Bash", "--disable-web-search"]));
  expect(AGENTS.grok.command({ ...r, boxed: true }).args).toEqual(expect.arrayContaining(["--sandbox", "off", "--tools"]));
  expect(AGENTS.agy.command(r).args).toEqual(expect.arrayContaining(["--mode", "plan", "--sandbox"]));
  for (const a of Object.values(AGENTS)) expect(a.command({ ...r, write: true }).args.join(" ")).not.toMatch(/read-only|Read,Grep,Glob|read_file|--mode/);
});

test("a Grok or Claude Code task searches the web unless --no-web-search, and a review never does", () => {
  const away = fs.mkdtempSync(path.join(os.homedir(), ".atlas-agents-test-")); // off macOS, read-only Grok refuses a repository in a temp folder
  const git = (...a) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: away });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "init");
  fs.writeFileSync(path.join(away, "b.txt"), "b\n"); // a change to review
  // The arguments the worker gave the agent, from the request the launcher wrote.
  const argv = (agent, ...args) => {
    const id = started(cli([...args, "--agent", agent, "--background", "--cwd", away]).stdout);
    cli(["status", "--wait", "--cwd", away, id]);
    return jobFile(id).argv;
  };
  const after = (a, flag) => (a.includes(flag) ? a[a.indexOf(flag) + 1] : undefined);
  const tools = (a) => after(a, "--tools");
  try {
    const task = argv("grok", "task", "hello");
    expect(tools(task)).toBe("read_file,grep,list_dir,web_search");
    expect(task).not.toContain("--disable-web-search");
    const offline = argv("grok", "task", "--no-web-search", "hello");
    expect(tools(offline)).toBe("read_file,grep,list_dir");
    expect(offline).toContain("--disable-web-search");
    expect(argv("grok", "task", "--write", "--no-web-search", "hello")).toContain("--disable-web-search");
    const review = argv("grok", "adversarial-review", "--focus", "x");
    expect(tools(review)).toBe("read_file,grep,list_dir");
    expect(review).toContain("--disable-web-search");

    // Print mode denies a tool that needs approval, so Claude Code's WebSearch also needs an allow rule.
    const claudeTask = argv("claude", "task", "hello");
    expect(tools(claudeTask)).toBe("Read,Grep,Glob,WebSearch");
    expect(after(claudeTask, "--allowedTools")).toBe("WebSearch");
    expect(claudeTask).not.toContain("--disallowedTools");
    const claudeOffline = argv("claude", "task", "--no-web-search", "hello");
    expect(tools(claudeOffline)).toBe("Read,Grep,Glob");
    expect(claudeOffline).not.toContain("--allowedTools");
    expect(after(claudeOffline, "--disallowedTools")).toBe("WebSearch");
    expect(after(argv("claude", "task", "--write", "--no-web-search", "hello"), "--disallowedTools")).toBe("WebSearch");
    const claudeReview = argv("claude", "adversarial-review", "--focus", "x");
    expect(tools(claudeReview)).toBe("Read,Grep,Glob");
    expect(claudeReview).not.toContain("--allowedTools");
    expect(after(claudeReview, "--disallowedTools")).toBe("WebSearch");

    const reviewFlag = cli(["adversarial-review", "--agent", "grok", "--no-web-search", "--cwd", away]);
    expect(reviewFlag.stdout + reviewFlag.stderr).toContain("unknown option --no-web-search");
    const other = cli(["task", "--agent", "claude,codex", "--no-web-search", "--cwd", away, "hello"]);
    expect(other.stdout + other.stderr).toContain("--no-web-search works on grok and claude only");
    expect(other.status).not.toBe(0);
  } finally { fs.rmSync(away, { recursive: true, force: true }); }
});

test("a review needs a real base and a scope that agrees with it", () => {
  expect(() => reviewTarget(repo, { base: "no-such-ref" })).toThrow("is not a commit");
  expect(() => reviewTarget(repo, { base: "" })).toThrow("needs a ref");
  expect(() => reviewTarget(repo, { base: "HEAD", scope: "working-tree" })).toThrow("drop --scope");
  expect(() => reviewTarget(tmp, {})).toThrow("not a git repository");
});

test("a finished task reports its answer and session, from a folder with a space", () => {
  const r = cli(["task", "hello"]);
  expect(r.stdout).toContain("[DONE]");
  expect(r.stdout).toContain("fake answer");
  expect(r.stdout).toContain("codex resume t-1");
  expect(r.status).toBe(0);
});

test("a quota error and a blank answer are failures, never a pass", () => {
  const quota = cli(["task", "hello"], { FAKE: "quota" });
  expect(quota.stdout).toContain("quota: You have hit your usage limit.");
  expect(quota.status).toBe(1);
  const empty = cli(["task", "hello"], { FAKE: "empty" });
  expect(empty.stdout).toContain("empty: the agent returned no output");
  expect(empty.status).toBe(1);
});

test("whatever the agent leaves in its group is stopped when the job ends, even holding its output open", () => {
  for (const FAKE of ["stray", "strayout"]) {
    expect(cli(["task", "hello"], { FAKE }).stdout).toContain("[DONE]");
    expect(sleepers()).toBe("");
  }
});

test("the time limit stops the agent", () => {
  expect(cli(["task", "--timeout", "0.03", "hello"], { FAKE: "sleep" }).stdout).toContain("timeout: stopped after 0.03 minutes");
  expect(sleepers()).toBe("");
});

test("cancel stops a job, whether it is queued or running", () => {
  const queued = started(cli(["task", "--background", "hello"], { FAKE: "sleep" }).stdout);
  expect(cli(["cancel", queued]).stdout).toContain(`cancelled ${queued}`);
  const running = started(cli(["task", "--background", "hello"], { FAKE: "sleep" }).stdout);
  Bun.sleepSync(1500);
  expect(sleepers()).not.toBe("");
  expect(cli(["cancel", running]).stdout).toContain(`cancelled ${running}`);
  Bun.sleepSync(1500);
  expect(sleepers()).toBe("");
  expect(cli(["status", queued, running]).stdout).toMatch(/^cancelled .*\ncancelled /);
  expect(cli(["cancel", running]).stdout).toContain(`cancelled ${running}`); // a repeat finishes any cleanup left
});

test("a job whose worker died shows it, and cancel stops the agent it left", () => {
  const id = started(cli(["task", "--background", "hello"], { FAKE: "sleep" }).stdout);
  Bun.sleepSync(1500);
  process.kill(jobFile(id).pid, "SIGKILL");
  expect(cli(["status", id]).stdout).toContain("(worker-died)");
  expect(cli(["result", id]).stdout).toContain("its agent still runs");
  cli(["cancel", id]);
  expect(sleepers()).toBe("");
});

test("a review that breaks the findings format fails as unreadable", () => {
  fs.writeFileSync(path.join(repo, "b.txt"), "b\n");
  const r = cli(["adversarial-review", "--focus", "x"], { FAKE: "badreview" });
  expect(r.stdout).toContain("unreadable: the review did not match the findings format");
  expect(r.status).toBe(1);
});

test.skipIf(process.platform !== "darwin")("on macOS a read-only job writes only temp and its own transcripts, and --write anywhere", () => {
  const outside = fs.mkdtempSync(path.join(os.homedir(), ".atlas-agents-test-")); // outside temp and the fake home
  const extra = { OUTSIDE: outside, CLAUDE_CONFIG_DIR: path.join(outside, "claude/") };
  fs.mkdirSync(path.join(outside, "claude/projects/p/memory"), { recursive: true });
  try {
    expect(cli(["task", "--agent", "claude", "hello"], extra).stdout).toContain("-denied-denied-denied-denied-denied");
    expect(fs.existsSync(path.join(repo, "guard.txt"))).toBe(false);
    expect(cli(["task", "--agent", "claude", "--write", "hello"], extra).stdout).toContain("-wrote-wrote-wrote-wrote-wrote");
    expect(fs.existsSync(path.join(repo, "guard.txt"))).toBe(true);
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
    fs.rmSync(path.join(tmp, ".local/state/atlas-agents/x.txt"), { force: true });
  }
});

test.skipIf(process.platform === "darwin")("off macOS a read-only Grok job stops when its sandbox cannot be applied", () => {
  if (/^\/(var\/)?tmp\//.test(repo)) expect(cli(["task", "--agent", "grok", "hello"]).stdout).toContain("run a read-only Grok job on a repository elsewhere");
  const away = fs.mkdtempSync(path.join(os.homedir(), ".atlas-agents-test-"));
  const git = (...a) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: away });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "init");
  try {
    const r = cli(["task", "--agent", "grok", "--cwd", away, "hello"]);
    expect(r.stdout).toContain("sandbox: the agent could not apply its read-only sandbox");
    expect(r.status).toBe(1);
    expect(sleepers()).toBe("");
    expect(cli(["task", "--agent", "grok", "--write", "--cwd", away, "hello"]).stdout).toContain("[DONE]");
    git("worktree", "add", "-q", path.join(tmp, "wt")); // a worktree in a temp folder counts too
    expect(cli(["task", "--agent", "grok", "--cwd", away, "hello"]).stdout).toContain("run a read-only Grok job on a repository elsewhere");
  } finally { fs.rmSync(away, { recursive: true, force: true }); }
});

test("a job cancelled while its worker starts never starts its agent", () => {
  const id = started(cli(["task", "--background", "hello"], { FAKE: "slowstart" }).stdout);
  Bun.sleepSync(800);
  expect(cli(["cancel", id]).stdout).toContain(`cancelled ${id}`);
  Bun.sleepSync(4000);
  expect(jobFile(id).childPid).toBeUndefined();
  expect(sleepers()).toBe("");
  expect(cli(["status", id]).stdout).toMatch(/^cancelled /);
});

async function waitUntil(read) {
  for (let n = 0; n < 200; n++) {
    const value = read();
    if (value) return value;
    await Bun.sleep(30);
  }
  throw new Error("the fake job did not reach the expected state");
}

const full = (settings = {}) => start({ agent: "codex", mode: "full", prompt: "/count lamps", cwd: repo, jobs: path.join(tmp, "jobs"), env, ...settings });
const resultOf = ({ folder, id }) => waitUntil(() => {
  const current = job(folder, id);
  return ["done", "failed"].includes(current.status) && current;
});

test("a full job keeps the original lines and their arrival times, and its environment stays out of the job file", async () => {
  const secret = "fixture-env-value";
  const { folder, id } = full({ env: { ...env, FAKE: "full", FIXTURE_ENV: secret } });
  const done = await resultOf({ folder, id });
  const raw = '{"type":"thread.started","thread_id":"t-1"}\n\n{"type":"item.completed","item":{"type":"agent_message","text":"café"}}\n{"type":"turn.completed"}';
  expect(fs.readFileSync(file(folder, id, "jsonl"), "utf8")).toBe(raw);
  const times = fs.readFileSync(file(folder, id, "times"), "utf8").trimEnd().split("\n");
  expect(times).toHaveLength(4);
  expect(Number(times[2]) - Number(times[0])).toBeGreaterThan(0.08);
  expect(done).toMatchObject({ status: "done", result: { exitCode: 0 } });
  expect(fs.statSync(folder).mode & 0o777).toBe(0o700);
  expect(fs.readFileSync(file(folder, id, "log"), "utf8")).toBe(secret + "\n");
  expect(JSON.stringify(done)).not.toContain(secret);
});

test("a full job accepts a blank answer and records a missing binary or a time limit", async () => {
  expect(await resultOf(full({ env: { ...env, FAKE: "empty" } }))).toMatchObject({ status: "done", result: { exitCode: 0 } });
  expect(await resultOf(full({ env: { PATH: tmp } }))).toMatchObject({ error: { kind: "missing" }, result: { exitCode: 127 } });
  expect(await resultOf(full({ env: { ...env, FAKE: "sleep" }, timeout: 0.005 }))).toMatchObject({ error: { kind: "timeout" }, result: { exitCode: -15 } });
});

test("stop ends the worker and the whole eval agent group", async () => {
  const probe = path.join(tmp, "grandchild");
  const { folder, id } = full({ env: { ...env, FAKE: "group", PROBE: probe } });
  await waitUntil(() => fs.existsSync(probe));
  const pid = Number(fs.readFileSync(probe, "utf8"));
  await stop(folder, id);
  expect(() => process.kill(pid, 0)).toThrow();
  expect(job(folder, id)).toMatchObject({ status: "cancelled", error: { kind: "stopped" } });
});

test("an eval trial runs with full access and a judge vote with nothing of the user's config", () => {
  const r = { prompt: "p", outFile: "o", cwd: "/w", model: "m", pluginDir: "/plugin", addDir: "/vault", settings: "{}" };
  expect(AGENTS.claude.command({ ...r, mode: "full" }).args).toEqual(["-p", "p", "--model", "m", "--plugin-dir", "/plugin", "--strict-mcp-config", "--settings", "{}",
    "--add-dir", "/vault", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions", "--no-session-persistence"]);
  const dirs = AGENTS.claude.command({ ...r, mode: "full", pluginDir: ["/plugin", "/dependency"] }).args;
  expect(dirs.filter((_, i) => dirs[i - 1] === "--plugin-dir")).toEqual(["/plugin", "/dependency"]);
  const own = path.join(tmp, "own-mcp"), manifest = path.join(tmp, "manifest-mcp");
  fs.mkdirSync(own); fs.writeFileSync(path.join(own, ".mcp.json"), "{}");
  fs.mkdirSync(path.join(manifest, ".claude-plugin"), { recursive: true }); fs.writeFileSync(path.join(manifest, ".claude-plugin/plugin.json"), '{"mcpServers":{}}');
  expect([own, manifest].map((dir) => AGENTS.claude.command({ ...r, mode: "full", pluginDir: ["/plugin", dir] }).args.includes("--strict-mcp-config"))).toEqual([false, false]);
  const plain = { ...r, mode: "full", pluginDir: null, addDir: null };
  expect(AGENTS.codex.command(plain).args).toEqual(["exec", "--json", "-s", "danger-full-access", "--skip-git-repo-check", "-m", "m", "p"]);
  expect(AGENTS.grok.command(plain).args).toEqual(["-p", "p", "--output-format", "streaming-json", "--always-approve", "--no-memory", "-m", "m", "--cwd", "/w"]);
  expect(AGENTS.agy.command(plain).args).toEqual(["-p", "p", "--output-format", "stream-json", "--model", "m"]);
  const bare = { ...r, mode: "bare", pluginDir: null, addDir: null };
  expect(AGENTS.codex.command(bare).args).toEqual(["exec", "--ephemeral", "--ignore-user-config", "--ignore-rules", "-s", "read-only", "--skip-git-repo-check", "-o", "o", "p"]);
  expect(AGENTS.claude.command(bare).args).toEqual(["-p", "p", "--model", "m", "--safe-mode", "--output-format", "json", "--tools", "", "--strict-mcp-config",
    "--settings", "{}", "--no-session-persistence"]);
});

test("agent options keep caller settings and directories out of review and task modes", () => {
  for (const adapter of Object.values(AGENTS)) for (const write of [false, true]) {
    for (const flags of [{ settings: "{}" }, { pluginDir: "/fixture/plugin" }, { addDir: "/fixture/work" }]) {
      expect(() => adapter.command({ write, ...flags })).toThrow(/require/);
    }
  }
  for (const agent of ["grok", "agy"]) expect(() => full({ agent, mode: "bare" })).toThrow("does not support bare");
  expect(() => full({ mode: "bare", pluginDir: "/fixture/plugin" })).toThrow("require full mode");
});
