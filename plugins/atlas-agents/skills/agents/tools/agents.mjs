#!/usr/bin/env bun
// Runs a review or a task on another coding agent (codex, claude, grok, agy) as a job that outlives this command.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENTS, BIN, canonical, checkOptions } from "./backends.mjs";
import { SCHEMA_FILE, describe, reviewContext, reviewPrompt, reviewTarget, validReview } from "./review.mjs";

export const API = 1;
const SELF = import.meta.path;
const LAUNCH = ["review", "adversarial-review", "task"];
const CAP = { agy: 100 * 1024 }; // agy takes its prompt as one argument; Linux caps one argument at 128 KiB
const RUN = ["agent", "model", "effort", "cwd", "timeout"];
const SPEC = {
  review: { values: [...RUN, "base", "scope", "focus"], flags: ["background"] },
  "adversarial-review": { values: [...RUN, "base", "scope", "focus"], flags: ["background"] },
  task: { values: [...RUN, "resume", "prompt-file"], flags: ["background", "write", "resume-last"] },
  status: { values: ["timeout", "cwd"], flags: ["wait", "all"] },
  result: { values: ["cwd"], flags: [] },
  cancel: { values: ["cwd"], flags: [] },
  setup: { values: ["agent"], flags: [] },
  models: { values: ["agent"], flags: [] },
};
const BUN = ["--no-env-file", "--config=/dev/null"]; // no .env or bunfig.toml from the repository under review
const USAGE = `Usage: bun --no-env-file --config=/dev/null agents.mjs <command> [options]
  review | adversarial-review [--agent a[,b]] [--focus <text>]... [--base <ref>] [--scope auto|working-tree|branch]
  task [--agent a[,b]] [--write] [--resume <session>|--resume-last] [--prompt-file <file>] [prompt]
    shared: [--model <m>] [--effort <e>] [--background] [--timeout <minutes>] [--cwd <dir>]
  status [job...] [--wait] [--timeout <minutes>] [--all]   result [job...]   cancel <job...>
  setup [--agent a[,b]]   models [--agent a[,b]]`;

class UsageError extends Error {}
function fail(message) { throw new UsageError(message); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// argv arrives already split by the shell: never split it again. A token with a space is text, not an option.
// A value that starts with "--" must be written --key=value.
export function parseArgs(argv, spec) {
  const opts = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { rest.push(...argv.slice(i + 1)); break; }
    const eq = a.indexOf("=");
    const key = eq < 0 ? a.slice(2) : a.slice(2, eq);
    if (!a.startsWith("--") || /\s/.test(key)) { rest.push(a); continue; }
    if (spec.flags.includes(key) && eq < 0) { opts[key] = true; continue; }
    if (!spec.values.includes(key)) fail(`unknown option --${key}`);
    const v = eq < 0 ? argv[++i] : a.slice(eq + 1);
    if (v === undefined || (eq < 0 && v.startsWith("--"))) fail(`--${key} needs a value`);
    if (key === "focus") (opts.focus ??= []).push(v); else opts[key] = v;
  }
  return { opts, rest };
}

// Jobs live outside the repository, one private folder per workspace. Per job: <id>.json (written by the
// launcher, then only by its worker) and <id>.end, created once by whoever ends the job first: the worker
// ("finished") or cancel ("cancelled").
function storeDir(cwd) {
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  const root = fs.realpathSync(top.status === 0 ? top.stdout.trim() : cwd);
  const dir = path.join(os.homedir(), ".local/state/atlas-agents",
    `${path.basename(root)}-${crypto.createHash("sha256").update(root).digest("hex").slice(0, 10)}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
export const file = (dir, id, ext) => path.join(dir, `${id}.${ext}`);
function writeJob(dir, job) {
  fs.writeFileSync(file(dir, job.id, "tmp"), JSON.stringify(job, null, 2));
  fs.renameSync(file(dir, job.id, "tmp"), file(dir, job.id, "json"));
}
// The marker appears whole or not at all: written aside, then linked into place, which fails if it exists.
function claim(dir, id, how) {
  const tmp = file(dir, id, `end-${process.pid}`);
  fs.writeFileSync(tmp, how);
  try { fs.linkSync(tmp, file(dir, id, "end")); return true; } catch (e) { if (e.code === "EEXIST") return false; throw e; } finally { fs.rmSync(tmp, { force: true }); }
}
const ended = (dir, id) => { try { return fs.readFileSync(file(dir, id, "end"), "utf8"); } catch { return null; } };
// Pids get reused: the worker counts while its command line names the job, the agent while its pid has the start
// time recorded at spawn.
const ps = (pid, field) => (pid ? spawnSync("ps", ["-o", `${field}=`, "-p", String(pid)], { encoding: "utf8" }).stdout.trim() : "");
const workerAlive = (job) => ps(job.pid, "command").includes(job.id);
const agentAlive = (job) => Boolean(job.childStart) && ps(job.childPid, "lstart") === job.childStart;

// Stops a process group: TERM, up to 5 seconds for it to go, then KILL.
async function reap(pgid) {
  const gone = () => { try { process.kill(-pgid, 0); return false; } catch (e) { return e.code !== "EPERM"; } };
  try { process.kill(-pgid, "SIGTERM"); } catch {}
  for (let i = 0; i < 50 && !gone(); i++) await sleep(100);
  if (!gone()) { try { process.kill(-pgid, "SIGKILL"); } catch {} }
}

// The repository as real paths: the working tree, every worktree and its git folders.
function repoPaths(cwd) {
  const git = (args) => { const r = spawnSync("git", args, { cwd, encoding: "utf8" }); return r.status === 0 ? r.stdout.trim().split("\n") : []; };
  const [top, ...gitPaths] = git(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir", "--git-path", "index", "--git-path", "objects"]);
  const trees = [top ?? cwd, ...git(["worktree", "list", "--porcelain"]).filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9))];
  return [...trees, ...gitPaths.map((p, n) => (n === 2 ? path.dirname(p) : p))].filter((p) => fs.existsSync(p)).map((p) => fs.realpathSync(p));
}

// On macOS a read-only job runs inside a sandbox that lets it write only temp folders and the agent's own transcripts,
// logs and login, never the repository, whatever the agent's own settings, hooks or servers would allow. The repository
// covers the working tree, every worktree, its git folders, and the jobs folder. Codex is left out: it runs its
// commands in its own macOS sandbox, which cannot start inside another one. state: paths and patterns the agent may
// write; shut: patterns inside them it may not.
function readOnlyBox(cwd, state = [], shut = []) {
  if (process.platform !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec")) return null;
  const repo = repoPaths(cwd);
  const home = fs.realpathSync(os.homedir());
  if (repo.some((p) => home === p || home.startsWith(`${p}/`))) throw new Error("a read-only run cannot sandbox a repository that holds your home folder: run it from another folder");
  const paths = [...new Set([...repo, path.join(home, ".local/state/atlas-agents")])];
  // A path ending in / is a folder: its prefix rule then matches what is inside it, never a sibling that shares its name.
  const real = (p) => { const q = p.replace(/\/$/, ""); return fs.existsSync(q) ? fs.realpathSync(q) + p.slice(q.length) : p; };
  const own = [...new Set(state.flatMap((p) => (p instanceof RegExp ? [] : [p, real(p)])))];
  const kept = own.find((p) => paths.some((d) => p.startsWith(`${d}/`)));
  if (kept) throw new Error(`a read-only run cannot sandbox an agent that keeps ${kept} inside the repository`);
  const writable = [...new Set(["/dev/", "/private/tmp/", "/private/var/tmp/", "/private/var/folders/", `${home}/Library/Keychains/`, ...own])];
  const patterns = state.filter((p) => p instanceof RegExp);
  if ([...paths, ...writable].some((p) => /["\\]/.test(p)) || [...patterns, ...shut].some((p) => p.source.includes('"')))
    throw new Error("a read-only run cannot sandbox a path with a quote or a backslash");
  const rule = (p) => (p instanceof RegExp ? `(regex #"${p.source}")` : p.endsWith("/") ? `(literal "${p.slice(0, -1)}") (prefix "${p}")` : `(prefix "${p}")`);
  // The last matching rule wins, so the repository stays closed even where it sits in a temp folder.
  return ["/usr/bin/sandbox-exec", "-p", `(version 1)(allow default)(deny file-write*)(allow file-write* ${[...writable, ...patterns].map(rule).join(" ")})` +
    `(deny file-write* ${[...shut.map(rule), ...paths.map((p) => `(subpath "${p}")`)].join(" ")})`];
}

// The stored status, corrected on read: a cancel wins once nothing of the job runs, and a worker that is gone
// without a result ends its job.
function readJob(dir, id) {
  const load = () => { try { return JSON.parse(fs.readFileSync(file(dir, id, "json"), "utf8")); } catch { return null; } };
  let job = load();
  if (!job) return null;
  if (ended(dir, id) === "cancelled") return { ...job, status: workerAlive(job) || agentAlive(job) ? "cancelling" : "cancelled" };
  if (job.status === "running" && !workerAlive(job)) job = load() ?? job; // it may have just finished
  if (job.status === "running" && !workerAlive(job)) return { ...job, status: "failed", error: { kind: "worker-died",
    message: agentAlive(job) ? "the worker stopped and its agent still runs: cancel the job to stop it" : "the worker stopped before it recorded a result" } };
  if (job.status === "queued" && Date.now() - Date.parse(job.created) > 60000) return { ...job, status: "failed", error: { kind: "not-started", message: "the worker never started" } };
  return job;
}

export function job(dir, id) {
  const current = readJob(dir, id);
  // A fast eval worker may finish between readJob's two liveness checks.
  return current?.error?.kind === "worker-died" ? readJob(dir, id) : current;
}
const finished = (job) => !["queued", "running", "cancelling"].includes(job.status);
function listJobs(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJob(dir, f.slice(0, -5))).filter(Boolean)
    .sort((a, b) => b.created.localeCompare(a.created));
}
function pick(dir, ids) {
  const jobs = listJobs(dir);
  if (!ids.length) return jobs.filter((j) => j.batch === jobs[0]?.batch);
  return ids.map((id) => jobs.find((j) => j.id === id) ?? fail(`no job ${id} in this workspace`));
}

// Keeps the 50 newest jobs of a workspace. An older one goes after a day, once nothing of it runs.
function prune(dir) {
  for (const job of listJobs(dir).slice(50)) {
    if (!finished(job) || Date.now() - Date.parse(job.created) < 86400000 || workerAlive(job) || agentAlive(job)) continue;
    for (const f of fs.readdirSync(dir)) if (f.startsWith(`${job.id}.`)) fs.rmSync(path.join(dir, f), { force: true });
  }
}

const agentsOf = (value) => (value ?? "codex").split(",").map((a) => canonical(a.trim())).filter(Boolean)
  .map((a) => (AGENTS[a] ? a : fail(`unknown agent ${a}: use codex, claude, grok or agy`)));
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const took = (job) => (job.ended ? `${Math.round((Date.parse(job.ended) - Date.parse(job.started ?? job.created)) / 1000)}s` : "");

// The launcher writes the request once. Only the worker inherits its environment.
function enqueue(dir, prompt, { agent, batch, kind, cwd, timeout, label, request }, env, n = 0) {
  const id = `${agent}-${Date.now().toString(36)}${n}${crypto.randomBytes(2).toString("hex")}`;
  if (prompt != null) fs.writeFileSync(file(dir, id, "prompt"), prompt);
  const job = { id, batch, agent, kind, status: "queued", created: new Date().toISOString(), cwd, timeout, label, request };
  writeJob(dir, job);
  const worker = spawn(process.execPath, [...BUN, SELF, "_worker", dir, id], { cwd, env, detached: true, stdio: "ignore" });
  worker.unref();
  return { job, worker };
}

export function start({ agent, mode, prompt, cwd, env, jobs, model, effort, pluginDir, settings, addDir, timeout = mode === "bare" ? undefined : 90 }) {
  agent = canonical(agent);
  if (!Object.hasOwn(AGENTS, agent)) throw new Error(`unknown agent ${agent}`);
  if (mode !== "full" && mode !== "bare") throw new Error("start requires full or bare mode");
  if (timeout !== undefined && !(Number.isFinite(timeout) && timeout > 0)) throw new Error("timeout must be a positive number of minutes");
  const request = { mode, model, effort, pluginDir, settings, addDir };
  checkOptions(agent, request); // reject unsupported options before creating a job
  const folder = path.resolve(jobs);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const { job, worker } = enqueue(folder, prompt, { agent, kind: mode, cwd: path.resolve(cwd), timeout, request }, env);
  worker.on("error", (error) => crashed(folder, job.id, error));
  return { id: job.id, folder };
}

async function launch(cmd, opts, rest) {
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const agents = agentsOf(opts.agent);
  if (opts.model && agents.length > 1) fail("--model takes one agent: run them one at a time, or set the model in each agent's own config");
  const timeout = Number(opts.timeout ?? 90);
  if (!(timeout > 0)) fail("--timeout takes minutes, a number above 0");
  if (!opts.write && agents.some((a) => a !== "codex")) readOnlyBox(cwd, agents.filter((a) => a !== "codex").flatMap((a) => AGENTS[a].state())); // refuses before any job is written
  const dir = storeDir(cwd);
  prune(dir);
  const batch = crypto.randomBytes(3).toString("hex");
  const requests = [];

  if (cmd === "task") {
    if (opts.resume && opts["resume-last"]) fail("use --resume or --resume-last, not both");
    if (opts.resume !== undefined && !/^\w[\w.:-]*$/.test(opts.resume)) fail(`--resume takes a session id, not ${JSON.stringify(opts.resume)}`);
    let prompt = opts["prompt-file"] ? fs.readFileSync(opts["prompt-file"], "utf8") : rest.join(" ");
    if (!prompt.trim()) fail("task needs a prompt or --prompt-file");
    if (prompt.trimStart().startsWith("/")) prompt = `Task:\n${prompt}`; // so no agent reads it as a slash command
    for (const agent of agents) {
      let resume = opts.resume;
      // Off macOS, Grok resumes a session only in the sandbox mode it started in.
      const fits = (j) => agent !== "grok" || process.platform === "darwin" || Boolean(j.request.write) === Boolean(opts.write);
      if (opts["resume-last"]) resume = listJobs(dir).find((j) => j.agent === agent && j.kind === "task" && j.result?.sessionId && j.error?.kind !== "sandbox" && fits(j))
        ?.result.sessionId ?? fail(`no earlier ${agent} task in this workspace to resume${fits({ request: { write: !opts.write } }) ? "" : " with this --write setting"}`);
      requests.push({ agent, prompt, write: Boolean(opts.write), resume });
    }
  } else {
    const target = reviewTarget(cwd, opts);
    const contexts = {};
    const context = (cap) => (contexts[cap] ??= reviewContext(target, cap));
    for (const agent of agents) for (const focus of opts.focus ?? [rest.join(" ")]) {
      const native = agent === "codex" && cmd === "review" && !focus; // Codex's own reviewer reads the change itself
      const prompt = native ? null : reviewPrompt(cmd, target, focus, context(CAP[agent] ?? 256 * 1024));
      requests.push({ agent, focus, target, native, prompt, schema: !native });
    }
  }

  const jobs = requests.map((r, n) => enqueue(dir, r.prompt, { agent: r.agent, batch, kind: cmd, cwd, timeout,
    label: r.focus || (cmd === "task" ? r.prompt.slice(0, 80) : describe(r.target)),
    request: { model: opts.model, effort: opts.effort, write: r.write, resume: r.resume, native: r.native, target: r.target, schema: r.schema } }, process.env, n).job);

  const ids = jobs.map((j) => j.id).join(" ");
  if (opts.background) {
    for (const j of jobs) console.log(`started ${j.id}  ${j.agent} ${j.kind}: ${j.label}`);
    console.log(`\nWait: status --wait ${ids}\nRead: result ${ids}`);
    return 0;
  }
  const done = await wait(dir, jobs.map((j) => j.id), timeout + 5);
  for (const j of done) console.log(render(dir, j));
  return done.every((j) => j.status === "done") ? 0 : 1;
}

async function wait(dir, ids, minutes) {
  const until = Date.now() + minutes * 60000;
  for (;;) {
    const jobs = ids.map((id) => readJob(dir, id) ?? { id, agent: "?", kind: "?", label: "", created: new Date().toISOString(), request: {},
      status: "failed", error: { kind: "expired", message: "the job's record was removed" } });
    if (jobs.every(finished) || Date.now() > until) return jobs;
    await sleep(2000);
  }
}

const QUOTA = /usage limit|rate.?limit|quota|limit reached|resource.?exhausted|\b429\b|at capacity|out of credits/i;
const AUTH = /not (logged|signed) in|unauthenticated|not authenticated|unauthorized|\b401\b|log ?in again|please (log|sign) in|expired token/i;

// After the launcher, only the worker writes the job file. It runs the agent in its own process group, stops
// that whole group on every way out, and reports no pass it cannot prove.
async function worker(dir, id) {
  const job = JSON.parse(fs.readFileSync(file(dir, id, "json"), "utf8"));
  const a = AGENTS[job.agent], bin = BIN[job.agent];
  const promptFile = file(dir, id, "prompt");
  const r = { ...job.request, cwd: job.cwd, promptFile, outFile: file(dir, id, "last"), schemaFile: job.request.schema ? SCHEMA_FILE : null,
    schema: job.request.schema ? fs.readFileSync(SCHEMA_FILE, "utf8") : null, prompt: fs.existsSync(promptFile) ? fs.readFileSync(promptFile, "utf8") : null };
  let child = null, timedOut = false, signalled = false, spawnError = null;
  process.on("SIGTERM", () => { signalled = true; if (child) reap(child.pid); });
  if (ended(dir, id)) return;
  const full = r.mode === "full";
  const evalJob = full || r.mode === "bare";
  const readOnly = !evalJob && !r.write;
  const box = readOnly && job.agent !== "codex" ? readOnlyBox(job.cwd, a.state(), a.shut?.()) : null;
  const boxed = (args) => [...(box ?? []), bin, ...args];
  const [probe, ...probeArgs] = boxed(["--version"]);
  const version = evalJob ? {} : spawnSync(probe, probeArgs, { encoding: "utf8", timeout: 20000 });
  const cmd = a.command({ ...r, boxed: Boolean(box), repo: readOnly ? repoPaths(job.cwd) : [] });
  const argv = boxed(cmd.args);
  Object.assign(job, { status: "running", pid: process.pid, started: new Date().toISOString(), version: (version.stdout || "").trim().split("\n")[0],
    argv: argv.map((x) => (r.prompt && x.endsWith(r.prompt) ? "<prompt>" : x)) });
  writeJob(dir, job);
  if (ended(dir, id) || signalled) return;

  const log = fs.openSync(file(dir, id, "log"), "a");
  const raw = full ? fs.openSync(file(dir, id, "jsonl"), "w") : null;
  const times = full ? fs.openSync(file(dir, id, "times"), "w") : null;
  const started = performance.now();
  let partial = false, lastTime;
  child = spawn(argv[0], argv.slice(1), { cwd: job.cwd, detached: true, stdio: [cmd.stdin == null ? "ignore" : "pipe", "pipe", "pipe"] });
  let out = "", err = "", unsandboxed = false;
  // Grok warns and carries on when its own sandbox cannot be applied: the job stops there.
  const ownBox = job.agent === "grok" && readOnly && !box;
  child.on("error", (e) => { spawnError = e; });
  if (r.mode === "bare") child.stdout.setEncoding("utf8"); // a vote can span chunks in the middle of a character
  child.stdout.on("data", (d) => {
    if (!full) { out += d; fs.writeSync(log, d); return; }
    fs.writeSync(raw, d); // preserve even a split UTF-8 character or a missing final newline
    lastTime = ((performance.now() - started) / 1000).toFixed(2) + "\n";
    let count = 0;
    for (const byte of d) if (byte === 10) count++;
    if (count) fs.writeSync(times, lastTime.repeat(count));
    partial = d.at(-1) !== 10;
  });
  child.stderr.on("data", (d) => {
    err += d; fs.writeSync(log, d);
    if (ownBox && !unsandboxed && /sandbox could not be applied/i.test(err)) { unsandboxed = true; reap(child.pid); }
  });
  if (cmd.stdin != null) { child.stdin.on("error", () => {}); child.stdin.end(cmd.stdin); }
  const timer = job.timeout && setTimeout(() => { timedOut = true; reap(child.pid); }, job.timeout * 60000);
  const poll = setInterval(() => { if (ended(dir, id)) reap(child.pid); }, 1000);
  try {
    if (child.pid) {
      // A trial can have a PATH containing only its agent.
      const childStart = evalJob ? spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(child.pid)], { encoding: "utf8" }).stdout.trim() : ps(child.pid, "lstart");
      Object.assign(job, { childPid: child.pid, childStart });
      writeJob(dir, job);
    }
  } catch (e) { await reap(child.pid); throw e; } // never leave an agent nobody tracks
  // Done when the agent exits: what it left in its group goes too, and its output gets 5 seconds to drain.
  const closed = new Promise((res) => child.on("close", res));
  const code = await new Promise((res) => { child.on("exit", (c, s) => res(c ?? s)); child.on("error", () => res(null)); });
  clearTimeout(timer);
  clearInterval(poll);
  if (child.pid) await reap(child.pid);
  await Promise.race([closed, sleep(5000)]);
  child.stdout.destroy();
  child.stderr.destroy();

  let record;
  if (full) {
    fs.closeSync(log);
    if (partial) fs.writeSync(times, lastTime);
    fs.closeSync(raw);
    fs.closeSync(times);
    const lines = (ext) => {
      const rows = fs.readFileSync(file(dir, id, ext), "utf8").split("\n");
      if (rows.at(-1) === "") rows.pop();
      return rows;
    };
    record = a.record(lines("jsonl"), lines("times"));
  }
  const parsed = full ? { text: record.answer, sessionId: record.session_id, model: record.model, error: record.error } : spawnError ? {} : a.parse(out, r);
  const text = (parsed.text ?? "").trim();
  const reason = [parsed.error, parsed.detail, err.slice(-2000)].filter(Boolean).join("\n");
  let error = null, review = null;
  if (spawnError) error = { kind: "missing", message: `${bin} could not start: ${spawnError.message}` };
  else if (timedOut) error = { kind: "timeout", message: `stopped after ${job.timeout} minutes` };
  else if (signalled) error = { kind: "stopped", message: "the worker was stopped by a signal" };
  else if (unsandboxed) error = { kind: "sandbox", message: "the agent could not apply its read-only sandbox" };
  else if (parsed.error || code !== 0) error = { kind: QUOTA.test(reason) ? "quota" : AUTH.test(reason) ? "auth" : "failed", message: (parsed.error || `exit ${code}`) + `: ${parsed.detail || err.trim().split("\n").at(-1) || "no detail"}` };
  else if (!full && !text) error = { kind: "empty", message: "the agent returned no output" };
  else if (job.request.schema && !(review = parseReview(text))) error = { kind: "unreadable", message: "the review did not match the findings format" };
  if (!claim(dir, id, "finished")) {
    if (!evalJob) return; // cancelled first
    error = { kind: "stopped", message: "stopped on request" };
  }
  writeJob(dir, { ...job, status: error ? "failed" : "done", ended: new Date().toISOString(), error,
    result: { ...(full ? { exitCode: spawnError ? 127 : typeof code === "string" ? -os.constants.signals[code] : code, record } : {}), text, review, sessionId: parsed.sessionId ?? null, model: parsed.model ?? null, configModel: parsed.configModel ?? null, configEffort: parsed.configEffort ?? null } });
}

// A worker that throws still ends its job with the reason, unless the job was cancelled.
function crashed(dir, id, e) {
  if (!claim(dir, id, "finished")) return;
  const job = JSON.parse(fs.readFileSync(file(dir, id, "json"), "utf8"));
  writeJob(dir, { ...job, status: "failed", ended: new Date().toISOString(), error: { kind: "failed", message: e.message } });
}

// The findings object: the whole text, the last line or the last fenced block (some agents print the JSON twice).
// A fenced block counts only when nothing follows it: a broken final answer never falls back to an earlier draft.
export function parseReview(text) {
  const t = (text ?? "").trim();
  const fence = [...t.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].at(-1);
  const last = fence && !t.slice(fence.index + fence[0].length).trim() ? fence[1] : null;
  for (const c of [t, t.split("\n").at(-1), last]) {
    try { const v = JSON.parse(c); if (validReview(v)) return v; } catch {}
  }
  return null;
}

function render(dir, job) {
  const r = job.result ?? {}, q = job.request ?? {};
  const model = r.model ?? (q.model ? `${q.model} (requested)` : r.configModel ? `${r.configModel} (agent config)` : "agent default");
  const effort = q.effort ? `${q.effort} (requested)` : r.configEffort ? `${r.configEffort} (agent config)` : "agent default";
  const head = [`[${job.status.toUpperCase()}] ${job.id}  ${job.agent} ${job.kind}: ${job.label}`,
    `model ${model} · effort ${effort} · ${job.version || "version unknown"} · started ${clock(job.created)}${took(job) ? ` · took ${took(job)}` : ""}`];
  if (r.sessionId) head.push(`session ${r.sessionId} · open it: ${AGENTS[job.agent].resume(r.sessionId)}`);
  if (job.error) head.push(`${job.error.kind}: ${job.error.message}`, `log: ${file(dir, job.id, "log")}`);
  else if (job.status.startsWith("cancel")) head.push("cancelled: stopped on request");
  if (!finished(job)) return head.join("\n");
  let body = r.text ?? "";
  if (r.review) {
    const f = r.review.findings;
    body = [`Verdict: ${r.review.verdict} · ${f.length} finding${f.length === 1 ? "" : "s"}`, r.review.summary,
      ...f.map((x, n) => `\n${n + 1}. [${x.severity}] ${x.title} (${x.file}:${x.line})\n   ${x.detail}\n   Fix: ${x.fix}`)].join("\n");
  }
  return `${head.join("\n")}\n\n${body}\n`;
}

const here = (opts) => storeDir(path.resolve(opts.cwd ?? process.cwd()));

async function status(opts, ids) {
  const dir = here(opts);
  let jobs = ids.length || opts.wait ? pick(dir, ids) : listJobs(dir).slice(0, opts.all ? undefined : 10);
  if (opts.wait) jobs = await wait(dir, jobs.map((j) => j.id), Number(opts.timeout ?? 120));
  if (!jobs.length) return console.log("No jobs in this workspace.");
  for (const j of jobs) console.log(`${j.status.padEnd(9)} ${j.id}  ${j.agent} ${j.kind}  ${clock(j.created)} ${took(j)}  ${j.label}${j.error ? `  (${j.error.kind})` : ""}`);
  if (opts.wait && !jobs.every(finished)) return 1;
}

function result(opts, ids) {
  const dir = here(opts);
  const jobs = pick(dir, ids);
  if (!jobs.length) return console.log("No jobs in this workspace.");
  for (const j of jobs) console.log(render(dir, j));
}

export async function stop(dir, id) {
  const job = readJob(dir, id);
  if (!job) fail(`no job ${id} in this workspace`);
  if (!claim(dir, id, "cancelled") && ended(dir, id) !== "cancelled") return `${id} already ${job.status}`;
  // Run again, it finishes what an earlier cancel left: the worker stops its agent, or cancel stops an orphan.
  // A queued job's worker can start meanwhile, so the record is read again while cancel waits.
  let fresh = job, told = false;
  for (let i = 0; i < 100; i++) {
    fresh = readJob(dir, job.id) ?? fresh;
    if (!workerAlive(fresh)) break;
    if (!told) { try { process.kill(fresh.pid, "SIGTERM"); } catch {} told = true; }
    await sleep(100);
  }
  fresh = readJob(dir, job.id) ?? fresh;
  // With its worker gone, the agent's group is stopped even when its leader already exited.
  if (agentAlive(fresh) || (!workerAlive(fresh) && fresh.childPid && !fresh.ended)) await reap(fresh.childPid);
  return agentAlive(fresh) || workerAlive(fresh) ? `${id} is still stopping: run cancel again` : `cancelled ${id}`;
}

async function cancel(opts, ids) {
  if (!ids.length) fail("cancel needs job ids (see status)");
  const dir = here(opts);
  for (const job of pick(dir, ids)) console.log(await stop(dir, job.id));
}

function setup(opts) {
  for (const agent of agentsOf(opts.agent ?? Object.keys(AGENTS).join(","))) {
    const v = spawnSync(BIN[agent], ["--version"], { encoding: "utf8", timeout: 20000 });
    if (v.error) { console.log(`${agent}: not installed (${BIN[agent]} is not on PATH)\n`); continue; }
    const a = AGENTS[agent];
    console.log(`${agent}: ${(v.stdout || v.stderr).trim().split("\n")[0]}`);
    console.log(`  login: ${a.login() ?? "no offline check, the first call shows it"}`);
    console.log(`  quota: ${a.usage() ?? "not shown by the CLI"}\n`);
  }
}

function models(opts) {
  for (const agent of agentsOf(opts.agent ?? Object.keys(AGENTS).join(","))) console.log(`${agent}:\n${AGENTS[agent].models() ?? "no list available"}\n`);
}

async function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === "_worker") return worker(args[0], args[1]).catch((e) => crashed(args[0], args[1], e));
  if (!SPEC[cmd]) { console.log(USAGE); return cmd && cmd !== "help" ? 2 : 0; }
  const { opts, rest } = parseArgs(args, SPEC[cmd]);
  if (LAUNCH.includes(cmd)) return launch(cmd, opts, rest);
  if (cmd === "status") return status(opts, rest);
  if (cmd === "result") return result(opts, rest);
  if (cmd === "cancel") return cancel(opts, rest);
  if (cmd === "setup") return setup(opts);
  return models(opts);
}

if (import.meta.main) {
  main(process.argv.slice(2)).then((code) => process.exit(code ?? 0), (e) => {
    console.error(e instanceof UsageError ? `${e.message}\n\n${USAGE}` : `error: ${e.message}`);
    process.exit(2);
  });
}
