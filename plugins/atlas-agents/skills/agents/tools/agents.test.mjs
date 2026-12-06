// Run with: bun test (from this folder). Fake agent CLIs on PATH stand in for the real ones.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENTS } from "./backends.mjs";
import { parseArgs, parseReview } from "./agents.mjs";
import { reviewTarget } from "./review.mjs";

const TOOL = path.join(import.meta.dir, "agents.mjs");
let tmp, repo, env;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-agents-"));
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin);
  // One fake codex whose behavior FAKE picks. It always prints a thread id first, like the real one.
  fs.writeFileSync(path.join(bin, "codex"), `#!/bin/sh
[ "$1" = "--version" ] && { echo "codex-cli 0.0.0-fake"; exit 0; }
echo '{"type":"thread.started","thread_id":"t-1"}'
case "$FAKE" in
  quota) echo '{"type":"turn.failed","error":{"message":"You have hit your usage limit."}}'; exit 1 ;;
  empty) exit 0 ;;
  sleep) exec sleep 31.7 ;;
  *) echo '{"type":"item.completed","item":{"type":"agent_message","text":"fake answer"}}' ;;
esac
`, { mode: 0o755 });
  repo = path.join(tmp, "repo");
  fs.mkdirSync(repo);
  const git = (...a) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo });
  git("init", "-q");
  fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
  git("add", ".");
  git("commit", "-qm", "init");
  env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, XDG_STATE_HOME: path.join(tmp, "state"), ATLAS_CONFIG: path.join(tmp, "none") };
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const cli = (args, extra = {}) => spawnSync("bun", [TOOL, ...args], { cwd: repo, env: { ...env, ...extra }, encoding: "utf8", timeout: 60000 });
const jobId = (out) => out.match(/started (\S+)/)[1];
const sleepers = () => spawnSync("pgrep", ["-x", "-f", "sleep 31.7"], { encoding: "utf8" }).stdout.trim();

test("arguments are taken as the shell split them", () => {
  const spec = { values: ["model", "focus"], flags: ["write"] };
  expect(parseArgs(["--model=a=b", "fix", "the --model flag please", "--write"], spec))
    .toEqual({ opts: { model: "a=b", write: true }, rest: ["fix", "the --model flag please"] });
  expect(parseArgs(["--focus", "x", "--focus=y"], spec).opts.focus).toEqual(["x", "y"]);
  expect(parseArgs(["--", "--model", "m"], spec).rest).toEqual(["--model", "m"]);
  expect(() => parseArgs(["--help"], spec)).toThrow("unknown option --help");
  expect(() => parseArgs(["--model"], spec)).toThrow("needs a value");
});

test("a review is read from the whole text, a fenced block or the last line", () => {
  const v = { verdict: "pass", summary: "ok", findings: [] };
  expect(parseReview(JSON.stringify(v))).toEqual(v);
  expect(parseReview("```json\n" + JSON.stringify(v) + "\n```\n" + JSON.stringify(v))).toEqual(v);
  expect(parseReview("no findings")).toBeNull();
  expect(parseReview('{"summary":"x"}')).toBeNull();
});

test("read-only runs carry each agent's guard, and --write lifts it", () => {
  const r = { prompt: "p", promptFile: "f", outFile: "o", write: false };
  expect(AGENTS.codex.command(r).args).toContain('sandbox_mode="read-only"');
  expect(AGENTS.claude.command(r).args).toEqual(expect.arrayContaining(["--tools", "Read,Grep,Glob", "--strict-mcp-config"]));
  expect(AGENTS.grok.command(r).args).toEqual(expect.arrayContaining(["--tools", "read_file,grep,list_dir", "--deny", "Bash"]));
  expect(AGENTS.agy.command(r).args).toEqual(expect.arrayContaining(["--mode", "plan"]));
  for (const a of Object.values(AGENTS)) expect(a.command({ ...r, write: true }).args.join(" ")).not.toMatch(/read-only|Read,Grep,Glob|read_file|--mode/);
});

test("a review needs a real base", () => {
  expect(() => reviewTarget(repo, { base: "no-such-ref" })).toThrow("is not a commit");
  expect(() => reviewTarget(tmp, {})).toThrow("not a git repository");
});

test("a finished task reports its answer and session", () => {
  const r = cli(["task", "hello"]);
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("[DONE]");
  expect(r.stdout).toContain("fake answer");
  expect(r.stdout).toContain("codex resume t-1");
});

test("a quota error and an empty answer are failures, never a pass", () => {
  const quota = cli(["task", "hello"], { FAKE: "quota" });
  expect(quota.status).toBe(1);
  expect(quota.stdout).toContain("quota: You have hit your usage limit.");
  const empty = cli(["task", "hello"], { FAKE: "empty" });
  expect(empty.status).toBe(1);
  expect(empty.stdout).toContain("empty: the agent returned no output");
});

test("the time limit stops the agent", () => {
  const r = cli(["task", "--timeout", "0.03", "hello"], { FAKE: "sleep" });
  expect(r.stdout).toContain("timeout: stopped after 0.03 minutes");
  Bun.sleepSync(500);
  expect(sleepers()).toBe("");
});

test("cancel stops a background job and its agent", () => {
  const id = jobId(cli(["task", "--background", "hello"], { FAKE: "sleep" }).stdout);
  Bun.sleepSync(1500);
  expect(sleepers()).not.toBe("");
  expect(cli(["cancel", id]).stdout).toContain(`cancelled ${id}`);
  Bun.sleepSync(1000);
  expect(sleepers()).toBe("");
  expect(cli(["status", id]).stdout).toStartWith("cancelled");
});

test("a job whose worker died shows as failed", () => {
  const id = jobId(cli(["task", "--background", "hello"], { FAKE: "sleep" }).stdout);
  Bun.sleepSync(1500);
  const dir = fs.readdirSync(path.join(tmp, "state/atlas-agents")).map((d) => path.join(tmp, "state/atlas-agents", d))[0];
  const job = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), "utf8"));
  process.kill(job.pid, "SIGKILL");
  process.kill(-job.childPid, "SIGKILL");
  expect(cli(["status", id]).stdout).toContain("(worker-died)");
});
