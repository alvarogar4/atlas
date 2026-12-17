// The eval runner: each agent's home and config, hidden paths and their cleanup, trials run by
// stand-in CLIs (fixtures/stand-in.ts), resume, interrupts, and runs an earlier harness left. No model
// call and no network. Everything runs in a throwaway home, state, cache and config, and git is
// pointed at a decoy repository through the environment: the decoy must come out untouched.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as run from "./run.ts";
import { loadJson, parse, parseLines, writeJson } from "./agents.ts";
import { cleanEnv, token, world } from "./fixtures/world.ts";
import { loadSuite } from "./suite.ts";

const HERE = import.meta.dir;
const FIX = join(HERE, "fixtures");
const PLUGIN = "pier-notes";
const TAG = `stand-in-${process.pid}-${Date.now()}`;
const dir = world("evals-run");

let tmp = "";
let repo = "";
let decoy = "";
let gate = "";
let bin = "";

// --- fixtures ---------------------------------------------------------------------------------

function git(folder: string, args: string[], input?: string): string {
  const done = spawnSync("git", ["-C", folder, ...args], { env: cleanEnv(), input, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.replace(/\n$/, "");
}

// A marketplace of two plugins, committed without reading Git identity or hooks. `mark` makes its objects its own.
function seedRepo(folder: string, mark = ""): void {
  mkdirSync(join(folder, ".claude-plugin"), { recursive: true });
  git(folder, ["init", "-q"]);
  const listed = '[{"name": "pier-notes", "source": "./plugins/pier-notes"}, {"name": "other-kit", "source": "./plugins/other-kit"}]';
  writeFileSync(join(folder, ".claude-plugin/marketplace.json"), `{"name": "harbor-market", "plugins": ${listed}}`);
  const root = join(folder, "plugins/pier-notes");
  mkdirSync(join(root, ".claude-plugin"), { recursive: true });
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name": "pier-notes", "version": "0.0.1"}');
  for (const skill of ["tally", "berth-log"]) {
    mkdirSync(join(root, "skills", skill), { recursive: true });
    writeFileSync(join(root, "skills", skill, "SKILL.md"), `# ${skill}: ${mark}nested\n`);
  }
  mkdirSync(join(folder, "plugins/other-kit/skills/rope"), { recursive: true });
  writeFileSync(join(folder, "plugins/other-kit/skills/rope/SKILL.md"), "# rope\n");
  mkdirSync(join(folder, "plugins/other-kit/.grok-plugin"));
  writeFileSync(join(folder, "plugins/other-kit/.grok-plugin/plugin.json"), '{"name": "other-kit-grok"}');
  mkdirSync(join(folder, ".compound"));
  writeFileSync(join(folder, ".compound/.gitignore"), ".local/\n");
  git(folder, ["add", "-A"]);
  git(folder, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "--no-verify", "-m", "A marketplace of two plugins"]);
}

// Everything in a repository's .git: any write by the harness would change it.
function gitState(folder: string): string {
  const root = join(folder, ".git");
  return (readdirSync(root, { recursive: true }) as string[]).sort().filter((rel) => lstatSync(join(root, rel)).isFile())
    .map((rel) => `${rel} ${lstatSync(join(root, rel)).mtimeMs} ${createHash("sha256").update(readFileSync(join(root, rel))).digest("hex")}`).join("\n");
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
    ATLAS_PIER_FOLDER: "/private/pier",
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

const breaks = (text: string) => text.split("\n").length - 1;
const starts = (stderr: string) => stderr.split("Starting ").length - 1;
const manifestOf = (out: string) => loadJson(join(out, "manifest.json"));
const touch = (name: string) => writeFileSync(join(gate, name), "");
const untouch = (name: string) => rmSync(join(gate, name), { force: true });

// SIGKILL to a pid or group this file started, if it is still there.
function kill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

// The stand-in processes still running, found by the tag in their arguments.
function census(): string[] {
  return spawnSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" })
    .stdout.split("\n")
    .filter((line) => line.includes(TAG) && !line.includes("ps -eo"));
}

beforeAll(() => {
  tmp = dir();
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
  for (const line of census()) kill(Number(line.trim().split(" ")[0]));
});

// --- each agent's home and config ---------------------------------------------------------------

describe("homes and configs", () => {
  test("the Codex and Grok config copies switch the plugin off and leave the rest; the judge's Codex home holds the sign-in file alone", () => {
    const ids = ["pier-notes@harbor-market", "send-out@harbor-market"];
    const codex = Bun.TOML.parse(run.codexConfig('[plugins."pier-notes@harbor-market"]\nenabled = true # on\n[plugins.other]\nenabled = true\n', ids)) as Record<string, any>;
    expect([ids.map((i) => codex.plugins[i].enabled), codex.plugins.other.enabled]).toEqual([[false, false], true]);
    const grok = '[plugins]\npaths = ["~/p"]\ndisabled = ["noisy"] # mine\n[plugins.x]\na = 1\n[ui]\nyolo = true\n';
    expect(Bun.TOML.parse(run.grokConfig(grok, ["pier-notes"]))).toEqual({ plugins: { paths: ["~/p"], disabled: ["noisy", "pier-notes"], x: { a: 1 } }, ui: { yolo: true }, compat: { claude: { mcps: false }, cursor: { mcps: false } } });
    expect(Bun.TOML.parse(run.grokConfig("", ["pier-notes"]))).toEqual({ plugins: { disabled: ["pier-notes"] }, compat: { claude: { mcps: false }, cursor: { mcps: false } } });
    // The user's MCP servers stay out of a trial: Codex's and Grok's own, and the ones Grok reads from Claude Code and Cursor.
    const servers = '[mcp_servers.notes]\nurl = "https://example.com/mcp"\nenabled = true\n[mcp_servers.notes.env]\nA = "1"\n[mcp_servers."local-db"]\ncommand = "db"\n';
    expect(Bun.TOML.parse(run.codexConfig(servers, ids)).mcp_servers).toEqual({ notes: { url: "https://example.com/mcp", enabled: false, env: { A: "1" } }, "local-db": { command: "db", enabled: false } });
    expect(Bun.TOML.parse(run.grokConfig(servers + "[compat.cursor]\nmcps = true\n", ["pier-notes"]))).toMatchObject({
      mcp_servers: { notes: { enabled: false }, "local-db": { enabled: false } }, compat: { claude: { mcps: false }, cursor: { mcps: false } } });
    // A dependency installed only in Grok has no id among those switched off: Grok gets its name anyway.
    expect(run.grokNames("pier-notes", ["send-out@harbor-market"], ["other-kit"])).toEqual(["other-kit", "pier-notes", "send-out"]);
    const source = join(tmp, "codex-source");
    mkdirSync(source);
    writeFileSync(join(source, "auth.json"), '{"sample":true}');
    writeFileSync(join(source, "AGENTS.md"), "Fixture instructions.");
    run.prepareCodex(source, join(tmp, "codex-judge"), [], null);
    expect([readdirSync(join(tmp, "codex-judge")).sort(), readFileSync(join(tmp, "codex-judge/config.toml"), "utf8"), statSync(join(tmp, "codex-judge/auth.json")).mode & 0o777])
      .toEqual([["auth.json", "config.toml"], "", 0o600]);
  });

  test("the Codex home lets the run's config through to the commands Codex runs, whatever the user's policy; the user's config is untouched", () => {
    const env = (text: string) => (Bun.TOML.parse(run.codexEnv(text, { ATLAS_CONFIG: "/run/atlas.env" })) as Record<string, any>).shell_environment_policy;
    expect(env("")).toEqual({ set: { ATLAS_CONFIG: "/run/atlas.env" } });
    expect(env('model = "m"\n[shell_environment_policy]\ninherit = "core"\n[tui]\nx = 1\n')).toEqual({ inherit: "core", set: { ATLAS_CONFIG: "/run/atlas.env" } });
    expect(env('[shell_environment_policy]\ninherit = "none"\nset = { PIER = "1" }\ninclude_only = ["PATH"]\n'))
      .toEqual({ inherit: "none", set: { PIER: "1", ATLAS_CONFIG: "/run/atlas.env" }, include_only: ["PATH", "ATLAS_CONFIG"] });
    expect(env('[shell_environment_policy]\ninherit = "core"\n[shell_environment_policy.set]\nATLAS_CONFIG = "/mine"\nPIER = "1"\n'))
      .toEqual({ inherit: "core", set: { ATLAS_CONFIG: "/run/atlas.env", PIER: "1" } });
    expect(env('[shell_environment_policy]\ninclude_only = ["PATH"]\n[shell_environment_policy.set]\nPIER = "1"\n'))
      .toEqual({ include_only: ["PATH", "ATLAS_CONFIG"], set: { ATLAS_CONFIG: "/run/atlas.env", PIER: "1" } });
    expect(env('[shell_environment_policy.filters]\n"AWS_*" = "exclude"\n')).toEqual({ filters: { "AWS_*": "exclude" }, set: { ATLAS_CONFIG: "/run/atlas.env" } });
    for (const text of ['shell_environment_policy = { inherit = "core" }\n', '[shell_environment_policy]\ninclude_only = [\n  "PATH",\n]\n',
      '[shell_environment_policy.filters]\n"PATH" = "include"\n'])
      expect(() => run.codexEnv(text, { ATLAS_CONFIG: "/run/atlas.env" })).toThrow("The Codex config cannot be edited for the run");
    // The suite's `env` goes the same way: a policy that inherits only core variables would drop it.
    const suite = { GH_TOKEN: "", GH_CONFIG_DIR: ".gh-config", ATLAS_CONFIG: "/run/atlas.env" };
    const both = (text: string) => (Bun.TOML.parse(run.codexEnv(text, suite)) as Record<string, any>).shell_environment_policy;
    expect(both('[shell_environment_policy]\ninherit = "core"\n')).toEqual({ inherit: "core", set: suite });
    expect(both('[shell_environment_policy]\ninherit = "none"\ninclude_only = ["PATH"]\n[shell_environment_policy.set]\nGH_TOKEN = "mine"\n'))
      .toEqual({ inherit: "none", include_only: ["PATH", "GH_TOKEN", "GH_CONFIG_DIR", "ATLAS_CONFIG"], set: suite });
    expect(both('[shell_environment_policy]\nset = { PIER = "$1" }\n')).toEqual({ set: { PIER: "$1", ...suite } });
    const source = join(tmp, "codex-user");
    mkdirSync(source);
    const mine = '[shell_environment_policy]\ninherit = "core"\n[plugins."pier-notes@harbor-market"]\nenabled = true\n';
    writeFileSync(join(source, "config.toml"), mine);
    run.prepareCodex(source, join(tmp, "codex-trial"), ["pier-notes@harbor-market"], "/run/atlas.env", { GH_TOKEN: "" });
    const home = Bun.TOML.parse(readFileSync(join(tmp, "codex-trial/config.toml"), "utf8")) as Record<string, any>;
    expect([home.shell_environment_policy, home.plugins["pier-notes@harbor-market"].enabled, readFileSync(join(source, "config.toml"), "utf8")])
      .toEqual([{ inherit: "core", set: { GH_TOKEN: "", ATLAS_CONFIG: "/run/atlas.env" } }, false, mine]);
  });

  test("the manifest keeps where the agents' config points each program of the suite's tools, and only a path", () => {
    const spec = { tools: { programs: { "pier-find": "ATLAS_PIER_FIND_CMD", "pier-vault": "ATLAS_PIER_VAULT_CMD", "pier-key": "ATLAS_PIER_TOKEN", "pier-x": null } } };
    expect(run.programPaths(spec, { ATLAS_PIER_FIND_CMD: "~/bin/pf", ATLAS_PIER_VAULT_CMD: "pier-vault", ATLAS_PIER_TOKEN: "sk-123" }))
      .toEqual({ "pier-find": join(process.env.HOME ?? "", "bin/pf") }); // a bare name or a token never reaches the manifest
    expect(run.programPaths(spec, { ATLAS_PIER_FIND_CMD: "/bin/pf --key=sk-123" })).toEqual({}); // nor a path with arguments
  });

  test("the agents' config: what the suite asks for; search tools only on the user's own workspace", () => {
    const spec = { config: { ATLAS_PIER_FOLDER: "{workspace}" }, config_inherit: ["ATLAS_PIER_FIND_CMD", "ATLAS_PIER_VAULT_CMD", "ATLAS_PIER_REFRESH"] };
    const [live, dest] = [join(tmp, "live.env"), join(tmp, "run.env")];
    writeFileSync(live, `ATLAS_PIER_FOLDER="${tmp}"\nATLAS_PIER_FIND_CMD=/bin/pier-find\nATLAS_PIER_VAULT_CMD=pier-vault\nATLAS_PIER_REFRESH=1\nATLAS_COMPOUND_LOG=1\n`);
    run.runConfig(spec, tmp, dest, live);
    expect(readFileSync(dest, "utf8").split("\n").filter(Boolean)).toEqual([`ATLAS_PIER_FOLDER='${tmp}'`, "ATLAS_PIER_FIND_CMD='/bin/pier-find'", "ATLAS_PIER_VAULT_CMD='pier-vault'", "ATLAS_PIER_REFRESH='1'"]);
    run.runConfig(spec, "/fixture/vault", dest, live);
    expect(readFileSync(dest, "utf8")).toBe("ATLAS_PIER_FOLDER='/fixture/vault'\n");
    run.runConfig(loadSuite(join(FIX, "content-cases.json")), null, dest, live);
    expect(readFileSync(dest, "utf8")).toBe("");
    run.runConfig({ ...spec, config_inherit: ["ATLAS_PIER_FOLDER", "ATLAS_PIER_FIND_CMD"] }, tmp, dest, live); // the suite's value, written once
    expect(readFileSync(dest, "utf8").split("\n").filter(Boolean)).toEqual([`ATLAS_PIER_FOLDER='${tmp}'`, "ATLAS_PIER_FIND_CMD='/bin/pier-find'"]);
  });

  test("a suite's tool the agents will not get is named before the first trial, with what to export", () => {
    const spec = { config: { ATLAS_PIER_FOLDER: "{workspace}" }, config_inherit: ["ATLAS_PIER_FIND_CMD", "ATLAS_PIER_VAULT_CMD"] };
    const [live, dest, warning, said] = [join(tmp, "live.env"), join(tmp, "run.env"), run.LOG.warning, [] as string[]];
    writeFileSync(live, `ATLAS_PIER_FOLDER=${tmp}\nATLAS_PIER_FIND_CMD=/bin/pier-find\n`);
    run.LOG.warning = (text: string) => void said.push(text);
    try {
      run.runConfig({ ...spec, config_inherit: ["ATLAS_PIER_FIND_CMD"] }, tmp, dest, live);
      run.runConfig({ ...spec, config_inherit: [] }, "/fixture/vault", dest, live);
      expect(said).toEqual([]);
      run.runConfig(spec, tmp, dest, live); // the folder agrees, one key is not set
      run.runConfig(spec, "/fixture/vault", dest, live); // another folder: neither key
    } finally {
      run.LOG.warning = warning;
    }
    expect(said).toEqual([
      `The agents run without ATLAS_PIER_VAULT_CMD. To pass a tool on, export its key together with ATLAS_PIER_FOLDER=${tmp}.`,
      "The agents run without ATLAS_PIER_FIND_CMD, ATLAS_PIER_VAULT_CMD. To pass a tool on, export its key together with ATLAS_PIER_FOLDER=/fixture/vault.",
    ]);
  });

  test("an inherited key comes from the place that agrees: exported variables, or the file", () => {
    const spec = { config: { ATLAS_PIER_FOLDER: "{workspace}" }, config_inherit: ["ATLAS_PIER_FIND_CMD"] };
    const [live, dest] = [join(tmp, "live.env"), join(tmp, "run.env")];
    writeFileSync(live, "ATLAS_PIER_FOLDER=/home/me/notes\nATLAS_PIER_FIND_CMD=/bin/notes-find\n");
    const saved = { folder: process.env.ATLAS_PIER_FOLDER, find: process.env.ATLAS_PIER_FIND_CMD };
    const lines = () => readFileSync(dest, "utf8").split("\n").filter(Boolean);
    try {
      process.env.ATLAS_PIER_FOLDER = tmp; // the folder exported for the run, the file's search tool indexes another folder
      delete process.env.ATLAS_PIER_FIND_CMD;
      run.runConfig(spec, tmp, dest, live);
      expect(lines()).toEqual([`ATLAS_PIER_FOLDER='${tmp}'`]);
      process.env.ATLAS_PIER_FIND_CMD = "/bin/pier-find";
      run.runConfig(spec, tmp, dest, live);
      expect(lines()).toEqual([`ATLAS_PIER_FOLDER='${tmp}'`, "ATLAS_PIER_FIND_CMD='/bin/pier-find'"]);
      delete process.env.ATLAS_PIER_FOLDER; // the file agrees: its own search tool, not an exported one
      run.runConfig(spec, "/home/me/notes", dest, live);
      expect(lines()).toEqual(["ATLAS_PIER_FOLDER='/home/me/notes'", "ATLAS_PIER_FIND_CMD='/bin/notes-find'"]);
    } finally {
      for (const [key, value] of [["ATLAS_PIER_FOLDER", saved.folder], ["ATLAS_PIER_FIND_CMD", saved.find]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test("the no-plugin arm passes its smoke check only without a load of the skill", () => {
    const call = (tool: string, input: string, more = {}) => ({ tool, input, output: "", error: false, done: true, ...more });
    expect(run.smokeOk("NONE", [], "tally", null)).toBe(true);
    expect(run.smokeOk("NONE", [call("Skill", '{"skill":"pier-notes:tally"}')], "tally", null)).toBe(false);
    expect(run.smokeOk("NONE", [call("command_execution", "cat /w/.agents/skills/tally/SKILL.md", { exit_code: 0 })], "tally", null)).toBe(false);
  });
});

// --- hidden paths and cleanup -----------------------------------------------------------------

describe("hidden paths", () => {
  test("hidden paths come back when the run ends, and tracked files keep their index bits", () => {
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
  });

});

test("trial markers preserve exit codes, timeouts and quota evidence from either stream", async () => {
  const work = join(tmp, "job-status");
  const bin = join(work, "bin");
  const jobs = join(work, "jobs");
  mkdirSync(bin, { recursive: true });
  mkdirSync(jobs);
  writeFileSync(join(jobs, "other-job.prompt"), "still running");
  mkdirSync(join(work, "home-none"));
  const fake = join(bin, "claude");
  const setup = { work, versions: new Map([["none", { folder: null }]]), env: { PATH: bin }, models: {}, effective: { claude: "fixture" }, off: [] };
  for (const [status, rc, script] of [
    ["ok", 0, `echo '{"type":"result","result":"done"}'`],
    ["quota", 3, "echo 'HTTP 402: insufficient credits'; exit 3"], ["quota", 4, "echo 'quota exceeded' >&2; exit 4"],
    ["error", 7, "exit 7"], ["timeout", -15, "exec /bin/sleep 30"], ["error", 127, ""],
  ] as const) {
    if (script) writeFileSync(fake, "#!/bin/sh\n" + script, { mode: 0o755 });
    else rmSync(fake); // PATH holds only the stand-in folder
    const base = join(work, "case" + rc);
    const [meta] = await run.trial({ ...setup, timeout: rc === -15 ? 0.3 : 30 }, base, "claude", "none", "c1", 1, "/count lamps", new run.Stop());
    expect([meta.status, meta.rc]).toEqual([status, rc]);
    expect(readdirSync(jobs)).toEqual(["other-job.prompt"]);
    if (rc === 127) expect(readFileSync(base + ".stderr", "utf8")).toBe("claude: command not found\n");
  }
  const base = join(work, "cannot-save");
  mkdirSync(base + ".record.json");
  await expect(run.trial({ ...setup, timeout: 0.3 }, base, "claude", "none", "c1", 1, "fixture", new run.Stop())).rejects.toThrow();
  expect(existsSync(base + ".stderr")).toBe(true);
  expect(readdirSync(jobs)).toEqual(["other-job.prompt"]);
});

// --- a stream as it is kept -------------------------------------------------------------------

test("a stream file holds no credential, even one sent in pieces or over plain lines, and keeps one time per line", () => {
  const t = token();
  const kind = "OPENSSH PRIVATE" + " KEY";
  const text = (pieces: string[]) => pieces.map((data) => JSON.stringify({ type: "text", data }));
  for (const lines of [
    [JSON.stringify({ type: "tool_call", toolCallId: "c1", toolName: "bash", rawInput: { command: "env" } }),
      JSON.stringify({ type: "tool_call_update", toolCallId: "c1", status: "completed", rawOutput: { stdout: [...Buffer.from(`GITHUB_TOKEN=${t}\n`)] } }),
      ...text([`Key ${t.slice(0, 20)}`, `${t.slice(20)} done`]), JSON.stringify({ type: "end", stopReason: "end_turn" })],
    [...text([`-----BEGIN ${kind}-----\nb3Blbn`, "NzaC1rZXktdjEA\n", "AAAABG5vbmUA\n-----END ", `${kind}----- done`]), JSON.stringify({ type: "end", stopReason: "end_turn" })],
    ["password:", "Hunter2Q7x", `-----BEGIN ${kind}-----`, "b3BlbnNzaC1rZXktdjEA", `-----END ${kind}-----`, JSON.stringify({ type: "end", stopReason: "end_turn" })],
    [`-----BEGIN ${kind}-----`, "NzaC1rZXktdjEA", ...text(["ok"]), "AAAABG5vbmUA", `-----END ${kind}-----`, JSON.stringify({ type: "end", stopReason: "end_turn" })],
  ]) {
    const [path, times] = [join(tmp, "kept.jsonl"), join(tmp, "kept.times")];
    const writer = run.streamWriter("grok");
    const seen = lines.map((line) => writer.push(line + "\n"));
    const file = seen.join("") + writer.end();
    const offsets = lines.map((_, n) => String(n / 100));
    writeFileSync(path, file);
    writeFileSync(times, offsets.join("\n") + "\n");
    for (const part of [t.slice(0, 20), t.slice(20), "NzaC1rZXkt", "AAAABG5vbmUA", "Hunter2Q7x"]) expect([part, [...seen, file].some((s) => s.includes(part))]).toEqual([part, false]);
    expect([breaks(file), breaks(readFileSync(times, "utf8"))]).toEqual([lines.length, lines.length]);
    expect(parse("grok", path, times)).toEqual(parseLines("grok", lines, offsets));
  }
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
  kill(-(started.proc.pid as number));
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
      expect([manifest.run_id, manifest.machine, manifest.plugin, manifest.suite, manifest.scorer, manifest.harness])
        .toEqual(["live-out", "box-a", PLUGIN, "pier", "retrieval", "atlas-compound-evals/7"]);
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
        ["the versions", ["--versions", "none"], null],
        ["the split", ["--split", "dev"], null],
        ["the cases file", [], () => writeFileSync(cases, Buffer.concat([text, Buffer.from("\n")]))],
        ["the machine", [], () => writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-b\n")],
      ] as [string, string[], (() => void) | null][]) {
        change?.();
        const done = cli([...cmd, ...extra]);
        writeFileSync(cases, text);
        writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
        expect([what, done.status !== 0, done.stderr.includes(`(${what} changed): use a fresh results folder`), readFileSync(join(out, "manifest.json")).equals(kept), starts(done.stderr)])
          .toEqual([what, true, true, true, 0]);
      }
      // A folder that atlas-compound 1.1.6 or older started is refused: the manifest does not record what Grok switches off, so the harness version tells it apart.
      run.update(out, { harness: "atlas-compound-evals/5" });
      const older = readFileSync(join(out, "manifest.json"));
      const refused = cli(cmd);
      expect([refused.status !== 0, refused.stderr.includes("(the harness version changed): use a fresh results folder"), readFileSync(join(out, "manifest.json")).equals(older), starts(refused.stderr)])
        .toEqual([true, true, true, 0]);
      writeFileSync(join(out, "manifest.json"), kept);

      // A version whose copy changed during an earlier start: its trials run again.
      const startedAt = (v: string) => loadJson(join(out, `raw/runs/claude-${v}-c01-r1.meta.json`)).started;
      const before = { main: startedAt("main"), pr: startedAt("pr") };
      run.update(out, { versions_changed: ["pr"] });
      Bun.sleepSync(1100);
      let done = cli(cmd);
      expect([done.status, starts(done.stderr), startedAt("main") === before.main, startedAt("pr") === before.pr, manifestOf(out).versions_changed, manifestOf(out).counts])
        .toEqual([0, 4, true, false, [], { ok: 4 }]);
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
      expect([done.status, skipped.smoke]).toEqual([0, null]);
      expect(cli(["--out", out, "--cleanup"]).status).toBe(0);
      expect([cli(["--out", tmp, "--cleanup"]).status, existsSync(join(tmp, "progress.log"))]).toEqual([1, false]);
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
      expect([loadJson(join(berth, "raw/runs/claude-new-t01-r2.files.json")), loadJson(join(berth, "raw/runs/claude-none-t01-r2.files.json"))])
        .toEqual([["berths.md", "log/2030-03-14.md"], ["berths.md"]]);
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

  test("a credential in a trial's output or its file names is redacted before it reaches the trial's files", async () => {
    const out = join(tmp, "secret-out");
    touch("secret");
    touch("secret-name");
    const started = start([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "new=ref:HEAD", "--agents", "claude", "--skip-smoke", "--out", out]);
    const trial = join(out, "raw/runs/claude-new-n01-r1");
    try {
      await until(() => existsSync(join(gate, "secret-ready")), started, "the credential");
      expect([existsSync(trial + ".jsonl"), existsSync(trial + ".stderr")]).toEqual([false, false]);
      touch("secret-go");
      expect(await started.done).toBe(0);
    } finally {
      await end(started);
      for (const name of ["secret", "secret-name", "secret-go", "secret-ready"]) untouch(name);
    }
    expect(readFileSync(`${trial}.stderr`, "utf8")).toBe("stderr token [redacted]\n");
    expect([readFileSync(`${trial}.jsonl`, "utf8").includes(token()), loadJson(`${trial}.files.json`)]).toEqual([false, ["note-[redacted].md"]]);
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
    // Codex reads its version with a throwaway home of the work area, never yours.
    expect(readFileSync(join(gate, "codex-home"), "utf8").trim().split("\n").every((home) => home.includes("eval-work"))).toBe(true);
    touch("unread");
    const unread = cli([...base, "--cases", join(FIX, "content-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "new=ref:HEAD", "--agents", "codex,grok", "--smoke-skill", "tally", "--out", join(tmp, "unread-out")]);
    untouch("unread");
    expect([unread.status, manifestOf(join(tmp, "unread-out")).smoke]).toEqual([1, { "codex/new": "error", "grok/new": "error" }]);
  }, LONG);

  test("the suite's dependencies: one copy from the checkout's HEAD for every version and agent, and a resume on another HEAD is refused", () => {
    const source = join(tmp, "deps-repo");
    seedRepo(source);
    const suite = JSON.parse(readFileSync(join(FIX, "content-cases.json"), "utf8"));
    writeFileSync(join(tmp, "deps-cases.json"), JSON.stringify({ ...suite, dependencies: ["other-kit"] }));
    const out = join(tmp, "deps-out");
    const cmd = ["--plugin", PLUGIN, "--repo", source, "--cases", join(tmp, "deps-cases.json"), "--only-cases", "n01", "--reps", "1", "--versions", "none", "new=ref:HEAD",
      "--agents", "claude,codex,grok,agy", "--smoke-skill", "tally", "--out", out];
    // Grok also gets other-kit's Grok manifest name off, and an edit of your Grok config during the start never reaches a trial.
    mkdirSync(join(tmp, "home/.grok"), { recursive: true });
    touch("deps");
    touch("late-grok-config");
    let done = cli(cmd);
    untouch("deps");
    untouch("late-grok-config");
    rmSync(join(tmp, "home/.grok/config.toml"), { force: true });
    const manifest = manifestOf(out);
    const head = git(source, ["rev-parse", "HEAD"]);
    expect([done.status, manifest.counts, manifest.dependencies["other-kit"].commit, existsSync(run.workDir(out))]).toEqual([0, { ok: 8 }, head, false]);
    writeFileSync(join(source, "plugins/other-kit/skills/rope/SKILL.md"), "# rope, changed\n");
    git(source, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "--no-verify", "-am", "Another rope"]);
    done = cli(cmd);
    expect([done.status !== 0, done.stderr.includes("(the dependencies changed): use a fresh results folder"), starts(done.stderr)]).toEqual([true, true, 0]);
    writeFileSync(join(tmp, "deps-self.json"), JSON.stringify({ ...suite, dependencies: [PLUGIN] }));
    done = cli([...cmd.slice(0, 4), "--cases", join(tmp, "deps-self.json"), "--versions", "new=ref:HEAD", "--agents", "codex", "--out", join(tmp, "deps-self")]);
    expect([done.status !== 0, done.stderr.includes("names the plugin under test"), existsSync(join(tmp, "deps-self"))]).toEqual([true, true, false]);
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
    expect(markers.map((m) => [m.version, m.status, m.reason ?? null, m.tree_ok]).sort()).toEqual([["new", "error", "changed", false], ["none", "ok", null, true]]);
    expect(done.stderr.includes("the copy of the version the trial was handed changed during the trial")).toBe(true);
  }, LONG);

  test("a stopped run ends every process it started, puts the hidden files back and says it was interrupted; a second start is refused", async () => {
    const out = join(tmp, "interrupted");
    const cmd = [...retrieval, "--refs", "main=HEAD", "--agents", "claude", "--only-cases", "c01", "--reps", "1", "--skip-smoke", "--out", out];
    touch("hang");
    const started = start(cmd);
    try {
      await ready(join(run.workDir(out), "home-main/claude-main-c01-r1/ready"), started);
      const running = manifestOf(out);
      expect([existsSync(cases), running.status, running.complete, running.ended, census().length > 0]).toEqual([false, "running", false, null, true]);
      const second = cli(cmd);
      expect([second.status !== 0, second.stderr.includes(`another run is using ${out}`), existsSync(cases)]).toEqual([true, true, false]);
      started.proc.kill("SIGTERM");
      expect(await started.done).not.toBe(0);
    } finally {
      await end(started);
      untouch("hang");
    }
    expect(await settled(2)).toEqual([]);
    const stopped = manifestOf(out);
    expect([existsSync(cases), existsSync(join(out, "hidden.json")), existsSync(run.workDir(out)), stopped.status, stopped.complete, stopped.ended.at(-1)])
      .toEqual([true, false, false, "interrupted", false, "Z"]);
    expect(readdirSync(join(out, "raw/runs")).filter((n) => n.endsWith(".meta.json"))).toEqual([]);
    expect(started.stderr().includes("Run stopped: interrupted")).toBe(true);
  }, LONG);

  test("a stopped run whose hidden folder was made again keeps its work area's marker: a later --cleanup puts the tracked file back", async () => {
    const own = join(tmp, "conflict-ws");
    const held = join(own, "private/cases.json");
    mkdirSync(dirname(held), { recursive: true });
    cpSync(join(FIX, "retrieval-cases.json"), held);
    git(own, ["init", "-q"]);
    git(own, ["add", "private"]);
    const out = join(tmp, "conflict-out");
    const work = run.workDir(out);
    const cmd = [...base, "--workspace", own, "--cases", held, "--refs", "main=HEAD", "--agents", "claude", "--only-cases", "c01", "--reps", "1", "--skip-smoke", "--out", out];
    touch("hang");
    const started = start(cmd);
    try {
      await ready(join(work, "home-main/claude-main-c01-r1/ready"), started);
      expect(git(own, ["ls-files", "-v"])).toBe("S private/cases.json");
      mkdirSync(join(own, "private")); // something makes the hidden folder again before the stop
      started.proc.kill("SIGTERM");
      expect(await started.done).not.toBe(0);
    } finally {
      await end(started);
      untouch("hang");
    }
    expect(await settled(2)).toEqual([]);
    const told = [started.stderr().includes("RESTORE CONFLICT"), started.stderr().includes("then run --cleanup\n"), existsSync(join(work, "out")), existsSync(join(work, "home-main"))];
    rmSync(join(own, "private"), { recursive: true });
    const cleaned = cli(["--cleanup"]);
    expect([...told, cleaned.status, existsSync(held), git(own, ["ls-files", "-v"]), existsSync(join(out, "hidden.json")), existsSync(work)])
      .toEqual([true, true, true, false, 0, true, "H private/cases.json", false, false]);
  }, LONG);

  test("a run killed outright is undone by the next start: its files come back, and the sign-in copies go with its work area", async () => {
    mkdirSync(join(tmp, "home/.grok"), { recursive: true });
    writeFileSync(join(tmp, "home/.grok/auth.json"), '{"sample":true}');
    mkdirSync(join(tmp, "home/.codex"), { recursive: true });
    writeFileSync(join(tmp, "home/.codex/auth.json"), '{"sample":true}');
    writeFileSync(join(tmp, "home/.codex/config.toml"), '[plugins."pier-notes@dock-market"]\nenabled = true\n');
    const grokBefore = readdirSync(join(tmp, "home/.grok")).map((n) => [n, readFileSync(join(tmp, "home/.grok", n), "utf8")]);
    const dead = join(tmp, "killed-out");
    const work = run.workDir(dead);
    const cmd = [...retrieval, "--versions", "main=ref:HEAD", "--agents", "codex,grok", "--only-cases", "c01", "--reps", "1", "--skip-smoke", "--out", dead];
    touch("hang");
    touch("hold-term");
    const started = start(cmd);
    let children: number[] = [];
    try {
      for (const agent of ["codex", "grok"]) children.push(await ready(join(work, `home-main/${agent}-main-c01-r1/ready`), started));
      const homes = readdirSync(work).filter((n) => /^(codex|grok)home-main\./.test(n));
      expect([homes.length, homes.every((h) => existsSync(join(work, h, "auth.json")))]).toEqual([2, true]);
      expect((Bun.TOML.parse(readFileSync(join(work, "codexhome-main/config.toml"), "utf8")) as any).plugins["pier-notes@dock-market"].enabled).toBe(false);
      process.kill(-(started.proc.pid as number), "SIGKILL");
      await started.done;
      expect([manifestOf(dead).status, existsSync(work), existsSync(cases)]).toEqual(["running", true, false]);
      mkdirSync(dirname(cases));
      writeFileSync(cases, "{}");
      const cleaning = start(["--cleanup"]);
      try {
        await until(() => existsSync(join(gate, "term-ready")), cleaning, "the orphan's cancellation");
        expect(cli(["--cleanup", "--out", dead]).stderr).toContain("another run is using");
        touch("term-go");
        expect(await cleaning.done).toBe(1);
        expect([cleaning.stderr().includes("kept both"), existsSync(join(dead, "hidden/private/cases.json")), readdirSync(work).sort()]).toEqual([true, true, [".lock", "out"]]);
      } finally { await end(cleaning); }
      expect(await settled(2)).toEqual([]);
    } finally {
      await end(started);
      for (const pid of children) kill(-pid);
      for (const flag of ["hold-term", "term-ready", "term-go"]) untouch(flag);
      untouch("hang");
    }
    const again = cli([...retrieval, "--versions", "none", "--agents", "claude", "--out", join(tmp, "second-out")]);
    expect([again.status !== 0, again.stderr.includes("An interrupted run still holds files of this workspace"), existsSync(join(tmp, "second-out"))]).toEqual([true, true, false]);
    rmSync(dirname(cases), { recursive: true });
    const cleaned = cli(["--cleanup"]);
    expect([cleaned.status, existsSync(work), existsSync(cases), existsSync(join(dead, "hidden.json")), manifestOf(dead).status]).toEqual([0, false, true, false, "interrupted"]);
    const done = cli(cmd);
    const after = manifestOf(dead);
    expect([done.status, after.status, after.counts]).toEqual([0, "complete", { ok: 2 }]);
    expect(readdirSync(join(tmp, "home/.grok")).map((n) => [n, readFileSync(join(tmp, "home/.grok", n), "utf8")])).toEqual(grokBefore);
    expect(census()).toEqual([]);
  }, LONG);

  test("a run with no --out writes only in its own folder of the checkout, --resume continues it by its id, and --repo picks the checkout", () => {
    const side = join(tmp, "repo-side");
    if (!existsSync(side)) git(repo, ["worktree", "add", "-q", "--detach", side]);
    mkdirSync(join(tmp, "private-cases/berth"), { recursive: true });
    cpSync(join(FIX, "content-cases.json"), join(tmp, "private-cases/berth/cases.json"));
    const config = (...repos: string[]) => writeFileSync(join(tmp, "atlas.env"), `${repos.map((r) => `ATLAS_COMPOUND_REPO=${r}\n`).join("")}ATLAS_MACHINE=box-a\nATLAS_COMPOUND_CASES=${tmp}/private-cases\n`);
    const root = join(repo, ".compound/.local/pier-notes/evals/box-a");
    // Every path of the checkout outside .git, and the new ones that are neither the run's folder, a folder above it, nor the .gitignore of .compound/.local.
    const listing = (top: string) => (readdirSync(top, { recursive: true }) as string[]).filter((p) => p !== ".git" && !p.startsWith(".git/")).sort();
    const strays = (before: string[], own: string) => listing(repo).filter((p) => !before.includes(p) && p !== ".compound/.local/.gitignore"
      && !`${own}/`.startsWith(`${p}/`) && !p.startsWith(`${own}/`));
    const cmd = ["--plugin", PLUGIN, "--cases", "berth", "--versions", "none", "new=ref:HEAD", "--agents", "claude", "--only-cases", "n01", "--reps", "1", "--smoke-skill", "tally"];
    const fresh = (before: string[]) => readdirSync(root).filter((n) => !before.includes(n));
    config(side);
    try {
      let before = existsSync(root) ? readdirSync(root) : [];
      const tree = listing(repo);
      let done = cli(cmd);
      const [id] = fresh(before);
      const manifest = manifestOf(join(root, id));
      const rows = (name: string) => readFileSync(join(root, id, "derived", name), "utf8").split("\n").filter(Boolean).length;
      expect([done.status, starts(done.stderr), /-berth-log-[0-9a-f]{4}$/.test(id), manifest.run_id, manifest.cases_path]).toEqual([0, 4, true, id, join(tmp, "private-cases/berth/cases.json")]);
      expect([manifest.agents, manifest.planned, manifest.plan.length, manifest.derived_rows])
        .toEqual([{ claude: { cli: "fixture", model: "opus", model_id: "fixture-model" } }, 2, 2, { trials: 2, pairs: rows("pairs.jsonl") }]);
      const own = `.compound/.local/pier-notes/evals/box-a/${id}`;
      expect([git(repo, ["status", "--porcelain", "--untracked-files=all"]), strays(tree, own)]).toEqual(["", []]);
      done = cli([...cmd, "--resume", id]);
      expect([done.status, starts(done.stderr), manifestOf(join(root, id)).counts, strays(tree, own)]).toEqual([0, 2, { ok: 2 }, []]);
      done = cli([...cmd.filter((a, i) => a !== "--agents" && cmd[i - 1] !== "--agents"), "--resume", id]);
      expect([done.status, starts(done.stderr), Object.keys(manifestOf(join(root, id)).agents)]).toEqual([0, 2, ["claude"]]);
      done = cli([...cmd, "--resume", "2030-01-01-0000-gone"]);
      expect([done.status !== 0, done.stderr.includes("No run 2030-01-01-0000-gone")]).toEqual([true, true]);

      // Two checkouts list the plugin, a repository and its fork: the run goes to the one --repo names.
      const fork = join(tmp, "fork-repo");
      seedRepo(fork, "fork, ");
      config(side, fork);
      before = readdirSync(root);
      const kept = listing(repo);
      done = cli([...cmd, "--repo", fork]);
      const forked = join(fork, ".compound/.local/pier-notes/evals/box-a");
      const [fid] = readdirSync(forked);
      const theirs = manifestOf(join(forked, fid));
      expect([done.status, theirs.checkout, theirs.complete, readdirSync(root), listing(repo)]).toEqual([0, fork, true, before, kept]);
      done = cli([...cmd, "--repo", fork, "--resume", fid]);
      expect([done.status, starts(done.stderr)]).toEqual([0, 2]);
      done = cli([...cmd, "--out", join(forked, fid)]);
      expect([done.status !== 0, done.stderr.includes("holds a run of another checkout"), manifestOf(join(forked, fid)).checkout, listing(repo)]).toEqual([true, true, fork, kept]);

    } finally {
      writeFileSync(join(tmp, "atlas.env"), "ATLAS_MACHINE=box-a\n");
    }
  }, LONG);

  test("versions run in the order given, a name like a number included: the smoke skill comes from the first", () => {
    const folders = { base: join(tmp, "order-base"), 2: join(tmp, "order-two") };
    for (const [folder, skills] of [[folders.base, ["common"]], [folders[2], ["added", "common"]]] as [string, string[]][]) {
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

});
