// The eval runner: each agent's home and config, hidden paths and their cleanup, trials run by
// stand-in CLIs (fixtures/stand-in.ts), resume, interrupts, and runs an earlier harness left. No model
// call and no network. Everything runs in a throwaway home, state, cache and config, and git is
// pointed at a decoy repository through the environment: the decoy must come out untouched.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import * as run from "./run.ts";
import { loadJson, parse, parseLines, wholeMessages, writeJson } from "./agents.ts";
import { LineSink } from "./child.ts";
import { parseFlags, Usage } from "./flags.ts";
import { sources } from "../../analytics/tools/query.ts";
import { evalRoots } from "../../setup/tools/config.ts";
import { loadSuite } from "./suite.ts";
import * as vs from "./versions.ts";

const HERE = import.meta.dir;
const FIX = join(HERE, "fixtures");
const PLUGIN = "pier-notes";
const TAG = `stand-in-${process.pid}-${Date.now()}`;
const token = () => ["gh", "p_", "a1B2".repeat(9)].join("");

let tmp = "";
let repo = "";
let decoy = "";
let gate = "";
let bin = "";
const saved = { ...process.env };

// --- fixtures ---------------------------------------------------------------------------------

function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"].includes(k)) env[k] = v;
  return env;
}

function git(folder: string, args: string[], input?: string): string {
  const done = spawnSync("git", ["-C", folder, ...args], { env: cleanEnv(), input, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.replace(/\n$/, "");
}

// A one-plugin repository at its first commit and a marketplace at its second, made without
// reading Git identity, hooks or network config, byte for byte as the Python tests made it (the run
// in fixtures/old-run measured this commit). `mark` makes its objects its own.
function seedRepo(folder: string, mark = ""): [string, string] {
  mkdirSync(folder);
  git(folder, ["init", "-q"]);
  const commit = (message: string, parent?: string, when = 1000000000) => {
    git(folder, ["add", "-A"]);
    const tree = git(folder, ["write-tree"]);
    const author = `Fixture <fixture@example.invalid> ${when} +0000`;
    const sha = git(folder, ["hash-object", "-t", "commit", "-w", "--stdin"], `tree ${tree}\n${parent ? `parent ${parent}\n` : ""}author ${author}\ncommitter ${author}\n\n${message}\n`);
    git(folder, ["update-ref", "HEAD", sha]);
    return sha;
  };
  const plugin = (root: string, text: string) => {
    mkdirSync(join(root, ".claude-plugin"), { recursive: true });
    writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name": "pier-notes", "version": "0.0.1"}');
    for (const skill of ["tally", "berth-log"]) {
      mkdirSync(join(root, "skills", skill), { recursive: true });
      writeFileSync(join(root, "skills", skill, "SKILL.md"), `# ${skill}: ${text}\n`);
    }
  };
  plugin(folder, `${mark}flat`);
  const flat = commit("One plugin at the root");
  rmSync(join(folder, ".claude-plugin"), { recursive: true });
  mkdirSync(join(folder, ".claude-plugin"));
  const listed = '[{"name": "pier-notes", "source": "./plugins/pier-notes"}, {"name": "other-kit", "source": "./plugins/other-kit"}]';
  writeFileSync(join(folder, ".claude-plugin/marketplace.json"), `{"name": "harbor-market", "plugins": ${listed}}`);
  plugin(join(folder, "plugins/pier-notes"), `${mark}nested`);
  mkdirSync(join(folder, "plugins/other-kit/skills/rope"), { recursive: true });
  writeFileSync(join(folder, "plugins/other-kit/skills/rope/SKILL.md"), "# rope\n");
  mkdirSync(join(folder, ".compound"));
  writeFileSync(join(folder, ".compound/.gitignore"), ".local/\n");
  return [flat, commit("A marketplace of two plugins", flat, 1000000001)];
}

// Everything in a repository's .git: any write by the harness would change it.
function gitState(folder: string): string {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(folder, ".git", rel)).sort()) {
      const path = join(folder, ".git", rel, name);
      const s = lstatSync(path);
      if (s.isDirectory()) walk(join(rel, name));
      else out.push(`${join(rel, name)} ${s.mtimeMs} ${s.size} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`);
    }
  };
  walk("");
  return out.join("\n");
}

function env(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...cleanEnv(),
    PATH: `${bin}:${process.env.PATH}`,
    STAND_IN_GATE: gate,
    GIT_DIR: join(decoy, ".git"),
    GIT_INDEX_FILE: join(decoy, ".git/index"),
    GIT_WORK_TREE: decoy,
    // None of these may reach an agent.
    ATLAS_COMPOUND_LOG: "1",
    ATLAS_BRAIN_PATH: "/private/brain",
    GROK_EXTERNAL_OTEL: "1",
    OTEL_LOGS_EXPORTER: "otlp",
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    ...extra,
  };
}

const RUN = join(HERE, "run.ts");
const BUN = [process.execPath, "--no-env-file", "--config=/dev/null"];

function cli(args: string[], extra: Record<string, string> = {}): { status: number; stderr: string } {
  const done = spawnSync(BUN[0], [...BUN.slice(1), RUN, ...args], { cwd: tmp, env: env(extra), encoding: "utf8", timeout: 180_000 });
  return { status: done.status ?? -1, stderr: done.stderr };
}

const starts = (stderr: string) => stderr.split("Starting ").length - 1;
const manifestOf = (out: string) => loadJson(join(out, "manifest.json"));
const touch = (name: string) => writeFileSync(join(gate, name), "");
const untouch = (name: string) => rmSync(join(gate, name), { force: true });

// The stand-in processes still running, found by the tag in their arguments.
function census(): string[] {
  return spawnSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" })
    .stdout.split("\n")
    .filter((line) => line.includes(TAG) && !line.includes("ps -eo"));
}

beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "evals-run-")));
  for (const k of Object.keys(process.env)) if (k.startsWith("ATLAS_") || ["CODEX_HOME", "GROK_HOME", "CLAUDE_CONFIG_DIR"].includes(k)) delete process.env[k];
  mkdirSync(join(tmp, "home"));
  Object.assign(process.env, {
    HOME: join(tmp, "home"),
    XDG_STATE_HOME: join(tmp, "state"),
    XDG_CACHE_HOME: join(tmp, "cache"),
    XDG_CONFIG_HOME: join(tmp, "config"),
    ATLAS_CONFIG: join(tmp, "atlas.env"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  });
  writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
  decoy = join(tmp, "decoy");
  seedRepo(decoy, "decoy, ");
  repo = join(tmp, "repo");
  seedRepo(repo);
  gate = join(tmp, "gate");
  bin = join(tmp, "bin");
  mkdirSync(gate);
  mkdirSync(bin);
  for (const name of ["claude", "codex", "grok", "agy"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" --no-env-file --config=/dev/null "${join(FIX, "stand-in.ts")}" ${TAG} ${name} "$@"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  process.env.STAND_IN_GATE = gate;
  Object.assign(process.env, { GIT_DIR: join(decoy, ".git"), GIT_INDEX_FILE: join(decoy, ".git/index"), GIT_WORK_TREE: decoy });
});

afterAll(() => {
  // A stand-in that a failed check left running ends here: the tag is this file's own.
  for (const line of census()) {
    try {
      process.kill(Number(line.trim().split(" ")[0]), "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  rmSync(tmp, { recursive: true, force: true });
});

// --- each agent's home and config ---------------------------------------------------------------

describe("homes and configs", () => {
  test("the Codex config copy switches the plugin's ids off and leaves the rest", () => {
    const ids = ["pier-notes@harbor-market", "send-out@harbor-market"];
    for (const text of [
      '[plugins."other"]\nenabled = true\n',
      "",
      '[plugins."pier-notes@harbor-market"]\nenabled = true # on\n[plugins.other]\nenabled = true\n',
      '[plugins."send-out@harbor-market"]\nkind = "x"\n\n[plugins."pier-notes@harbor-market"]\n"enabled"=true\n',
    ]) {
      const parsed = Bun.TOML.parse(run.codexConfig(text, ids)) as Record<string, any>;
      expect(ids.map((i) => parsed.plugins[i].enabled)).toEqual([false, false]);
      if (text.includes("other")) expect(parsed.plugins.other.enabled).toBe(true);
    }
    expect(run.codexConfig('model = "m"\n', [])).toBe('model = "m"\n');
  });

  test("a Codex home: a private sign-in copy, a copy of the instructions, the user's config untouched", () => {
    const [source, dest] = [join(tmp, "codex-source"), join(tmp, "codex-sandbox")];
    mkdirSync(source);
    writeFileSync(join(source, "config.toml"), 'model = "fixture-model"\n[plugins."pier-notes@harbor-market"]\nenabled = true\n');
    writeFileSync(join(source, "auth.json"), '{"sample":true}');
    writeFileSync(join(source, "AGENTS.md"), "Fixture instructions.");
    run.prepareCodex(source, dest, ["pier-notes@harbor-market"]);
    expect(statSync(join(dest, "auth.json")).mode & 0o777).toBe(0o600);
    expect([lstatSync(join(dest, "AGENTS.md")).isSymbolicLink(), readFileSync(join(dest, "AGENTS.md"), "utf8")]).toEqual([false, "Fixture instructions."]);
    expect((Bun.TOML.parse(readFileSync(join(dest, "config.toml"), "utf8")) as any).plugins["pier-notes@harbor-market"].enabled).toBe(false);
    expect(readFileSync(join(source, "config.toml"), "utf8").includes("enabled = true")).toBe(true);
    run.prepareCodex(source, join(tmp, "codex-judge"), [], true);
    expect([readdirSync(join(tmp, "codex-judge")).sort(), readFileSync(join(tmp, "codex-judge/config.toml"), "utf8")]).toEqual([["auth.json", "config.toml"], ""]);
  });

  test("the agents' config: what the suite asks for; search tools only on the user's own workspace", () => {
    const spec = { config: { ATLAS_BRAIN_PATH: "{workspace}" }, config_inherit: ["ATLAS_QMD_CMD", "ATLAS_OBSIDIAN_CMD", "ATLAS_QMD_REFRESH"] };
    const [live, dest] = [join(tmp, "live.env"), join(tmp, "run.env")];
    writeFileSync(live, `ATLAS_BRAIN_PATH="${tmp}"\nATLAS_QMD_CMD=/bin/pier-qmd\nATLAS_OBSIDIAN_CMD=obsidian\nATLAS_QMD_REFRESH=1\nATLAS_COMPOUND_LOG=1\n`);
    run.runConfig(spec, tmp, dest, live);
    expect(readFileSync(dest, "utf8").split("\n").filter(Boolean)).toEqual([`ATLAS_BRAIN_PATH=${tmp}`, "ATLAS_QMD_CMD=/bin/pier-qmd", "ATLAS_OBSIDIAN_CMD=obsidian", "ATLAS_QMD_REFRESH=1"]);
    run.runConfig(spec, "/fixture/vault", dest, live);
    expect(readFileSync(dest, "utf8")).toBe("ATLAS_BRAIN_PATH=/fixture/vault\n");
    run.runConfig(loadSuite(join(FIX, "content-cases.json")), null, dest, live);
    expect(readFileSync(dest, "utf8")).toBe("");
  });

  test("the Grok config copy adds the plugin names to [plugins] disabled", () => {
    for (const [text, expected] of [
      ["", { plugins: { disabled: ["pier-notes"] } }],
      ["[ui]\nyolo = true\n", { ui: { yolo: true }, plugins: { disabled: ["pier-notes"] } }],
      [
        '[plugins]\npaths = ["~/p"]\ndisabled = ["noisy"] # mine\n[plugins.x]\na = 1\n[ui]\nyolo = true\n',
        { plugins: { paths: ["~/p"], disabled: ["noisy", "pier-notes"], x: { a: 1 } }, ui: { yolo: true } },
      ],
    ] as const)
      expect(Bun.TOML.parse(run.grokConfig(text, ["pier-notes"]))).toEqual(expected);
  });

  test("one test folder per version, homes of its own, fresh homes per trial, and none of the user's written", () => {
    const work = join(tmp, "cache/atlas/compound/eval-work/prep");
    mkdirSync(work, { recursive: true });
    const version = vs.resolve({ kind: "ref", ref: "HEAD" }, PLUGIN, repo, join(work, "versions/new"));
    const [codex, grok] = [join(tmp, "codex-src2"), join(tmp, "grok-source")];
    mkdirSync(codex);
    mkdirSync(grok);
    writeFileSync(join(grok, "config.toml"), "[ui]\nyolo = true\n[telemetry]\notel_enabled = true\n");
    writeFileSync(join(grok, "auth.json"), '{"sample":true}');
    writeFileSync(join(grok, "AGENTS.md"), "Fixture instructions.");
    const mine = readdirSync(grok).map((n) => readFileSync(join(grok, n), "utf8"));
    const ids = ["pier-notes@harbor-market", "send-out@harbor-market"];
    const before = Math.floor(Date.now() / 1000);
    const folder = run.prepareVersion(work, "new", version, ["claude", "codex", "grok"], codex, grok, ids, PLUGIN);
    for (const skills of [".agents/skills", ".grok/skills"]) expect(realpathSync(join(folder, skills, "tally"))).toBe(realpathSync(join(version.folder, "skills/tally")));
    const gh = join(work, "grokhome-new");
    expect(Bun.TOML.parse(readFileSync(join(gh, "config.toml"), "utf8"))).toEqual({ ui: { yolo: true }, telemetry: { otel_enabled: true }, plugins: { disabled: ["pier-notes", "send-out"] } });
    expect([statSync(join(gh, "auth.json")).mode & 0o777, statSync(gh).mode & 0o777, lstatSync(join(gh, "AGENTS.md")).isSymbolicLink()]).toEqual([0o600, 0o700, false]);
    const trusted = (Bun.TOML.parse(readFileSync(join(gh, "trusted_folders.toml"), "utf8")) as any).folders;
    expect(Object.keys(trusted)).toEqual([folder]);
    expect(trusted[folder].trusted).toBe(true);
    expect(trusted[folder].decided_at).toBeGreaterThanOrEqual(before);
    expect(readdirSync(grok).map((n) => readFileSync(join(grok, n), "utf8"))).toEqual(mine);
    const none = run.prepareVersion(work, "zero", { kind: "none", folder: null }, ["claude"], codex, grok, [], PLUGIN);
    expect([readdirSync(join(none, ".agents/skills")), existsSync(join(work, "codexhome-zero")), existsSync(join(work, "grokhome-zero"))]).toEqual([[], false, false]);
    expect(run.grokNames(PLUGIN, [])).toEqual(["pier-notes"]);
    const [one, two] = [run.freshHome(gh), run.freshHome(gh)];
    expect([one !== two, dirname(one) === work, basename(one).startsWith("grokhome-new."), statSync(one).mode & 0o777, statSync(join(one, "auth.json")).mode & 0o777]).toEqual([
      true,
      true,
      true,
      0o700,
      0o600,
    ]);
    expect(readdirSync(one).sort()).toEqual(readdirSync(gh).sort());
    run.erase(work);
    expect([existsSync(work), existsSync(join(tmp, "home/.grok"))]).toEqual([false, false]);
  });

  test("the Codex version is read with a throwaway home", async () => {
    const scratch = join(tmp, "probe-home");
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      expect(await run.cliVersion("codex", scratch)).toBe("fixture");
    } finally {
      process.env.PATH = path;
    }
    expect(readFileSync(join(gate, "codex-home"), "utf8").trim()).toBe(scratch);
  });

  test("the smoke marker goes after the front matter of the version's copy, and comes back out", () => {
    const work = join(tmp, "smoke-work");
    const version = vs.resolve({ kind: "ref", ref: "HEAD" }, PLUGIN, repo, join(work, "new"));
    const skill = join(version.folder, "skills/tally/SKILL.md");
    writeFileSync(skill, "---\nname: tally\n---\n# tally\n");
    const marked: Record<string, any> = {
      versions: new Map([
        ["new", version],
        ["zero", { kind: "none", folder: null }],
      ]),
      smokeSkill: "tally",
      digests: { new: vs.treeDigest(version.folder), zero: null },
      skillDigests: { new: { tally: vs.treeDigest(dirname(skill)) }, zero: {} },
    };
    const saved = run.markSmoke(marked);
    const mark = marked.markers.new;
    expect([Object.keys(marked.markers), mark.length, readFileSync(skill, "utf8")]).toEqual([["new"], 16, `---\nname: tally\n---\n\nEval marker: ${mark}\n\n# tally\n`]);
    expect([marked.digests.new === vs.treeDigest(version.folder), marked.digests.new !== saved.digests.new]).toEqual([true, true]);
    expect(run.smokeOk(mark, [], "tally", mark)).toBe(true);
    for (const answer of ["/w/.agents/skills/tally/SKILL.md", "NONE", "", "0123456789abcdef"]) expect(run.smokeOk(answer, [], "tally", mark)).toBe(false);
    run.unmarkSmoke(marked, saved);
    expect([readFileSync(skill, "utf8"), marked.digests.new === vs.treeDigest(version.folder)]).toEqual(["---\nname: tally\n---\n# tally\n", true]);
    const call = (tool: string, input: string, more = {}) => ({ tool, input, output: "", error: false, done: true, ...more });
    expect(run.smokeOk("NONE", [], "tally", null)).toBe(true);
    expect(run.smokeOk("", [], "tally", null)).toBe(false);
    expect(run.smokeOk("NONE", [call("Skill", '{"skill":"tally"}', { error: true })], "tally", null)).toBe(true);
    expect(run.smokeOk("NONE", [call("Skill", '{"skill":"pier-notes:tally"}')], "tally", null)).toBe(false);
    expect(run.smokeOk("NONE", [call("command_execution", "cat /w/.agents/skills/tally/SKILL.md", { exit_code: 0 })], "tally", null)).toBe(false);
  });

  test("what a trial left in its folder, with names kept as the record keeps text", () => {
    const folder = join(tmp, "left");
    mkdirSync(join(folder, "log"), { recursive: true });
    mkdirSync(join(folder, ".git"));
    for (const name of ["log/a.md", "b.txt", ".git/config"]) writeFileSync(join(folder, name), "x");
    expect(run.snapshot(folder)).toEqual(["b.txt", "log/a.md"]);
  });
});

// --- hidden paths and cleanup -----------------------------------------------------------------

describe("hidden paths", () => {
  test("hidden paths come back when the run ends, and after a kill at the next start", () => {
    const out = join(tmp, "output");
    const workspace = join(tmp, "hide-ws");
    mkdirSync(out);
    mkdirSync(join(workspace, "keys"), { recursive: true });
    git(workspace, ["init", "-q"]);
    writeFileSync(join(workspace, "keys/gold.md"), "original");
    writeFileSync(join(workspace, "keys/skip.md"), "keep index bit");
    git(workspace, ["add", "keys"]);
    git(workspace, ["update-index", "--skip-worktree", "--", "keys/skip.md"]);
    run.hidePaths(workspace, out, ["keys", "keys/gold.md"]);
    expect([existsSync(join(workspace, "keys")), readFileSync(join(out, "hidden/keys/gold.md"), "utf8")]).toEqual([false, "original"]);
    expect(git(workspace, ["ls-files", "-v"]).split("\n")).toEqual(["S keys/gold.md", "S keys/skip.md"]);
    for (const _ of [1, 2]) {
      expect(run.restoreHidden(out)).toEqual([]);
      expect([readFileSync(join(workspace, "keys/gold.md"), "utf8"), existsSync(join(out, "hidden.json")), existsSync(join(out, "hidden"))]).toEqual(["original", false, false]);
      expect(git(workspace, ["ls-files", "-v"]).split("\n")).toEqual(["H keys/gold.md", "S keys/skip.md"]);
    }
    for (const bad of [["/abs"], ["../up"], [".git/config"], ["missing"]]) expect(() => run.hidePaths(workspace, out, bad)).toThrow();
    // A place taken while its path was hidden: both are kept, the user is told, and the entry waits.
    run.hidePaths(workspace, out, ["keys"]);
    mkdirSync(join(workspace, "keys"));
    writeFileSync(join(workspace, "keys/gold.md"), "new");
    const said: string[] = [];
    const error = run.LOG.error;
    run.LOG.error = (text: string) => said.push(text);
    const kept = run.restoreHidden(out);
    run.LOG.error = error;
    expect([kept.map((e) => e.path), readFileSync(join(workspace, "keys/gold.md"), "utf8"), readFileSync(join(out, "hidden/keys/gold.md"), "utf8"), said.join().includes("kept both")]).toEqual([
      [join(workspace, "keys")],
      "new",
      "original",
      true,
    ]);
    rmSync(join(workspace, "keys"), { recursive: true });
    expect([run.restoreHidden(out), readFileSync(join(workspace, "keys/gold.md"), "utf8")]).toEqual([[], "original"]);
    // After a kill: the work area's lock is free, and the next start restores, marks the run and deletes the work area.
    const work = run.workDir(out);
    const lock = run.claim(work, out);
    mkdirSync(join(work, "codexhome-main"));
    writeFileSync(join(work, "codexhome-main/auth.json"), "{}");
    run.hidePaths(workspace, out, ["keys"]);
    run.update(out, { status: "running", complete: false });
    expect([run.sweep(), existsSync(work), existsSync(join(workspace, "keys"))]).toEqual([[], true, false]);
    lock.close(); // the run is gone
    const warning = run.LOG.warning;
    run.LOG.warning = () => {};
    expect([run.sweep(), existsSync(work), readFileSync(join(workspace, "keys/gold.md"), "utf8"), manifestOf(out).status]).toEqual([[], false, "original", "interrupted"]);
    run.LOG.warning = warning;
  });

  test("work areas: apart for two runs with one id, outside the results, under an absolute cache folder", () => {
    const [a, b] = [run.workDir("/a/x/2030-01-01-0900-pier"), run.workDir("/b/y/2030-01-01-0900-pier")];
    expect([a !== b, basename(a).startsWith("2030-01-01-0900-pier-"), dirname(a)]).toEqual([true, true, join(tmp, "cache/atlas/compound/eval-work")]);
    // The name carries the first 8 hex digits of the sha256 of the results folder's path, as before.
    expect(basename(a)).toBe(`2030-01-01-0900-pier-${createHash("sha256").update("/a/x/2030-01-01-0900-pier").digest("hex").slice(0, 8)}`);
    process.env.XDG_CACHE_HOME = "relative/cache";
    try {
      expect(run.workRoot()).toBe(join(tmp, "home/.cache/atlas/compound/eval-work"));
    } finally {
      process.env.XDG_CACHE_HOME = join(tmp, "cache");
    }
  });
});

// --- a stream as it is kept -------------------------------------------------------------------

describe("streams", () => {
  const kind = "OPENSSH PRIVATE" + " KEY";
  const grok = (pieces: string[]) => [
    JSON.stringify({ type: "tool_call", toolCallId: "c1", toolName: "read_file", rawInput: { target_file: "a.md" } }),
    JSON.stringify({ type: "text", data: "before the call " }),
    JSON.stringify({ type: "tool_call_update", toolCallId: "c1", status: "completed", rawOutput: { stdout: "ok" } }),
    ...pieces.flatMap((data, i) => [JSON.stringify({ type: "text", data }), ...(i === 0 ? [JSON.stringify({ type: "usage", usage: { output_tokens: 3 } })] : [])]),
    JSON.stringify({ type: "end", stopReason: "end_turn" }),
  ];
  const agy = (pieces: string[]) => [
    JSON.stringify({ event: "init", conversation_id: "c", init: { model: "m" } }),
    ...pieces.map((text_delta, i) => JSON.stringify({ event: "step_update", step_update: { conversation_id: i === 1 ? null : "c", step_index: 0, state: "ACTIVE", step_type: "agent_response", text_delta } })),
    JSON.stringify({ event: "step_update", step_update: { conversation_id: "sub", step_index: 0, step_type: "agent_response", text_delta: "aside" } }),
    JSON.stringify({ event: "result", result: { status: "SUCCESS" } }),
  ];
  const times = (lines: string[]) => lines.map((_, n) => (n / 10).toFixed(2));
  // A stream as the stream writer keeps it, fed `size` characters at a time; with `seen`, each look at
  // the file while it was written.
  const kept = (agent: string, text: string, size = 7, seen: string[] = []) => {
    const path = join(tmp, `kept-${agent}.jsonl`);
    const sink = new LineSink(path, run.streamWriter(agent), join(tmp, `kept-${agent}.times`));
    for (let at = 0; at < text.length; at += size) {
      sink.push(Buffer.from(text.slice(at, at + size)), at / 100);
      seen.push(readFileSync(path, "utf8"));
    }
    sink.end();
    return { sink, file: readFileSync(path, "utf8"), times: readFileSync(join(tmp, `kept-${agent}.times`), "utf8"), path };
  };
  const t = token();
  const fixtures: [string, string[], string[]][] = [
    ["grok", grok([`Key ${t.slice(0, 20)}`, `${t.slice(20)} done`]), [t.slice(0, 20), t.slice(20)]],
    ["antigravity", agy([`Key ${t.slice(0, 20)}`, `${t.slice(20)} done`]), [t.slice(0, 20), t.slice(20)]],
    ["grok", grok([`-----BEGIN ${kind}-----\nb3Blbn`, "NzaC1rZXktdjEA\n", "AAAABG5vbmUA\n-----END ", `${kind}----- done`]), ["b3Blbn", "NzaC1rZXktdjEA", "AAAABG5vbmUA"]],
  ];

  test("a message sent in pieces reaches the stream file only whole, in its first piece, and reads back as the same record", () => {
    for (const [agent, lines, parts] of fixtures) {
      const seen: string[] = [];
      const { sink, file, times: written, path } = kept(agent, `${lines.join("\n")}\n`, 7, seen);
      const pieces = file
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line))
        .map((e) => e.data ?? e.step_update?.text_delta)
        .filter((x) => x !== undefined && x !== "aside" && x !== "before the call ");
      expect([agent, seen.filter((text) => parts.some((part) => text.includes(part))).length, parts.some((part) => file.includes(part))]).toEqual([agent, 0, false]);
      expect([agent, pieces[0].includes("[redacted]"), pieces.slice(1).every((x) => x === "")]).toEqual([agent, true, true]);
      expect([agent, file.split("\n").length - 1, written.split("\n").length - 1, sink.lines]).toEqual([agent, lines.length, lines.length, lines]);
      expect(parse(agent, path, join(tmp, `kept-${agent}.times`))).toEqual(parseLines(agent, lines, sink.offsets));
      expect(file).toBe((wholeMessages(agent, lines) ?? lines).map((line) => `${run.jsonLine(line)}\n`).join(""));
    }
  });

  test("a stream cut partway through a line keeps that last line open, with each message before it whole", () => {
    const text = `${grok([`Key ${t.slice(0, 20)}`, `${t.slice(20)} done`]).slice(0, -1).join("\n")}\n{"type":"te`;
    const { sink, file, times: written, path } = kept("grok", text);
    expect([file.split("\n").length, written.trimEnd().split("\n").length, file.endsWith('\n{"type":"te'), file.includes(t.slice(0, 20)), file.includes(t.slice(20))]).toEqual([
      sink.lines.length,
      sink.lines.length,
      true,
      false,
      false,
    ]);
    expect(parse("grok", path, join(tmp, "kept-grok.times"))).toEqual(parseLines("grok", sink.lines, sink.offsets));
  });

  test("a private key block printed as plain lines goes whole, and every line after it keeps its place and its time", () => {
    const lines = ["stream ready", `-----BEGIN ${kind}-----`, "b3BlbnNzaC1rZXktdjEAAAAA", "AAAABG5vbmUAAAAEbm9uZQ", `-----END ${kind}-----`, JSON.stringify({ type: "result", result: "ok" })];
    const { sink, file, times: written } = kept("claude", `${lines.join("\n")}\n`, 5);
    const out = file.split("\n");
    expect([file.includes("b3BlbnNz"), file.includes("AAAABG5v"), out.length - 1, written.split("\n").length - 1, JSON.parse(out[5]).result]).toEqual([false, false, 6, 6, "ok"]);
    expect([out[0], written.split("\n").slice(0, 6)]).toEqual(["stream ready", sink.offsets]);
  });

  test("a plain line after a private key block keeps its own line and its own time, however the stream ends", () => {
    const block = [`-----BEGIN ${kind}-----`, "b3BlbnNzaC1rZXktdjEAAAAA", `-----END ${kind}-----`, "build finished"];
    for (const [label, text] of [
      ["a JSON line", `${[...block, "{}"].join("\n")}\n`],
      ["a plain line", `${block.join("\n")}\n`],
      ["no line end", block.join("\n")],
    ]) {
      const { sink, file, times: written } = kept("claude", text, 5);
      const out = (file.endsWith("\n") ? file.slice(0, -1) : file).split("\n");
      expect([label, file.includes("b3BlbnNz"), out.indexOf("build finished"), out.length, written.trimEnd().split("\n")]).toEqual([label, false, 3, sink.lines.length, sink.offsets]);
    }
    // A quoted value whose line ends in a backslash goes on to the next line, and each keeps its line end.
    const { sink, file, times: written } = kept("claude", `ready\nexport API_TOKEN="Hunter2Q7x\\\nmore\nbuild finished\n{}\n`, 5);
    const out = file.slice(0, -1).split("\n");
    expect([file.includes("Hunter2Q7x"), out.indexOf("build finished"), out.length, written.trimEnd().split("\n")]).toEqual([false, 3, sink.lines.length, sink.offsets]);
  });

  test("an event ends a private key block that has no last line, and the event is kept", () => {
    const event = JSON.stringify({ type: "result", result: "ok" });
    const { sink, file, times: written } = kept("claude", ["ready", `-----BEGIN ${kind}-----`, "QUJDRA", event, "done"].join("\n") + "\n", 5);
    expect([/QUJDRA/.test(file), file.split("\n").slice(3), written.trimEnd().split("\n")]).toEqual([false, [event, "done", ""], sink.offsets]);
  });

  test("every line of a private key block waits for its last line, a line that reads as a JSON number too", () => {
    const lines = ["ready", `-----BEGIN ${kind}-----`, "1234", "QUJDRA", "5678", `-----END ${kind}-----`, "done"];
    const seen: string[] = [];
    const { sink, file, times: written } = kept("claude", `${lines.join("\n")}\n`, 5, seen);
    const body = /1234|QUJDRA|5678/;
    expect([seen.some((text) => body.test(text)), body.test(file), file.startsWith("ready\n"), file.endsWith("\ndone\n"), file.split("\n").length - 1, written.trimEnd().split("\n")]).toEqual([
      false,
      false,
      true,
      true,
      lines.length,
      sink.offsets,
    ]);
  });

  test("the last line of a private key block stays its last line, with what follows the block on it and its own time, however the stream ends", () => {
    const end = `-----END ${kind}-----`;
    for (const [label, last, want] of [
      ["text after the closing line", `${end} build OK`, "[redacted] build OK"],
      ["the closing line alone", end, "[redacted]"],
      ["no closing line", "AAAABG5vbmUAAAAEbm9uZQ", "[redacted]"],
    ]) {
      for (const close of ["\n", ""]) {
        const { sink, file, times: written } = kept("claude", ["ready", `-----BEGIN ${kind}-----`, "b3BlbnNzaC1rZXktdjEAAAAA", last].join("\n") + close, 5);
        const out = (close ? file.slice(0, -1) : file).split("\n");
        expect([label, close, /b3BlbnNz|AAAABG5v/.test(file), out, written.trimEnd().split("\n")]).toEqual([label, close, false, ["ready", "", "", want], sink.offsets]);
      }
    }
  });

  test("a credential whose name and value are on different plain lines never reaches the stream file", () => {
    const value = ["Hunter2", "Q7x"].join("");
    const forms = [
      `env:\n  - name: DB_PASSWORD\n    value: ${value}`,
      `CREATE ROLE app\n  WITH LOGIN\n  PASSWORD '${value}';`,
      `curl -U \\\n sam:${value} https://example.com`,
      `curl -s https://example.com \\\n  -b 'sid=${value}'`,
      `machine example.com\nlogin bob\npassword ${value}`,
    ];
    for (const form of forms) {
      const seen: string[] = [];
      const { file } = kept("claude", `starting\n${form}\ndone\n`, 5, seen);
      expect([form, seen.some((text) => text.includes(value)), file.includes(value), file.startsWith("starting\n"), file.endsWith("\ndone\n")]).toEqual([form, false, false, true, true]);
    }
  });

  test("plain lines reach the stream file with their times while the stream goes on, and a private key block only whole", () => {
    const lines = [
      ...Array.from({ length: 20 }, (_, i) => `compiling module ${i}`),
      `-----BEGIN ${kind}-----`,
      "b3BlbnNzaC1rZXktdjEAAAAA",
      "AAAABG5vbmUAAAAEbm9uZQ",
      `-----END ${kind}-----`,
      ...Array.from({ length: 20 }, (_, i) => `linking module ${i}`),
    ];
    const text = `${lines.join("\n")}\n`;
    const breaks = (s: string) => s.split("\n").length - 1;
    const [path, times] = [join(tmp, "live.jsonl"), join(tmp, "live.times")];
    const sink = new LineSink(path, run.streamWriter("claude"), times);
    for (let at = 0; at < text.length; at += 7) {
      sink.push(Buffer.from(text.slice(at, at + 7)), at / 100);
      const done = breaks(text.slice(0, at + 7)); // the lines that came whole so far
      const shown = done > 20 && done < 24 ? 20 : done; // the lines of the key block wait for its last line
      const file = readFileSync(path, "utf8");
      expect([at, breaks(file), breaks(readFileSync(times, "utf8")), /b3BlbnNz|AAAABG5v/.test(file)]).toEqual([at, shown, shown, false]);
    }
    sink.end();
  });

  test("a message whose pieces redact as its whole text does, and Claude Code's and Codex's streams, stay as they came", () => {
    expect(wholeMessages("grok", grok(["The answer ", "is 51."]))).toBeNull();
    expect(wholeMessages("antigravity", agy(["The answer ", "is 51."]))).toBeNull();
    for (const [agent, lines] of [
      ["grok", grok(["The answer ", "is 51."])],
      ["claude", [JSON.stringify({ type: "result", result: "The answer is 51." })]],
      ["codex", [JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "The answer is 51." } })]],
    ] as [string, string[]][])
      expect(kept(agent, `${lines.join("\n")}\n`).file).toBe(`${lines.join("\n")}\n`);
    expect(wholeMessages("claude", [JSON.stringify({ type: "result", result: `Key ${t}` })])).toBeNull();
    expect(wholeMessages("codex", [JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: `Key ${t}` } })])).toBeNull();
  });

  test("a JSON line keeps its structure with credentials redacted; a byte list that encodes one is redacted too", () => {
    expect(JSON.parse(run.jsonLine(JSON.stringify({ output: `password=Hunter2-Q7 and ${t}`, input: { password: "Hunter2 Q7", max_tokens: "1024" } })) ?? "")).toEqual({
      output: "password=[redacted] and [redacted]",
      input: { password: "[redacted]", max_tokens: "1024" },
    });
    expect(run.jsonLine("plain")).toBeNull();
    const bytes = [...Buffer.from(`GITHUB_TOKEN=${t}\n`)];
    const line = JSON.parse(run.jsonLine(JSON.stringify({ type: "tool_call_update", rawOutput: { stdout: bytes, exit_code: 0 } })) ?? "");
    expect(line.rawOutput.stdout).toBe("GITHUB_TOKEN=[redacted]\n");
    const harmless = [...Buffer.from("ls output\n")];
    expect(JSON.parse(run.jsonLine(JSON.stringify({ stdout: harmless })) ?? "").stdout).toEqual(harmless);
  });
});

// --- the CLI, with stand-ins for the agents -----------------------------------------------------

type Started = { proc: ReturnType<typeof spawn>; stderr: () => string; done: Promise<number> };

// A run in the background, in a process group of its own so the test can always end it.
function start(args: string[], extra: Record<string, string> = {}): Started {
  const proc = spawn(BUN[0], [...BUN.slice(1), RUN, ...args], { cwd: tmp, env: env(extra), stdio: ["ignore", "ignore", "pipe"], detached: true });
  let text = "";
  proc.stderr?.on("data", (chunk) => (text += chunk));
  const done = new Promise<number>((resolve) => proc.on("close", (code, signal) => resolve(code ?? -(signal ? 1 : 0))));
  return { proc, stderr: () => text, done };
}

async function until(ok: () => boolean, started: Started, what: string, seconds = 60): Promise<void> {
  const limit = Date.now() + seconds * 1000;
  while (!ok()) {
    if (started.proc.exitCode !== null || Date.now() > limit) throw new Error(`the run never reached ${what}: ${started.stderr()}`);
    await Bun.sleep(20);
  }
}

// The pid a trial that hangs writes into its working folder once it is running.
async function ready(path: string, started: Started): Promise<number> {
  await until(() => existsSync(path) && readFileSync(path, "utf8") !== "", started, path);
  return Number(readFileSync(path, "utf8"));
}

// Ends a run the test started: an interrupt first, so the run stops its own trials, then its group.
async function end(started: Started): Promise<void> {
  if (started.proc.exitCode === null && started.proc.signalCode === null) {
    started.proc.kill("SIGTERM");
    await Promise.race([started.done, Bun.sleep(10_000)]);
  }
  try {
    process.kill(-(started.proc.pid as number), "SIGKILL");
  } catch {
    // Already gone.
  }
}

async function settled(seconds = 10): Promise<string[]> {
  const until = Date.now() + seconds * 1000;
  while (census().length && Date.now() < until) await Bun.sleep(50);
  return census();
}

const LONG = 240_000;

describe("the CLI", () => {
  let workspace = "";
  let cases = "";
  let base: string[] = [];
  let retrieval: string[] = [];

  beforeAll(() => {
    workspace = join(tmp, "workspace");
    mkdirSync(join(workspace, "private"), { recursive: true });
    git(workspace, ["init", "-q"]);
    cases = join(workspace, "private/cases.json");
    cpSync(join(FIX, "retrieval-cases.json"), cases);
    const listed = {
      version: 2,
      plugins: {
        "pier-notes@harbor-market": [{ scope: "user", installPath: join(tmp, "home/.claude/plugins/cache/harbor-market/pier-notes/1.1.0"), version: "1.1.0" }],
        "pier-notes@side-market": [{ scope: "project", installPath: join(tmp, "home/.claude/plugins/cache/harbor-market/pier-notes/1.1.0"), version: "1.1.0" }],
      },
    };
    mkdirSync(join(tmp, "home/.claude/plugins/cache/harbor-market/pier-notes/1.1.0/skills/tally"), { recursive: true });
    writeFileSync(join(tmp, "home/.claude/plugins/installed_plugins.json"), JSON.stringify(listed));
    base = ["--plugin", PLUGIN, "--repo", repo];
    retrieval = [...base, "--workspace", workspace, "--cases", cases];
  });

  test("a refused command leaves nothing behind", () => {
    const made = [join(workspace, "results"), join(tmp, "refused-out")];
    for (const [extra, text] of [
      [["--workspace", workspace, "--out", made[0]], "Keep the results folder outside the workspace"],
      [["--workspace", join(tmp, "nowhere"), "--out", made[1]], "No workspace folder"],
    ] as const) {
      const done = cli([...base, "--cases", cases, "--versions", "main=ref:HEAD", "--agents", "claude", ...extra]);
      expect([done.status !== 0, done.stderr.includes(text), made.filter((p) => existsSync(p)), existsSync(cases)]).toEqual([true, true, [], true]);
    }
  });

  test("a grader pattern that does not compile starts no trial and makes no folder", () => {
    const bad = join(tmp, "bad-cases.json");
    const suite = JSON.parse(readFileSync(join(FIX, "content-cases.json"), "utf8"));
    suite.cases[0].expect.answer_matches = ["("];
    writeFileSync(bad, JSON.stringify(suite));
    const done = cli([...base, "--cases", bad, "--versions", "new=ref:HEAD", "--agents", "claude", "--out", join(tmp, "bad-out")]);
    expect([done.status !== 0, starts(done.stderr), existsSync(join(tmp, "bad-out"))]).toEqual([true, 0, false]);
  });

  test(
    "smoke checks, a resume and a retry: every planned trial gets a result, and the run undoes what it changed",
    () => {
      const out = join(tmp, "live-out");
      const cmd = [...retrieval, "--refs", "main=HEAD", "pr=HEAD", "--agents", "opus", "--only-cases", "c01,c02", "--reps", "1", "--parallel", "2", "--out", "live-out"];
      const [repoBefore, decoyBefore] = [gitState(repo), gitState(decoy)];
      touch("smoke");
      touch("quota");
      for (const [attempt, [extra, rc, started, tally]] of [
        [[], 1, 4, { ok: 1, quota: 1, skipped: 2 }],
        [[], 1, 4, { ok: 3, quota: 1 }],
        [["--retry-failed"], 0, 3, { ok: 4 }],
      ].entries() as Iterable<[number, [string[], number, number, Record<string, number>]]>) {
        const done = cli([...cmd, ...extra]);
        expect([done.status, starts(done.stderr)]).toEqual([rc, started]);
        expect(readdirSync(join(out, "raw/runs")).filter((n) => n.endsWith(".meta.json")).length).toBe(4);
        expect([existsSync(cases), existsSync(join(out, "hidden.json")), existsSync(run.workDir(out))]).toEqual([true, false, false]);
        const manifest = manifestOf(out);
        expect([manifest.status, manifest.complete, manifest.counts]).toEqual(["complete", true, tally]);
        if (attempt === 0) {
          expect([done.stderr.includes("SMOKE FAILED claude-pr"), done.stderr.includes("FAILED claude-main-c02-r1")]).toEqual([true, true]);
          expect(done.stderr.includes(`Holding private of the workspace in ${join(out, "hidden")} until the run ends`)).toBe(true);
          expect(manifest.smoke).toEqual({ "claude/main": "ok", "claude/pr": "error" });
          expect(loadJson(join(out, "raw/runs/claude-pr-c01-r1.meta.json")).reason).toBe("smoke");
          untouch("smoke");
          untouch("quota");
        }
      }
      const manifest = manifestOf(out);
      const head = git(repo, ["rev-parse", "HEAD"]);
      expect([manifest.run_id, manifest.machine, manifest.plugin, manifest.suite, manifest.scorer, manifest.harness]).toEqual([
        "live-out",
        "box-a",
        PLUGIN,
        "pier",
        "retrieval",
        "atlas-compound-evals/2",
      ]);
      expect([manifest.reps, manifest.cases, manifest.planned, manifest.baseline, manifest.primary, manifest.plan[0]]).toEqual([1, 2, 4, "main", "claude", ["claude", "main", "c01", 1]]);
      expect(manifest.agents.claude.cli).toBe("fixture");
      expect(Object.fromEntries(Object.entries(manifest.versions as Record<string, any>).map(([n, v]) => [n, [v.kind, v.commit]]))).toEqual({
        main: ["ref", head],
        pr: ["ref", head],
      });
      expect([manifest.started.at(-1), manifest.ended.at(-1), manifest.versions_changed]).toEqual(["Z", "Z", []]);
      expect([statSync(out).mode & 0o777, statSync(join(out, "raw/runs/claude-main-c01-r1.jsonl")).mode & 0o777]).toEqual([0o700, 0o600]);
      expect(loadJson(join(out, "raw/runs/claude-main-c01-r1.files.json"))).toEqual([]);
      expect([gitState(repo) === repoBefore, gitState(decoy) === decoyBefore]).toEqual([true, true]);
      // Every Claude command a real run would have started switches the installed copies of the plugin off.
      const real = readFileSync(join(gate, "argv.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]);
      const settings = real.filter((a) => a[0] === "claude").map((a) => JSON.parse(a[a.indexOf("--settings") + 1]));
      expect(manifest.disabled).toEqual(["pier-notes@harbor-market", "pier-notes@side-market"]);
      expect(settings.every((s) => JSON.stringify(s.enabledPlugins) === JSON.stringify({ "pier-notes@harbor-market": false, "pier-notes@side-market": false }))).toBe(true);
      expect(new Set(settings.map((s) => s.env.OTEL_LOGS_EXPORTER))).toEqual(new Set(["none"]));

      // A results folder holds one experiment: a later start with another setup is refused and changes nothing.
      const kept = readFileSync(join(out, "manifest.json"));
      const text = readFileSync(cases);
      for (const [what, extra, change] of [
        ["the model of claude", ["--model", "claude=sonnet"], null],
        ["the repeats", ["--reps", "2"], null],
        ["the selected cases", ["--only-cases", "c01"], null],
        ["the split", ["--split", "dev"], null],
        ["the versions", ["--versions", "none"], null],
        ["the cases file", [], () => writeFileSync(cases, Buffer.concat([text, Buffer.from("\n")]))],
        ["the CLI version of claude", [], () => writeFileSync(join(gate, "cli-version"), "another build")],
        ["the machine", [], () => writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-b\n")],
      ] as [string, string[], (() => void) | null][]) {
        change?.();
        const done = cli([...cmd, ...extra]);
        writeFileSync(cases, text);
        untouch("cli-version");
        writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
        expect([what, done.status !== 0, done.stderr.includes(`(${what} changed): use a fresh results folder`), readFileSync(join(out, "manifest.json")).equals(kept), starts(done.stderr)]).toEqual([
          what,
          true,
          true,
          true,
          0,
        ]);
      }

      // A version whose copy changed during an earlier start: its trials run again.
      const startedAt = (v: string) => loadJson(join(out, `raw/runs/claude-${v}-c01-r1.meta.json`)).started;
      const before = { main: startedAt("main"), pr: startedAt("pr") };
      run.update(out, { versions_changed: ["pr"] });
      Bun.sleepSync(1100);
      let done = cli(cmd);
      expect([done.status, starts(done.stderr), startedAt("main") === before.main, startedAt("pr") === before.pr, manifestOf(out).versions_changed, manifestOf(out).counts]).toEqual([
        0,
        4,
        true,
        false,
        [],
        { ok: 4 },
      ]);
      // A start that resumes one agent of two: the changed version's markers of the other agent go too.
      const runs = join(out, "raw/runs");
      const { plan, agents: described } = manifestOf(out);
      for (const v of ["main", "pr"]) {
        for (const suffix of [".meta.json", ".record.json", ".files.json", ".jsonl", ".times", ".stderr"]) cpSync(join(runs, `claude-${v}-c01-r1${suffix}`), join(runs, `codex-${v}-c01-r1${suffix}`));
        writeJson(join(runs, `codex-${v}-c01-r1.meta.json`), { ...loadJson(join(runs, `codex-${v}-c01-r1.meta.json`)), agent: "codex" });
      }
      run.update(out, { plan: [...plan, ["codex", "main", "c01", 1], ["codex", "pr", "c01", 1]], versions_changed: ["pr"], agents: { ...described, codex: { cli: "fixture", model: "default" } } });
      done = cli(cmd);
      const partial = manifestOf(out);
      expect([existsSync(join(runs, "codex-pr-c01-r1.meta.json")), existsSync(join(runs, "codex-main-c01-r1.meta.json")), partial.versions_changed, partial.complete]).toEqual([false, true, [], false]);
      for (const name of readdirSync(runs).filter((n) => n.startsWith("codex-"))) rmSync(join(runs, name));
      run.update(out, { plan, agents: described });
      // A corrupt marker, or one with a status that is not terminal, is a pending trial.
      const marker = join(out, "raw/runs/claude-main-c02-r1.meta.json");
      writeFileSync(marker, "{half");
      done = cli(cmd);
      expect([done.status, starts(done.stderr), manifestOf(out).counts]).toEqual([0, 3, { ok: 4 }]);
      writeJson(marker, { ...loadJson(marker), status: "running" });
      done = cli(cmd);
      expect([done.status, starts(done.stderr), loadJson(marker).status]).toEqual([0, 3, "ok"]);
      // A resume with --skip-smoke keeps no earlier smoke evidence.
      done = cli([...cmd, "--skip-smoke"]);
      const skipped = manifestOf(out);
      expect([done.status, skipped.smoke, skipped.gates.pr.filter((g: any) => !g.passed).map((g: any) => [g.gate, g.detail])]).toEqual([
        0,
        null,
        [["Smoke checks", "not run (--skip-smoke)"]],
      ]);
      expect(cli(["--out", out, "--cleanup"]).status).toBe(0);
      expect(census()).toEqual([]);
    },
    LONG,
  );

  test(
    "a content suite: a trial that loaded another copy is an error, so is one with no end of session, and an ok result stands only with its evidence",
    () => {
      const folder = join(repo, "plugins/pier-notes");
      const berth = join(tmp, "berth-out");
      const cmd = [...base, "--cases", join(FIX, "content-cases.json"), "--versions", "none", `new=path:${folder}`, "--agents", "claude", "--reps", "2"];
      cmd.push("--smoke-skill", "tally", "--also-disable", "send-out@harbor-market", "--out", berth);
      const before = gitState(repo);
      touch("other-copy");
      let done = cli(cmd);
      untouch("other-copy");
      let manifest = manifestOf(berth);
      expect([done.status, manifest.complete, manifest.counts, manifest.workspace, manifest.baseline]).toEqual([1, true, { ok: 10, error: 2 }, null, "none"]);
      const other = loadJson(join(berth, "raw/runs/claude-new-n01-r1.meta.json"));
      expect([other.status, other.reason, other.isolated]).toEqual(["error", "isolation", false]);
      touch("empty");
      done = cli([...cmd, "--retry-failed"]);
      untouch("empty");
      const empty = loadJson(join(berth, "raw/runs/claude-new-n01-r1.meta.json"));
      expect([done.status, empty.status, empty.reason, empty.rc]).toEqual([1, "error", "session", 0]);
      rmSync(join(berth, "raw/runs/claude-none-t01-r1.files.json"));
      writeFileSync(join(berth, "raw/runs/claude-none-t02-r1.record.json"), "{half");
      done = cli([...cmd, "--retry-failed"]);
      manifest = manifestOf(berth);
      expect([done.status, starts(done.stderr), manifest.counts, manifest.smoke]).toEqual([0, 6, { ok: 12 }, { "claude/none": "ok", "claude/new": "ok" }]);
      expect(manifest.disabled).toEqual(["pier-notes@harbor-market", "pier-notes@side-market", "send-out@harbor-market"]);
      const v = manifest.versions.new;
      expect([manifest.versions.none, v.kind, v.path, v.commit, v.dirty]).toEqual([{ kind: "none", commit: null, tree_sha256: null }, "path", folder, git(repo, ["rev-parse", "HEAD"]), false]);
      expect([loadJson(join(berth, "raw/runs/claude-new-t01-r2.files.json")), loadJson(join(berth, "raw/runs/claude-none-t01-r2.files.json"))]).toEqual([
        ["berths.md", "log/2030-03-14.md"],
        ["berths.md"],
      ]);
      expect(gitState(repo)).toBe(before);
    },
    LONG,
  );

  test("a copy of one of the plugin's skills in the user's own skill folder is named, and fails the isolation gate", () => {
    const stray = join(tmp, "home/.agents/skills/tally");
    mkdirSync(stray, { recursive: true });
    writeFileSync(join(stray, "SKILL.md"), "# a copy installed for every agent\n");
    const out = join(tmp, "copied-out");
    const done = cli([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "none", "new=ref:HEAD", "--agents", "claude", "--smoke-skill", "tally", "--out", out]);
    rmSync(join(tmp, "home/.agents"), { recursive: true });
    expect([done.status, manifestOf(out).user_skill_copies, done.stderr.includes("~/.agents/skills holds a copy of tally")]).toEqual([0, [{ folder: "~/.agents/skills", skills: ["tally"] }], true]);
  }, LONG);

  test("a copy of one of the plugin's skills in ~/.cursor/skills is named for a run with Grok, and for no other", () => {
    mkdirSync(join(tmp, "home/.grok"), { recursive: true });
    writeFileSync(join(tmp, "home/.grok/auth.json"), '{"sample":true}');
    mkdirSync(join(tmp, "home/.cursor/skills/berth-log"), { recursive: true });
    writeFileSync(join(tmp, "home/.cursor/skills/berth-log/SKILL.md"), "# a copy for another editor\n");
    try {
      for (const [agents, expected] of [["claude,grok", [{ folder: "~/.cursor/skills", skills: ["berth-log"] }]], ["claude", []]] as const) {
        const out = join(tmp, `cursor-${agents}`);
        cli([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "none", "new=ref:HEAD", "--agents", agents, "--smoke-skill", "tally", "--out", out]);
        expect([agents, manifestOf(out).user_skill_copies]).toEqual([agents, expected]);
      }
    } finally {
      rmSync(join(tmp, "home/.cursor"), { recursive: true, force: true });
    }
  }, LONG);

  test("a cases file kept inside the plugin folder never reaches the copy the agents get", () => {
    const keyed = join(tmp, "keyed-plugin");
    cpSync(join(repo, "plugins/pier-notes"), keyed, { recursive: true, filter: (src) => basename(src) !== ".local" });
    mkdirSync(join(keyed, "tests"));
    cpSync(join(FIX, "content-cases.json"), join(keyed, "tests/cases.json"));
    const out = join(tmp, "keyed-out");
    const done = cli([...base, "--cases", join(keyed, "tests/cases.json"), "--versions", "none", `new=path:${keyed}`, "--agents", "claude", "--reps", "1", "--smoke-skill", "tally", "--out", out]);
    expect([done.status, manifestOf(out).counts, existsSync(join(keyed, "tests/cases.json"))]).toEqual([0, { ok: 6 }, true]);
  }, LONG);

  test("a value streamed in pieces is kept whole in the stream file, and the record read back from it is the one the run saved", () => {
    mkdirSync(join(tmp, "home/.grok"), { recursive: true });
    writeFileSync(join(tmp, "home/.grok/auth.json"), '{"sample":true}');
    const t = token();
    for (const [agent, cli_, split, id] of [
      ["grok", "grok", "token", "grok-token"],
      ["antigravity", "agy", "token", "agy-token"],
      ["grok", "grok", "key", "grok-key"],
    ] as const) {
      writeFileSync(join(gate, "split"), split);
      const out = join(tmp, `split-${id}`);
      const done = cli([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "new=ref:HEAD", "--agents", cli_, "--skip-smoke", "--out", out]);
      untouch("split");
      const trial = join(out, `raw/runs/${agent}-new-n01-r1`);
      const stream = readFileSync(`${trial}.jsonl`, "utf8");
      const lines = stream.trimEnd().split("\n");
      const texts = lines.map((line) => JSON.parse(line)).map((e) => (agent === "grok" ? (e.type === "text" ? e.data : undefined) : e.step_update?.text_delta)).filter((x) => x !== undefined);
      expect([id, done.status, lines.length, readFileSync(`${trial}.times`, "utf8").trimEnd().split("\n").length]).toEqual([id, 0, lines.length, lines.length]);
      expect([id, texts.length, texts.slice(1).every((x) => x === ""), texts[0].includes("[redacted]")]).toEqual([id, split === "key" ? 4 : 2, true, true]);
      expect([id, stream.includes(t.slice(0, 20)), stream.includes(t.slice(20)), stream.includes("NzaC1rZXkt"), stream.includes("AAAABG5vbmUA")]).toEqual([id, false, false, false, false]);
      expect(parse(agent, `${trial}.jsonl`, `${trial}.times`)).toEqual(loadJson(`${trial}.record.json`));
    }
  }, LONG);

  test("the file names a trial leaves are listed with credentials redacted", () => {
    const out = join(tmp, "named-out");
    touch("secret-name");
    const done = cli([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "new=ref:HEAD", "--agents", "claude", "--skip-smoke", "--out", out]);
    untouch("secret-name");
    const listing = readFileSync(join(out, "raw/runs/claude-new-n01-r1.files.json"), "utf8");
    expect([done.status, JSON.parse(listing), listing.includes(token())]).toEqual([0, ["note-[redacted].md"], false]);
  }, LONG);

  test("a credential in a trial's output is redacted before it reaches the trial's files", async () => {
    const out = join(tmp, "secret-out");
    touch("secret");
    const started = start([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "new=ref:HEAD", "--agents", "claude", "--skip-smoke", "--out", out]);
    const trial = join(out, "raw/runs/claude-new-n01-r1");
    try {
      // The trial printed a credential on both streams and waits: what its files hold now is what a reader sees.
      await until(() => existsSync(join(gate, "secret-ready")), started, "the credential");
      await until(() => existsSync(`${trial}.jsonl`) && readFileSync(`${trial}.jsonl`, "utf8").includes("\n"), started, "the first line", 10);
      const [stream, stderr] = [readFileSync(`${trial}.jsonl`, "utf8"), readFileSync(`${trial}.stderr`, "utf8")];
      expect([stream.includes(token()), stream.includes("token [redacted]"), stderr.includes(token())]).toEqual([false, true, false]);
      touch("secret-go");
      expect(await started.done).toBe(0);
    } finally {
      await end(started);
      for (const name of ["secret", "secret-go", "secret-ready"]) untouch(name);
    }
    expect(readFileSync(`${trial}.stderr`, "utf8")).toBe("stderr token [redacted]\n");
    expect(readFileSync(`${trial}.jsonl`, "utf8").includes(token())).toBe(false);
  }, LONG);

  test("Codex and Grok: every smoke check and every repeat runs on a fresh home of its own", () => {
    touch("serial");
    mkdirSync(join(tmp, "home/.grok"), { recursive: true });
    writeFileSync(join(tmp, "home/.grok/auth.json"), '{"sample":true}');
    const out = join(tmp, "homes-out");
    const done = cli([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "2", "--versions", "none", "new=ref:HEAD", "--agents", "grok,codex", "--smoke-skill", "tally", "--parallel", "1", "--out", out]);
    untouch("serial");
    const manifest = manifestOf(out);
    expect([done.status, manifest.counts, manifest.smoke]).toEqual([0, { ok: 8 }, { "grok/none": "ok", "grok/new": "ok", "codex/none": "ok", "codex/new": "ok" }]);
    expect(existsSync(run.workDir(out))).toBe(false);
    touch("unread");
    const unread = cli([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "new=ref:HEAD", "--agents", "codex,grok", "--smoke-skill", "tally", "--out", join(tmp, "unread-out")]);
    untouch("unread");
    expect([unread.status, manifestOf(join(tmp, "unread-out")).smoke]).toEqual([1, { "codex/new": "error", "grok/new": "error" }]);
  }, LONG);

  test("a smoke check that changes its copy of the version stops the run before any trial", () => {
    const out = join(tmp, "smoke-altered");
    touch("alter-smoke");
    const done = cli([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "new=ref:HEAD", "--agents", "claude", "--smoke-skill", "tally", "--out", out]);
    untouch("alter-smoke");
    expect([done.status !== 0, done.stderr.includes("changed during the smoke checks"), starts(done.stderr), manifestOf(out).status]).toEqual([true, true, 1, "failed"]);
  }, LONG);

  test("a plugin with commands and no skill passes its gates only when Claude Code lists it, and runs on Claude Code only", () => {
    const tide = join(HERE, "../../../examples/tide-desk");
    const example = join(tmp, "tide-commands");
    cpSync(tide, example, { recursive: true, filter: (src) => !src.startsWith(join(tide, "skills")) });
    mkdirSync(join(example, "commands"));
    writeFileSync(join(example, "commands/slack-water.md"), readFileSync(join(tide, "skills/slack-water/SKILL.md"), "utf8").replace(/^name: .*\n/m, ""));
    const cmd = ["--plugin", "tide-desk", "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "none", `new=path:${example}`];
    touch("unlisted");
    for (const [smoke, rc, tally] of [["error", 1, { skipped: 2 }], ["ok", 0, { ok: 2 }]] as const) {
      const done = cli([...cmd, "--agents", "claude", "--out", join(tmp, "tide-out")]);
      const manifest = manifestOf(join(tmp, "tide-out"));
      expect([done.status, manifest.smoke, manifest.counts]).toEqual([rc, { "claude/none": smoke, "claude/new": smoke }, tally]);
      untouch("unlisted");
    }
    const done = cli([...cmd, "--agents", "claude,codex", "--out", join(tmp, "tide-codex")]);
    expect([done.status !== 0, done.stderr.includes("they cannot measure this plugin: run it with --agents claude")]).toEqual([true, true]);
  }, LONG);

  test("a private suite with no --agents is refused before anything is made, and names no case", () => {
    mkdirSync(join(tmp, "private-cases/berth"), { recursive: true });
    cpSync(join(FIX, "content-cases.json"), join(tmp, "private-cases/berth/cases.json"));
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_MACHINE=box-a\nATLAS_COMPOUND_CASES=${tmp}/private-cases\n`);
    try {
      const out = join(tmp, "private-out");
      const done = cli([...base, "--cases", "berth", "--versions", "none", "new=ref:HEAD", "--only-cases", "n01", "--reps", "1", "--out", out]);
      expect([done.status !== 0, done.stderr.includes("name the agents with --agents"), existsSync(out), done.stderr.includes("n01")]).toEqual([true, true, false, false]);
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
  });

  test("Antigravity: the version is copied into each trial's folder, and a trial that edits its copy is an error", () => {
    const small = [...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "none", "new=ref:HEAD", "--agents", "agy", "--smoke-skill", "tally", "--parallel", "1"];
    let done = cli([...small, "--out", join(tmp, "agy-out")]);
    const manifest = manifestOf(join(tmp, "agy-out"));
    expect([done.status, manifest.counts, manifest.smoke, manifest.agents.antigravity.model_id]).toEqual([0, { ok: 2 }, { "antigravity/none": "ok", "antigravity/new": "ok" }, "gemini-fixture"]);
    const runs = join(tmp, "agy-out/raw/runs");
    expect(readdirSync(runs).filter((n) => n.endsWith(".files.json")).map((n) => loadJson(join(runs, n)))).toEqual([[], []]);
    touch("alter");
    done = cli([...small, "--out", join(tmp, "agy-altered")]);
    untouch("alter");
    const altered = join(tmp, "agy-altered/raw/runs");
    const markers = readdirSync(altered).filter((n) => n.endsWith(".meta.json")).map((n) => loadJson(join(altered, n)));
    expect(markers.map((m) => [m.version, m.status, m.reason ?? null, m.tree_ok]).sort()).toEqual([
      ["new", "error", "changed", false],
      ["none", "ok", null, true],
    ]);
    expect(done.stderr.includes("the copy of the version the trial was handed changed during the trial")).toBe(true);
  }, LONG);

  test("Antigravity: an ok result with no check of its copy runs again, and a failed smoke check gives the check as its reason", () => {
    const small = [...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--agents", "agy", "--smoke-skill", "tally", "--parallel", "1"];
    const out = join(tmp, "agy-unchecked");
    const cmd = [...small, "--versions", "none", "new=ref:HEAD", "--out", out];
    expect(cli(cmd).status).toBe(0);
    const marker = join(out, "raw/runs/antigravity-new-n01-r1.meta.json");
    const { tree_ok, ...unchecked } = loadJson(marker);
    writeJson(marker, unchecked);
    let done = cli(cmd);
    expect([tree_ok, done.status, done.stderr.split("Starting antigravity-new-").length - 1, loadJson(marker).tree_ok]).toEqual([true, 0, 1, true]);
    touch("smoke");
    done = cli([...small, "--versions", "pr=ref:HEAD", "--out", join(tmp, "agy-smoke")]);
    untouch("smoke");
    const said = done.stderr.split("\n").filter((line) => line.includes("FAILED antigravity-pr.meta.json"));
    expect([done.status, said.length, said.join("").includes("smoke check"), said.join("").includes("stderr line")]).toEqual([1, 1, true, false]);
  }, LONG);

  for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) {
    test(`${signal}: the run ends every process it started, puts the hidden files back and says it was interrupted`, async () => {
      const out = join(tmp, `interrupted-${signal}`);
      touch("hang");
      const started = start([...retrieval, "--refs", "main=HEAD", "--agents", "claude", "--only-cases", "c01", "--reps", "1", "--skip-smoke", "--out", out]);
      try {
        await ready(join(run.workDir(out), "home-main/claude-main-c01-r1/ready"), started);
        const running = manifestOf(out);
        expect([existsSync(cases), running.status, running.complete, running.ended, census().length > 0]).toEqual([false, "running", false, null, true]);
        if (signal === "SIGTERM") {
          const second = cli([...retrieval, "--refs", "main=HEAD", "--agents", "claude", "--only-cases", "c01", "--reps", "1", "--skip-smoke", "--out", out]);
          expect([second.status !== 0, second.stderr.includes(`another run is using ${out}`)]).toEqual([true, true]);
        }
        started.proc.kill(signal);
        expect(await started.done).not.toBe(0);
      } finally {
        await end(started);
        untouch("hang");
      }
      expect(await settled(2)).toEqual([]);
      const stopped = manifestOf(out);
      expect([existsSync(cases), existsSync(join(out, "hidden.json")), existsSync(run.workDir(out)), stopped.status, stopped.complete, stopped.ended.at(-1)]).toEqual([
        true,
        false,
        false,
        "interrupted",
        false,
        "Z",
      ]);
      expect(readdirSync(join(out, "raw/runs")).filter((n) => n.endsWith(".meta.json"))).toEqual([]);
      expect(started.stderr().includes("Run stopped: interrupted")).toBe(true);
    }, LONG);
  }

  test("a run killed outright is undone by the next start: its files come back, and the sign-in copies go with its work area", async () => {
    mkdirSync(join(tmp, "home/.codex"), { recursive: true });
    writeFileSync(join(tmp, "home/.codex/auth.json"), '{"sample":true}');
    writeFileSync(join(tmp, "home/.codex/config.toml"), '[plugins."pier-notes@dock-market"]\nenabled = true\n');
    const grokBefore = readdirSync(join(tmp, "home/.grok")).map((n) => [n, readFileSync(join(tmp, "home/.grok", n), "utf8")]);
    const dead = join(tmp, "killed-out");
    const work = run.workDir(dead);
    const cmd = [...retrieval, "--versions", "main=ref:HEAD", "--agents", "codex,grok", "--only-cases", "c01", "--reps", "1", "--skip-smoke", "--out", dead];
    touch("hang");
    const started = start(cmd);
    let children: number[] = [];
    try {
      for (const agent of ["codex", "grok"]) children.push(await ready(join(work, `home-main/${agent}-main-c01-r1/ready`), started));
      const homes = readdirSync(work).filter((n) => /^(codex|grok)home-main\./.test(n));
      expect([homes.length, homes.every((h) => existsSync(join(work, h, "auth.json")))]).toEqual([2, true]);
      expect((Bun.TOML.parse(readFileSync(join(work, "codexhome-main/config.toml"), "utf8")) as any).plugins["pier-notes@dock-market"].enabled).toBe(false);
      process.kill(-(started.proc.pid as number), "SIGKILL");
      await started.done;
      for (const pid of children) process.kill(-pid, "SIGKILL"); // with the harness killed outright, the test stops its agents
    } finally {
      await end(started);
      for (const pid of children) {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // Already gone.
        }
      }
      untouch("hang");
    }
    expect(await settled()).toEqual([]);
    expect([manifestOf(dead).status, existsSync(work), existsSync(cases)]).toEqual(["running", true, false]);
    const publicId = manifestOf(dead).public_id;
    mkdirSync(dirname(cases));
    writeFileSync(cases, "{}");
    const held = cli(["--cleanup"]);
    expect([held.status, held.stderr.includes("kept both"), existsSync(join(dead, "hidden/private/cases.json")), readdirSync(work).sort()]).toEqual([1, true, true, [".lock", "out"]]);
    const again = cli([...retrieval, "--versions", "none", "--agents", "claude", "--out", join(tmp, "second-out")]);
    expect([again.status !== 0, again.stderr.includes("An interrupted run still holds files of this workspace"), existsSync(join(tmp, "second-out"))]).toEqual([true, true, false]);
    rmSync(dirname(cases), { recursive: true });
    const cleaned = cli(["--cleanup"]);
    expect([cleaned.status, existsSync(work), existsSync(cases), existsSync(join(dead, "hidden.json")), manifestOf(dead).status]).toEqual([0, false, true, false, "interrupted"]);
    const done = cli(cmd);
    const after = manifestOf(dead);
    expect([done.status, after.status, after.counts, after.public_id]).toEqual([0, "complete", { ok: 2 }, publicId]);
    expect(readdirSync(join(tmp, "home/.grok")).map((n) => [n, readFileSync(join(tmp, "home/.grok", n), "utf8")])).toEqual(grokBefore);
    expect(census()).toEqual([]);
  }, LONG);

  test("a run the earlier harness started resumes: its results stand, and only what failed runs again", () => {
    const out = join(tmp, "old-out");
    const fixture = join(FIX, "old-run");
    const cases = join(FIX, "content-cases.json");
    const fill = (text: string) => text.replaceAll("{work}", run.workDir(out)).replaceAll("{checkout}", repo).replaceAll("{cases}", cases).replaceAll("{out}", out);
    const copy = (rel: string) => {
      for (const name of readdirSync(join(fixture, rel))) {
        const path = join(rel, name);
        if (statSync(join(fixture, path)).isDirectory()) {
          mkdirSync(join(out, path), { recursive: true });
          copy(path);
        } else writeFileSync(join(out, path), fill(readFileSync(join(fixture, path), "utf8")));
      }
    };
    mkdirSync(out);
    copy("");
    const old = manifestOf(out);
    const kept = readFileSync(join(out, "raw/runs/claude-none-t01-r1.meta.json"), "utf8");
    const done = cli([...base, "--cases", cases, "--versions", "none", "new=ref:HEAD", "--agents", "claude", "--reps", "1", "--smoke-skill", "tally", "--retry-failed", "--out", out]);
    const manifest = manifestOf(out);
    expect([done.status, starts(done.stderr), manifest.status, manifest.counts]).toEqual([0, 3, "complete", { ok: 6 }]);
    expect([manifest.public_id, manifest.started, manifest.versions.new.tree_sha256]).toEqual([old.public_id, old.started, old.versions.new.tree_sha256]);
    expect(readFileSync(join(out, "raw/runs/claude-none-t01-r1.meta.json"), "utf8")).toBe(kept);
    expect(loadJson(join(out, "raw/runs/claude-new-n01-r1.meta.json")).status).toBe("ok");
  }, LONG);

  test("results land in the plugin's main checkout, with the machine in the path, one folder per run", () => {
    const side = join(tmp, "repo-side");
    git(repo, ["worktree", "add", "-q", "--detach", side]);
    writeFileSync(join(tmp, "atlas.env"), `ATLAS_COMPOUND_REPO=${side}\nATLAS_MACHINE=box-a\n`);
    try {
      const out = run.defaultOut(PLUGIN, "pier");
      expect([dirname(out), /^\d{4}-\d\d-\d\d-\d{6}-pier-[0-9a-f]{4}$/.test(basename(out)), statSync(out).isDirectory()]).toEqual([
        join(repo, ".compound/.local/pier-notes/evals/box-a"),
        true,
        true,
      ]);
      expect(run.defaultOut(PLUGIN, "", basename(out))).toBe(out);
      expect(() => run.defaultOut(PLUGIN, "", "../box-a")).toThrow("Not a run id");
      expect(git(repo, ["status", "--porcelain", "--untracked-files=all"]).includes(".local")).toBe(false);
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
  });

  test("a run with no --out leaves one summary file in the checkout, --resume continues it by its id, and --repo picks the checkout", () => {
    const side = join(tmp, "repo-side");
    if (!existsSync(side)) git(repo, ["worktree", "add", "-q", "--detach", side]);
    mkdirSync(join(tmp, "private-cases/berth"), { recursive: true });
    cpSync(join(FIX, "content-cases.json"), join(tmp, "private-cases/berth/cases.json"));
    const config = (...repos: string[]) => writeFileSync(join(tmp, "atlas.env"), `${repos.map((r) => `ATLAS_COMPOUND_REPO=${r}\n`).join("")}ATLAS_MACHINE=box-a\nATLAS_COMPOUND_CASES=${tmp}/private-cases\n`);
    const root = join(repo, ".compound/.local/pier-notes/evals/box-a");
    const results = join(repo, "plugins/pier-notes/.compound");
    const listing = () => (readdirSync(results, { recursive: true }) as string[]).sort();
    const cmd = ["--plugin", PLUGIN, "--cases", "berth", "--versions", "none", "new=ref:HEAD", "--agents", "claude", "--only-cases", "n01", "--reps", "1", "--smoke-skill", "tally"];
    const fresh = (before: string[]) => readdirSync(root).filter((n) => !before.includes(n));
    config(side);
    try {
      let before = existsSync(root) ? readdirSync(root) : [];
      let done = cli(cmd);
      const [id] = fresh(before);
      const manifest = manifestOf(join(root, id));
      const rows = (name: string) => readFileSync(join(root, id, "derived", name), "utf8").split("\n").filter(Boolean).length;
      expect([done.status, starts(done.stderr), /-berth-log-[0-9a-f]{4}$/.test(id), manifest.run_id, manifest.cases_path]).toEqual([0, 4, true, id, join(tmp, "private-cases/berth/cases.json")]);
      expect([manifest.agents, manifest.planned, manifest.plan.length, manifest.derived_rows]).toEqual([
        { claude: { cli: "fixture", model: "opus", model_id: "fixture-model" } },
        2,
        2,
        { trials: 2, pairs: rows("pairs.jsonl") },
      ]);
      // The suite's cases are private: the summary is filed under the run's public id.
      const summary = join(results, "evals/results", `${manifest.public_id}.json`);
      expect([/^\d{4}-\d\d-\d\d-\d{6}-private-[0-9a-f]{8}$/.test(manifest.public_id), readFileSync(summary, "utf8").includes(id), loadJson(summary).run_id]).toEqual([true, false, manifest.public_id]);
      expect(git(repo, ["status", "--porcelain", "--untracked-files=all", "--", "plugins"])).toBe(`?? plugins/pier-notes/.compound/evals/results/${manifest.public_id}.json`);
      rmSync(results, { recursive: true });
      done = cli([...cmd, "--resume", id]);
      expect([done.status, starts(done.stderr), manifestOf(join(root, id)).counts, existsSync(summary)]).toEqual([0, 2, { ok: 2 }, true]);
      done = cli([...cmd.filter((a, i) => a !== "--agents" && cmd[i - 1] !== "--agents"), "--resume", id]);
      expect([done.status, starts(done.stderr), Object.keys(manifestOf(join(root, id)).agents)]).toEqual([0, 2, ["claude"]]);
      done = cli([...cmd, "--resume", "2030-01-01-0000-gone"]);
      expect([done.status !== 0, done.stderr.includes("No run 2030-01-01-0000-gone")]).toEqual([true, true]);

      // Two checkouts list the plugin, a repository and its fork: the run and its summary go to the one --repo names.
      const fork = join(tmp, "fork-repo");
      seedRepo(fork, "fork, ");
      config(side, fork);
      before = readdirSync(root);
      const kept = listing();
      done = cli([...cmd, "--repo", fork]);
      const forked = join(fork, ".compound/.local/pier-notes/evals/box-a");
      const [fid] = readdirSync(forked);
      const theirs = manifestOf(join(forked, fid));
      expect([done.status, theirs.checkout, theirs.complete, readdirSync(root), listing(), existsSync(join(fork, "plugins/pier-notes/.compound/evals/results", `${theirs.public_id}.json`))]).toEqual([
        0,
        fork,
        true,
        before,
        kept,
        true,
      ]);
      done = cli([...cmd, "--repo", fork, "--resume", fid]);
      expect([done.status, starts(done.stderr)]).toEqual([0, 2]);
      done = cli([...cmd, "--out", join(forked, fid)]);
      expect([done.status !== 0, done.stderr.includes("holds a run of another checkout"), manifestOf(join(forked, fid)).checkout, listing()]).toEqual([true, true, fork, kept]);

      // A --repo the config does not name: the run goes to the state folder, analytics lists that folder, and once the
      // checkout is configured a resume by id finds it there.
      config(side);
      done = cli([...cmd, "--repo", fork]);
      const repos = join(tmp, "state/atlas/compound/repos");
      const held = readdirSync(repos).filter((n) => n.startsWith("fork-repo-")).map((n) => join(repos, n, "pier-notes/evals"));
      const [sid] = readdirSync(join(held[0], "box-a"));
      const listed = sources().evals.some((p: { folder: string; depth: number }) => p.folder === held[0] && p.depth === 2);
      expect([done.status, held.length, evalRoots().some(([p, f]) => p === PLUGIN && f === held[0]), listed, readdirSync(forked)]).toEqual([0, 1, true, true, [fid]]);
      config(side, fork);
      done = cli([...cmd, "--repo", fork, "--resume", sid]);
      expect([done.status, starts(done.stderr)]).toEqual([0, 2]);
      rmSync(repos, { recursive: true });

      // The configured source itself as a path version: the summary the run writes into it is no change to the version.
      config(side);
      const source = join(repo, "plugins/pier-notes");
      const path = cmd.map((a) => (a === "new=ref:HEAD" ? `new=path:${source}` : a));
      before = readdirSync(root);
      done = cli(path);
      const [own] = fresh(before);
      const mine = manifestOf(join(root, own));
      expect([done.status, mine.versions_changed, mine.gates.new.every((g: any) => g.passed), mine.versions.new.path, mine.versions.new.dirty, mine.complete]).toEqual([0, [], true, source, false, true]);
      done = cli([...path, "--resume", own]);
      expect([done.status, starts(done.stderr)]).toEqual([0, 2]);
    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
  }, LONG);

  test("versions run in the order given, a name like a number included: the smoke skill comes from the first", () => {
    const folders = { base: join(tmp, "order-base"), 2: join(tmp, "order-two") };
    for (const [folder, skills] of [
      [folders.base, ["common"]],
      [folders[2], ["added", "common"]],
    ] as [string, string[]][]) {
      mkdirSync(join(folder, ".claude-plugin"), { recursive: true });
      writeFileSync(join(folder, ".claude-plugin/plugin.json"), '{"name": "pier-notes"}');
      for (const skill of skills) {
        mkdirSync(join(folder, "skills", skill), { recursive: true });
        writeFileSync(join(folder, "skills", skill, "SKILL.md"), `# ${skill}\n`);
      }
    }
    const out = join(tmp, "order-out");
    const cmd = [...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--agents", "claude", "--out", out];
    const done = cli([...cmd, "--versions", `base=path:${folders.base}`, `2=path:${folders[2]}`]);
    const manifest = manifestOf(out);
    const started = done.stderr.split("\n").filter((line) => line.includes("Starting ")).map((line) => line.split("Starting ")[1]);
    expect([done.status, started, manifest.plan, manifest.baseline]).toEqual([0, ["claude-base", "claude-2", "claude-base-n01-r1", "claude-2-n01-r1"], [["claude", "base", "n01", 1], ["claude", "2", "n01", 1]], "base"]);
    const prompts = readFileSync(join(gate, "argv.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]).map((argv) => argv[argv.indexOf("-p") + 1] ?? "");
    expect(prompts.filter((prompt) => prompt.startsWith("Load the skill")).slice(-2).map((prompt) => prompt.split('"')[1])).toEqual(["common", "common"]);
  }, LONG);

  test("a stop while an agent's version is read ends the check at once, and the run starts again cleanly", async () => {
    const out = join(tmp, "probe-out");
    const cmd = [...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "none", "--agents", "claude", "--skip-smoke", "--out", out];
    touch("slow-version");
    const started = start(cmd);
    try {
      const pid = await ready(join(gate, "version-pid"), started);
      const asked = Date.now();
      started.proc.kill("SIGTERM");
      expect(await Promise.race([started.done, Bun.sleep(10_000).then(() => "still running")])).toBe(1);
      expect([Date.now() - asked < 3_000, await settled(2), existsSync(run.workDir(out)), existsSync(join(out, "manifest.json")), pid > 0]).toEqual([true, [], false, false, true]);
    } finally {
      await end(started);
      untouch("slow-version");
      untouch("version-pid");
    }
    const done = cli(cmd);
    expect([done.status, manifestOf(out).agents.claude.cli, manifestOf(out).complete]).toEqual([0, "fixture", true]);
  }, LONG);
});

describe("flags", () => {
  test("what follows -- is passed on by a command that takes values, and is unrecognized by one that takes none", () => {
    const flags = [{ names: ["--out"] }, { names: ["--judge"], kind: "bool" as const }];
    const refused = (argv: string[]) => {
      try {
        parseFlags(argv, flags);
        return "accepted";
      } catch (error) {
        return error instanceof Usage ? error.message : "other";
      }
    };
    expect([refused(["--out", "R", "--", "--judge"]), refused(["--out", "R", "--"]), refused(["--bogus", "--out", "R", "--", "x"])]).toEqual([
      "unrecognized arguments: -- --judge",
      "unrecognized arguments: --",
      "unrecognized arguments: --bogus -- x",
    ]);
    expect(parseFlags(["--out", "R", "--", "--runs", "1", "--", "x"], flags, "EXTRA")).toEqual({ rest: ["--runs", "1", "--", "x"], out: "R", judge: false });
  });
});
