#!/usr/bin/env bun
// Runs a review or a task on another coding agent (codex, claude, grok, agy) as a job that outlives this command.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENTS } from "./backends.mjs";
import { SCHEMA_FILE, describe, reviewContext, reviewPrompt, reviewTarget } from "./review.mjs";

const SELF = new URL(import.meta.url).pathname;
const BIN = { codex: "codex", claude: "claude", grok: "grok", agy: "agy" };
const USE = { review: "REVIEW", "adversarial-review": "REVIEW", task: "TASK" };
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
const USAGE = `Usage: bun agents.mjs <command> [options]
  review | adversarial-review [--agent a[,b]] [--focus <text>]... [--base <ref>] [--scope auto|working-tree|branch]
  task [--agent a[,b]] [--write] [--resume <session>|--resume-last] [--prompt-file <file>] [prompt]
    shared: [--model <m>] [--effort <e>] [--background] [--timeout <minutes>] [--cwd <dir>]
  status [job...] [--wait] [--timeout <minutes>] [--all]   result [job...]   cancel <job...>
  setup [--agent a[,b]]   models [--agent a[,b]]`;

class UsageError extends Error {}

// argv arrives already split by the shell: never split it again. A token with a space is text, not an option.
export function parseArgs(argv, spec) {
  const opts = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { rest.push(...argv.slice(i + 1)); break; }
    const eq = a.indexOf("=");
    const key = eq < 0 ? a.slice(2) : a.slice(2, eq);
    if (!a.startsWith("--") || /\s/.test(key)) { rest.push(a); continue; }
    if (spec.flags.includes(key) && eq < 0) { opts[key] = true; continue; }
    if (!spec.values.includes(key)) throw new UsageError(`unknown option --${key}`);
    const v = eq < 0 ? argv[++i] : a.slice(eq + 1);
    if (v === undefined) throw new UsageError(`--${key} needs a value`);
    if (key === "focus") (opts.focus ??= []).push(v); else opts[key] = v;
  }
  return { opts, rest };
}

// A config key: the environment first, then the last line that sets it in the Atlas config file.
export function configKey(key) {
  if (process.env[key]) return process.env[key];
  const file = process.env.ATLAS_CONFIG || path.join(os.homedir(), ".config/atlas/.env");
  let value;
  try {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const m = line.match(new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*?)\\s*$`));
      if (m) value = m[1].replace(/^(["'])(.*)\1$/, "$2");
    }
  } catch {}
  return value || undefined;
}

// Jobs live outside the repository, one folder per workspace, one JSON file per job with a single writer.
function storeDir(cwd) {
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  const root = fs.realpathSync(top.status === 0 ? top.stdout.trim() : cwd);
  const base = path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local/state"), "atlas-agents");
  const dir = path.join(base, `${path.basename(root)}-${crypto.createHash("sha256").update(root).digest("hex").slice(0, 10)}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
const file = (dir, id, ext) => path.join(dir, `${id}.${ext}`);
function writeJob(dir, job) {
  fs.writeFileSync(file(dir, job.id, "tmp"), JSON.stringify(job, null, 2));
  fs.renameSync(file(dir, job.id, "tmp"), file(dir, job.id, "json"));
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
// Pids get reused: signal one only while its command line still names what was started.
const ours = (pid, needle) => pid && spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout.includes(needle);

// The stored status, corrected on read: a cancel marker wins, and a worker that is gone ends its job.
function readJob(dir, id) {
  let job;
  try { job = JSON.parse(fs.readFileSync(file(dir, id, "json"), "utf8")); } catch { return null; }
  const open = job.status === "queued" || job.status === "running";
  if (open && fs.existsSync(file(dir, id, "cancel"))) return { ...job, status: "cancelled" };
  if (job.status === "running" && !alive(job.pid)) return { ...job, status: "failed", error: { kind: "worker-died", message: "the worker stopped before it recorded a result" } };
  if (job.status === "queued" && Date.now() - Date.parse(job.created) > 60000) return { ...job, status: "failed", error: { kind: "not-started", message: "the worker never started" } };
  return job;
}
const finished = (job) => !["queued", "running"].includes(job.status);
function listJobs(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJob(dir, f.slice(0, -5))).filter(Boolean)
    .sort((a, b) => b.created.localeCompare(a.created));
}
// No ids: the last batch launched from this workspace.
function pick(dir, ids) {
  const jobs = listJobs(dir);
  if (!ids.length) return jobs.filter((j) => j.batch === jobs[0]?.batch);
  return ids.map((id) => jobs.find((j) => j.id === id) ?? fail(`no job ${id} in this workspace`));
}

// Keeps the 50 newest jobs of a workspace; older finished ones lose all their files.
function prune(dir) {
  for (const job of listJobs(dir).slice(50).filter(finished)) {
    for (const f of fs.readdirSync(dir)) if (f.startsWith(`${job.id}.`)) fs.rmSync(path.join(dir, f), { force: true });
  }
}

function fail(message) { throw new UsageError(message); }
const agentsOf = (value) => (value ?? "codex").split(",").map((a) => a.trim()).filter(Boolean)
  .map((a) => (AGENTS[a] ? a : fail(`unknown agent ${a}: use codex, claude, grok or agy`)));
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const took = (job) => (job.ended ? `${Math.round((Date.parse(job.ended) - Date.parse(job.started ?? job.created)) / 1000)}s` : "");

async function launch(cmd, opts, rest) {
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const agents = agentsOf(opts.agent);
  if (opts.model && agents.length > 1) fail("--model with several agents: run them one at a time, or set each default in the config");
  const timeout = Number(opts.timeout ?? 90);
  if (!(timeout > 0)) fail("--timeout takes minutes, a number above 0");
  const dir = storeDir(cwd);
  prune(dir);
  const batch = crypto.randomBytes(3).toString("hex");
  const requests = [];

  if (cmd === "task") {
    if (opts.resume && opts["resume-last"]) fail("use --resume or --resume-last, not both");
    const prompt = opts["prompt-file"] ? fs.readFileSync(opts["prompt-file"], "utf8") : rest.join(" ");
    if (!prompt.trim()) fail("task needs a prompt or --prompt-file");
    for (const agent of agents) {
      let resume = opts.resume;
      if (opts["resume-last"]) resume = listJobs(dir).find((j) => j.agent === agent && j.kind === "task" && j.result?.sessionId)?.result.sessionId
        ?? fail(`no earlier ${agent} task in this workspace to resume`);
      requests.push({ agent, kind: cmd, prompt, write: Boolean(opts.write), resume });
    }
  } else {
    const target = reviewTarget(cwd, opts);
    const context = reviewContext(target);
    for (const agent of agents) for (const focus of opts.focus ?? [rest.join(" ")]) {
      const native = agent === "codex" && cmd === "review" && !focus;
      const prompt = native ? null : reviewPrompt(cmd, target, focus, context);
      requests.push({ agent, kind: cmd, focus, target, native, prompt, schema: !native });
    }
  }

  const jobs = requests.map((r, n) => {
    const id = `${r.agent}-${Date.now().toString(36)}${n}${crypto.randomBytes(2).toString("hex")}`;
    const use = USE[cmd];
    const model = opts.model ?? configKey(`ATLAS_AGENTS_${r.agent.toUpperCase()}_${use}_MODEL`);
    const effort = opts.effort ?? configKey(`ATLAS_AGENTS_${r.agent.toUpperCase()}_${use}_EFFORT`);
    if (r.prompt) fs.writeFileSync(file(dir, id, "prompt"), r.prompt);
    const job = { id, batch, agent: r.agent, kind: cmd, status: "queued", created: new Date().toISOString(), cwd, timeout,
      label: r.focus || (cmd === "task" ? r.prompt.slice(0, 80) : describe(r.target)),
      request: { model, effort, write: r.write, resume: r.resume, native: r.native, target: r.target, schema: r.schema } };
    writeJob(dir, job);
    spawn(process.execPath, [SELF, "_worker", dir, id], { cwd, detached: true, stdio: "ignore" }).unref();
    return job;
  });

  if (opts.background) {
    for (const j of jobs) console.log(`started ${j.id}  ${j.agent} ${j.kind}: ${j.label}`);
    console.log(`\nWait: bun ${SELF} status --wait    Read: bun ${SELF} result`);
    return 0;
  }
  const done = await wait(dir, jobs.map((j) => j.id), timeout + 5);
  for (const j of done) console.log(render(dir, j));
  return done.every((j) => j.status === "done") ? 0 : 1;
}

async function wait(dir, ids, minutes) {
  const until = Date.now() + minutes * 60000;
  for (;;) {
    const jobs = ids.map((id) => readJob(dir, id));
    if (jobs.every(finished) || Date.now() > until) return jobs;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const QUOTA = /usage limit|rate.?limit|quota|limit reached|resource.?exhausted|\b429\b|at capacity|out of credits/i;
const AUTH = /not (logged|signed) in|unauthenticated|not authenticated|unauthorized|\b401\b|log ?in again|please (log|sign) in|expired token/i;

// The worker owns the job file from here on. It runs the agent in its own process group so cancel and the
// time limit stop the whole tree, and it never reports a pass it cannot prove: no output is a failure.
async function worker(dir, id) {
  const job = JSON.parse(fs.readFileSync(file(dir, id, "json"), "utf8"));
  const a = AGENTS[job.agent], bin = BIN[job.agent];
  const promptFile = file(dir, id, "prompt");
  const r = { ...job.request, cwd: job.cwd, promptFile, outFile: file(dir, id, "last"), schemaFile: job.request.schema ? SCHEMA_FILE : null,
    schema: job.request.schema ? fs.readFileSync(SCHEMA_FILE, "utf8") : null, prompt: fs.existsSync(promptFile) ? fs.readFileSync(promptFile, "utf8") : null };
  const version = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 20000 });
  const cmd = a.command(r);
  Object.assign(job, { status: "running", pid: process.pid, started: new Date().toISOString(), version: (version.stdout || "").trim().split("\n")[0], argv: [bin, ...cmd.args.map((x) => (r.prompt && x.endsWith(r.prompt) ? "<prompt>" : x))] });
  writeJob(dir, job);
  if (fs.existsSync(file(dir, id, "cancel"))) return;

  const log = fs.openSync(file(dir, id, "log"), "a");
  const child = spawn(bin, cmd.args, { cwd: job.cwd, detached: true, stdio: [cmd.stdin == null ? "ignore" : "pipe", "pipe", "pipe"] });
  let out = "", err = "", timedOut = false, spawnError = null;
  const stop = () => { try { process.kill(-child.pid, "SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} }
    setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch {} }, 5000).unref(); };
  process.on("SIGTERM", () => { stop(); process.exit(143); });
  const timer = setTimeout(() => { timedOut = true; stop(); }, job.timeout * 60000);
  child.on("error", (e) => { spawnError = e; });
  child.stdout.on("data", (d) => { out += d; fs.writeSync(log, d); });
  child.stderr.on("data", (d) => { err += d; fs.writeSync(log, d); });
  if (cmd.stdin != null) { child.stdin.on("error", () => {}); child.stdin.end(cmd.stdin); }
  job.childPid = child.pid;
  writeJob(dir, job);
  const code = await new Promise((res) => child.on("close", res));
  clearTimeout(timer);

  const parsed = spawnError ? {} : a.parse(out, r);
  const reason = [parsed.error, parsed.detail, err.slice(-2000)].filter(Boolean).join("\n");
  let error = null;
  if (spawnError) error = { kind: "missing", message: `${bin} could not start: ${spawnError.message}` };
  else if (timedOut) error = { kind: "timeout", message: `stopped after ${job.timeout} minutes` };
  else if (parsed.error || code !== 0) error = { kind: QUOTA.test(reason) ? "quota" : AUTH.test(reason) ? "auth" : "failed", message: (parsed.error || `exit ${code}`) + (parsed.detail ? `: ${parsed.detail}` : "") };
  else if (!parsed.text) error = { kind: "empty", message: "the agent returned no output" };
  let review = null;
  if (!error && job.request.schema) {
    review = parseReview(parsed.text);
    if (!review) error = { kind: "unreadable", message: "the review did not match the findings format" };
  }
  Object.assign(job, { status: error ? "failed" : "done", ended: new Date().toISOString(), error,
    result: { text: parsed.text ?? "", review, sessionId: parsed.sessionId ?? null, model: parsed.model ?? null, effort: parsed.effort ?? null } });
  if (!fs.existsSync(file(dir, id, "cancel"))) writeJob(dir, job);
}

// A worker that throws still ends its job, with the reason, unless the job was cancelled.
function crashed(dir, id, e) {
  if (fs.existsSync(file(dir, id, "cancel"))) return;
  const job = JSON.parse(fs.readFileSync(file(dir, id, "json"), "utf8"));
  writeJob(dir, { ...job, status: "failed", ended: new Date().toISOString(), error: { kind: "failed", message: e.message } });
}

// The findings object: the whole text, a fenced block or the last line (some agents print the JSON twice).
export function parseReview(text) {
  const t = (text ?? "").trim();
  for (const c of [t, t.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1], t.split("\n").at(-1)]) {
    try {
      const v = JSON.parse(c);
      if (v && typeof v.summary === "string" && Array.isArray(v.findings)) return v;
    } catch {}
  }
  return null;
}

function render(dir, job) {
  const r = job.result ?? {};
  const head = [`[${job.status.toUpperCase()}] ${job.id}  ${job.agent} ${job.kind}: ${job.label}`,
    `model ${r.model ?? job.request.model ?? "agent default"} · effort ${r.effort ?? job.request.effort ?? "agent default"} · ${job.version || "version unknown"} · started ${clock(job.created)}${took(job) ? ` · took ${took(job)}` : ""}`];
  if (r.sessionId) head.push(`session ${r.sessionId} · open it: ${AGENTS[job.agent].resume(r.sessionId)}`);
  if (job.error) head.push(`${job.error.kind}: ${job.error.message}`, `log: ${file(dir, job.id, "log")}`);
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

function cancel(opts, ids) {
  if (!ids.length) fail("cancel needs job ids (see status)");
  const dir = here(opts);
  for (const job of pick(dir, ids)) {
    if (finished(job)) { console.log(`${job.id} already ${job.status}`); continue; }
    fs.writeFileSync(file(dir, job.id, "cancel"), new Date().toISOString());
    if (ours(job.pid, job.id)) process.kill(job.pid, "SIGTERM");
    if (ours(job.childPid, BIN[job.agent])) { try { process.kill(-job.childPid, "SIGTERM"); } catch {} }
    console.log(`cancelled ${job.id}`);
  }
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
  if (USE[cmd]) return launch(cmd, opts, rest);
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
